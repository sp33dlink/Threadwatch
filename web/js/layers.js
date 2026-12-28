import { backend, defaultWsUrl, prefs, refreshStatus, setBackend } from "./prefs.js";
import { toJSON } from "./json.js";
import { S, nkey } from "./state.js";
import { connect, send } from "./ws.js";
import { A } from "./model.js";
import { esc } from "./icons.js";
import { scheduleRender } from "./render.js";
import { renderDrawer } from "./drawer.js";
import { PK } from "./color.js";
import { TIP, hideTip } from "./tips.js";

/* ---------- modals ---------- */
// Text dialog in the page's style, like the room dialog (the browser's prompt() isn't available everywhere).
// Resolves with the text, or null when cancelled. Opens above any modal that is already showing.
export function askText(title, value = "", hint = "") {
  return new Promise(resolve => {
    const el = document.createElement("div"); el.className = "modal open"; el.style.zIndex = 70;
    el.innerHTML = `<div class="mbox" style="width:min(420px,94vw)"><h2>${esc(title)}</h2>${hint ? `<p class="small muted" style="margin:0">${esc(hint)}</p>` : ""}
      <div class="row" style="margin-top:10px"><input class="txt" style="flex:1" value="${esc(value)}"></div>
      <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-ask="0">Cancel</button><button class="btn primary" data-ask="1">OK</button></div></div>`;
    document.body.appendChild(el);
    const inp = el.querySelector("input"); inp.focus(); inp.select();
    const done = ok => { el.remove(); resolve(ok ? inp.value : null); };
    el.addEventListener("click", ev => { ev.stopPropagation(); const b = ev.target.closest("[data-ask]"); if (b) done(b.dataset.ask === "1"); else if (ev.target === el) done(false); });
    el.addEventListener("keydown", ev => { ev.stopPropagation(); if (ev.key === "Enter") done(true); if (ev.key === "Escape") done(false); });
  });
}
/* ---------- back navigation ---------- */
// A pinned tooltip, a dialog and the device/group panel each add a history entry, so the browser's Back
// (or the phone's back gesture) closes the top one instead of leaving the page. Closing one in the page
// removes its entry again.
export const NAV = { layers: 0, skip: 0, popping: false, modal: false, drawer: false };
export function layerOpened() { NAV.layers++; history.pushState({ mvLayer: NAV.layers }, ""); }
export function layerClosed() { if (NAV.popping || NAV.layers <= 0) return; NAV.layers--; NAV.skip++; history.back(); }
window.addEventListener("popstate", () => {
  if (NAV.skip > 0) { NAV.skip--; return; }                // our own history.back()
  if (NAV.layers <= 0) return;
  NAV.layers--; NAV.popping = true;
  try {
    if (TIP.pinned) hideTip();
    else if (NAV.modal) closeModal();
    else if (S.selected) { S.selected = null; S.confirm = null; renderDrawer(); }
  } finally { NAV.popping = false; }
});
export function openModal(html, cls = "") {
  const m = document.getElementById("modal"); m.innerHTML = `<div class="mbox ${cls}">${html}</div>`; m.classList.add("open");
  if (!NAV.modal) { NAV.modal = true; layerOpened(); }
}
export function closeModal() {
  S.picker = null; PK.drag = null;
  const m = document.getElementById("modal");
  if (S.firstRun && m.querySelector(".settings")) { S.firstRun = false; fetch("api/matter/confirm", { method: "POST" }).catch(() => {}); } m.classList.remove("open"); m.innerHTML = ""; if (!S.queue.some(q => q.status === "running")) S.queue = [];
  if (NAV.modal) { NAV.modal = false; layerClosed(); }
}
document.getElementById("modal").addEventListener("click", ev => { if (ev.target.id === "modal") closeModal(); });
// Settings: categories on the left, the chosen one on the right. Most settings apply at once;
// the Matter server is switched with its Connect button.
const STABS = [["general", "General"], ["actions", "Actions"], ["rooms", "Rooms"], ["history", "History"], ["data", "Data"], ["updates", "Updates"], ["advanced", "Advanced"]];
const CLOSE_ICON = `<svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
export async function openSettings() {
  await refreshStatus();
  if (backend && !backend.demo && !document.querySelector("#modal .settings")) { S.msrcDraft = null; S.msrcMsg = null; }
  if (backend && !backend.demo) await loadMatterSource();
  renderSettings();
}
async function loadMatterSource() {
  try { S.msrc = await (await fetch("api/matter", { cache: "no-store" })).json(); } catch (e) { S.msrc = null; }
  if (!S.msrcDraft && S.msrc) S.msrcDraft = { mode: S.msrc.mode, url: S.msrc.mode === "manual" ? S.msrc.url : "", haHost: S.msrc.haHost || "" };
}
// what was typed into the address fields survives switching options and tabs
function keepDrafts() {
  const d = S.msrcDraft, h = document.getElementById("hahost"), u = document.getElementById("msurl");
  if (d && h) d.haHost = h.value.trim();
  if (d && u) d.url = u.value.trim();
}
export function renderSettings() {
  keepDrafts();
  const tabs = STABS.filter(([id]) => id === "updates" ? backend && !backend.demo : id === "data" ? backend && backend.demo !== "web" : true);
  const tab = tabs.some(([id]) => id === S.settingsTab) ? S.settingsTab : "general";
  openModal(`<div class="settings">
    <nav class="stabs"><h2>Settings</h2>${tabs.map(([id, label]) => `<button class="${id === tab ? "act" : ""}" data-act="stab" data-v="${id}">${label}</button>`).join("")}</nav>
    <section class="spane">${SETTINGS[tab]()}</section>
    <button class="iconbtn sclose" data-act="modalclose" title="Close">${CLOSE_ICON}</button>
  </div>`, "wide");
}
export function setSettingsTab(tab) { keepDrafts(); S.settingsTab = tab; renderSettings(); }
export function setMatterMode(mode) { keepDrafts(); if (S.msrcDraft) S.msrcDraft.mode = mode; S.msrcMsg = null; renderSettings(); }
const SETTINGS = {
  general: () => `${S.firstRun ? `<div class="welcome"><b>Welcome to Threadwatch</b><span class="small muted">Choose where Threadwatch finds your Matter server. You can change it here any time.</span></div>` : ""}
    <h3>Matter server</h3>${matterHtml()}
    <h3>Appearance</h3>
    <div class="roomrow"><span style="flex:1">Theme</span><div class="seg mini">${["system", "light", "dark"].map(v =>
      `<button class="${(prefs.theme || "system") === v ? "act" : ""}" data-act="theme" data-v="${v}">${{ system: "System", light: "Light", dark: "Dark" }[v]}</button>`).join("")}</div></div>
    <p class="small muted" style="margin:0">System follows the setting of this device. The choice applies to this browser only.</p>`,
  actions: () => `<h3>Waiting for devices</h3>
    <div class="roomrow"><span style="flex:1">Wait for a device to confirm an action up to</span><input class="txt num" type="number" min="1" max="300" step="1" data-act="cmdtimeout" value="${Number(prefs.cmdTimeout) || 5}"><span class="muted small">s</span></div>
    <p class="small muted" style="margin:0">Switching, identify and other commands. Can be changed per device (device panel → Settings). Sleepy devices may need longer.</p>
