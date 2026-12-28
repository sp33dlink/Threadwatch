import { backend, defaultWsUrl, prefs } from "./prefs.js";
import { S, nkey } from "./state.js";
import { A, endpoints, has, nodeName, nodeNetwork, threadInfo } from "./model.js";
import { linkBodyHtml, linkTagHtml } from "./link.js";
import { webuiChipHtml } from "./webui.js";
import { batterySortKey, byKeys, hasBatteryWarning, isWeak, typicalDrain, weakSortKey } from "./status.js";
import { offlineBodyHtml, offlineChipHtml, offlineInfo } from "./offline.js";
import { batteryBodyHtml, batteryChipHtml, batteryEst, powerInfo } from "./battery.js";
import { categoryFor, describe, epTitle, epVisible } from "./describe.js";
import { esc, icon } from "./icons.js";
import { renderDrawer } from "./drawer.js";
import { graphDrag, renderThread } from "./graph.js";
import { renderModalIfQueue } from "./layers.js";
import { groupCardHtml, groupState, itemRoom, nodeHiddenByGroups, roomName, roomSelectHtml } from "./rooms.js";
import { PK, renderPicker } from "./color.js";
import { orderedItems } from "./order.js";
import { renderAutoView } from "./automations.js";

/* ---------- rendering ---------- */
export let renderQueued = false, dragging = false;
// other modules cannot assign an imported binding
// "matter-server/1.6.1 (matter.js/0.18.1)" → ["matter-server 1.6.1", "matter.js 0.18.1"]; other servers: as reported
export function serverVersions(sdk) {
  if (!sdk) return [];
  const srv = /matter-server\/([\w.+-]+)/.exec(sdk), mjs = /matter\.js[/ ]v?([\w.+-]+)/.exec(sdk);
  return srv || mjs ? [srv && "matter-server " + srv[1], mjs && "matter.js " + mjs[1]].filter(Boolean) : ["Matter server " + sdk];
}
// the footer's middle: [logo] Threadwatch 0.2.0 Update 0.3.0 available (link to the release) · matter-server 1.6.1 · matter.js 0.18.1
const FOOT_LOGO = () => `<svg class="logo flogo${S.status === "online" ? " on" : S.status === "error" ? " err" : ""}" viewBox="0 0 24 24" aria-hidden="true"><g class="eye"><path class="lid" d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle class="iris" cx="12" cy="12" r="4"/></g></svg>`;
const REPO_URL = "https://github.com/sp33dlink/Threadwatch";
function footerHtml() {
  const v = backend && backend.version, u = backend && backend.update;
  // name and version link to the repository, unless an update is available: then the update is the one link
  const brand = `<span class="fbrand">${FOOT_LOGO()}<span>Thread<b>watch</b></span></span><span class="fver">${esc(v)}</span>`;
  const parts = [v ? (u && u.version
      ? brand + `<a class="upd" href="${esc(u.url)}" target="_blank" rel="noopener" title="Releases on GitHub">Update ${esc(u.version)} available</a>`
      : `<a class="fhome" href="${REPO_URL}" target="_blank" rel="noopener" title="Threadwatch on GitHub">${brand}</a>`) : "",
    ...(S.status === "online" ? serverVersions(S.serverInfo && S.serverInfo.sdk_version) : []).map(s => `<span>${esc(s)}</span>`)].filter(Boolean);
  // a dot only between Threadwatch and the server versions
  return parts.map((p, i) => i === 0 ? p : '<span aria-hidden="true">·</span>' + p).join("");
}
export function setDragging(v) { dragging = v; }
export function scheduleRender() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); } }
export function render() {
  if (S.drag) { S.renderAfterDrag = true; return; }
  // header
  const dot = document.getElementById("cdot");
  dot.setAttribute("class", "logo " + (S.status === "online" ? "on" : S.status === "error" ? "err" : ""));
  dot.setAttribute("aria-label", S.status === "online" ? "Connected" : S.status === "error" ? "Not connected" : "Connecting");
  document.getElementById("cinfo").textContent = S.status === "online" ? "" : S.status === "connecting" ? "Connecting…" : "Not connected";
  document.getElementById("ninfo").textContent = S.status === "online" ? `${S.nodes.size} ${S.nodes.size === 1 ? "node" : "nodes"}` : "";
  document.getElementById("vinfo").innerHTML = footerHtml();
  document.getElementById("cinfo").title = S.status === "online" ? "" : S.error || "";
  document.getElementById("demochip").style.display = backend && backend.demo ? "" : "none";
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("act", b.dataset.v === S.view);
  const hc = document.getElementById("histchip");
  hc.style.display = backend ? "none" : "";
  hc.textContent = S.companionUp ? "History off · open via localhost:5581" : "History off";

  const main = document.getElementById("main");
  // the Automations view rebuilds itself only when needed (main.dataset.view tells it what is showing)
  if (S.status !== "online" && S.nodes.size === 0) { main.dataset.view = "conn"; main.innerHTML = connHtml(); }
  else if (S.view === "thread") { main.dataset.view = "thread"; if (!graphDrag) renderThread(main); }
  else if (S.view === "auto") renderAutoView(main);
  else { main.dataset.view = "overview"; main.innerHTML = overviewHtml(); }

  renderDrawer();
  if (S.queue.length || document.getElementById("modal").classList.contains("open")) renderModalIfQueue();
  if (S.picker && !PK.drag) renderPicker();
}

