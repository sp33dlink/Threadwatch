// Demo database: rooms, change-only history, offline periods and battery changes for the demo devices.
// Used by `matter-viewer-server.mjs --demo`, the tests and the screenshots: node demo/seed.mjs FILE
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[2]);
db.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS samples (series TEXT NOT NULL, ts INTEGER NOT NULL, v REAL NOT NULL);
CREATE TABLE IF NOT EXISTS events (ts INTEGER NOT NULL, node TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT);`);
const config = {
  rooms: [{ id: "r1", name: "Living room", icon: "sofa" }, { id: "r2", name: "Kitchen", icon: "kitchen" }, { id: "r3", name: "Bedroom", icon: "bed" }],
  nodeRoom: { "2": "r2", "4": "r1", "5": "r3", "7": "r1", "12": "r1", "13": "r2", "14": "r3" },
  groups: [{ id: "g1", name: "Ceiling light", room: "r1", members: ["9/1", "10/1", "11/1"] }], vis: {}, aliases: {}, groupBy: "room", cardHide: {},
  tracked: {
    "2/2/144/8": { label: "Coffee machine · Power" }, "4/1/1026/0": { label: "Eve Weather · Temperature" },
    "4/2/1029/0": { label: "Eve Weather · Humidity" }, "4/0/47/12": { label: "Eve Weather · Battery" }, "5/1/47/12": { label: "Bedroom blind · Battery" },
  },
};
db.prepare("INSERT OR REPLACE INTO kv (k,v) VALUES ('config', ?)").run(JSON.stringify(config));
const ins = db.prepare("INSERT INTO samples (series, ts, v) VALUES (?,?,?)");
const now = Date.now(), start = now - 8 * 864e5;
let rnd = 7; const R = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
// temperature: changes by 0.1–0.3 °C at irregular intervals, daily swing
let t = start, temp = 420;
while (t < now) {
  t += (8 + R() * 35) * 60e3;
  const h = new Date(t).getHours() + new Date(t).getMinutes() / 60;
  const target = 430 + 380 * Math.sin((h - 9) / 24 * 2 * Math.PI);
  const step = Math.round((10 + R() * 20) / 10) * 10;
  const next = temp + (target > temp ? step : -step);
  if (next !== temp) { temp = next; ins.run("4/1/1026/0", t, temp); }
}
ins.run("4/1/1026/0", now - 20 * 60e3, 431);
// humidity
t = start; let hum = 8100;
while (t < now) { t += (15 + R() * 50) * 60e3; const nx = Math.max(6000, Math.min(9500, hum + Math.round((R() - 0.48) * 6) * 100)); if (nx !== hum) { hum = nx; ins.run("4/2/1029/0", t, hum); } }
ins.run("4/2/1029/0", now - 30 * 60e3, 8700);
// battery: a step down about once a day
for (let d = 8, b = 32; d > 0; d--) ins.run("4/0/47/12", now - d * 864e5 + 3600e3 * 5, (b -= 1.4, Math.round(b)));
ins.run("4/0/47/12", now - 3 * 3600e3, 22);
ins.run("5/1/47/12", now - 6 * 864e5, 134); ins.run("5/1/47/12", now - 3 * 864e5, 130); ins.run("5/1/47/12", now - 26 * 3600e3, 128);
// front door sensor: old battery 100 % → 22 % over ~190 days, new battery 9 days ago (confirmed → summarized)
for (let d = 200; d >= 10; d -= 10) ins.run("3/1/47/12", now - d * 864e5, Math.round(200 - (200 - d) * 0.82));
ins.run("3/1/47/12", now - 9 * 864e5, 200); ins.run("3/1/47/12", now - 6 * 864e5, 196); ins.run("3/1/47/12", now - 3 * 864e5, 186);
// lock: we saw its previous battery go in 300 days ago; new battery 2 days ago → estimate from the old one
db.exec(`CREATE TABLE IF NOT EXISTS battery_changes (series TEXT NOT NULL, ts INTEGER NOT NULL, per_day REAL, life_days REAL, from_pct REAL, to_pct REAL)`);
db.prepare("INSERT INTO battery_changes VALUES (?,?,?,?,?,?)").run("6/1/47/12", now - 300 * 864e5, 0.31, 410, 100, 4);
for (let d = 300; d >= 3; d -= 15) ins.run("6/1/47/12", now - d * 864e5, Math.max(20, Math.round(200 - (300 - d) * 0.6)));
ins.run("6/1/47/12", now - 2 * 864e5, 200);
// old data (> 30 days) to test the retention setting
ins.run("4/1/1026/0", now - 45 * 864e5, 1200);
// coffee machine: standby ~2 W, brewing ~1.2 kW twice a day
for (let d = 8; d >= 0; d--) {
  for (const hh of [7.1, 13.3]) {
    const s0 = new Date(now - d * 864e5); s0.setHours(Math.floor(hh), Math.round((hh % 1) * 60), 0, 0);
    const ts = s0.getTime(); if (ts > now - 60e3 || ts < start) continue;
    ins.run("2/2/144/8", ts, 1210000 + Math.round(R() * 60000));
    ins.run("2/2/144/8", ts + 90e3, 1185000 + Math.round(R() * 60000));
    ins.run("2/2/144/8", ts + 4 * 60e3, 2100);
  }
}
ins.run("2/2/144/8", start, 2100);
// offline periods
const ev = db.prepare("INSERT INTO events (ts,node,kind) VALUES (?,?,?)");
const off = (node, a, b) => { ev.run(a, node, "offline"); if (b) ev.run(b, node, "online"); };
off("4", now - 21 * 3600e3, now - 17.7 * 3600e3);          // ~3 h 20 min yesterday-ish
off("4", now - 4.6 * 3600e3, now - 3.9 * 3600e3);           // 40 min this afternoon
off("4", now - 3.2 * 864e5, now - 3.1 * 864e5);
off("2", now - 2.4 * 864e5, now - 2.33 * 864e5);
off("5", now - 3 * 864e5, now - 3 * 864e5 + 40 * 60e3);
off("5", now - 5 * 3600e3, null);                            // still offline
// a device can't report while it is offline: drop samples inside offline periods (realistic data)
const nodesOff = db.prepare("SELECT node, ts, kind FROM events ORDER BY node, ts").all();
const spans = {}; let open = {};
for (const e of nodesOff) { if (e.kind === "offline") open[e.node] = e.ts; else if (open[e.node] != null) { (spans[e.node] ||= []).push([open[e.node], e.ts]); open[e.node] = null; } }
for (const [n, a] of Object.entries(open)) if (a != null) (spans[n] ||= []).push([a, now]);
for (const [n, list] of Object.entries(spans)) for (const [a, b] of list) db.prepare("DELETE FROM samples WHERE series LIKE ? AND ts > ? AND ts < ?").run(n + "/%", a, b);
console.log("seeded");