`,
  rooms: () => `<h3>Rooms</h3>
    ${prefs.rooms.length ? prefs.rooms.map(r => `<div class="roomrow"><input class="txt" value="${esc(r.name)}" data-act="roomname" data-r="${r.id}"><button class="btn small danger" data-act="roomdel" data-r="${r.id}">Delete</button></div>`).join("") : `<p class="small muted" style="margin:0">No rooms yet.</p>`}
    <button class="btn small" style="margin-top:6px" data-act="roomadd">+ Add room</button>
`,
  history: () => `<h3>History</h3>
    ${backend ? `<p class="small muted" style="margin:0 0 8px">Recorded by the companion server · ${(backend.samples ?? 0).toLocaleString()} samples${backend.oldest ? ` · oldest from ${new Date(backend.oldest).toLocaleDateString()}` : ""}. Only changes are stored. Use the chart icon next to a value to add it.</p>
      <div class="roomrow"><span style="flex:1">Keep history for</span><select class="sel" data-act="keepdays">${[30, 90, 180, 365, 730, 1825].map(d => `<option value="${d}" ${d === (S.keepPending || backend.keepDays) ? "selected" : ""}>${d < 365 ? d + " days" : d / 365 + (d === 365 ? " year" : " years")}</option>`).join("")}</select></div>
      ${S.keepPending && S.keepPending < backend.keepDays ? `<div class="roomrow" style="color:var(--bad)"><span style="flex:1" class="small">Data older than ${S.keepPending} days will be deleted right away.</span><button class="btn small danger" data-act="keepapply">Delete &amp; apply</button><button class="btn small" data-act="keepcancel">Cancel</button></div>` : ""}
      <p class="small muted" style="margin:0 0 10px">Older data is removed automatically (rolling window). Battery levels are always kept for runtime estimates.</p>
      ${Object.keys(prefs.tracked).length ? Object.entries(prefs.tracked).map(([sr, m]) => `<div class="roomrow"><span style="flex:1">${esc(m.label || sr)}</span><button class="btn small" data-act="untrack" data-s="${esc(sr)}">Stop</button></div>`).join("") : `<p class="small muted" style="margin:0">Nothing recorded yet.</p>`}`
    : `<p class="small muted" style="margin:0">History needs the companion server. Start it with <span class="mono">node matter-viewer-server.mjs</span> and open <span class="mono">http://localhost:5581</span>.</p>`}
