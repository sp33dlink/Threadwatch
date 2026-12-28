// Builds the browser-only demo for GitHub Pages: node demo/build-site.mjs [outdir, default site/]
// Starts the helper in demo mode, records its answers and the demo database, and writes a static site:
//   index.html     the release build of the page (scripts/build.mjs) with the demo scripts loaded before its own script
//   devices.js     the simulated devices (stand-in for the Matter server's WebSocket)
//   backend.js     stand-in for the helper's api/*
//   demo-data.js   the recorded answers (timestamps are moved to the present when the page loads)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { startStack } from "../test/harness.mjs";
import { buildPage, minifyScript } from "../scripts/build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] || path.join(ROOT, "site"));
const stack = await startStack({ port: Number(process.env.PORT) || 5693 });
try {
  const get = async p => (await fetch(stack.url + p)).json();
  let status;
  for (let i = 0; i < 50; i++) { status = await get("/api/status"); if (status.nodes > 0) break; await new Promise(r => setTimeout(r, 200)); }
  await new Promise(r => setTimeout(r, 1000));                 // the helper records the devices' current values
  const builtAt = Date.now();
  const db = new DatabaseSync(stack.db, { readOnly: true });
  const samples = db.prepare("SELECT series, ts, v FROM samples ORDER BY series, ts").all().map(r => [r.series, r.ts, r.v]);
  const events = db.prepare("SELECT ts, node, kind FROM events ORDER BY ts").all().map(r => [r.ts, r.node, r.kind]);
  const nodes = db.prepare("SELECT DISTINCT node FROM events").all().map(r => r.node);
  db.close();
  const logs = {};
  for (const n of nodes) logs[n] = await get(`/api/log?node=${encodeURIComponent(n)}&limit=500`);
  const data = { builtAt, status: await get("/api/status"), config: await get("/api/config"), battery: await get("/api/battery"),
    avail: await get("/api/avail"), logs, samples, events };

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const html = await buildPage();
  if (html.split("<script>").length !== 2) throw new Error("expected exactly one inline script in the built page");
  fs.writeFileSync(path.join(out, "index.html"), html
    .replace("<title>Threadwatch</title>", "<title>Threadwatch demo</title>")
    .replace("<script>", () => `<script src="demo-data.js"></script><script src="devices.js"></script><script src="backend.js"></script><script>`));
  fs.writeFileSync(path.join(out, "devices.js"), await minifyScript("demo/devices.js"));
  fs.writeFileSync(path.join(out, "backend.js"), await minifyScript("demo/web/backend.js"));
  fs.writeFileSync(path.join(out, "demo-data.js"), `window.DEMO_DATA = ${JSON.stringify(data)};\n`);
  fs.copyFileSync(path.join(ROOT, "demo", "device-page.html"), path.join(out, "device.html"));   // the Shelly plug's "web interface"
  fs.writeFileSync(path.join(out, ".nojekyll"), "");
  console.log(`demo site in ${out} (${samples.length} samples, ${events.length} events)`);
} finally { stack.stop(); }
