#!/usr/bin/env node
// Threadwatch companion server
// --------------------------------
// Zero dependencies (Node 22.13+ / 24 / 26). Serves the page from web/ (a checkout) or matter-viewer.html
// (a release build: npm run build), whichever sits next to this file.
//
//   node matter-viewer-server.mjs            # viewer at http://localhost:5581
//   node matter-viewer-server.mjs --matter   # also starts the Matter server for you
//   node matter-viewer-server.mjs --demo     # simulated devices, nothing real is touched
//
// What it does:
//   * serves the viewer page on http://127.0.0.1:5581 (this computer only; with --lan also on the home network)
//   * passes the page's WebSocket through to the Matter server (/ws), which itself stays on this computer
//   * stores rooms, groups, names and hidden endpoints in viewer-data.sqlite
//   * records history for the values you switch on in the viewer (only when a value changes)
//   * logs when devices go offline / come back online
//   * records battery % of every battery device for runtime estimates (never pruned; after a confirmed
//     battery change the old battery's history is replaced by a one-line summary of its drain rate)
//   * runs the automations made in the viewer's Automations tab (automations.mjs)
//
// Options (flags or environment variables):
//   --port 5581            PORT
//   --matter-ws URL        MATTER_WS   (default ws://localhost:5580/ws)
//                          The Matter server chosen in the viewer (Settings → General) wins over --matter and
//                          --matter-ws; these only set where Threadwatch connects until something is chosen there.
//   --demo                 demo mode: starts a simulated Matter server with sample devices and uses a throwaway,
//                          pre-filled database (or --db FILE, filled if it doesn't exist yet). The real
//                          viewer-data.sqlite and Matter server are never touched.
//   --matter               also start `npx matter-server` (the Open Home Foundation Matter server)
//   --iface NAME           IFACE  network interface for matter-server (default: the one with the default route)
//   --storage DIR          MATTER_STORAGE  matter-server's data = the controller identity (default: data/ next to this script)
//   --keep-days 365        default history length (can be changed in the viewer's Settings)
//   --db FILE              database file (default: viewer-data.sqlite next to this script)
//   --lan                  also listen on the home network. Other devices log in with a password, which is
//                          generated on the first --lan start and printed once (stored only as a hash)
//   --reset-password       with --lan: generate a new password and log out all other devices
//   --offline-grace 180    seconds to wait after connecting before logging devices that are still
//                          unavailable as offline (the Matter server needs time to reconnect them)

import http from "node:http";
import net from "node:net";
import os from "node:os";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createAutomations } from "./automations.mjs";
import { buildVersion } from "./scripts/version.mjs";

process.removeAllListeners("warning"); // silence the sqlite "experimental" note on older Node
const { DatabaseSync } = await import("node:sqlite");