`,
  updates: () => `<h3>Updates</h3>
      <label style="display:flex;align-items:center;gap:8px;padding:5px 0;cursor:pointer"><input type="checkbox" data-act="updatecheck" ${prefs.updateCheck === false ? "" : "checked"}> Check GitHub for a new release once a day</label>
      <p class="small muted" style="margin:0">A new release is shown in the footer with a link to its release notes. The check sends nothing about your home.</p>`,
  data: () => `<h3>Data</h3>
    <p class="small muted" style="margin:0 0 12px">Names, the rooms and groups of devices, hidden values, history, the offline log and battery records are tied to the device numbers of the Matter server in use. Every server numbers its devices itself. Before switching to another one, export them and delete them; import the file again when you switch back.</p>
    <div class="datarow"><span><b>Export</b><span class="small muted">Download all of it as one file.</span></span><a class="btn" href="api/data/export" download>Export</a></div>
    <div class="datarow"><span><b>Import</b><span class="small muted">Replace the current data with an exported file.</span></span><label class="btn">Import…<input type="file" accept=".json,application/json" data-act="dataimport" hidden></label></div>
    <div class="datarow"><span><b>Delete</b><span class="small muted">Start clean. Kept: the list of rooms, general settings, color presets for all lights and the Matter server choice.</span></span><button class="btn danger" data-act="datadelete">Delete…</button></div>`,
  advanced: () => `<h3>Advanced</h3>
    <div class="row"><button class="btn" data-act="resetvis">Reset hidden/shown endpoints</button></div>
    ${S.serverInfo ? `<details style="margin-top:16px"><summary class="small muted" style="cursor:pointer">Matter server info</summary><p class="small muted mono" style="white-space:pre-wrap">${esc(toJSON(S.serverInfo, 2))}</p></details>` : ""}
