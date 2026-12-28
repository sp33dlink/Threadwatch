// Device web interfaces (e.g. Shelly): the helper tries the addresses a device reports (api/webui).
import { backend } from "./prefs.js";
import { S } from "./state.js";
import { esc, icon } from "./icons.js";
import { scheduleRender } from "./render.js";
import { renderDrawer } from "./drawer.js";

const urls = new Map();       // node -> url, for every device with a web interface
const checked = new Map();    // node -> when the panel last asked for it ("pending" while asking)

export async function loadWebui() {
  if (!backend) return;
  try {
    const r = await fetch("api/webui", { cache: "no-store" }); if (!r.ok) return;
    const j = await r.json();
    const before = JSON.stringify([...urls]);
    urls.clear(); for (const [k, u] of Object.entries(j)) urls.set(k, u);
    if (JSON.stringify([...urls]) !== before) scheduleRender();
  } catch (e) {}
}
export const webuiUrl = k => urls.get(k) || null;
const host = u => u.replace(/^https?:\/\//, "").replace(/\/$/, "");

// Chip on the card, after the connection chip
export function webuiChipHtml(k) {
  const u = webuiUrl(k); if (!u) return "";
  return `<a class="tag info weblinktag" href="${esc(u)}" target="_blank" rel="noopener noreferrer" title="Open the device's web interface (${esc(host(u))})" aria-label="Web interface">${icon("link")}&#8203;</a>`;
}
// Row in the panel's Network box; opening the panel checks this device again (at most every 5 min)
export function webuiRow(k) {
  if (!backend) return null;
  const c = checked.get(k);
  if (c !== "pending" && (!c || Date.now() - c > 300e3)) {
    checked.set(k, "pending");
    fetch(`api/webui/${encodeURIComponent(k)}`).then(r => r.ok ? r.json() : { url: null }).catch(() => ({ url: null })).then(j => {
      checked.set(k, Date.now());
      const changed = (urls.get(k) || null) !== (j.url || null);
      if (j.url) urls.set(k, j.url); else urls.delete(k);
      if (S.selected === k) renderDrawer();
      if (changed) scheduleRender();
    });
  }
  const u = webuiUrl(k);
  if (!u && checked.get(k) === "pending") return ["Web interface", `<span class="muted">Checking …</span>`];
  if (!u) return null;
  return ["Web interface", `<a class="weblink" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(host(u))}${icon("extlink", "i")}</a>`];
}