const DIR = path.dirname(fileURLToPath(import.meta.url));
// The page: one built file in a release, the web/ folder (ES modules, no build step) in a checkout
const BUILT_PAGE = path.join(DIR, "matter-viewer.html"), WEB = path.join(DIR, "web");
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
function pageFile(p) {
  if (p === "/" || p === "/matter-viewer.html") return fs.existsSync(BUILT_PAGE) ? BUILT_PAGE : path.join(WEB, "index.html");
  if (/^\/(style\.css|js\/[a-z0-9-]+\.js)$/.test(p) && !fs.existsSync(BUILT_PAGE)) return path.join(WEB, p.slice(1));
  return null;
}
function sendFile(req, res, file) {
  let body;
  try { body = fs.readFileSync(file); } catch (e) { res.writeHead(404); return res.end(); }
  const head = { "content-type": TYPES[path.extname(file)], "cache-control": "no-store" };
  if (/\bgzip\b/.test(req.headers["accept-encoding"] || "")) { body = zlib.gzipSync(body); head["content-encoding"] = "gzip"; head.vary = "accept-encoding"; }
  res.writeHead(200, head);
  res.end(body);
}
// The release build bakes the version in (scripts/build.mjs); from the source it's worked out the same way
// (scripts/version.mjs: the release, or a pre-release with a build number).
/* global __THREADWATCH_VERSION__ */
const VERSION = typeof __THREADWATCH_VERSION__ === "string" ? __THREADWATCH_VERSION__ : buildVersion(path.dirname(fileURLToPath(import.meta.url)));
const argv = process.argv.slice(2);
const arg =(name, def) => { const i = argv.indexOf("--" + name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def; };
const flag = name => argv.includes("--" + name);
const PORT = Number(arg("port", process.env.PORT || 5581));
const DEMO = flag("demo");
let MATTER_WS = arg("matter-ws", process.env.MATTER_WS || "ws://localhost:5580/ws");
const DEFAULT_KEEP_DAYS = Number(arg("keep-days", 365));
const OFFLINE_GRACE_MS = Number(arg("offline-grace", 180)) * 1000;
const LAN = flag("lan");
const keepDays = () => { const d = Number(config?.keepDays); return d >= 1 ? d : DEFAULT_KEEP_DAYS; };
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

/* ---------- optional: start the Matter server ---------- */
// The interface that carries the default route, i.e. the one the home network is on (null if unknown:
// then matter-server picks one itself).
function defaultIface() {
  try {
    if (process.platform === "linux") {
      const rows = fs.readFileSync("/proc/net/route", "utf8").trim().split("\n").slice(1).map(l => l.trim().split(/\s+/));
      return rows.find(r => r[1] === "00000000")?.[0] || null;
    }
    if (process.platform !== "win32") return execFileSync("route", ["-n", "get", "default"], { encoding: "utf8" }).match(/interface:\s*(\S+)/)?.[1] || null;
  } catch {}
  return null;
}
// The integrated Matter server ("Integrated" in Settings → General, or --matter): npx matter-server on this computer.
let matterProc = null;
const INTEGRATED_WS = "ws://localhost:5580/ws";
function startMatter() {
  if (matterProc) return;
  const iface = arg("iface", process.env.IFACE || defaultIface());
  const storage = path.resolve(DIR, arg("storage", process.env.MATTER_STORAGE || "data"));
  log(`starting matter-server (interface ${iface || "chosen by matter-server"}, storage ${storage}) …`);
  const p = matterProc = spawn("npx", ["--yes", "matter-server", "--storage-path", storage, ...(iface ? ["--primary-interface", iface] : []), "--listen-address", "127.0.0.1"],
    { cwd: DIR, stdio: ["ignore", "pipe", "pipe"], env: process.env });
  const pipe = s => s.on("data", d => String(d).split("\n").filter(Boolean).forEach(l => console.log("  [matter] " + l)));
  pipe(p.stdout); pipe(p.stderr);
  p.on("exit", c => { log("matter-server exited with code", c); if (matterProc === p) matterProc = null; });
}
// Stops it and waits until it has let go of its port and storage.
function stopMatter() {
  const p = matterProc;
  if (!p) return Promise.resolve();
  matterProc = null;
  return new Promise(resolve => {
    p.once("exit", resolve); p.kill("SIGINT");
    setTimeout(() => { if (p.exitCode === null) p.kill("SIGKILL"); }, 8000);
  });
}
/* ---------- optional: demo mode (simulated Matter server) ---------- */
let demoProc = null, demoDb = null;
if (DEMO) {
  if (flag("matter") || argv.includes("--matter-ws")) { console.error("--demo can't be combined with --matter or --matter-ws"); process.exit(1); }
  demoProc = spawn(process.execPath, [path.join(DIR, "demo", "matter-demo.mjs")], { env: { ...process.env, PORT: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  MATTER_WS = await new Promise((resolve, reject) => {
    let out = "";
    demoProc.stdout.on("data", d => { out += d; const m = out.match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
    demoProc.on("exit", c => reject(new Error("demo server exited with code " + c)));
  });
  if (!argv.includes("--db")) demoDb = path.join(os.tmpdir(), `threadwatch-demo-${process.pid}.sqlite`);
  log("demo mode: simulated devices on", MATTER_WS);
  process.on("exit", () => demoProc?.kill());
}
const shutdown = () => {
  try { autos.close(); } catch {}
  if (matterProc) matterProc.kill("SIGINT");
  if (demoProc) demoProc.kill();
  if (demoDb) for (const f of [demoDb, demoDb + "-wal", demoDb + "-shm"]) try { fs.rmSync(f); } catch {}
  setTimeout(() => process.exit(0), 300);
};
process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);

/* ---------- database + migrations ---------- */
// Every schema change is a new entry at the END of this list. Never edit or reorder old entries:
// each database remembers how many steps it has run (PRAGMA user_version) and only runs the new ones.
// Before migrating an existing database, a copy is saved as viewer-data.backup-v<N>.sqlite.
const MIGRATIONS = [
  // 1 — initial schema (CREATE … IF NOT EXISTS so databases from before versioning are adopted as-is)
  db => db.exec(`
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS samples (series TEXT NOT NULL, ts INTEGER NOT NULL, v REAL NOT NULL);
    CREATE INDEX IF NOT EXISTS samples_series_ts ON samples(series, ts);
    CREATE TABLE IF NOT EXISTS events (ts INTEGER NOT NULL, node TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT);
    CREATE INDEX IF NOT EXISTS events_node_ts ON events(node, ts);
  `),
  // 2 — battery changes: what each old battery achieved, kept after its raw history is deleted
  db => db.exec(`
    CREATE TABLE IF NOT EXISTS battery_changes (
      series TEXT NOT NULL, ts INTEGER NOT NULL,   -- when the new battery went in
      per_day REAL,                                -- old battery's average drain (% per day), NULL if unknown
      life_days REAL,                              -- old battery's full lifetime, if its start was seen
      from_pct REAL, to_pct REAL                   -- old battery's level at start of history / at the change
    );
    CREATE INDEX IF NOT EXISTS battery_changes_series_ts ON battery_changes(series, ts);
  `),
  // 3 — automations (Automations tab) and the log of their runs (the last 30 per automation)
  db => db.exec(`
    CREATE TABLE IF NOT EXISTS automations (id TEXT PRIMARY KEY, pos INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS automation_runs (ts INTEGER NOT NULL, id TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT);
    CREATE INDEX IF NOT EXISTS automation_runs_id_ts ON automation_runs(id, ts);
  `),
  // 4 — example for the future:  db => db.exec(`ALTER TABLE events ADD COLUMN source TEXT`),
];
// Same idea for the settings JSON (rooms, groups, names …): bump config.schema with a step per change.
const CONFIG_MIGRATIONS = [
  // 1 — initial format; just stamps the version
  cfg => cfg,
];

const DB_FILE = path.resolve(DEMO ? (demoDb || arg("db")) : arg("db", process.env.VIEWER_DB || path.join(DIR, "viewer-data.sqlite")));
if (DEMO && !fs.existsSync(DB_FILE)) execFileSync(process.execPath, [path.join(DIR, "demo", "seed.mjs"), DB_FILE]);
const existed = fs.existsSync(DB_FILE);
const db = new DatabaseSync(DB_FILE);
db.exec("PRAGMA journal_mode = WAL");
{
  const current = db.prepare("PRAGMA user_version").get().user_version;
  if (current > MIGRATIONS.length) {
    console.error(`viewer-data.sqlite is from a newer version of this script (schema ${current}, this script knows ${MIGRATIONS.length}). Please update matter-viewer-server.mjs.`);
    process.exit(1);
  }
  if (current < MIGRATIONS.length) {
    if (existed && current > 0) {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      const backup = DB_FILE.replace(/\.sqlite$/, "") + `.backup-v${current}.sqlite`;
      fs.copyFileSync(DB_FILE, backup);
      log(`backed up database to ${path.basename(backup)}`);
    }
    for (let v = current; v < MIGRATIONS.length; v++) {
      db.exec("BEGIN");
      try { MIGRATIONS[v](db); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec("COMMIT"); }
      catch (e) { db.exec("ROLLBACK"); console.error(`database migration ${v + 1} failed:`, e); process.exit(1); }
      log(`database schema → v${v + 1}`);
    }
  }
}
const getKV = db.prepare("SELECT v FROM kv WHERE k = ?");
const setKV = db.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v");
const insSample = db.prepare("INSERT INTO samples (series, ts, v) VALUES (?, ?, ?)");
const insEvent = db.prepare("INSERT INTO events (ts, node, kind, detail) VALUES (?, ?, ?, ?)");

let config = {};
try { config = JSON.parse(getKV.get("config")?.v || "{}"); } catch { config = {}; }
function migrateConfig(cfg) {
  if (!cfg || !Object.keys(cfg).length) return cfg;          // nothing saved yet
  let v = Number(cfg.schema) || 0;
  for (; v < CONFIG_MIGRATIONS.length; v++) cfg = CONFIG_MIGRATIONS[v](cfg) || cfg;
  cfg.schema = CONFIG_MIGRATIONS.length;
  return cfg;
}
{
  const before = JSON.stringify(config);
  config = migrateConfig(config);
  if (JSON.stringify(config) !== before) setKV.run("config", JSON.stringify(config));
}
const tracked = () => Object.keys(config.tracked || {});

/* ---------- bigint-safe JSON (Matter uses 64-bit numbers) ---------- */
const BIG = "big:";
function parseJSON(text) {
  let out = "", last = 0, inStr = false; const n = text.length;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (inStr) { if (c === 92) i++; else if (c === 34) inStr = false; continue; }
    if (c === 34) { inStr = true; continue; }
    if ((c >= 48 && c <= 57) || c === 45) {
      let k = c === 45 ? i + 1 : i; const ds = k;
      while (k < n && text.charCodeAt(k) >= 48 && text.charCodeAt(k) <= 57) k++;
      const intLen = k - ds; let isFloat = false;
      if (text[k] === ".") { isFloat = true; k++; while (k < n && text.charCodeAt(k) >= 48 && text.charCodeAt(k) <= 57) k++; }
      if (text[k] === "e" || text[k] === "E") { isFloat = true; k++; if (text[k] === "+" || text[k] === "-") k++; while (k < n && text.charCodeAt(k) >= 48 && text.charCodeAt(k) <= 57) k++; }
      if (!isFloat && intLen >= 16) {
        const s = text.slice(i, k), b = BigInt(s);
        if (b > BigInt(Number.MAX_SAFE_INTEGER) || b < BigInt(Number.MIN_SAFE_INTEGER)) { out += text.slice(last, i) + '"' + BIG + s + '"'; last = k; }
      }
      i = k - 1;
    }
  }
  out += text.slice(last);
  return JSON.parse(out, (k, v) => (typeof v === "string" && v.startsWith(BIG)) ? BigInt(v.slice(BIG.length)) : v);
}

/* ---------- recording ---------- */
const nodes = new Map();          // nodeKey -> node object
// Only changes are stored. The last stored value per series is loaded at start, so a restart
// doesn't write a duplicate either; the viewer holds each value until the next change.
const lastRec = new Map();        // series -> last stored value
function loadLastRec() {
  lastRec.clear();
  for (const r of db.prepare(`SELECT s.series AS series, s.v AS v FROM samples s
      JOIN (SELECT series, max(ts) AS mt FROM samples GROUP BY series) m ON s.series = m.series AND s.ts = m.mt`).all()) lastRec.set(r.series, r.v);
}
loadLastRec();
function numeric(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v && typeof v === "object" && !Array.isArray(v)) {            // e.g. EnergyMeasurementStruct -> energy (field 0)
    const e = v["0"] ?? v.energy;
    if (typeof e === "number" || typeof e === "bigint") return Number(e);
  }
  return null;
}
function record(series, raw) {
  const v = numeric(raw); if (v === null) return;
  if (lastRec.get(series) === v) return;
  insSample.run(series, Date.now(), v);
  lastRec.set(series, v);
}
function currentValue(series) {           // series = "node/ep/cluster/attr"
  const [node, ...p] = series.split("/");
  return nodes.get(node)?.attributes?.[p.join("/")];
}
const isBattery = s => /^\d+\/\d+\/47\/12$/.test(s);      // Power Source · BatPercentRemaining (half-percent units)
function recordAllTracked() {
  for (const s of tracked()) { const v = currentValue(s); if (v !== undefined) record(s, v); }
  for (const [k, n] of nodes) for (const [p, v] of Object.entries(n.attributes || {})) if (isBattery(`${k}/${p}`) && v != null) record(`${k}/${p}`, v);
}
/* ---------- automations (automations.mjs) ---------- */
const autos = createAutomations({
  db, nodes, call, log,
  timeoutS: k => Number(config.nodeTimeout?.[k]) || Number(config.cmdTimeout) || 5,   // like the page's actions
  groups: () => Array.isArray(config.groups) ? config.groups : [],
  nodeLabel: k => config.aliases?.[k] || (n => { const l = n?.attributes?.["0/40/5"]; return l && String(l).trim() ? String(l).trim() : n?.attributes?.["0/40/3"]; })(nodes.get(k)),
});
autos.load();
// housekeeping
// Rolling window: anything older than keepDays is deleted (battery % excluded — runtime estimates use all of it).
const prune = () => {
  const cut = Date.now() - keepDays() * 864e5;
  const a = db.prepare("DELETE FROM samples WHERE ts < ? AND series NOT LIKE '%/47/12'").run(cut).changes;
  const b = db.prepare("DELETE FROM events WHERE ts < ?").run(cut).changes;
  db.prepare("DELETE FROM automation_runs WHERE ts < ?").run(cut);
  if (a || b) log(`pruned ${a} samples and ${b} log entries older than ${keepDays()} days`);
};
prune(); setInterval(prune, 6 * 3600 * 1000);

/* ---------- connection to the Matter server ---------- */
let ws = null, wsOk = false, msgId = 0, retry = 1000, reconnectTimer = null;
// Commands sent by automations: message_id "a-<n>" → its promise, settled by the answer (or a timeout)
const calls = new Map();
function call(command, args, ms = 10000) {
  return new Promise((resolve, reject) => {
    if (!ws || !wsOk || ws.readyState !== 1) return reject(new Error("not connected to the Matter server"));
    const id = "a-" + (++msgId);
    const t = setTimeout(() => { calls.delete(id); reject(new Error("timeout")); }, ms);
    calls.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject: e => { clearTimeout(t); reject(e); } });
    ws.send(JSON.stringify({ message_id: id, command, args }, (k, v) => typeof v === "bigint" ? v.toString() : v));
  });
}
const failCalls = why => { for (const [id, c] of calls) { calls.delete(id); c.reject(new Error(why)); } };
// Events of a socket that was replaced (after a switch) are ignored, so a late close can't disturb the new one.
function connectMatter() {
  const sock = ws = new WebSocket(MATTER_WS);
  ws.onopen = () => {
    if (ws !== sock) return;
    wsOk = true; retry = 1000; log("connected to", MATTER_WS);
    ws.send(JSON.stringify({ message_id: "start-" + (++msgId), command: "start_listening", args: {} }));
  };
  ws.onmessage = ev => {
    if (ws !== sock) return;
    let m; try { m = parseJSON(String(ev.data)); } catch { return; }
    if (typeof m.message_id === "string" && calls.has(m.message_id)) {
      const c = calls.get(m.message_id); calls.delete(m.message_id);
      if ("error_code" in m) c.reject(new Error(m.details || m.reason || "error " + m.error_code)); else c.resolve(m.result);
      return;
    }
    if (typeof m.message_id === "string" && m.message_id.startsWith("start-") && Array.isArray(m.result)) {
      for (const n of m.result) {
        const k = String(n.node_id);
        nodes.set(k, n);
        // Compare with the last logged state, so outages that started while the helper was stopped are caught.
        // A freshly started Matter server lists every node as unavailable until it has reconnected, so
        // "offline" is only logged if the node is still unavailable after the grace period (see below).
        if (n.available) availability(k, true);
      }
      log(`${nodes.size} nodes, recording ${tracked().length} values`);
      webuiScan();
      scheduleOfflineCheck();
      recordAllTracked();
      autos.prime();
      return;
    }
    if (!m.event) return;
    const d = m.data;
    if (m.event === "attribute_updated") {
      const [id, p, val] = d; const k = String(id); const n = nodes.get(k);
      if (n) n.attributes[p] = val;
      const s = `${k}/${p}`;
      if ((config.tracked && config.tracked[s]) || isBattery(s)) record(s, val);
      if (n) autos.onNodeChange(k);
    } else if (m.event === "node_added" || m.event === "node_updated") {
      const k = String(d.node_id), old = nodes.get(k);
      if (old && old.available !== d.available) availability(k, d.available);
      if (!old) insEvent.run(Date.now(), k, "added", null);
      nodes.set(k, d);
      autos.onNodeChange(k);
      if (!old || old.available !== d.available) webuiScan();
    } else if (m.event === "node_event") {
      autos.onEvent(d);
    } else if (m.event === "node_removed") {
      insEvent.run(Date.now(), String(d), "removed", null); nodes.delete(String(d));
    }
  };
  ws.onclose = () => {
    if (ws !== sock) return;
    if (wsOk) log("lost connection to the Matter server, retrying …");
    wsOk = false; failCalls("lost the connection to the Matter server");
    clearTimeout(reconnectTimer); reconnectTimer = setTimeout(connectMatter, retry); retry = Math.min(retry * 2, 15000);
  };
  ws.onerror = () => {};
}
const lastAvail = { get: k => db.prepare("SELECT kind FROM events WHERE node = ? AND kind IN ('online','offline') ORDER BY ts DESC LIMIT 1").get(k) };
// Logs a change of availability; does nothing if the last logged state is already the same
// (a node that was never logged counts as online). ts lets the grace check date an outage back.
function availability(k, available, ts = Date.now()) {
  const kind = available ? "online" : "offline";
  if ((lastAvail.get(k)?.kind ?? "online") === kind) return;
  insEvent.run(ts, k, kind, null);
  const n = nodes.get(k);
  log(`node ${k} (${n?.attributes?.["0/40/3"] ?? "?"}) is now ${available ? "online" : "OFFLINE"}`);
}
// After (re)connecting, nodes that are still unavailable once the grace period is over are logged as
// offline from the moment of connecting. Nodes that come back in time leave no trace in the log.
let offlineCheck = null;
function scheduleOfflineCheck() {
  const since = Date.now();
  clearTimeout(offlineCheck);
  offlineCheck = setTimeout(() => {
    if (!wsOk) return;                             // disconnected meanwhile; the next connect schedules a new check
    for (const [k, n] of nodes) if (n.available === false) availability(k, false, since);
  }, OFFLINE_GRACE_MS);
}
// Where the Matter server is: the choice saved in Settings → General, else the start options.
//   integrated  Threadwatch's own matter-server (see startMatter)
//   ha          Home Assistant's Matter server: ws://<host>:5580/ws (the port can be given with the host)
//   manual      any WebSocket address
const HA_PORT = 5580;
const haUrl = host => `ws://${host}${/^\[.*\]:\d+$|^[^:[]+:\d+$/.test(host) ? "" : ":" + HA_PORT}/ws`;
const sourceUrl = s => s.mode === "integrated" ? INTEGRATED_WS : s.mode === "ha" ? haUrl(s.haHost) : s.url;
const START_SOURCE = flag("matter") ? { mode: "integrated" } : { mode: "manual", url: MATTER_WS };
let source = DEMO ? { mode: "demo" } : (() => { try { return JSON.parse(getKV.get("matter-source")?.v || "null"); } catch { return null; } })() || START_SOURCE;
if (!DEMO) { MATTER_WS = sourceUrl(source); if (source.mode === "integrated") startMatter(); }
setTimeout(connectMatter, matterProc ? 4000 : 0);

// Checks that a Matter server answers at url: it sends its server info right after connecting.
function probeMatter(url, ms = 6000) {
  return new Promise(resolve => {
    let sock, done = false;
    const end = err => { if (done) return; done = true; clearTimeout(timer); try { sock.close(); } catch {} resolve(err); };
    const timer = setTimeout(() => end("no answer"), ms);
    try { sock = new WebSocket(url); } catch (e) { return end(String(e.message || e)); }
    sock.onmessage = ev => { let m; try { m = parseJSON(String(ev.data)); } catch {} end(m && ("schema_version" in m || "fabric_id" in m) ? null : "not a Matter server"); };
    sock.onerror = () => end("can't connect");
    sock.onclose = () => end("closed the connection");
  });
}
// Switches to another Matter server: drops the old connection, the page's proxied sockets and the node list.
const proxied = new Set();
async function applySource(next) {
  source = next;
  setKV.run("matter-source", JSON.stringify(next));
  if (next.mode === "integrated") startMatter(); else await stopMatter();
  const url = sourceUrl(next);
  log("Matter server:", next.mode, url);
  if (url === MATTER_WS && wsOk) return;
  MATTER_WS = url; nodes.clear(); webuiCache.clear(); saveWebui();   // another server numbers its devices itself
  for (const s of proxied) s.destroy();
  retry = matterProc ? 4000 : 500;
  const old = ws; ws = null; wsOk = false; failCalls("switched to another Matter server");
  try { old?.close(); } catch {}
  clearTimeout(reconnectTimer); reconnectTimer = setTimeout(connectMatter, retry);
}

/* ---------- device web interfaces (link in the device panel) ---------- */
// Many Wi-Fi and some Thread devices (e.g. Shelly) have a web interface on port 80. The addresses come from the
// device's General Diagnostics (0/51/0); the first one that answers over HTTP becomes the link. Link-local, Thread
// mesh-local and RLOC/ALOC addresses are skipped: a browser on the network can't reach them.
// The demo's simulated devices answer on the simulated Matter server's port.
const WEBUI_PORT = DEMO ? Number(new URL(MATTER_WS).port) : 80;
// What was found is kept in kv "webui" (nodeKey -> {key, url, ts}), so the cards show it right after a restart.
// The background scan trusts a result for 6 h (nothing found: 1 h); opening a device's panel checks again after 5 min.
const webuiCache = new Map((() => { try { return Object.entries(JSON.parse(getKV.get("webui")?.v || "{}")); } catch { return []; } })());
const saveWebui = () => setKV.run("webui", JSON.stringify(Object.fromEntries(webuiCache)));
const fld = (o, id, ...names) => o == null ? undefined : o[id] ?? names.map(n => o[n]).find(v => v !== undefined);
const b64 = v => { try { return typeof v === "string" ? Buffer.from(v, "base64") : null; } catch { return null; } };
function webuiCandidates(n) {
  const a = n?.attributes || {}, ifs = Array.isArray(a["0/51/0"]) ? a["0/51/0"] : [];
  const ml = b64(a["0/53/5"]), mlHex = ml && ml.length >= 8 ? ml.subarray(0, 8).toString("hex") : null;
  const v4 = [], v6 = [];
  for (const i of ifs) {
    if (fld(i, "1", "isOperational") === false) continue;
    for (const s of fld(i, "5", "iPv4Addresses", "IPv4Addresses") || []) {
      const b = b64(s); if (b?.length === 4 && (DEMO || b[0] !== 127) && b[0] !== 0 && !(b[0] === 169 && b[1] === 254)) v4.push([...b].join("."));
    }
    for (const s of fld(i, "6", "iPv6Addresses", "IPv6Addresses") || []) {
      const b = b64(s); if (b?.length !== 16) continue;
      const h = b.toString("hex");
      if ((b[0] === 0xfe && (b[1] & 0xc0) === 0x80) || h === "0".repeat(31) + "1") continue;      // link-local, loopback
      if (mlHex && h.startsWith(mlHex)) continue;                                                  // Thread mesh-local
      if (h.slice(16, 28) === "000000fffe00") continue;                                           // RLOC/ALOC
      v6.push(`[${h.match(/.{4}/g).map(x => x.replace(/^0+(?=.)/, "")).join(":").replace(/(^|:)0(:0)+(:|$)/, "::")}]`);
    }
  }
  return [...new Set([...v4, ...v6])].slice(0, 6);
}
async function probeWebui(host) {
  const url = `http://${host}${WEBUI_PORT === 80 ? "" : ":" + WEBUI_PORT}/`;
  try {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2500) });
    r.body?.cancel().catch(() => {});
    return r.status < 500 ? url : null;
  } catch { return null; }
}
async function webuiOf(k, maxAge) {
  const n = nodes.get(k); if (!n) return null;
  const hosts = webuiCandidates(n), key = hosts.join(" "), c = webuiCache.get(k);
  if (c && c.key === key && Date.now() - c.ts < (maxAge ?? (c.url ? 6 * 3600e3 : 3600e3))) return c.url;
  // all at once, but the first answer in candidate order wins (IPv4 first) without waiting for later ones
  const probes = hosts.map(probeWebui);
  let url = null; for (const p of probes) if ((url = await p)) break;
  webuiCache.set(k, { key, url, ts: Date.now() });
  saveWebui();
  return url;
}
// For the cards: every device is checked a few seconds after (re)connecting and then hourly, four at a time;
// a device whose addresses changed is checked again (webuiOf compares them). GET /api/webui returns what's known.
let webuiTimer = null;
function webuiScan(delay = 5000) {
  clearTimeout(webuiTimer);
  webuiTimer = setTimeout(async () => {
    const ks = [...nodes.keys()].filter(k => nodes.get(k)?.available !== false);
    for (let i = 0; i < ks.length; i += 4) await Promise.all(ks.slice(i, i + 4).map(webuiOf));
    webuiScan(3600e3);
  }, delay);
}
const webuiKnown = () => Object.fromEntries([...webuiCache].filter(([k, c]) => c.url && nodes.has(k)).map(([k, c]) => [k, c.url]));