`,
};
// Where the Matter server is. Without the helper (page opened as a file) only an address can be entered.
function matterHtml() {
  if (!backend) return `<p class="small muted" style="margin:0 0 8px">WebSocket address of the Matter server.</p>
    <div class="row"><input class="txt" id="wsurl2" style="flex:1" value="${esc(defaultWsUrl())}" placeholder="ws://ip.address:port/ws"><button class="btn primary" data-act="savesettings">Connect</button></div>`;
  if (backend.demo) return `<p class="small muted" style="margin:0">The demo uses simulated devices. Normally you choose here where Threadwatch finds the Matter server: its own, the one of Home Assistant or another one.</p>`;
  const d = S.msrcDraft || { mode: "integrated" }, cur = S.msrc, port = (cur && cur.haPort) || 5580;
  const opt = (mode, title, text, extra = "", after = "") => `<label class="srcopt${d.mode === mode ? " act" : ""}"><input type="radio" name="msrc" data-act="msrc" value="${mode}"${d.mode === mode ? " checked" : ""}>
    <span><b>${title}</b><span class="small muted">${text}</span>${d.mode === mode ? extra + connectBlock() + after : ""}</span></label>`;
  return opt("integrated", "Integrated", "Threadwatch runs its own Matter server on this computer. Add devices with a pairing code from the app they are set up in.")
    + opt("ha", "Home Assistant", "Use the Matter server of Home Assistant's Matter integration. You see the devices Home Assistant controls.",
      `<input class="txt" id="hahost" value="${esc(d.haHost || "")}" placeholder="homeassistant.local or 192.168.1.10" autocomplete="off">`,
      `<span class="small muted" style="margin-top:6px">Threadwatch connects to port ${port}. Home Assistant's Matter Server add-on keeps that port closed until you enter ${port} under its Configuration → Network.</span>`)
    + opt("manual", "Manual", "Any Matter server with the python-matter-server WebSocket API.",
      `<input class="txt" id="msurl" value="${esc(d.url || "")}" placeholder="ws://ip.address:port/ws" autocomplete="off">`);
}
// Inside the chosen option. Integrated: nothing while in use (the logo shows the connection); a Switch button
// otherwise. Home Assistant and Manual: Connect only once the address differs from the server in use, then the state.
// Before a switch, a notice points to Settings → Data.
function connectBlock() {
  const d = S.msrcDraft || {}, cur = S.msrc, msg = S.msrcMsg;
  const val = d.mode === "ha" ? d.haHost || "" : d.mode === "manual" ? d.url || "" : "";
  const inUse = !!cur && cur.mode === d.mode && (d.mode === "integrated" || val === ((d.mode === "ha" ? cur.haHost : cur.url) || ""));
  const switching = !inUse && (d.mode === "integrated" || val !== "");
  const notice = switching && cur && cur.hasData && !(msg && !msg.err) ? `<span class="small switchnote">Rooms, names and history are tied to the device numbers of the Matter server in use, and every server numbers its devices itself.
    Export and delete them before switching: <a role="button" data-act="stab" data-v="data">Settings → Data</a>.</span>` : "";
  const btn = S.msrcBusy ? `<button class="btn primary small" disabled>Connecting…</button>`
    : switching || (msg && msg.err) ? `<button class="btn primary small" data-act="msrcsave">${d.mode === "integrated" ? "Switch" : "Connect"}</button>` : "";
  const status = msg ? `<span class="small ${msg.err ? "bad" : "ok"}">${esc(msg.text)}</span>`
    : inUse && d.mode !== "integrated" ? `<span class="small ${cur.connected ? "ok" : "muted"}">${esc((cur.connected ? "Connected to " : "Not connected to ") + cur.effective)}</span>` : "";
  return `<span class="srcblock">${notice}${btn || status ? `<span class="srcrow">${btn}${status}</span>` : ""}</span>`;
}
// typing in an address field: update the notice, Connect and the state without re-rendering (keeps the focus)
export function matterDraftChanged() {
  keepDrafts(); S.msrcMsg = null;
  const block = document.querySelector("#modal .srcopt.act .srcblock");
  if (block) block.outerHTML = connectBlock();
}
export async function saveMatterSource() {
  keepDrafts();
  const d = S.msrcDraft; if (!d) return;
  S.msrcBusy = true; S.msrcMsg = null; renderSettings();
  let r = null, j = {};
  try { r = await fetch("api/matter", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(d) }); j = await r.json(); }
  catch (e) { j = { error: String(e.message || e) }; }
  S.msrcBusy = false;
  if (r && r.ok) {
    S.msrcMsg = d.mode === "integrated" ? null : { text: "Connected to " + j.url };     // Integrated: the logo shows it
    S.msrcDraft = null; S.firstRun = false;
    S.nodes.clear();
    if (S.ws) { const w = S.ws; S.ws = null; w.close(); }
    connect();
    await Promise.all([refreshStatus(), loadMatterSource()]);
  } else {
    S.msrcMsg = { err: true, text: (j.error || "Failed") + (d.mode === "ha" ? " Is the port open in the Matter Server add-on (Configuration → Network)?" : "") };
  }
  if (document.querySelector("#modal .settings")) renderSettings();
}
export function openAdd() {
  if (S.queue.length) { renderModalIfQueue(true); return; }
  openModal(`<h2>Add devices</h2>
    <p class="small muted">In the app the device is set up in, open its settings and share it with another Matter app (often called <b>Linked Matter apps & services</b>, <b>Turn on pairing mode</b> or <b>Connected services</b>), then copy the pairing code.
    Paste one code per line. Each code is valid for a few minutes, so add a few at a time.</p>
    <textarea id="codes" placeholder="1234-567-8901&#10;MT:Y.K90..."></textarea>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="modalclose">Cancel</button><button class="btn primary" data-act="startqueue">Add</button></div>`);
  setTimeout(() => document.getElementById("codes")?.focus(), 30);
}
export function renderModalIfQueue(force) {
  const m = document.getElementById("modal");
  if (!S.queue.length) return;
  if (!m.classList.contains("open") && !force) return;
  const running = S.queue.some(q => q.status === "running" || q.status === "waiting");
  openModal(`<h2>Adding devices</h2>
    <p class="small muted">Devices are added one after another. This usually takes 20–60 seconds each.</p>
    ${S.queue.map(q => `<div class="qrow"><span class="mono">${esc(q.code)}</span><span style="color:var(--${q.status === "done" ? "ok" : q.status === "error" ? "bad" : "muted"})">${esc(q.msg)}</span></div>`).join("")}
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn ${running ? "" : "primary"}" data-act="modalclose">${running ? "Hide (keeps running)" : "Done"}</button></div>`);
}
export async function startQueue() {
  const codes = (document.getElementById("codes").value || "").split(/\n+/).map(s => s.trim()).filter(Boolean);
  if (!codes.length) return;
  S.queue = codes.map(code => ({ code, status: "waiting", msg: "waiting" }));
  renderModalIfQueue(true);
  for (const q of S.queue) {
    q.status = "running"; q.msg = "adding…"; renderModalIfQueue();
    try {
      const node = await send("commission_with_code", { code: q.code, network_only: true }, 300000);
      q.status = "done"; q.msg = node ? `added as node ${nkey(node.node_id)}${A(node, 0, 40, 3) ? " · " + A(node, 0, 40, 3) : ""}` : "added";
      if (node) S.nodes.set(nkey(node.node_id), node);
    } catch (e) { q.status = "error"; q.msg = e.message; }
    renderModalIfQueue(); scheduleRender();
  }
}