function connHtml() {
  if (backend && !backend.demo) return `<div class="conn">
    <h2>${S.status === "connecting" ? "Connecting to the Matter server…" : "Not connected"}</h2>
    <p class="muted">Threadwatch can't reach the Matter server${backend.matterWs ? ` at <span class="mono">${esc(backend.matterWs)}</span>` : ""}.
      Choose where it is in Settings → General: Threadwatch's own, the one of Home Assistant or another one.</p>
    <div class="row" style="margin-top:12px"><button class="btn primary" data-act="settings">Open Settings</button></div>
    ${S.error ? `<p class="small" style="color:var(--bad)">${esc(S.error)} — retrying automatically.</p>` : ""}
  </div>`;
  return `<div class="conn">
    <h2>${S.status === "connecting" ? "Connecting to the Matter server…" : "Not connected"}</h2>
    <p class="muted">This page talks to a Matter server (python-matter-server compatible WebSocket API). Start one together with the viewer:</p>
    <pre class="mono" style="background:var(--panel2);padding:10px;border-radius:8px;white-space:pre-wrap">node matter-viewer-server.mjs --matter</pre>
    <p class="muted">No devices yet? Try Threadwatch with simulated ones: <span class="mono">node matter-viewer-server.mjs --demo</span></p>
    <p class="muted">Or enter the address of a Matter server that is already running:</p>
    <div class="row" style="margin-top:12px">
      <input class="txt" id="wsurl" style="flex:1;min-width:240px" value="${esc(defaultWsUrl())}">
      <button class="btn primary" data-act="reconnect">Connect</button>
    </div>
    ${S.error ? `<p class="small" style="color:var(--bad)">${esc(S.error)} — retrying automatically.</p>` : ""}
  </div>`;
}