/* ---------- export, import, delete (Settings → Data) ---------- */
// Everything tied to the device numbers of a Matter server, so it can be kept apart when switching servers.
// Not included: the Matter server choice and the --lan password.
const DEVICE_KEYS = ["vis", "aliases", "nodeRoom", "tracked", "groups", "order", "cardHide", "nodeTimeout", "nodeIcon", "nodeType"];
const EXPORT_FORMAT = "threadwatch-data";
function exportData() {
  return {
    format: EXPORT_FORMAT, version: 1, app: VERSION, exportedAt: Date.now(), matterServer: DEMO ? "demo" : MATTER_WS, config,
    samples: db.prepare("SELECT series, ts, v FROM samples ORDER BY series, ts").all().map(r => [r.series, r.ts, r.v]),
    events: db.prepare("SELECT ts, node, kind, detail FROM events ORDER BY ts").all().map(r => [r.ts, r.node, r.kind, r.detail]),
    batteryChanges: db.prepare("SELECT series, ts, per_day, life_days, from_pct, to_pct FROM battery_changes ORDER BY series, ts").all()
      .map(r => [r.series, r.ts, r.per_day, r.life_days, r.from_pct, r.to_pct]),
    automations: autos.exportAll(),
  };
}
// Saved data: settings made for devices, recorded values, offline log or battery records.
function hasDeviceData() {
  if (db.prepare("SELECT EXISTS(SELECT 1 FROM samples) OR EXISTS(SELECT 1 FROM events) OR EXISTS(SELECT 1 FROM battery_changes) OR EXISTS(SELECT 1 FROM automations) AS x").get().x) return true;
  return DEVICE_KEYS.some(k => config[k] && typeof config[k] === "object" && Object.keys(config[k]).length > 0);
}
// First start: no Matter server chosen in Settings yet, no devices in the server in use and no data.
// The page then opens Settings → General; closing Settings ends the first run (POST /api/matter/confirm).
const firstRun = () => !DEMO && !getKV.get("matter-source") && nodes.size === 0 && !hasDeviceData();
function inTransaction(fn) {
  db.exec("BEGIN");
  try { fn(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
}
// Deletes the device data (automations too: they name devices by number); rooms (the list), general settings
// and color presets for all lights stay.
function deleteDeviceData() {
  inTransaction(() => {
    db.exec("DELETE FROM samples; DELETE FROM events; DELETE FROM battery_changes;"); webuiCache.clear(); saveWebui();
    autos.replaceAll([]);
    const next = { ...config };
    for (const k of DEVICE_KEYS) delete next[k];
    if (Array.isArray(next.colorPresets)) next.colorPresets = next.colorPresets.filter(p => p && p.all);
    config = next; setKV.run("config", JSON.stringify(config));
  });
  loadLastRec();
  autos.load();
  if (wsOk) recordAllTracked();
}
// Replaces settings and data with an export's. Throws with a readable message if the file doesn't fit.
function importData(d) {
  if (!d || d.format !== EXPORT_FORMAT) throw new Error("This is not a Threadwatch data export.");
  if (!(d.version >= 1) || d.version > 1) throw new Error("This export is from a newer Threadwatch. Update first.");
  const rows = (a, n) => Array.isArray(a) ? a.filter(r => Array.isArray(r) && r.length >= n) : [];
  const samples = rows(d.samples, 3), events = rows(d.events, 3), changes = rows(d.batteryChanges, 2);
  const num = v => typeof v === "number" && Number.isFinite(v) ? v : null;
  inTransaction(() => {
    db.exec("DELETE FROM samples; DELETE FROM events; DELETE FROM battery_changes;"); webuiCache.clear(); saveWebui();
    for (const [s, ts, v] of samples) if (typeof s === "string" && num(ts) !== null && num(v) !== null) insSample.run(s, ts, v);
    for (const [ts, node, kind, detail] of events) if (num(ts) !== null && typeof node === "string" && typeof kind === "string") insEvent.run(ts, node, kind, typeof detail === "string" ? detail : null);
    const insChange = db.prepare("INSERT INTO battery_changes (series, ts, per_day, life_days, from_pct, to_pct) VALUES (?, ?, ?, ?, ?, ?)");
    for (const [s, ts, a, b, c, e] of changes) if (typeof s === "string" && num(ts) !== null) insChange.run(s, ts, num(a), num(b), num(c), num(e));
    if (d.config && typeof d.config === "object" && !Array.isArray(d.config)) { config = migrateConfig({ ...d.config }); setKV.run("config", JSON.stringify(config)); }
    if (Array.isArray(d.automations)) autos.replaceAll(d.automations);    // exports from before automations keep the current ones
  });
  loadLastRec();
  autos.load();
  if (wsOk) recordAllTracked();
  return { samples: samples.length, events: events.length, batteryChanges: changes.length, automations: Array.isArray(d.automations) ? d.automations.length : null };
}

/* ---------- battery runtime estimate ---------- */
// A battery change (or recharge) is a jump up of ≥ 10 %. Once it has held for 24 h, the old battery's
// average drain rate (and its lifetime, if we saw it start) is saved in battery_changes and its raw
// history is deleted. The new battery is estimated from that saved rate until it has a reliable rate
// of its own (≥ 7 days and a ≥ 2 % drop).
const JUMP = 20;                                   // 10 % in half-percent units
const GOOD_OWN_DAYS = 7, MIN_DROP = 2;
function fitRate(seg) {                            // seg: [[ts, pct], …] → % lost per day (least squares)
  const t0 = seg[0][0];
  const xs = seg.map(p => (p[0] - t0) / 864e5), ys = seg.map(p => p[1]);
  const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  let num = 0, den = 0; for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  return den ? -num / den : 0;
}
const lastChangeQ = () => db.prepare("SELECT * FROM battery_changes WHERE series = ? ORDER BY ts DESC LIMIT 1");
function processBatteryChanges() {
  const now = Date.now();
  const series = db.prepare("SELECT DISTINCT series FROM samples WHERE series LIKE '%/47/12'").all().map(r => r.series);
  for (const s of series) {
    const rows = db.prepare("SELECT ts, v FROM samples WHERE series = ? ORDER BY ts").all(s);
    // the most recent confirmed jump: held for 24 h (no reading fell back below old level + 10 %)
    let idx = -1;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].v - rows[i - 1].v < JUMP || now - rows[i].ts < 864e5) continue;
      const held = rows.slice(i).filter(r => r.ts - rows[i].ts < 864e5).every(r => r.v - rows[i - 1].v >= JUMP);
      if (held) idx = i;
    }
    if (idx < 1) continue;
    const old = rows.slice(0, idx).map(r => [r.ts, r.v / 2]);
    old.push([rows[idx].ts, old[old.length - 1][1]]);            // old level held until the change
    const spanDays = (old[old.length - 1][0] - old[0][0]) / 864e5, drop = old[0][1] - old[old.length - 1][1];
    const rate = spanDays >= 3 && drop >= MIN_DROP ? fitRate(old) : null;
    const prev = lastChangeQ().get(s);                           // did we see this old battery go in?
    const lifeDays = prev ? (rows[idx].ts - prev.ts) / 864e5 : null;
    db.exec("BEGIN");
    try {
      db.prepare("INSERT INTO battery_changes (series, ts, per_day, life_days, from_pct, to_pct) VALUES (?, ?, ?, ?, ?, ?)")
        .run(s, rows[idx].ts, rate && rate > 0 ? rate : null, lifeDays, old[0][1], old[old.length - 1][1]);
      db.prepare("DELETE FROM samples WHERE series = ? AND ts < ?").run(s, rows[idx].ts);
      db.exec("COMMIT");
      log(`battery change detected for ${s} (${new Date(rows[idx].ts).toLocaleString()}): old battery ${rate ? rate.toFixed(2) + " %/day" : "rate unknown"}${lifeDays ? ", lasted " + Math.round(lifeDays) + " days" : ""}`);
    } catch (e) { db.exec("ROLLBACK"); console.error("battery change bookkeeping failed:", e); }
  }
}
processBatteryChanges(); setInterval(processBatteryChanges, 3600 * 1000);