/* ---------- toast ---------- */
export function toast(msg, err) {
  const t = document.createElement("div"); t.className = "toast" + (err ? " err" : ""); t.textContent = msg;
  document.getElementById("toasts").appendChild(t); setTimeout(() => t.remove(), err ? 6000 : 3200);
}

// Settings → Data: confirmations replace the Settings dialog; Cancel goes back to it
const BACK = `<button class="btn" data-act="databack">Cancel</button>`;
export function confirmDataDelete() {
  openModal(`<h2>Delete the device data?</h2>
    <p class="small muted">Names, the rooms and groups of devices, hidden values, history, the offline log and battery records are deleted. This can't be undone; export them first to keep a copy.</p>
    <div class="row" style="justify-content:flex-end;margin-top:14px">${BACK}<a class="btn" href="api/data/export" download>Export</a><button class="btn danger" data-act="datadeleteok">Delete</button></div>`);
}
export async function deleteData() {
  const r = await fetch("api/data/delete", { method: "POST" }).catch(() => null);
  if (r && r.ok) location.reload(); else toast("Deleting failed", "err");
}
let importText = null;
export async function chooseImport(file) {
  if (!file) return;
  importText = await file.text();
  let d = null; try { d = JSON.parse(importText); } catch (e) {}
  if (!d || d.format !== "threadwatch-data") { importText = null; toast("This is not a Threadwatch data export", "err"); return; }
  const n = (d.samples || []).length, when = d.exportedAt ? new Date(d.exportedAt).toLocaleString() : "an unknown date";
  openModal(`<h2>Import this file?</h2>
    <p class="small muted">Exported on ${esc(when)}${d.matterServer ? ` from <span class="mono">${esc(String(d.matterServer))}</span>` : ""}, with ${n.toLocaleString()} history values.
      It replaces the current names, rooms and groups of devices, history, offline log and battery records.</p>
    <div class="row" style="justify-content:flex-end;margin-top:14px">${BACK}<button class="btn primary" data-act="dataimportok">Import</button></div>`);
}
export async function importData() {
  if (!importText) return;
  const r = await fetch("api/data/import", { method: "POST", headers: { "content-type": "application/json" }, body: importText }).catch(() => null);
  importText = null;
  if (r && r.ok) { location.reload(); return; }
  let msg = "Import failed"; try { msg = (await r.json()).error || msg; } catch (e) {}
  toast(msg, "err");
}
