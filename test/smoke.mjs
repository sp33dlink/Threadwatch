// End-to-end smoke test in demo mode (simulated Matter server): API, access rules and the page in headless Chrome.
//   node test/smoke.mjs            (needs Chrome or Chromium for the browser part; set CHROME=… if not found,
//                                   SKIP_BROWSER=1 to skip it)
import fs from "node:fs";
import net from "node:net";
import http from "node:http";
import { startStack, startDemoServer, lanAddress, shownDevicesExpr } from "./harness.mjs";
import { launch, findChrome } from "./cdp.mjs";

let failures = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  " + detail}`); if (!ok) failures++; };
const DEMO_DEVICES = 14;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// stand-in for GitHub's "latest release" answer, so the update check can be tested offline
const RELEASE = { tag_name: "v99.0.0", html_url: "https://github.com/sp33dlink/Threadwatch/releases/tag/v99.0.0" };
const releases = http.createServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(RELEASE)); });
await new Promise(r => releases.listen(0, "127.0.0.1", r));
const stack = await startStack({ lan: true, demoEnv: { UPDATE_URL: `http://127.0.0.1:${releases.address().port}/latest` } });
const base = stack.url;
try {
  /* ---------- API ---------- */
  let status;
  for (let i = 0; i < 50; i++) { status = await (await fetch(base + "/api/status")).json(); if (status.nodes === DEMO_DEVICES) break; await new Promise(r => setTimeout(r, 200)); }
  for (let i = 0; i < 25 && !status.update; i++) { await new Promise(r => setTimeout(r, 200)); status = await (await fetch(base + "/api/status")).json(); }
  check("status reports the newer release", status.update?.version === "99.0.0" && status.update.url === "https://github.com/sp33dlink/Threadwatch/releases", JSON.stringify(status.update));
  check("status reports the demo devices", status.ok && status.demo === true && status.nodes === DEMO_DEVICES, JSON.stringify(status));
  const config = await (await fetch(base + "/api/config")).json();
  check("config holds the seeded rooms", config.rooms?.length === 3, JSON.stringify(config.rooms));
  const now = Date.now();
  const hist = await (await fetch(`${base}/api/history?series=4/1/1026/0,5/1/47/12&from=${now - 7 * 864e5}&to=${now}&points=200`)).json();
  check("history returns change points", hist.series?.["4/1/1026/0"]?.points.length > 20, JSON.stringify(hist).slice(0, 200));
  check("history returns offline periods", hist.series?.["5/1/47/12"]?.offline.length > 0, JSON.stringify(hist.series?.["5/1/47/12"]?.offline));
  for (const p of ["/api/battery", "/api/avail", "/api/log?limit=5"]) check(`${p} answers`, (await fetch(base + p)).status === 200);
  const foreignHost = await new Promise(r => http.get({ host: "127.0.0.1", port: stack.port, path: "/", headers: { host: "evil.example" } }, res => { res.resume(); r(res.statusCode); }).on("error", () => r(0)));
  check("unknown host name is refused (DNS rebinding)", foreignHost === 403, String(foreignHost));

  /* ---------- automations ---------- */
  {
    const put = (id, body) => fetch(`${base}/api/automations/${id}`, { method: "PUT", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
    const runsOf = async id => (await fetch(`${base}/api/automations/${id}/runs`)).json();
    const bad = await put("bad1", { name: "x", triggers: [], steps: [{ type: "device", target: "1/1", kind: "level", expr: "50 +" }] });
    check("automation with a broken formula is refused", bad.status === 400 && /Formula ends too early/.test((await bad.json()).error));
    check("saving needs the page's origin", (await fetch(`${base}/api/automations/x`, { method: "PUT", headers: { origin: "http://evil.example" }, body: "{}" })).status === 403);
    // the coffee machine's power changes every 2 s; through a variable and a formula it sets the bulb's brightness
    const powerToLight = { name: "Power to brightness", triggers: [{ type: "value", node: "2", prop: "2/144/8", op: "change" }],
      vars: [{ name: "p", src: "device", node: "2", prop: "2/144/8" }, { name: "b", src: "formula", expr: "round(clamp(p / 20, 10, 90))" }],
      steps: [{ type: "device", target: "1/1", kind: "level", expr: "b" }, { type: "device", target: "g:g1", kind: "on" }] };
    check("automation is saved", (await put("smoke1", powerToLight)).status === 200);
    let runs = [];
    for (let i = 0; i < 40 && !runs.length; i++) { await sleep(250); runs = await runsOf("smoke1"); }
    check("a device value triggers it; formula and group actions run", runs[0]?.ok && /changed to/.test(runs[0].trigger)
      && runs[0].steps.some(s => /Set brightness (5[7-9]|6[0-4]) %/.test(s.text)) && runs[0].steps.some(s => /Ceiling light: Turn on/.test(s.text)), JSON.stringify(runs[0]));
    await put("smoke1", { ...powerToLight, enabled: false });
    const before = (await runsOf("smoke1")).length; await sleep(2600);
    check("… and stops when turned off", (await runsOf("smoke1")).length === before);
    const never = { name: "Never", triggers: [{ type: "value", node: "2", prop: "2/144/8", op: "change" }], conditions: [{ type: "formula", expr: "hour > 24" }],
      steps: [{ type: "wait", expr: "0.2", unit: "s" }, { type: "device", target: "99/1", kind: "identify" }] };
    await put("smoke2", never); await sleep(2600);
    const st = (await (await fetch(base + "/api/automations")).json()).automations.find(a => a.id === "smoke2").state;
    check("conditions hold it back", st.lastRun === null && /not met: hour > 24/.test(st.lastSkip?.why), JSON.stringify(st));
    await fetch(base + "/api/automations/smoke2/run", { method: "POST", headers: { origin: base } });
    await sleep(1200); runs = await runsOf("smoke2");
    check("Run now skips the conditions; a missing device fails with a reason", runs[0] && !runs[0].ok && runs[0].trigger === "Run by hand"
      && /Waiting 0.2 s/.test(runs[0].steps[0].text) && /Node 99 is not known/.test(runs[0].error), JSON.stringify(runs[0]));
    await fetch(base + "/api/automations/smoke2", { method: "DELETE", headers: { origin: base } });
    check("automation is deleted", !(await (await fetch(base + "/api/automations")).json()).automations.some(a => a.id === "smoke2"));
  }

  // Settings → Data: export, delete, import (restores everything for the page checks below)
  {
    const post = (p, body) => fetch(base + p, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body });
    const exp = await fetch(base + "/api/data/export");
    const file = await exp.text(), d = JSON.parse(file);
    check("export downloads settings and history", exp.headers.get("content-disposition")?.startsWith("attachment") && d.format === "threadwatch-data" && d.samples.length > 0 && d.events.length > 0 && !!d.config.groups && d.automations?.length === 1, JSON.stringify({ samples: d.samples?.length, events: d.events?.length, automations: d.automations?.length }));
    check("delete refuses a foreign page", (await fetch(base + "/api/data/delete", { method: "POST", headers: { origin: "http://evil.example" } })).status === 403);
    check("delete", (await post("/api/data/delete", "")).status === 200);
    const after = await (await fetch(base + "/api/data/export")).json();
    // only the current battery levels are recorded again right away, as the start of the new history
    check("… removes device data and automations, keeps rooms", after.samples.every(s => s[0].endsWith("/47/12")) && after.samples.length < d.samples.length && after.events.length === 0 && !after.config.groups && !after.config.aliases && Array.isArray(after.config.rooms) && after.config.rooms.length === d.config.rooms.length && after.automations.length === 0, JSON.stringify(after.config).slice(0, 200));
    check("import refuses other files", (await post("/api/data/import", '{"hello":1}')).status === 400);
    const imp = await post("/api/data/import", file), ij = await imp.json();
    const back = await (await fetch(base + "/api/data/export")).json();
    check("import restores everything", imp.status === 200 && ij.samples === d.samples.length && back.samples.length >= d.samples.length && back.events.length === d.events.length && JSON.stringify(back.config.groups) === JSON.stringify(d.config.groups) && JSON.stringify(back.automations) === JSON.stringify(d.automations), JSON.stringify(ij));
  }
  {
    const shelly = await (await fetch(base + "/api/webui/14")).json(), thread = await (await fetch(base + "/api/webui/1")).json();
    const page = shelly.url ? await (await fetch(shelly.url)).text() : "";
    check("a device's web interface is found", /^http:\/\/127\.0\.0\.1:\d+\/$/.test(shelly.url || "") && page.includes("web interface"), JSON.stringify(shelly));
    check("… mesh-local Thread addresses aren't tried", thread.url === null, JSON.stringify(thread));
    const all = await (await fetch(base + "/api/webui")).json();
    check("… and listed for the cards", Object.keys(all).join() === "14" && all["14"] === shelly.url, JSON.stringify(all));
    check("… unknown devices have none", (await (await fetch(base + "/api/webui/999")).json()).url === null);
  }
  check("demo mode keeps its Matter server", (await fetch(base + "/api/matter", { method: "PUT", headers: { origin: base }, body: '{"mode":"integrated"}' })).status === 409);

  /* ---------- choosing the Matter server (helper without --demo) ---------- */
  {
    const sim = await startDemoServer();
    const other = await startStack({ port: 5693, matterWs: "ws://127.0.0.1:9/ws", demoEnv: { UPDATE_URL: `http://127.0.0.1:${releases.address().port}/latest` } });
    const ob = other.url, put = body => fetch(ob + "/api/matter", { method: "PUT", headers: { origin: ob, "content-type": "application/json" }, body: JSON.stringify(body) });
    try {
      const m = await (await fetch(ob + "/api/matter")).json();
      const s0 = await (await fetch(ob + "/api/status")).json();
      check("a fresh start is a first run (Settings open)", s0.firstRun === true && m.hasData === false, JSON.stringify({ firstRun: s0.firstRun, hasData: m.hasData }));
      check("start options are the first choice", m.mode === "manual" && m.url === "ws://127.0.0.1:9/ws" && m.connected === false, JSON.stringify(m));
      check("a malformed address is refused", (await put({ mode: "manual", url: "http://x" })).status === 400);
      const dead = await put({ mode: "manual", url: "ws://127.0.0.1:9/ws" });
      check("an address without a Matter server is refused", dead.status === 502 && /No Matter server/.test((await dead.json()).error));
      check("switching to another Matter server", (await put({ mode: "manual", url: sim.url })).status === 200);
      let st; for (let i = 0; i < 50; i++) { st = await (await fetch(ob + "/api/status")).json(); if (st.nodes === DEMO_DEVICES) break; await new Promise(r => setTimeout(r, 200)); }
      check("… setup is done after a switch", (await (await fetch(ob + "/api/status")).json()).firstRun === false);
      check("… its devices arrive", st.matter === true && st.nodes === DEMO_DEVICES, JSON.stringify({ matter: st.matter, nodes: st.nodes }));
      const hostPort = new URL(sim.url).host;
      const ha = await put({ mode: "ha", haHost: "http://" + hostPort + "/" });
      const hm = await (await fetch(ob + "/api/matter")).json();
      check("Home Assistant: host and port become the address", ha.status === 200 && hm.mode === "ha" && hm.haHost === hostPort && hm.effective === `ws://${hostPort}/ws`, JSON.stringify(hm));
    } finally { other.stop(); sim.stop(); }
  }

  /* ---------- access from another device (--lan) ---------- */
  const ip = lanAddress();
  if (!ip) console.log("- no network address: skipping access checks");
  else {
    const lan = `http://${ip}:${stack.port}`;
    const login = (pw, headers = {}) => fetch(lan + "/api/login", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ password: pw }) });
    check("network access without login → 401", (await fetch(lan + "/api/status")).status === 401);
    check("wrong password → 401", (await login("nope")).status === 401);
    check("login from a foreign page → 403", (await login(stack.password, { origin: "http://evil.example" })).status === 403);
    const ok = await login(stack.password);
    const cookie = ok.headers.get("set-cookie") || "";
    check("right password → 200 with an HttpOnly cookie", ok.status === 200 && /mv_session=/.test(cookie) && /HttpOnly/i.test(cookie), cookie);
    const session = cookie.match(/mv_session=([^;]+)/)?.[1] || "";
    check("logged in → 200", (await fetch(lan + "/api/status", { headers: { cookie: `mv_session=${session}` } })).status === 200);
    const upgrade = (host, origin, sess) => new Promise(resolve => {
      const s = net.connect(stack.port, host, () => s.write(["GET /ws HTTP/1.1", `Host: ${host}:${stack.port}`, "Upgrade: websocket", "Connection: Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version: 13", origin && `Origin: ${origin}`, sess && `Cookie: mv_session=${sess}`]
        .filter(Boolean).join("\r\n") + "\r\n\r\n"));
      s.once("data", d => { resolve(Number(String(d).split(" ")[1])); s.destroy(); });
      s.on("error", () => resolve(0)); setTimeout(() => { resolve(0); s.destroy(); }, 3000);
    });
    check("WebSocket, logged in → 101", (await upgrade(ip, lan, session)) === 101);
    check("WebSocket, no login → 403", (await upgrade(ip, lan, "")) === 403);
    check("WebSocket, foreign page → 403", (await upgrade(ip, "http://evil.example", session)) === 403);
    check("WebSocket, this computer → 101", (await upgrade("127.0.0.1", `http://127.0.0.1:${stack.port}`, "")) === 101);
  }

  /* ---------- the page ---------- */
  if (process.env.SKIP_BROWSER || !findChrome()) console.log("- Chrome not found: skipping the browser check");
  else {
    const chrome = await launch();
    try {
      const page = await chrome.newPage();
      await page.viewport(1280, 900, { scale: 1 });
      await page.goto(base + "/");
      const shown = await shownDevicesExpr(base);
      await page.waitFor(`${shown} >= ${DEMO_DEVICES}`).catch(() => {});
      check("page shows every device", await page.eval(shown) >= DEMO_DEVICES);
      await page.eval(`document.querySelector('.card[data-n="4"]').click()`);
      await page.waitFor(`document.querySelector("svg path") && document.body.innerText.includes("Temperature")`).catch(() => {});
      check("device panel opens with a chart", await page.eval(`!!document.querySelector(".drawer.open svg")`));
      const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
      const version = (await (await fetch(base + "/api/status")).json()).version;
      check("the version is the release or a pre-release of the next one", version === pkg || /^\d+\.\d+\.\d+-PRE-\d+$/.test(version), version);
      const foot = await page.eval(`(() => { const v = document.getElementById("vinfo"), a = v.querySelector("a.upd");
        return { logo: !!v.querySelector("svg.logo"), texts: [...v.children].map(e => e.textContent).filter(t => t && t !== "·"), href: a && a.href, nodes: document.getElementById("ninfo").textContent }; })()`);
      check("footer shows logo, versions and node count", foot.logo && JSON.stringify(foot.texts) === JSON.stringify(["Threadwatch", version, "Update 99.0.0 available", "matter-server 1.6.1", "matter.js 0.18.1"]) && foot.nodes === `${DEMO_DEVICES} nodes`, JSON.stringify(foot));
      check("footer links to the releases", foot.href === "https://github.com/sp33dlink/Threadwatch/releases", foot.href);
      check("header shows the Demo chip", await page.eval(`getComputedStyle(document.getElementById("demochip")).display !== "none"`));
      check("group card shows the demo group's color", await page.eval(`!!document.querySelector('.card[data-g] .swatch')`));
      // Settings: categories on the left, the demo can't change its Matter server, theme switch
      await page.eval(`document.querySelector('[data-act="settings"]').click()`);
      await page.waitFor(`!!document.querySelector("#modal .settings .stabs")`).catch(() => {});
      const st = await page.eval(`[...document.querySelectorAll(".stabs button")].map(b => b.textContent)`);
      check("Settings show their categories", JSON.stringify(st) === JSON.stringify(["General", "Actions", "Rooms", "History", "Data", "Advanced"]), JSON.stringify(st));
      check("… the demo explains its Matter server", await page.eval(`!document.querySelector('[data-act="msrc"]') && document.querySelector(".spane").textContent.includes("simulated devices")`));
      await page.eval(`document.querySelector('[data-act="theme"][data-v="light"]').click()`);
      check("… the theme can be chosen", await page.eval(`document.documentElement.dataset.theme === "light" && getComputedStyle(document.body).backgroundColor === "rgb(245, 246, 248)"`));
      await page.eval(`document.querySelector('[data-act="theme"][data-v="system"]').click(); document.querySelector('[data-act="stab"][data-v="rooms"]').click()`);
      check("… another category opens", await page.eval(`!document.documentElement.dataset.theme && !!document.querySelector('[data-act="roomadd"]')`));
      await page.eval(`document.querySelector('[data-act="modalclose"]').click()`);
      // Automations tab: the list, the example with live formula previews, errors while typing
      await page.eval(`document.querySelector('[data-act="view"][data-v="auto"]').click()`);
      await page.waitFor(`!!document.querySelector(".aurow")`).catch(() => {});
      check("Automations tab lists the automations", await page.eval(`document.querySelector(".aurow .title")?.textContent === "Power to brightness"`));
      await page.eval(`document.querySelector('[data-act="auexample"]').click()`);
      await page.waitFor(`document.querySelectorAll(".auitem").length > 4`).catch(() => {});
      check("… the example fills in demo devices and previews its formulas", await page.eval(`(() => { const t = [...document.querySelectorAll(".aupv")].map(e => e.textContent);
        return t.includes("= 200 lx") && t.includes("= 48") && document.querySelector('[data-au="steps.0.target"]').value === "g:g1"; })()`),
        await page.eval(`JSON.stringify([...document.querySelectorAll(".aupv")].map(e => e.textContent))`));
      await page.eval(`(() => { const i = document.querySelector('[data-au="vars.1.expr"]'); i.value = "round(lux"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      check("… a broken formula is marked while typing", await page.eval(`document.querySelector('[data-live="f"][data-path="vars.1.expr"]').textContent.includes("Missing")`));
      await page.eval(`document.querySelector('[data-act="auback"]').click()`);
      check("… leaving asks before unsaved changes are lost", await page.eval(`!!document.querySelector('[data-act="auleaveok"]')`));
      await page.eval(`document.querySelector('[data-act="auleaveok"]').click()`);
      await page.waitFor(`!!document.querySelector(".aurow")`).catch(() => {});
      // update check off → no update; logo, name and version link to the repository instead
      await page.eval(`(async () => { const cfg = await (await fetch("api/config")).json(); await fetch("api/config", { method: "PUT", body: JSON.stringify({ ...cfg, updateCheck: false }) }); })()`);
      await page.goto(base);
      await page.waitFor(`!!document.querySelector("#vinfo a.fhome")`).catch(() => {});
      check("without an update the name links to the repository", await page.eval(`(() => { const a = document.querySelector("#vinfo a.fhome"); return !!a && a.href === "https://github.com/sp33dlink/Threadwatch" && !document.querySelector("#vinfo a.upd"); })()`));
      check("no errors in the browser console", page.errors.length === 0, page.errors.join(" | "));
    } finally { await chrome.close(); }
  }
} catch (e) { check("smoke test ran", false, e.stack); }
finally { stack.stop(); releases.close(); }
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
