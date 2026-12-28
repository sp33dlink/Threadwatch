// Release build: node scripts/build.mjs [outdir, default dist/]
// Writes a minified copy of everything the helper needs, without comments:
//   matter-viewer.html        web/index.html with web/style.css and the bundled web/js/ modules inlined
//   matter-viewer-server.mjs  the helper with automations.mjs and web/js/autocore.js bundled in (it serves
//                             matter-viewer.html when it finds one next to itself)
//   demo/                     the demo devices for --demo
// esbuild is the only (dev) dependency; the output runs on Node alone, like the source.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { buildVersion } from "./version.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = p => path.join(ROOT, p);
const MIN = { minify: true, legalComments: "none", charset: "utf8", logLevel: "warning" };
const TARGET_WEB = ["chrome111", "firefox114", "safari16.4"];

// The page as one file. Returns its HTML.
export async function buildPage() {
  const js = (await esbuild.build({ ...MIN, entryPoints: [SRC("web/js/main.js")], bundle: true, format: "iife", target: TARGET_WEB, write: false })).outputFiles[0].text;
  const css = (await esbuild.transform(fs.readFileSync(SRC("web/style.css"), "utf8"), { ...MIN, loader: "css", target: TARGET_WEB })).code;
  const html = fs.readFileSync(SRC("web/index.html"), "utf8");
  const link = `<link rel="stylesheet" href="style.css">`, mod = `<script type="module" src="js/main.js"></script>`;
  if (!html.includes(link) || !html.includes(mod)) throw new Error("web/index.html: stylesheet link or module script not found");
  if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw new Error("bundle contains a closing tag");
  return html
    .replace(/<!--[\s\S]*?-->/g, "")              // comments
    .replace(/\s+/g, " ")                         // runs of whitespace render as one space anyway
    .replace(link, () => `<style>${css.trim()}</style>`)
    .replace(mod, () => `<script>${js.trim()}</script>`)
    .trim() + "\n";
}

// A classic browser script (the Pages demo's devices.js and backend.js)
export const minifyScript = async file => (await esbuild.transform(fs.readFileSync(SRC(file), "utf8"), { ...MIN, loader: "js", target: TARGET_WEB })).code;
const VERSION = buildVersion(SRC("."));
const NODE = { ...MIN, platform: "node", target: "node22", define: { __THREADWATCH_VERSION__: JSON.stringify(VERSION) } };
const minifyNode = async (file, format) => (await esbuild.transform(fs.readFileSync(SRC(file), "utf8"), { ...NODE, loader: "js", format })).code;
// The helper imports automations.mjs, which imports the page's web/js/autocore.js: one file in the release
const bundleNode = async file => (await esbuild.build({ ...NODE, entryPoints: [SRC(file)], bundle: true, format: "esm", write: false })).outputFiles[0].text;

export async function build(out = SRC("dist")) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "demo"), { recursive: true });
  const files = {
    "matter-viewer.html": await buildPage(),
    "matter-viewer-server.mjs": await bundleNode("matter-viewer-server.mjs"),
    "demo/matter-demo.mjs": await minifyNode("demo/matter-demo.mjs", "esm"),
    "demo/seed.mjs": await minifyNode("demo/seed.mjs", "esm"),
    "demo/devices.js": await minifyNode("demo/devices.js"),
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(out, name), text);
  fs.copyFileSync(SRC("LICENSE"), path.join(out, "LICENSE"));
  fs.copyFileSync(SRC("demo/device-page.html"), path.join(out, "demo", "device-page.html"));
  return { out, files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { out, files } = await build(process.argv[2] ? path.resolve(process.argv[2]) : undefined);
  for (const [name, text] of Object.entries(files)) console.log(`${name.padEnd(26)} ${(Buffer.byteLength(text) / 1024).toFixed(1).padStart(6)} KB`);
  console.log(`release build in ${out}`);
}