function batteryEstimate(s, rows) {
  if (!rows.length) return { status: "none" };
  let start = 0;                                                 // an unconfirmed (< 24 h) change may still be in the rows
  for (let i = 1; i < rows.length; i++) if (rows[i].v - rows[i - 1].v >= JUMP) start = i;
  const prev = lastChangeQ().get(s);
  const seg = rows.slice(start).map(r => [r.ts, r.v / 2]);
  const now = Date.now(), pct = seg[seg.length - 1][1];
  seg.push([now, pct]);
  const since = seg[0][0], spanDays = (now - since) / 864e5, drop = seg[0][1] - pct;
  const changedAt = start > 0 ? rows[start].ts : prev && prev.ts <= since + 60e3 ? prev.ts : null;
  const base = { pct, since, spanDays: Math.round(spanDays * 10) / 10, drop, changedAt,
                 previous: prev && changedAt === prev.ts ? { perDay: prev.per_day, lifeDays: prev.life_days } : null };
  const own = spanDays >= 3 && drop >= MIN_DROP ? fitRate(seg) : null;
  const est = (perDay, source) => ({ status: "ok", source, ...base, perDay, remainingDays: pct / perDay, emptyAt: now + pct / perDay * 864e5 });
  if (own > 0.001 && spanDays >= GOOD_OWN_DAYS) return est(own, "own");                 // reliable own rate
  if (base.previous && base.previous.perDay > 0) return est(base.previous.perDay, "previous");
  if (own > 0.001) return est(own, "own");                                              // 3–7 days of own data
  if (spanDays >= GOOD_OWN_DAYS && drop < MIN_DROP) return { status: "steady", ...base };
  return { status: "collecting", ...base };
}

