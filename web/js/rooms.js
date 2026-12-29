import { prefs } from "./prefs.js";
import { S, nkey } from "./state.js";
import { A, endpoints, has, nodeName } from "./model.js";
import { batteryClass, batteryHtml, powerInfo } from "./battery.js";
import { categoryFor, coverClosed, coverText, epTitle, epVisible } from "./describe.js";
import { esc, icon } from "./icons.js";
import { busy, invoke } from "./commands.js";
import { askText } from "./layers.js";
import { colorCaps, colorName, ctRange, ctSliderHtml, groupColorLights, kelvin, lightColor, sameColor, swatchBg } from "./color.js";

/* ---------- rooms & groups ---------- */
export const uid = () => Math.random().toString(36).slice(2, 9);
export const roomName = id => id ? (prefs.rooms.find(r => r.id === id) || {}).name : undefined;
export const groupById = id => prefs.groups.find(g => g.id === id);
const groupOfMember = key => prefs.groups.find(g => g.members.includes(key));
export const itemRoom = it => it.kind === "group" ? it.g.room : prefs.nodeRoom[nkey(it.n.node_id)];
export function nodeHiddenByGroups(n) {
  const k = nkey(n.node_id);
  const eps = endpoints(n).filter(ep => epVisible(n, ep));
  return eps.length > 0 && eps.every(ep => { const g = groupOfMember(`${k}/${ep}`); return g && g.collapse !== false; });
}
export function memberEp(n) {
  const eps = endpoints(n).filter(ep => epVisible(n, ep));
  return eps.find(ep => has(n, ep, 6)) ?? eps[0] ?? endpoints(n).find(e => e > 0) ?? 0;
}
export async function newRoom() {
  const name = await askText("New room");
  if (!name || !name.trim()) return null;
  const r = { id: uid(), name: name.trim() }; prefs.rooms.push(r); return r.id;
}
export function roomSelectHtml(cur, attrs, placeholder) {
  return `<select class="sel" ${attrs}>${placeholder ? `<option value="" selected disabled>${esc(placeholder)}</option><option value="__none">No room</option>` : `<option value="">No room</option>`}
    ${prefs.rooms.map(r => `<option value="${r.id}" ${!placeholder && r.id === cur ? "selected" : ""}>${esc(r.name)}</option>`).join("")}<option value="__new">+ New room…</option></select>`;
}
// Device panel → Settings: room, group and how long actions wait for the device.
// (Name, type and icon: click the name at the top → openDevice.)
export function deviceSettingsHtml(n) {
  const k = nkey(n.node_id);
  return `<div class="box"><h3>Settings</h3><div class="setgrid">
      <label>Room</label>${roomSelectHtml(prefs.nodeRoom[k], `data-act="noderoom" data-n="${k}"`)}
      <label>Group</label>${groupSelectHtml(n)}
      <label>Action timeout</label><div class="row"><input class="txt num" type="number" min="1" max="300" step="1" data-act="nodetimeout" data-n="${k}" value="${esc(prefs.nodeTimeout[k] ?? "")}" placeholder="${Number(prefs.cmdTimeout) || 5}">
        <span class="small muted">s · ${prefs.nodeTimeout[k] ? "this device" : `default from Settings`}</span></div>
    </div></div>`;
}
function groupSelectHtml(n) {
  const k = nkey(n.node_id), cur = prefs.groups.find(g => g.members.some(m => m.startsWith(k + "/")));
  return `<select class="sel" data-act="ngroup" data-n="${k}"><option value="">None</option>
    ${prefs.groups.map(g => `<option value="${g.id}" ${cur === g ? "selected" : ""}>${esc(g.name)}</option>`).join("")}<option value="__new">+ New group…</option></select>`;
}
export function groupState(g) {
  const members = g.members.map(key => { const [k, ep] = key.split("/"); return { key, k, ep: Number(ep), n: S.nodes.get(k) || null }; });
  const live = members.filter(m => m.n);
  const covers = live.filter(m => has(m.n, m.ep, 258));
  const lights = live.filter(m => !has(m.n, m.ep, 258) && has(m.n, m.ep, 6));
  const ons = lights.filter(m => A(m.n, m.ep, 6, 0) === true);
  const lv = ons.map(m => A(m.n, m.ep, 8, 0)).filter(v => typeof v === "number");
  const ctCap = lights.filter(m => has(m.n, m.ep, 768) && colorCaps(m.n, m.ep).ct);
  const cts = ctCap.filter(m => lightColor(m.n, m.ep)?.ct != null);        // lights showing white right now
  const ctAvg = cts.length ? Math.round(cts.reduce((x, m) => x + lightColor(m.n, m.ep).ct, 0) / cts.length) : null;
  const colorOf = ons.filter(m => has(m.n, m.ep, 768)).map(m => lightColor(m.n, m.ep)).filter(Boolean);
  // per-member state text + "odd one out" detection
  for (const m of live) {
    if (has(m.n, m.ep, 258)) { m.closed = coverClosed(m.n, m.ep); m.text = coverText(m.closed); m.sig = m.closed == null ? "?" : m.closed <= 1 ? "open" : m.closed >= 99 ? "closed" : "mid:" + Math.round(m.closed / 5); }
    else if (has(m.n, m.ep, 6)) { const on = A(m.n, m.ep, 6, 0) === true, l = A(m.n, m.ep, 8, 0); m.text = on ? (typeof l === "number" ? Math.round(l / 254 * 100) + "%" : "On") : "Off"; m.sig = on ? "on" : "off"; }
    else { m.text = "—"; m.sig = "?"; }
    if (m.n.available === false) m.text = "offline";
  }
  const counts = {}; for (const m of live) counts[m.sig] = (counts[m.sig] || 0) + 1;
  const majority = Object.entries(counts).sort((x, y) => y[1] - x[1])[0];
  const mixed = Object.keys(counts).length > 1;
  for (const m of live) m.odd = mixed && majority && m.sig !== majority[0] && !(counts[m.sig] === majority[1]);
  if (mixed && majority && Object.values(counts).filter(c => c === majority[1]).length > 1) for (const m of live) m.odd = true; // tie: flag all
  const closedVals = covers.map(m => m.closed).filter(v => v != null);
  return {
    members, live, covers, lights, isCover: covers.length > 0 && covers.length >= lights.length, mixed,
    on: ons.length > 0, onCount: ons.length,
    level: lv.length ? Math.round(lv.reduce((x, y) => x + y, 0) / lv.length) : null,
    hasLevel: lights.some(m => has(m.n, m.ep, 8)), hasCt: ctCap.length > 0,
    ct: ctAvg,
    ctMin: Math.max(153, ...ctCap.map(m => ctRange(m.n, m.ep)[0])),
    ctMax: Math.min(500, ...ctCap.map(m => ctRange(m.n, m.ep)[1])),
    hasColor: lights.some(m => has(m.n, m.ep, 768) && (colorCaps(m.n, m.ep).hs || colorCaps(m.n, m.ep).xy)), colors: colorOf,
    closed: closedVals.length ? Math.round(closedVals.reduce((x, y) => x + y, 0) / closedVals.length) : null,
    offline: live.filter(m => m.n.available === false).length + (members.length - live.length),
    cat: live.length ? categoryFor(live[0].n, live[0].ep) : "light",
  };
}
function groupSummary(st) {
  if (st.isCover) {
    if (!st.covers.length) return { text: "—" };
    if (!st.mixed) return { text: coverText(st.closed) };
    const c = {}; for (const m of st.covers) c[m.text] = (c[m.text] || 0) + 1;
    return { text: "Mixed", detail: Object.entries(c).map(([t, n]) => `${n} ${t.toLowerCase()}`).join(" · "), warn: true };
  }
  if (!st.on) return { text: "Off" };
  return st.onCount === st.lights.length ? { text: "On", ok: true } : { text: `On (${st.onCount}/${st.lights.length})`, ok: true, detail: `${st.lights.length - st.onCount} off`, warn: true };
}
function groupSubtitle(st) {
  const names = st.members.map(m => m.n ? nodeName(m.n) : "missing device");
  const uniq = [...new Set(names)];
  return uniq.length === 1 ? `${names.length} × ${uniq[0]}` : names.join(", ");
}
export async function groupEach(g, fn, list) {
  const st = groupState(g);
  await Promise.all((list ? st[list] : st.live).filter(m => m.n.available !== false).map(m => fn(m)));
}
export async function groupPower(g, on) {                    // each light flips once it confirmed
  await busy(`g:${g.id}/toggle`, () => groupEach(g, async m => { if (await invoke(m.k, m.ep, 6, on ? "On" : "Off")) m.n.attributes[`${m.ep}/6/0`] = on; }, "lights"));
}
export function groupCardHtml(g) {
  const st = groupState(g), id = "g:" + g.id, picked = S.sel.has(id), sum = groupSummary(st);
  const lines = [];
  if (st.isCover) {
    lines.push(`<div class="stline"><span class="lbl">Position</span><span class="val" style="color:var(--${sum.warn ? "warn" : "text"})">${esc(sum.text)}</span></div>`);
    if (sum.detail) lines.push(`<div class="stline"><span class="lbl"></span><span class="small" style="color:var(--warn)">${esc(sum.detail)}</span></div>`);
  } else if (st.on && st.onCount < st.lights.length) {
    lines.push(`<div class="stline"><span class="lbl">State</span><span class="val" style="color:var(--warn)">${st.onCount} of ${st.lights.length} on</span></div>`);
  }
  if (!st.isCover && st.on && st.level != null) lines.push(`<div class="stline"><span class="lbl">Level</span><span class="val">${Math.round(st.level / 254 * 100)} %</span></div>`);
  if (!st.isCover && st.on && st.hasColor && st.colors.length) {
    const one = st.colors.every(c => sameColor(c, st.colors[0]));
    lines.push(`<div class="stline"><span class="lbl">Color</span><span class="val"><span class="swatch" style="background:${swatchBg(st.colors)}"></span>${one ? esc(colorName(st.colors[0])) : "Mixed"}</span></div>`);
  } else if (!st.isCover && st.on && st.ct) lines.push(`<div class="stline"><span class="lbl">Color temp</span><span class="val">${kelvin(st.ct)} K</span></div>`);
  const tags = [...(st.offline ? [`<span class="tag bad" data-nt="goffline" data-nk="${esc(g.id)}"><span class="sdot" style="background:var(--bad)"></span>${st.offline} offline</span>`] : []),
                `<span class="tag info">Group · ${st.members.length}</span>`];
  const low = st.live.map(m => powerInfo(m.n)).filter(p => p && p.battery && ["warn", "bad"].includes(batteryClass(p)));
  if (low.length) tags.push(`<span class="tag warn">${low.length} low battery</span>`);
  const ctl = S.selecting ? `<span class="check">${picked ? icon("check") : ""}</span>`
    : st.isCover ? `<div class="seg mini"><button data-act="gcover" data-g="${g.id}" data-c="UpOrOpen" title="Open all">${icon("up")}</button><button data-act="gcover" data-g="${g.id}" data-c="DownOrClose" title="Close all">${icon("down")}</button></div>`
    : `<button class="sw ${st.on ? "on" : ""} ${S.busy.has(`g:${g.id}/toggle`) ? "busy" : ""}" ${S.busy.has(`g:${g.id}/toggle`) ? "disabled aria-busy=\"true\"" : ""} data-act="gtoggle" data-g="${g.id}" ${st.lights.length && st.offline < st.members.length ? "" : "disabled"} title="Toggle all"></button>`;
  return `<div class="card ${st.offline === st.members.length ? "offline" : ""} ${picked ? "sel" : ""}" data-act="${S.selecting ? "pick" : "opengroup"}" data-g="${g.id}" data-item="${id}" draggable="${S.selecting ? "false" : "true"}">
    <div class="card-top">
      <div class="ico ${!st.isCover && st.on ? "on" : ""}">${icon(st.cat)}</div>
      <div style="flex:1;min-width:0"><div class="title">${esc(g.name)}</div><div class="sub">${esc(groupSubtitle(st))}</div></div>
      ${ctl}
    </div>
    <div class="state">${lines.join("")}</div>
    <div class="meta">${tags.join("")}</div>
  </div>`;
}
export function groupDrawerHtml(g) {
  const st = groupState(g), id = g.id, sum = groupSummary(st);
  const ctrls = [], off = st.members.length > 0 && st.offline >= st.members.length, dis = off ? "disabled" : "";
  if (st.covers.length) {
    ctrls.push(`<div class="ctl"><span class="lbl">Position</span><div class="seg"><button data-act="gcover" data-g="${id}" data-c="UpOrOpen" ${dis}>Open all</button><button data-act="gcover" data-g="${id}" data-c="StopMotion" ${dis}>Stop</button><button data-act="gcover" data-g="${id}" data-c="DownOrClose" ${dis}>Close all</button></div></div>`);
    ctrls.push(`<div class="ctl"><span class="lbl">Open %</span><input class="grow" type="range" min="0" max="100" value="${st.closed == null ? 0 : 100 - st.closed}" data-act="gcoverpos" data-g="${id}" ${dis}><span class="val">${st.closed == null ? "—" : 100 - st.closed + "%"}</span></div>`);
  }
  if (st.lights.length) {
    ctrls.push(`<div class="ctl"><span class="lbl">Power</span><button class="sw ${st.on ? "on" : ""} ${S.busy.has(`g:${id}/toggle`) ? "busy" : ""}" ${S.busy.has(`g:${id}/toggle`) ? "disabled aria-busy=\"true\"" : ""} data-act="gtoggle" data-g="${id}" ${dis}></button>${st.onCount > 0 && st.onCount < st.lights.length ? `<span class="spacer"></span><div class="seg"><button data-act="gon" data-g="${id}" ${dis}>All on</button><button data-act="goff" data-g="${id}" ${dis}>All off</button></div>` : ""}</div>`);
    if (st.hasLevel) ctrls.push(`<div class="ctl"><span class="lbl">Brightness</span><input class="grow" type="range" min="1" max="254" value="${st.level ?? 127}" data-act="glevel" data-g="${id}" ${dis}><span class="val">${st.level != null ? Math.round(st.level / 254 * 100) + "%" : "—"}</span></div>`);
    if (st.hasCt) ctrls.push(`<div class="ctl"><span class="lbl">Color temp</span>${ctSliderHtml(`data-act="gct" data-g="${id}" ${dis}`, st.ctMin, st.ctMax, st.ct)}</div>`);
    if (st.hasColor) { const cols = groupColorLights(st).map(m => lightColor(m.n, m.ep)), one = cols.length && cols.every(c => sameColor(c, cols[0]));
      ctrls.push(`<div class="ctl"><span class="lbl">Color</span><button class="colorbtn" data-act="gcolorpick" data-g="${id}" ${dis} style="background:${swatchBg(cols)}" title="Choose colors" aria-label="Choose colors"></button><span class="small muted">${one ? esc(colorName(cols[0])) : cols.some(Boolean) ? "Mixed" : ""}</span></div>`); }
  }
  if (!ctrls.length) ctrls.push(`<div class="small muted">These devices have no shared controls.</div>`);
  const inGroup = new Set(g.members);
  const wantCover = st.isCover;
  const candidates = [...S.nodes.values()].flatMap(n => endpoints(n).filter(ep => ep > 0 && (has(n, ep, 258) || has(n, ep, 6)) && epVisible(n, ep)).map(ep => ({ n, ep, key: `${nkey(n.node_id)}/${ep}`, cover: has(n, ep, 258) })))
    .filter(c => !inGroup.has(c.key)).sort((x, y) => (y.cover === wantCover) - (x.cover === wantCover) || nodeName(x.n).localeCompare(nodeName(y.n)));
  const rows = st.members.map(m => {
    if (!m.n) return `<div class="mrow"><span class="nm muted">Removed device (${esc(m.key)})</span><button class="iconbtn" data-act="gremove" data-g="${id}" data-m="${esc(m.key)}" title="Remove from group">${icon("x")}</button></div>`;
    const p = powerInfo(m.n), room = roomName(prefs.nodeRoom[m.k]);
    return `<div class="mrow">
      <span class="sdot" style="background:var(--${m.n.available === false ? "bad" : "ok"})" title="${m.n.available === false ? "Offline" : "Online"}"></span>
      <span class="nm" data-act="open" data-n="${m.k}">${esc(nodeName(m.n))}${endpoints(m.n).filter(e => epVisible(m.n, e)).length > 1 ? ` <span class="muted small">· ${esc(epTitle(m.n, m.ep))}</span>` : ""}${room && room !== roomName(g.room) ? ` <span class="muted small">· ${esc(room)}</span>` : ""}</span>
      ${p && p.battery ? batteryHtml(p) : ""}
      ${m.odd ? `<span class="tag warn" title="Differs from the other members">${esc(m.text)}</span>` : `<span class="small ${m.sig === "off" || m.text === "offline" ? "muted" : ""}" style="min-width:58px;text-align:right">${esc(m.text)}</span>`}
      <button class="iconbtn" data-act="gremove" data-g="${id}" data-m="${esc(m.key)}" title="Remove from group">${icon("x")}</button>
    </div>`;
  }).join("");
  const del = S.confirm === "gdel:" + id;
  return `<div class="dhead">
      <div class="ico ${!st.isCover && st.on ? "on" : ""}">${icon(st.cat)}</div>
      <div style="flex:1;min-width:0">
        <div class="title namehead" style="font-size:17px" data-act="grename" data-g="${id}" title="Click to rename">${esc(g.name)}${icon("edit", "i pen")}</div>
        <div class="row small" style="margin-top:4px">
          ${st.offline ? `<span class="tag bad"><span class="sdot" style="background:var(--bad)"></span>${st.offline} offline</span>` : `<span class="tag ok"><span class="sdot" style="background:var(--ok)"></span>All online</span>`}
          <span class="tag info">Group · ${st.members.length} devices</span>
          ${sum.warn ? `<span class="tag warn">${esc(sum.detail || sum.text)}</span>` : ""}
        </div>
      </div>
      <button class="iconbtn" data-act="close" title="Close">${icon("x")}</button>
    </div>
    <div class="dbody">
      <div class="box inlinesel"><label>Room</label>${roomSelectHtml(g.room, `data-act="groom" data-g="${id}"`)}
        <label style="margin-left:6px;display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" data-act="gcollapse" data-g="${id}" ${g.collapse !== false ? "checked" : ""}> Hide members on the dashboard</label></div>
      <div class="ep${off ? " offline" : ""}"><div class="epbody" style="padding-top:13px">${ctrls.join("")}</div></div>
      <div class="box"><h3>Members${st.mixed ? `<span class="spacer"></span><span class="small" style="color:var(--warn);font-weight:550">not all the same</span>` : ""}</h3>${rows}
        ${candidates.length ? `<div class="row" style="margin-top:10px"><select class="sel" data-act="gadd" data-g="${id}"><option value="">+ Add a device…</option>${candidates.map(c => `<option value="${c.key}">${esc(nodeName(c.n))}${endpoints(c.n).filter(e => epVisible(c.n, e)).length > 1 ? " · " + esc(epTitle(c.n, c.ep)) : ""}${groupOfMember(c.key) ? " (in " + esc(groupOfMember(c.key).name) + ")" : ""}</option>`).join("")}</select></div>` : ""}
        <p class="small muted" style="margin:10px 0 0">The group lives in this viewer only. Commands are sent to every member at the same time.</p>
      </div>
      <div class="row"><button class="btn danger" data-act="gdelete" data-g="${id}">${del ? "Click again to remove the group" : "Remove group"}</button></div>
    </div>`;
}
