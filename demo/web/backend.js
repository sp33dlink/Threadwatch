// Browser-only demo (GitHub Pages): a stand-in for the helper's api/* so the page runs without a server.
// demo-data.js holds what `matter-viewer-server.mjs --demo` answered when the site was built
// (demo/build-site.mjs); every timestamp is moved forward so the history ends now.
// Values switched on for recording are recorded from the simulated devices while the page is open.
// Nothing is stored: a reload starts the demo fresh.
(() => {
  const D = window.DEMO_DATA;
  const delta = Date.now() - D.builtAt;
  const isTs = x => typeof x === "number" && x > 1e12 && x < 1e13;           // epoch milliseconds
  const shift = x => isTs(x) ? x + delta : Array.isArray(x) ? x.map(shift)
    : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shift(v)])) : x;

  const samples = new Map();                                                   // series -> [[ts, v], …] by time
  for (const [s, ts, v] of D.samples) (samples.get(s) || samples.set(s, []).get(s)).push([ts + delta, v]);
  const events = D.events.map(([ts, node, kind]) => [ts + delta, String(node), kind]);
  const battery = shift(D.battery), avail = shift(D.avail), logs = shift(D.logs);
  let config = JSON.parse(JSON.stringify(D.config));
  const automations = new Map();                                               // made in the Automations tab; they don't run here

  /* ---------- recording from the simulated devices ---------- */
  const attrs = new Map();                                                     // node id -> attributes
  const numeric = v => typeof v === "number" && isFinite(v) ? v : typeof v === "boolean" ? +v
    : v && typeof v === "object" && !Array.isArray(v) && typeof (v["0"] ?? v.energy) === "number" ? (v["0"] ?? v.energy) : null;
  const record = (series, raw) => {
    if (!(config.tracked || {})[series]) return;
    const v = numeric(raw); if (v === null) return;
    const list = samples.get(series) || samples.set(series, []).get(series);
    if (!list.length || list[list.length - 1][1] !== v) list.push([Date.now(), v]);
  };
  const DemoWS = window.WebSocket, emit = DemoWS.prototype._emit;
  DemoWS.prototype._emit = function (data) {
    try {
      const m = JSON.parse(data);
      const nodes = Array.isArray(m.result) ? m.result : m.event === "node_updated" || m.event === "node_added" ? [m.data] : [];
      for (const n of nodes) if (n && n.node_id != null && n.attributes) attrs.set(String(n.node_id), { ...n.attributes });
      if (m.event === "attribute_updated") {
        const [node, path, value] = m.data;
        (attrs.get(String(node)) || attrs.set(String(node), {}).get(String(node)))[path] = value;
        record(`${node}/${path}`, value);
      }
    } catch (e) {}
    return emit.call(this, data);
  };

  /* ---------- api/* ---------- */
  function history(q) {                                     // same answer as the helper's /api/history
    const series = (q.get("series") || "").split(",").filter(Boolean).slice(0, 50);
    const to = Number(q.get("to")) || Date.now(), from = Number(q.get("from")) || to - 864e5;
    const points = Math.max(10, Math.min(2000, Number(q.get("points")) || 300));
    const bucket = Math.max(1, Math.floor((to - from) / points));
    const offline = node => {
      const out = []; let start = null;
      for (const [ts, n, kind] of events) {
        if (n !== node || (kind !== "online" && kind !== "offline") || ts > to) continue;
        if (ts < from) { start = kind === "offline" ? from : null; continue; }
        if (kind === "offline" && start === null) start = ts;
        else if (kind === "online" && start !== null) { out.push([start, ts]); start = null; }
      }
      if (start !== null) out.push([start, to]);
      return out;
    };
    const out = {};
    for (const s of series) {
      const list = samples.get(s) || [], slots = new Map(); let prev = null;
      for (const [ts, v] of list) {
        if (ts < from) { prev = [ts, v]; continue; }
        if (ts > to) break;
        const b = Math.floor(ts / bucket), p = slots.get(b);
        if (!p) slots.set(b, [ts, v, v, v]); else { p[1] = v; p[2] = Math.min(p[2], v); p[3] = Math.max(p[3], v); }
      }
      out[s] = { prev, points: [...slots.values()], offline: offline(s.split("/")[0]) };
    }
    return { from, to, bucket, series: out };
  }
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const u = new URL(typeof input === "string" ? input : input.url, location.href);
    const i = u.pathname.indexOf("/api/");
    if (u.origin !== location.origin || i < 0) return realFetch(input, init);
    const route = u.pathname.slice(i + 4), method = (init.method || "GET").toUpperCase();
    const am = /^\/automations\/([\w-]+)(\/(run|stop|runs))?$/.exec(route);
    // the demo device that reports an IPv4 address has a "web interface"
    const webui = k => (attrs.get(k)?.["0/51/0"] || []).some(i => i["5"]) ? new URL("device.html", location.href).href : null;
    const wm = /^\/webui\/(\d+)$/.exec(route);
    if (wm) return json({ url: webui(wm[1]) });
    if (route === "/webui") return json(Object.fromEntries([...attrs.keys()].map(k => [k, webui(k)]).filter(e => e[1])));
    if (route === "/automations") return json({ automations: [...automations.values()], demo: "web" });
    if (am && am[3] === "runs") return json([]);
    if (am && am[3]) return json({ error: "Automations run in the companion server, not in this browser demo." }, 409);
    if (am && method === "PUT") {
      const a = { ...JSON.parse(init.body), id: am[1], state: { running: false, lastRun: null, lastOk: null, lastError: null, lastTrigger: null, lastSkip: null } };
      automations.set(a.id, a); return json(a);
    }
    if (am && method === "DELETE") { automations.delete(am[1]); return json({ ok: true }); }
    switch (route) {
      case "/status": return json({ ...D.status, demo: "web", matter: true, tracked: Object.keys(config.tracked || {}).length });
      case "/config":
        if (method === "PUT") {
          config = JSON.parse(init.body);
          for (const s of Object.keys(config.tracked || {})) { const [n, ...p] = s.split("/"); const v = attrs.get(n)?.[p.join("/")]; if (v !== undefined) record(s, v); }
          return json({ ok: true });
        }
        return json(config);
      case "/history": return json(history(u.searchParams));
      case "/battery": return json(battery);
      case "/avail": return json(avail);
      case "/log": return json((logs[u.searchParams.get("node")] || []).slice(0, Number(u.searchParams.get("limit")) || 50));
      default: return json({ error: "not available in the demo" }, 404);
    }
  };
})();