/* ---------- HTTP ---------- */
const json = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
function readBody(req, limit = 2e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
/* ---------- access ---------- */
// Requests from this computer need no password. With --lan the helper also listens on the home network; other
// devices log in once with the password and then carry a session cookie. Every request must be addressed
// to one of this computer's own names (blocks DNS-rebinding style access from websites), and state-changing
// requests and WebSockets must come from the dashboard's own page (Origin = Host).
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const isLocal = req => LOOPBACK.has(req.socket.remoteAddress);
// mDNS name (e.g. myhost.local). macOS keeps it separately from the host name; elsewhere it is <hostname>.local.
const MDNS_NAME = (() => { try { return execFileSync("scutil", ["--get", "LocalHostName"], { encoding: "utf8" }).trim() + ".local"; } catch { return os.hostname().split(".")[0] + ".local"; } })();
function ownHostNames() {                                  // checked per request: the Wi-Fi address can change
  const names = new Set(["localhost", "127.0.0.1", "[::1]"]);
  if (LAN) {
    names.add(MDNS_NAME.toLowerCase()); names.add(os.hostname().toLowerCase());   // e.g. myhost.lan, the name the router gives
    for (const list of Object.values(os.networkInterfaces())) for (const a of list || [])
      if (!a.internal) names.add(a.family === "IPv6" ? `[${a.address.toLowerCase()}]` : a.address);
  }
  return names;
}
const hostOf = v => (v || "").toLowerCase().replace(/:\d+$/, "");
const hostOk = req => ownHostNames().has(hostOf(req.headers.host));
const originOk = req => {
  const o = req.headers.origin; if (!o) return true;
  try { return new URL(o).host.toLowerCase() === (req.headers.host || "").toLowerCase(); } catch { return false; }
};
// password (scrypt hash) and logged-in devices (sha256 of their session tokens), kept in the kv table
const AUTH_KEY = "lan-auth";
let auth = null; try { auth = JSON.parse(getKV.get(AUTH_KEY)?.v || "null"); } catch {}
if (LAN && (!auth || flag("reset-password"))) {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const pw = [0, 1, 2].map(() => Array.from(crypto.randomBytes(4), b => abc[b % abc.length]).join("")).join("-");
  const salt = crypto.randomBytes(16).toString("hex");
  auth = { salt, hash: crypto.scryptSync(pw, salt, 32).toString("hex"), sessions: [] };
  setKV.run(AUTH_KEY, JSON.stringify(auth));
  log(`password for other devices on the network (shown only now): ${pw}`);
}
const sha = v => crypto.createHash("sha256").update(v).digest("hex");
const sessionOf = req => (req.headers.cookie || "").split(/;\s*/).map(c => c.split("=")).find(([k]) => k === "mv_session")?.[1] || "";
const authed = req => isLocal(req) || (LAN && !!auth && auth.sessions.includes(sha(sessionOf(req))));
const failed = new Map();                                  // ip -> times of failed logins (10 per 15 min allowed)
const LOGIN_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Threadwatch</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z' fill='white' stroke='%232f6fed' stroke-width='2' stroke-linejoin='round'/%3E%3Ccircle cx='12' cy='12' r='4' fill='%2316a05b'/%3E%3C/svg%3E">
<style>:root{--bg:#f5f6f8;--panel:#fff;--text:#15171c;--muted:#6b7280;--line:#e2e5ea;--accent:#2f6fed;--bad:#d64545;--ok:#16a05b}
@media (prefers-color-scheme:dark){:root{--bg:#0e1014;--panel:#171a20;--text:#e7e9ee;--muted:#8a92a2;--line:#2a2f39;--accent:#5b8cff}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text);font:15px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
form{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:22px;width:min(340px,calc(100vw - 32px));box-sizing:border-box}
h1{font-size:20px;margin:0 0 6px;display:flex;align-items:center;gap:8px;letter-spacing:-.01em} h1 b{color:var(--accent)} h1 svg{width:28px;height:28px} p{color:var(--muted);font-size:13px;margin:0 0 14px}
input,button{font:inherit;width:100%;box-sizing:border-box;border-radius:10px;padding:10px 12px}
input{border:1px solid var(--line);background:var(--bg);color:var(--text)} button{margin-top:10px;border:0;background:var(--accent);color:#fff;font-weight:600}
#err{color:var(--bad);font-size:13px;min-height:18px;margin-top:8px}</style></head><body>
<form id="f"><h1><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" style="color:var(--accent)"/><circle cx="12" cy="12" r="4" fill="var(--ok)"/></svg><span>Thread<b>watch</b></span></h1><p>Enter the password the companion server printed when it was started with --lan.</p>
<input type="text" name="username" value="matter-viewer" autocomplete="username" hidden>
<input id="pw" type="password" autocomplete="current-password" autofocus placeholder="Password"><button>Log in</button><div id="err"></div></form>
<script>f.onsubmit = async e => { e.preventDefault();
  const r = await fetch("api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw.value }) });
  if (r.ok) location.reload(); else err.textContent = (await r.json().catch(() => ({}))).error || "Login failed"; };</script></body></html>`;

const server = http.createServer(async (req, res) => {
  if (!hostOk(req)) { res.writeHead(403); return res.end("forbidden"); }
  if (req.method !== "GET" && !originOk(req)) { res.writeHead(403); return res.end("forbidden"); }

  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/login" && req.method === "POST" && LAN && auth) {
    const ip = req.socket.remoteAddress, now = Date.now();
    const recent = (failed.get(ip) || []).filter(t => now - t < 15 * 60e3); failed.set(ip, recent);
    if (recent.length >= 10) return json(res, 429, { error: "Too many attempts. Try again in 15 minutes." });
    let pw = ""; try { pw = String(JSON.parse(await readBody(req, 1e4)).password || ""); } catch {}
    if (!crypto.timingSafeEqual(crypto.scryptSync(pw, auth.salt, 32), Buffer.from(auth.hash, "hex"))) {
      recent.push(now); log(`failed login from ${ip}`); return json(res, 401, { error: "Wrong password" });
    }
    const token = crypto.randomBytes(32).toString("hex");
    auth.sessions = [...auth.sessions.slice(-19), sha(token)]; setKV.run(AUTH_KEY, JSON.stringify(auth));
    log(`new login from ${ip}`);
    res.writeHead(200, { "content-type": "application/json", "set-cookie": `mv_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
    return res.end('{"ok":true}');
  }
  if (!authed(req)) {
    if (req.method === "GET" && url.pathname === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); return res.end(LOGIN_HTML); }
    return json(res, 401, { error: "login required" });
  }
  try {
    if (req.method === "GET") {
      const file = pageFile(url.pathname);
      if (file) return sendFile(req, res, file);
    }
    if (url.pathname === "/api/status") {
      const count = db.prepare("SELECT count(*) AS c FROM samples").get().c;
      return json(res, 200, { ok: true, version: VERSION, update, firstRun: firstRun(), demo: DEMO, matter: wsOk, matterWs: MATTER_WS, nodes: nodes.size, tracked: tracked().length, samples: count, keepDays: keepDays(), oldest: db.prepare("SELECT min(ts) AS t FROM samples WHERE series NOT LIKE '%/47/12'").get().t });
    }
    if (url.pathname === "/api/config" && req.method === "GET") return json(res, 200, config);
    if (url.pathname === "/api/data/export" && req.method === "GET") {
      const name = `threadwatch-data-${new Date().toISOString().slice(0, 10)}.json`;
      res.writeHead(200, { "content-type": "application/json", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" });
      return res.end(JSON.stringify(exportData()));
    }
    if (url.pathname === "/api/data/import" && req.method === "POST") {
      let d; try { d = JSON.parse(await readBody(req, 512e6)); } catch { return json(res, 400, { error: "The file can't be read (not JSON)." }); }
      try { return json(res, 200, { ok: true, ...importData(d) }); } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (url.pathname === "/api/data/delete" && req.method === "POST") { deleteDeviceData(); return json(res, 200, { ok: true }); }
    if (url.pathname === "/api/matter" && req.method === "GET")
      return json(res, 200, { ...source, effective: DEMO ? null : MATTER_WS, connected: wsOk, haPort: HA_PORT, hasData: hasDeviceData() });
    // closing the first-run Settings keeps the Matter server as it is: setup done
    if (url.pathname === "/api/matter/confirm" && req.method === "POST") {
      if (!DEMO && !getKV.get("matter-source")) setKV.run("matter-source", JSON.stringify(source));
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/api/matter" && req.method === "PUT") {
      if (DEMO) return json(res, 409, { error: "The demo always uses its simulated devices." });
      let body; try { body = JSON.parse(await readBody(req, 4096)); } catch { return json(res, 400, { error: "bad request" }); }
      const mode = body && body.mode, next = { mode };
      if (mode === "manual") {
        next.url = String(body.url || "").trim();
        if (!/^ws:\/\/[^\s/?#]+(\/[^\s]*)?$/i.test(next.url)) return json(res, 400, { error: "Enter an address like ws://192.168.1.20:5580/ws" });
      } else if (mode === "ha") {
        next.haHost = String(body.haHost || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
        next.haHost = next.haHost.replace(/:8123$/, "");          // Home Assistant's web port: the Matter server is on 5580
        if (!/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i.test(next.haHost)) return json(res, 400, { error: "Enter the address of Home Assistant, e.g. homeassistant.local or 192.168.1.10" });
      } else if (mode !== "integrated") return json(res, 400, { error: "unknown mode" });
      if (mode !== "integrated") {
        const err = await probeMatter(sourceUrl(next));
        if (err) return json(res, 502, { error: `No Matter server at ${sourceUrl(next)} (${err}).`, url: sourceUrl(next) });
      }
      await applySource(next);
      return json(res, 200, { ok: true, url: MATTER_WS });
    }
    if (url.pathname === "/api/config" && req.method === "PUT") {
      const next = JSON.parse(await readBody(req));
      if (!next || typeof next !== "object" || Array.isArray(next)) return json(res, 400, { error: "bad config" });
      const before = new Set(tracked());
      next.schema = CONFIG_MIGRATIONS.length;
      const shorter = keepDays() > (Number(next.keepDays) || DEFAULT_KEEP_DAYS);
      const recheck = (config.updateCheck === false) !== (next.updateCheck === false);
      config = next; setKV.run("config", JSON.stringify(config));
      if (recheck) checkUpdate();
      if (shorter) prune();
      for (const s of tracked()) if (!before.has(s)) { lastRec.delete(s); const v = currentValue(s); if (v !== undefined) record(s, v); }
      return json(res, 200, { ok: true });
    }
    {
      const wm = /^\/api\/webui\/(\d{1,20})$/.exec(url.pathname);
      if (wm && req.method === "GET") return json(res, 200, { url: await webuiOf(wm[1], 300e3) });
      if (url.pathname === "/api/webui" && req.method === "GET") return json(res, 200, webuiKnown());
    }
    if (url.pathname === "/api/automations" && req.method === "GET") return json(res, 200, { automations: autos.list(), demo: DEMO });
    {
      const am = /^\/api\/automations\/([\w-]{1,40})(\/(run|stop|runs))?$/.exec(url.pathname);
      if (am) {
        const [, id, , sub] = am;
        if (!sub && req.method === "PUT") {
          let body; try { body = JSON.parse(await readBody(req, 2e5)); } catch { return json(res, 400, { error: "bad request" }); }
          try { return json(res, 200, autos.save({ ...body, id })); } catch (e) { return json(res, 400, { error: e.message }); }
        }
        if (!sub && req.method === "DELETE") { autos.remove(id); return json(res, 200, { ok: true }); }
        if (sub === "run" && req.method === "POST") return autos.runNow(id, url.searchParams.get("conditions") === "1") ? json(res, 200, { ok: true }) : json(res, 404, { error: "unknown automation" });
        if (sub === "stop" && req.method === "POST") { autos.stopRun(id); return json(res, 200, { ok: true }); }
        if (sub === "runs" && req.method === "GET") return json(res, 200, autos.runs(id));
      }
    }
    if (url.pathname === "/api/history") {
      const series = (url.searchParams.get("series") || "").split(",").filter(Boolean).slice(0, 50);
      const to = Number(url.searchParams.get("to")) || Date.now();
      const from = Number(url.searchParams.get("from")) || to - 864e5;
      const points = Math.max(10, Math.min(2000, Number(url.searchParams.get("points")) || 300));
      const bucket = Math.max(1, Math.floor((to - from) / points));
      // One point per time slot: [first change in slot, value after the slot's last change, lowest, highest]
      const q = db.prepare(`SELECT b, min(ts) AS t, min(v) AS lo, max(v) AS hi, last_v FROM (
          SELECT CAST(ts / ? AS INTEGER) AS b, ts, v,
                 last_value(v) OVER (PARTITION BY CAST(ts / ? AS INTEGER) ORDER BY ts ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS last_v
          FROM samples WHERE series = ? AND ts BETWEEN ? AND ?) GROUP BY b ORDER BY b`);
      const before = db.prepare("SELECT ts, v FROM samples WHERE series = ? AND ts < ? ORDER BY ts DESC LIMIT 1");
      const evIn = db.prepare("SELECT ts, kind FROM events WHERE node = ? AND kind IN ('online','offline') AND ts BETWEEN ? AND ? ORDER BY ts");
      const evBefore = db.prepare("SELECT kind FROM events WHERE node = ? AND kind IN ('online','offline') AND ts < ? ORDER BY ts DESC LIMIT 1");
      const offlineCache = new Map();
      const offline = node => {                     // [[from, to], …] while the device was offline
        if (offlineCache.has(node)) return offlineCache.get(node);
        const out = []; let start = evBefore.get(node, from)?.kind === "offline" ? from : null;
        for (const e of evIn.all(node, from, to)) {
          if (e.kind === "offline" && start === null) start = e.ts;
          else if (e.kind === "online" && start !== null) { out.push([start, e.ts]); start = null; }
        }
        if (start !== null) out.push([start, to]);
        offlineCache.set(node, out); return out;
      };
      const out = {};
      for (const s of series) {
        const rows = q.all(bucket, bucket, s, from, to).map(r => [r.t, r.last_v, r.lo, r.hi]);
        const prev = before.get(s, from);           // value carried into the window, so lines start at the left edge
        out[s] = { prev: prev ? [prev.ts, prev.v] : null, points: rows, offline: offline(s.split("/")[0]) };
      }
      return json(res, 200, { from, to, bucket, series: out });
    }
    if (url.pathname === "/api/battery") {
      const all = db.prepare("SELECT DISTINCT series FROM samples WHERE series LIKE '%/47/12'").all().map(r => r.series);
      const rowsQ = db.prepare("SELECT ts, v FROM samples WHERE series = ? ORDER BY ts");
      const out = {};
      for (const s of all) out[s] = batteryEstimate(s, rowsQ.all(s));
      return json(res, 200, out);
    }
    if (url.pathname === "/api/avail") {
      // Per node: start of the current outage (since, null while online), drops in the last 7 days and
      // in the whole log (drops), and when the log for the node starts (first).
      const now = Date.now(), out = {};
      for (const r of db.prepare("SELECT ts, node, kind FROM events WHERE kind IN ('online', 'offline', 'added') ORDER BY ts").all()) {
        const o = out[r.node] ||= { first: r.ts, since: null, drops7: 0, drops: 0 };
        if (r.kind === "offline") { o.drops++; if (now - r.ts < 7 * 864e5) o.drops7++; o.since = r.ts; }
        else if (r.kind === "online") o.since = null;
      }
      return json(res, 200, out);
    }
    if (url.pathname === "/api/log") {
      const node = url.searchParams.get("node");
      const limit = Math.min(500, Number(url.searchParams.get("limit")) || 50);
      const rows = node
        ? db.prepare("SELECT ts, node, kind, detail FROM events WHERE node = ? ORDER BY ts DESC LIMIT ?").all(node, limit)
        : db.prepare("SELECT ts, node, kind, detail FROM events ORDER BY ts DESC LIMIT ?").all(limit);
      return json(res, 200, rows);
    }
    res.writeHead(404); res.end("not found");
  } catch (e) {
    json(res, 500, { error: String(e.message || e) });
  }
});
// The page's WebSocket goes through here to the Matter server, so that one can stay on this computer.
server.on("upgrade", (req, sock, head) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/ws" || !hostOk(req) || !originOk(req) || !authed(req)) { sock.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
  const target = new URL(MATTER_WS);
  proxied.add(sock); sock.on("close", () => proxied.delete(sock));
  const up = net.connect(Number(target.port) || 80, target.hostname === "localhost" ? "127.0.0.1" : target.hostname, () => {
    const headers = Object.entries(req.headers).filter(([k]) => !["host", "origin", "cookie"].includes(k)).map(([k, v]) => `${k}: ${v}`);
    up.write([`GET ${target.pathname}${target.search} HTTP/1.1`, `host: ${target.host}`, ...headers].join("\r\n") + "\r\n\r\n");
    if (head && head.length) up.write(head);
    up.pipe(sock); sock.pipe(up);
  });
  const close = () => { up.destroy(); sock.destroy(); };
  up.on("error", close); sock.on("error", close); up.on("close", close); sock.on("close", close);
});
// Update check: once a day asks GitHub for the latest release (Settings → Updates turns it off).
// Not in demo mode, unless UPDATE_URL points somewhere else (the tests use a local stand-in).
const UPDATE_URL = process.env.UPDATE_URL || (DEMO ? null : "https://api.github.com/repos/sp33dlink/Threadwatch/releases/latest");
let update = null;                                  // { version, url } while a newer release exists
const versionParts = v => String(v).replace(/^v/, "").split(/[-+]/)[0].split(".").map(n => parseInt(n, 10) || 0);
const isPre = v => /-/.test(String(v));
// a is newer than b; a pre-release (0.3.2-PRE-…) comes before its release (0.3.2)
function isNewer(a, b) {
  const x = versionParts(a), y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return isPre(b) && !isPre(a);
}
async function checkUpdate() {
  if (!UPDATE_URL || !VERSION || config.updateCheck === false) { update = null; return; }
  try {
    const r = await fetch(UPDATE_URL, { headers: { accept: "application/vnd.github+json", "user-agent": "threadwatch" }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return;
    const rel = await r.json(), url = String(rel.html_url || "").replace(/\/tag\/[^/]*$/, "");   // the releases list
    update = rel.tag_name && isNewer(rel.tag_name, VERSION) && /^https:\/\//.test(url) ? { version: String(rel.tag_name).replace(/^v/, ""), url } : null;
    if (update) log(`update available: ${update.version} → ${update.url}`);
  } catch {}
}
checkUpdate();
setInterval(checkUpdate, 24 * 3600 * 1000).unref();

server.listen(PORT, LAN ? "0.0.0.0" : "127.0.0.1", () => {
  log(`Threadwatch ${VERSION ? VERSION + " " : ""}ready → http://localhost:${PORT}`);
  if (LAN) log(`on your home network → http://${MDNS_NAME}:${PORT} (password required)`);
});