export function nodeSummary(n) {
  const eps = endpoints(n).filter(ep => epVisible(n, ep));
  const items = [];
  let on = null, cat = null;
  for (const ep of eps) {
    const d = describe(n, ep);
    if (!cat) cat = categoryFor(n, ep);
    if (on === null && d.on !== null && d.ctrls.some(c => c.k === "onoff")) on = { ep, on: d.on };
    for (const r of d.readings) items.push({ ...r, ep, multi: null });
  }
  const cnt = {}; for (const r of items) cnt[r.label] = (cnt[r.label] || 0) + 1;
  for (const r of items) if (cnt[r.label] > 1) r.multi = epTitle(n, r.ep);
  return { eps, items, on, cat: cat || (endpoints(n).length ? categoryFor(n, endpoints(n).find(e => e > 0) ?? 0) : "chip") };
}
function filterNode(n) {
  const p = powerInfo(n), net = nodeNetwork(n);
  if (S.filter === "offline" && n.available !== false) return false;
  if (S.filter === "battery" && !hasBatteryWarning(n)) return false;
  if (S.filter === "weak" && !isWeak(n)) return false;
  if (S.filter === "thread" && !net.thread) return false;
  if (S.filter === "wifi" && !net.wifi) return false;
  if (S.search) {
    const q = S.search.toLowerCase();
    const hay = [nodeName(n), A(n, 0, 40, 1), A(n, 0, 40, 3), nkey(n.node_id), roomName(prefs.nodeRoom[nkey(n.node_id)])].join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}
function filterItem(it) {
  if (it.kind === "node") return filterNode(it.n);
  if (flattening()) return true;          // already selected by name in overviewItems
  const st = groupState(it.g);
  if (S.filter === "offline" && !st.offline) return false;
  if (S.filter === "battery" || S.filter === "weak" || S.filter === "wifi") return false;
  if (S.filter === "thread" && !st.live.some(m => nodeNetwork(m.n).thread)) return false;
  if (S.search && !(it.g.name + " " + (roomName(it.g.room) || "")).toLowerCase().includes(S.search.toLowerCase())) return false;
  return true;
}
export const TYPE_SECTIONS = [["light", "Lights"], ["plug", "Plugs & energy"], ["climate", "Climate"], ["sensor", "Sensors"], ["secure", "Locks & covers"], ["switch", "Switches & buttons"], ["other", "Other"]];
export const DEVICE_ICONS = [["light", "Light"], ["plug", "Plug"], ["switch", "Switch"], ["energy", "Energy"], ["lock", "Lock"], ["cover", "Blind"],
  ["thermo", "Thermostat"], ["temp", "Temperature"], ["humid", "Humidity"], ["air", "Air"], ["fan", "Fan"], ["contact", "Contact"],
  ["motion", "Motion"], ["lux", "Light level"], ["leak", "Leak"], ["smoke", "Smoke"], ["valve", "Valve"], ["bridge", "Bridge"], ["chip", "Other"],
  ["tv", "TV"], ["kitchen", "Kitchen"], ["garden", "Garden"], ["garage", "Garage"]];
// Icon and type can be overridden per device (device panel → Settings); otherwise they follow the device category.
export const nodeIconKey = n => prefs.nodeIcon[nkey(n.node_id)] || nodeSummary(n).cat;
const itemType = it => (it.kind === "node" && prefs.nodeType[nkey(it.n.node_id)]) || TYPE_OF_CAT[itemCat(it)] || "other";
export const TYPE_OF_CAT = { light: "light", plug: "plug", energy: "plug", temp: "climate", humid: "climate", air: "climate", thermo: "climate", fan: "climate",
  contact: "sensor", motion: "sensor", lux: "sensor", leak: "sensor", smoke: "sensor", lock: "secure", cover: "secure", valve: "secure", switch: "switch" };
// While a filter or search is active, groups are taken apart: every device is judged on its own
// (a group can be half Wi-Fi, half Thread). Group cards only appear when their own name matches the search.
const flattening = () => S.filter !== "all" || !!S.search;
export function overviewItems(forOrder) {
  const flat = !forOrder && flattening();
  const items = prefs.groups.filter(g => !flat || (S.filter === "all" && S.search && g.name.toLowerCase().includes(S.search.toLowerCase())))
    .map(g => ({ kind: "group", g, id: "g:" + g.id }));
  for (const n of S.nodes.values()) if (flat || forOrder || !nodeHiddenByGroups(n)) items.push({ kind: "node", n, id: nkey(n.node_id) });
  return items;
}
export const itemName = it => it.kind === "group" ? it.g.name : nodeName(it.n);
const itemCat = it => it.kind === "group" ? groupState(it.g).cat : nodeSummary(it.n).cat;
const itemOffline = it => it.kind === "group" ? groupState(it.g).offline > 0 : it.n.available === false;
function overviewHtml() {
  const all = [...S.nodes.values()];
  const offline = all.filter(n => n.available === false).length;
  const lowBat = all.filter(hasBatteryWarning).length, weak = all.filter(isWeak).length;
  const thread = all.filter(n => nodeNetwork(n).thread).length;
  const wifi = all.filter(n => nodeNetwork(n).wifi).length;
  // A filter chip is only shown when it narrows the list: not with 0 devices, and (for the network type)
  // not when every device is in it. All and the active filter always stay visible.
  const chip = (f, label, count, dot, hideIfAll) => f === "all" || S.filter === f || (count > 0 && !(hideIfAll && count === all.length))
    ? `<button class="chip ${S.filter === f ? "act" : ""}" data-act="filter" data-f="${f}">${dot ? `<span class="d" style="background:${dot}"></span>` : ""}${label} <b>${count}</b></button>` : "";
  const list = orderedItems().filter(filterItem);
  if (S.filter === "battery") { const perDay = typicalDrain(list.map(it => it.n)); list.sort(byKeys(it => batterySortKey(it.n, perDay))); }
  if (S.filter === "weak") list.sort(byKeys(it => weakSortKey(it.n)));
  if (S.filter === "offline") list.sort(byKeys(it => [offlineInfo(nkey(it.n.node_id)).since ?? Infinity, 0]));   // longest outage first
  const unfiltered = S.filter === "all" && !S.search;
  // [title, items, room, sectionKey]
  let sections;
  if (S.filter !== "all") sections = [[null, list, null, "__all"]];     // filters list devices without rooms and groups
  else if (prefs.groupBy === "room") {
    sections = prefs.rooms.map(r => [r.name, list.filter(it => itemRoom(it) === r.id), r, r.id]);
    sections.push(["Groups", list.filter(it => it.kind === "group" && !roomName(itemRoom(it))), null, "__groups"]);
    sections.push([prefs.rooms.length ? "No room" : null, list.filter(it => it.kind === "node" && !roomName(itemRoom(it))), null, "__none"]);
  } else if (prefs.groupBy === "type") {
    sections = TYPE_SECTIONS.map(([key, label]) => [label, list.filter(it => itemType(it) === key), null, "t:" + key]);
  } else sections = [[null, list, null, "__all"]];
  // empty rooms stay visible (as drop targets) unless a filter is active
  sections = sections.filter(sec => sec[1].length || (sec[2] && unfiltered));
  let body;
  if (!all.length) body = `<div class="empty"><h2>No devices yet</h2>Share a device from the app it is set up in (look for <i>Linked Matter apps & services</i> or <i>Turn on pairing mode</i> in its settings) and add the pairing code with <b>Add devices</b>.</div>`;
  else if (!list.length) body = `<div class="empty">Nothing matches this filter.</div>`;
  else body = sections.map(([title, items, room, key]) =>
    `<section class="sec" data-sec="${esc(key)}">${title ? (room ? `<div class="sechead clickable" data-act="room" data-r="${room.id}" draggable="${S.selecting ? "false" : "true"}" title="Click to edit · drag to reorder rooms">${icon(room.icon || "home")}${esc(title)}<span class="muted small">${items.length}</span>${icon("edit", "i pen")}</div>`
                     : `<div class="sechead">${esc(title)}<span class="muted small">${items.length}</span></div>`) : ""}<div class="grid">${items.map(it => it.kind === "group" ? groupCardHtml(it.g) : cardHtml(it.n)).join("")}${!items.length ? `<div class="dropzone">Drag devices here</div>` : ""}</div></section>`).join("");
  const gb = v => `<button class="${prefs.groupBy === v ? "act" : ""}" data-act="groupby" data-v="${v}">${{ none: "None", room: "Room", type: "Type" }[v]}</button>`;
  const prefsHint = prefs.groupBy === "room" && !prefs.rooms.length && all.length
    ? `<div class="small muted" style="margin:-4px 2px 10px">Tip: press <b>Select</b> to put several devices into a room at once, or to combine bulbs into a lamp group.</div>` : "";
  return `<div class="summary">
      ${chip("all", "All", all.length)}
      ${chip("offline", "Offline", offline, offline ? "var(--bad)" : "var(--off)")}
      ${chip("battery", "Battery warnings", lowBat, lowBat ? "var(--warn)" : "var(--off)")}
      ${chip("weak", "Weak connection", weak, weak ? "var(--warnbad)" : "var(--off)")}
      ${chip("thread", "Thread", thread, null, true)}
      ${chip("wifi", "Wi-Fi", wifi, null, true)}
      <span class="spacer"></span>
      ${S.filter === "all" ? `<span class="seglbl">Group by</span><div class="seg mini">${gb("room")}${gb("type")}${gb("none")}</div>` : ""}
      <button class="btn small ${S.selecting ? "primary" : ""}" data-act="selectmode">${S.selecting ? "Done" : "Select"}</button>
      <input class="search" id="search" placeholder="Search" value="${esc(S.search)}">
    </div>${prefsHint}${body}${S.selecting ? selBarHtml() : ""}`;
}
function selBarHtml() {
  const nodesSel = [...S.sel].filter(x => !x.startsWith("g:"));
  return `<div class="selbar">
    <b>${S.sel.size} selected</b>
    <span class="muted small">Move to</span>${roomSelectHtml(null, `data-act="bulkroom" ${S.sel.size ? "" : "disabled"}`, "Choose room…")}
    <button class="btn" data-act="mkgroup" ${nodesSel.length >= 2 ? "" : "disabled"} title="Combine bulbs/plugs into one lamp">Create group</button>
    <button class="btn ghost" data-act="selectmode">Cancel</button>
  </div>`;
}
function cardHtml(n) {
  const k = nkey(n.node_id);
  const sm = nodeSummary(n), p = powerInfo(n), net = nodeNetwork(n), ti = threadInfo(n);
  const offline = n.available === false;
  const shown = sm.items.filter(r => !(sm.on && r.ep === sm.on.ep && r.label === "State") && !prefs.cardHide[`${k}/${r.ep}/${r.label}`]);
  const items = shown.slice(0, 4);
  const more = shown.length - items.length;
  const stateHtml = items.length ? items.map(r =>
    `<div class="stline"><span class="lbl">${esc(r.multi ? r.multi + " · " + r.label : r.label)}</span><span class="val" ${r.cls ? `style="color:var(--${r.cls})"` : ""}>${r.swatch ? `<span class="swatch" style="background:${r.swatch}"></span>` : ""}${esc(r.value)}${r.unit ? " " + esc(r.unit) : ""}</span></div>`
  ).join("") + (more > 0 ? `<div class="small muted">+${more} more</div>` : "")
    : sm.items.length ? "" : `<div class="small muted">${sm.eps.length ? "No live values" : "No visible endpoints"}</div>`;
  const tags = [];
  if (offline) tags.push(offlineChipHtml(k));
  if (p && p.battery) {
    const est = batteryEst(k, p);
    tags.push(batteryChipHtml(k, p));
  }
  else if (p && p.wired) tags.push(`<span class="tag" title="Mains powered">${icon("mains")}Mains</span>`);
  const grp = prefs.groups.find(g => g.members.some(m => m.startsWith(k + "/")));
  if (grp) tags.push(`<span class="tag" title="Member of group ${esc(grp.name)}">${icon("layers")}${esc(grp.name)}</span>`);
  const link = linkTagHtml(n, k, false); if (link) tags.push(link);
  const web = webuiChipHtml(k); if (web) tags.push(web);
  // Battery warnings / Weak connection / Offline: the card shows only that topic (what the chip's tooltip shows)
  const focus = S.filter === "battery" && p && p.battery ? "battery" : S.filter === "weak" ? "link" : S.filter === "offline" ? "offline" : null;
  if (focus) {
    const body = focus === "offline" ? offlineBodyHtml(k) : focus === "battery" ? batteryBodyHtml(k) : linkBodyHtml(k, net.thread ? "thread" : "wifi", S.linksAll.has(k), 'data-act="linksall"', false);
    const vend = [A(n, 0, 40, 1), A(n, 0, 40, 3)].filter(Boolean).join(" · ");
    return `<div class="card ${offline && focus !== "offline" ? "offline" : ""}" data-act="open" data-n="${k}" data-item="${k}" draggable="false">
    <div class="card-top">
      <div class="ico">${icon(nodeIconKey(n))}</div>
      <div style="flex:1;min-width:0"><div class="title">${esc(nodeName(n))}</div><div class="sub">${esc(vend || "Node " + k)}</div></div>
    </div>
    ${body}
  </div>`;
  }
  const vendor = [A(n, 0, 40, 1), A(n, 0, 40, 3)].filter(Boolean).join(" · ");
  const picked = S.sel.has(k);
  const coverEp = sm.eps.find(ep => has(n, ep, 258));
  const toggle = S.selecting ? `<span class="check">${picked ? icon("check") : ""}</span>`
    : coverEp !== undefined ? `<div class="seg mini"><button data-act="cmd" data-n="${k}" data-ep="${coverEp}" data-cl="258" data-c="UpOrOpen" title="Open" ${offline ? "disabled" : ""}>${icon("up")}</button><button data-act="cmd" data-n="${k}" data-ep="${coverEp}" data-cl="258" data-c="DownOrClose" title="Close" ${offline ? "disabled" : ""}>${icon("down")}</button></div>`
    : sm.on ? `<button class="sw ${sm.on.on ? "on" : ""} ${S.busy.has(`${k}/${sm.on.ep}/toggle`) ? "busy" : ""}" ${S.busy.has(`${k}/${sm.on.ep}/toggle`) ? "disabled aria-busy=\"true\"" : ""} data-act="toggle" data-n="${k}" data-ep="${sm.on.ep}" ${offline ? "disabled" : ""} title="Toggle"></button>` : "";
  return `<div class="card ${offline ? "offline" : ""} ${picked ? "sel" : ""}" data-act="${S.selecting ? "pick" : "open"}" data-n="${k}" data-item="${k}" draggable="${S.selecting ? "false" : "true"}">
    <div class="card-top">
      <div class="ico ${sm.on && sm.on.on ? "on" : ""}">${icon(nodeIconKey(n))}</div>
      <div style="flex:1;min-width:0"><div class="title">${esc(nodeName(n))}</div><div class="sub">${esc(vendor || "Node " + k)}</div></div>
      ${toggle}
    </div>
    <div class="state">${stateHtml}</div>
    ${["offline", "battery", "weak"].includes(S.filter) ? "" : `<div class="meta">${tags.join("")}</div>`}
  </div>`;
}

export function dashBtn(k, ep, label) {
  const key = `${k}/${ep}/${label}`, hidden = !!prefs.cardHide[key];
  return `<button class="histbtn ${hidden ? "" : "on"}" data-act="cardhide" data-key="${esc(key)}" title="${hidden ? "Hidden on the dashboard — click to show" : "Shown on the dashboard — click to hide"}">${icon(hidden ? "eyeoff" : "eye")}</button>`;
}
