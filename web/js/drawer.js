import { backend, prefs } from "./prefs.js";
import { toJSON } from "./json.js";
import { S, nkey } from "./state.js";
import { A, DT, F, ROLE, UTILITY_DT, attrName, clName, clustersOf, deviceTypes, endpoints, ipv4FromB64, ipv6FromB64, nodeName, nodeNetwork, threadInfo, toHex } from "./model.js";
import { linkTagHtml } from "./link.js";
import { connLogHtml, offlineChipHtml } from "./offline.js";
import { batteryChipHtml, batteryClass, batteryHtml, powerInfo, runtimeHtml } from "./battery.js";
import { FANMODE, SYSMODE, categoryFor, describe, epTitle, epVisible, r1 } from "./describe.js";
import { esc, icon } from "./icons.js";
import { dashBtn, dragging, nodeIconKey, nodeSummary } from "./render.js";
import { nodeByExt } from "./graph.js";
import { spin } from "./commands.js";
import { NAV, layerClosed, layerOpened } from "./layers.js";
import { deviceSettingsHtml, groupDrawerHtml } from "./rooms.js";
import { HIST, chartBlock, histBtn, rangeRowHtml } from "./chart.js";
import { colorCss, colorName, ctSliderHtml } from "./color.js";

/* ---------- detail drawer ---------- */
// Web interface of a device (asked from the helper, which tries the addresses the device reports): k -> {url, ts}
const webui = new Map();
function webuiRow(k) {
  if (!backend) return null;
  const c = webui.get(k);
  if (!c || (c.ts && Date.now() - c.ts > 300e3)) {
    webui.set(k, { pending: true });
    fetch(`api/webui/${encodeURIComponent(k)}`).then(r => r.ok ? r.json() : { url: null }).catch(() => ({ url: null }))
      .then(j => { webui.set(k, { url: j.url || null, ts: Date.now() }); if (S.selected === k) renderDrawer(); });
  }
  const v = webui.get(k);
  if (v.pending) return ["Web interface", `<span class="muted">Checking …</span>`];
  if (!v.url) return null;
  const host = v.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return ["Web interface", `<a class="weblink" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${esc(host)}${icon("extlink", "i")}</a>`];
}

export function renderDrawer() {
  const dr = document.getElementById("drawer"), scrim = document.getElementById("scrim");
  const g = S.selected && S.selected.startsWith("g:") ? prefs.groups.find(x => "g:" + x.id === S.selected) : null;
  const n = !g && S.selected ? S.nodes.get(S.selected) : null;
  dr.classList.toggle("open", !!(n || g)); scrim.classList.toggle("open", !!(n || g));
  if (!!(n || g) !== NAV.drawer) { NAV.drawer = !!(n || g); if (NAV.drawer) layerOpened(); else layerClosed(); }   // back navigation
  if (!n && !g) { dr.innerHTML = ""; return; }
  if (dragging) return;
  const ae = document.activeElement;
  if (ae && dr.contains(ae) && (ae.tagName === "SELECT" || (ae.tagName === "INPUT" && ae.type !== "range"))) return;
  const body = dr.querySelector(".dbody"); const scroll = body ? body.scrollTop : 0;
  dr.innerHTML = g ? groupDrawerHtml(g) : drawerHtml(n);
  const nb = dr.querySelector(".dbody"); if (nb) nb.scrollTop = scroll;
}
function drawerHtml(n) {
  const k = nkey(n.node_id), p = powerInfo(n), net = nodeNetwork(n), ti = threadInfo(n);
  const offline = n.available === false;
  const all = endpoints(n);
  const vis = all.filter(ep => epVisible(n, ep));
  const hid = all.filter(ep => !epVisible(n, ep));
  const sm = nodeSummary(n);

  const info = [
    ["Manufacturer", A(n, 0, 40, 1)], ["Product", A(n, 0, 40, 3)],
    ["Device type", [...new Set(all.flatMap(ep => deviceTypes(n, ep)).filter(t => !UTILITY_DT.has(t)).map(t => DT[t] || "0x" + t.toString(16)))].join(", ")],
    ["Firmware", A(n, 0, 40, 10)], ["Hardware", A(n, 0, 40, 8)], ["Serial", A(n, 0, 40, 15)],
    ["Node ID", k], ["Added", n.date_commissioned ? new Date(n.date_commissioned).toLocaleString() : null],
    ["Last interview", n.last_interview ? new Date(n.last_interview).toLocaleString() : null],
  ].filter(r => r[1] != null && r[1] !== "");

  let power = "";
  if (p) {
    const rows = [];
    if (p.battery) {
      rows.push(["Battery", (p.pct != null ? `<span class="bat ${batteryClass(p)}">${p.pct} %</span>` : batteryHtml(p)) + histBtn(`${k}/${p.ep}/47/12`, nodeName(n) + " · Battery")]);
      const rt = runtimeHtml(k, p);
      if (rt) rows.push(["Runtime", rt]);
      if (p.voltage) rows.push(["Voltage", p.voltage.toFixed(2) + " V"]);
      if (p.level != null) rows.push(["Charge level", ["OK", "Warning", "Critical"][p.level] || p.level]);
      if (p.replace) rows.push(["Type", esc(p.replace) + (p.qty > 1 ? ` × ${p.qty}` : "")]);
      if (p.rechargeable && p.charge != null) rows.push(["Charging", ["Unknown", "Charging", "Full", "Not charging"][p.charge] || p.charge]);
    } else rows.push(["Source", p.wired ? "Mains" : esc(p.desc || "Unknown")]);
    const bs = `${k}/${p.ep}/47/12`;
    power = `<div class="box"><h3>Power</h3><div class="kv">${rows.map(r => `<div class="k">${r[0]}</div><div class="v">${r[1]}</div>`).join("")}</div>${p.battery && prefs.tracked[bs] ? chartBlock(bs, "Battery", "%") : ""}</div>`;
  }

  let netBox = "";
  if (net.thread || net.wifi) {
    const rows = [];
    if (net.thread) {
      rows.push(["Network", "Thread" + (ti.name ? ` · ${esc(ti.name)}` : "")]);
      if (ti.role != null) rows.push(["Role", ROLE[ti.role]]);
      if (ti.channel != null) rows.push(["Channel", ti.channel]);
      if (ti.rloc16 != null) rows.push(["RLOC16", "0x" + Number(ti.rloc16).toString(16).padStart(4, "0")]);
      if (ti.ext) rows.push(["Ext. address", `<span class="mono">${ti.ext}</span>`]);
      if (Array.isArray(ti.neighbors)) {
        const parent = ti.role === 2 || ti.role === 3 ? ti.neighbors.find(x => !F(x, 13, "isChild")) : null;
        rows.push(["Neighbors", ti.neighbors.length]);
        if (parent) {
          const pe = toHex(F(parent, 0, "extAddress")); const pn = nodeByExt(pe);
          const rssi = F(parent, 6, "averageRssi") ?? F(parent, 7, "lastRssi");
          rows.push(["Parent", `${esc(pn ? nodeName(pn) : S.brNames.get(pe) || "Router " + pe)}${rssi != null ? ` · ${rssi} dBm` : ""}`]);
        }
      }
    } else {
      rows.push(["Network", "Wi-Fi"]);
      const rssi = A(n, 0, 54, 4); if (typeof rssi === "number") rows.push(["Signal", rssi + " dBm"]);
      const ch = A(n, 0, 54, 3); if (ch != null) rows.push(["Channel", ch]);
    }
    const ifs = A(n, 0, 51, 0);
    if (Array.isArray(ifs)) {
      const v4 = ifs.flatMap(i => (F(i, 5, "IPv4Addresses") || []).map(ipv4FromB64)).filter(Boolean);
      if (v4.length) rows.push(["IPv4", `<span class="mono">${v4.map(esc).join("<br>")}</span>`]);
      const ips = ifs.flatMap(i => (F(i, 6, "IPv6Addresses") || []).map(ipv6FromB64)).filter(Boolean);
      if (ips.length) rows.push(["IPv6", `<span class="mono">${ips.map(esc).join("<br>")}</span>`]);
    }
    const wr = webuiRow(k); if (wr) rows.push(wr);
    netBox = `<div class="box"><h3>Network<span class="spacer"></span>${net.thread ? `<button class="btn ghost small" data-act="refreshnode" data-n="${k}">${icon("refresh")}Refresh</button>` : ""}</h3><div class="kv">${rows.map(r => `<div class="k">${r[0]}</div><div class="v">${r[1]}</div>`).join("")}</div></div>`;
  }

  const epHtml = vis.length ? vis.map(ep => endpointHtml(n, ep, true)).join("")
    : `<div class="box muted small">No endpoints with controls or sensor values. Hidden endpoints are listed below.</div>`;
  const hidHtml = hid.length ? `<div class="box"><h3>Hidden endpoints <span class="muted small">(${hid.length})</span></h3>
      <div class="hiddenlist">${hid.map(ep => `<button class="btn small" data-act="vis" data-n="${k}" data-ep="${ep}" data-v="show" title="Show">${icon("eye")}${ep} · ${esc(epTitle(n, ep))}</button>`).join("")}</div>
      ${hid.map(ep => S.openEps.has(`${k}/${ep}`) ? endpointHtml(n, ep, false) : "").join("")}
      <p class="small muted" style="margin:10px 0 0">Endpoint 0 and power/OTA helper endpoints are hidden by default. Click one to pin it to the list above.</p></div>` : "";

  const ctrlSm = sm.on ? `<button class="sw ${sm.on.on ? "on" : ""} ${S.busy.has(`${k}/${sm.on.ep}/toggle`) ? "busy" : ""}" ${S.busy.has(`${k}/${sm.on.ep}/toggle`) ? "disabled aria-busy=\"true\"" : ""} data-act="toggle" data-n="${k}" data-ep="${sm.on.ep}" ${offline ? "disabled" : ""}></button>` : "";
  return `<div class="dhead">
      <div class="ico ${sm.on && sm.on.on ? "on" : ""}">${icon(nodeIconKey(n))}</div>
      <div style="flex:1;min-width:0">
        <div class="title namehead" style="font-size:17px" data-act="devedit" data-n="${k}" title="Click to edit name, icon and type">${esc(nodeName(n))}${icon("edit", "i pen")}</div>
        <div class="row small" style="margin-top:4px">
          ${offline ? offlineChipHtml(k) : ""}
          ${p && p.battery ? batteryChipHtml(k, p) : ""}
          ${linkTagHtml(n, k, true)}
        </div>
      </div>
      ${ctrlSm}
      <button class="iconbtn" data-act="close" title="Close">${icon("x")}</button>
    </div>
    <div class="dbody">
      ${deviceSettingsHtml(n)}
      ${rangeRowHtml(k)}
      ${epHtml}
      ${power}
      ${netBox}
      ${connLogHtml(k)}
      <div class="box"><h3>Device</h3><div class="kv">${info.map(r => `<div class="k">${r[0]}</div><div class="v">${esc(r[1])}</div>`).join("")}</div>
        <div class="row" style="margin-top:12px">
          <button class="btn small" data-act="identify" data-n="${k}" ${S.busy.has(k + "/identify") ? "disabled" : ""}>${spin(k + "/identify")}Identify</button>
          <button class="btn small" data-act="ping" data-n="${k}" ${S.busy.has(k + "/ping") ? "disabled" : ""}>${spin(k + "/ping")}Ping</button>
          <button class="btn small" data-act="interview" data-n="${k}">Re-interview</button>
          <button class="btn small ghost" data-act="rawall" data-n="${k}">${icon("code")}All attributes (incl. endpoint 0)</button>
        </div>
        ${S.openRaw.has(k + "/*") ? `<div style="margin-top:10px">${all.map(ep => `<div class="small" style="font-weight:650;margin:10px 0 6px">Endpoint ${ep} · ${esc(epTitle(n, ep))}</div>${rawHtml(n, ep)}`).join("")}</div>` : ""}
      </div>
      ${hidHtml}
    </div>`;
}
function endpointHtml(n, ep, visible) {
  const k = nkey(n.node_id), d = describe(n, ep), offline = n.available === false;
  const dis = offline ? "disabled" : "";
  const parts = [];
  // readings (sensors) — show non-control readings big
  const ctrlKinds = new Set(d.ctrls.map(c => c.k));
  const readOnly = d.readings.filter(r => !((ctrlKinds.has("onoff") && (r.label === "State" || r.label === "Level")) || (ctrlKinds.has("ct") && r.label === "Color temp") || (ctrlKinds.has("color") && r.label === "Color")));
  if (readOnly.length) parts.push(`<div class="readings">${readOnly.map(r => `<div><div class="small muted">${esc(r.label)}${dashBtn(k, ep, r.label)}${r.series ? histBtn(r.series, nodeName(n) + " · " + r.label) : ""}</div><div class="reading"><span class="big" ${r.cls ? `style="color:var(--${r.cls})"` : ""}>${esc(r.value)}</span><span class="muted">${esc(r.unit)}</span></div></div>`).join("")}</div>`);
  for (const r of readOnly) if (r.series && prefs.tracked[r.series]) parts.push(chartBlock(r.series, r.label, HIST[r.series.split("/").slice(2).join("/")].unit));
  for (const c of d.ctrls) {
    if (c.k === "onoff") parts.push(`<div class="ctl"><span class="lbl">Power</span><button class="sw ${c.on ? "on" : ""} ${S.busy.has(`${k}/${ep}/toggle`) ? "busy" : ""}" ${S.busy.has(`${k}/${ep}/toggle`) ? "disabled aria-busy=\"true\"" : ""} data-act="toggle" data-n="${k}" data-ep="${ep}" ${dis}></button><span class="spacer"></span><div class="seg"><button data-act="cmd" data-n="${k}" data-ep="${ep}" data-cl="6" data-c="On" ${dis}>On</button><button data-act="cmd" data-n="${k}" data-ep="${ep}" data-cl="6" data-c="Off" ${dis}>Off</button></div></div>`);
    if (c.k === "level") parts.push(`<div class="ctl"><span class="lbl">Brightness${dashBtn(k, ep, "Level")}</span><input class="grow" type="range" min="${c.mn}" max="${c.mx}" value="${c.lv}" data-act="level" data-n="${k}" data-ep="${ep}" ${dis}><span class="val">${c.pct}%</span></div>`);
    if (c.k === "ct") parts.push(`<div class="ctl"><span class="lbl">Color temp${ctrlKinds.has("color") ? "" : dashBtn(k, ep, "Color temp")}</span>${ctSliderHtml(`data-act="ct" data-n="${k}" data-ep="${ep}" ${dis}`, c.mn, c.mx, c.m)}</div>`);
    if (c.k === "color") parts.push(`<div class="ctl"><span class="lbl">Color${dashBtn(k, ep, "Color")}</span><button class="colorbtn" data-act="colorpick" data-n="${k}" data-ep="${ep}" ${dis} style="background:${colorCss(c.c)}" title="Choose a color" aria-label="Choose a color"></button><span class="small muted">${esc(colorName(c.c))}</span></div>`);
    if (c.k === "lock") {
      const confirm = S.confirm === `${k}/${ep}/unlock`;
      parts.push(`<div class="ctl"><span class="lbl">Lock</span><div class="seg"><button data-act="lock" data-n="${k}" data-ep="${ep}" ${dis} class="${c.ls === 1 ? "act" : ""}">Lock</button><button data-act="unlock" data-n="${k}" data-ep="${ep}" ${dis} class="${c.ls === 2 ? "act" : ""}" ${confirm ? 'style="color:var(--bad);font-weight:700"' : ""}>${confirm ? "Confirm unlock" : "Unlock"}</button></div></div>`);
    }
    if (c.k === "cover") parts.push(`<div class="ctl"><span class="lbl">Position</span><div class="seg"><button data-act="cmd" data-n="${k}" data-ep="${ep}" data-cl="258" data-c="UpOrOpen" ${dis}>Open</button><button data-act="cmd" data-n="${k}" data-ep="${ep}" data-cl="258" data-c="StopMotion" ${dis}>Stop</button><button data-act="cmd" data-n="${k}" data-ep="${ep}" data-cl="258" data-c="DownOrClose" ${dis}>Close</button></div></div>
      <div class="ctl"><span class="lbl">Open %</span><input class="grow" type="range" min="0" max="100" value="${c.pos == null ? 0 : 100 - c.pos}" data-act="cover" data-n="${k}" data-ep="${ep}" ${dis}><span class="val">${c.pos == null ? "—" : 100 - c.pos + "%"}</span></div>`);
    if (c.k === "thermo") {
      if (c.heat && typeof c.hs === "number") parts.push(`<div class="ctl"><span class="lbl">Heat to</span><button class="btn" data-act="setp" data-n="${k}" data-ep="${ep}" data-m="0" data-a="-5" ${dis}>−</button><span class="val" style="min-width:64px;text-align:center">${r1(c.hs / 100)} °C</span><button class="btn" data-act="setp" data-n="${k}" data-ep="${ep}" data-m="0" data-a="5" ${dis}>+</button></div>`);
      if (c.cool && typeof c.cs === "number") parts.push(`<div class="ctl"><span class="lbl">Cool to</span><button class="btn" data-act="setp" data-n="${k}" data-ep="${ep}" data-m="1" data-a="-5" ${dis}>−</button><span class="val" style="min-width:64px;text-align:center">${r1(c.cs / 100)} °C</span><button class="btn" data-act="setp" data-n="${k}" data-ep="${ep}" data-m="1" data-a="5" ${dis}>+</button></div>`);
      if (typeof c.sm === "number") {
        const opts = [0, 1, 3, 4, 7, 8].filter(m => (m === 3 ? c.cool : m === 4 ? c.heat : true));
        parts.push(`<div class="ctl"><span class="lbl">Mode</span><select class="sel" data-act="write" data-n="${k}" data-path="${ep}/513/28" ${dis}>${opts.map(m => `<option value="${m}" ${m === c.sm ? "selected" : ""}>${SYSMODE[m]}</option>`).join("")}${opts.includes(c.sm) ? "" : `<option selected value="${c.sm}">${SYSMODE[c.sm] || c.sm}</option>`}</select></div>`);
      }
    }
    if (c.k === "fan") {
      parts.push(`<div class="ctl"><span class="lbl">Fan mode</span><select class="sel" data-act="write" data-n="${k}" data-path="${ep}/514/0" ${dis}>${Object.entries(FANMODE).map(([v, l]) => `<option value="${v}" ${Number(v) === c.m ? "selected" : ""}>${l}</option>`).join("")}</select></div>`);
      if (typeof c.ps === "number" || c.ps === null) parts.push(`<div class="ctl"><span class="lbl">Speed</span><input class="grow" type="range" min="0" max="100" value="${c.ps ?? 0}" data-act="fanpct" data-n="${k}" data-ep="${ep}" ${dis}><span class="val">${c.ps ?? "—"}%</span></div>`);
    }
    if (c.k === "mode") parts.push(`<div class="ctl"><span class="lbl">Mode</span><select class="sel" data-act="modesel" data-n="${k}" data-ep="${ep}" ${dis}>${c.list.map(m => `<option value="${m.mode}" ${m.mode === c.cur ? "selected" : ""}>${esc(m.label)}</option>`).join("")}</select></div>`);
    if (c.k === "selftest") parts.push(`<div class="ctl"><span class="lbl">Test</span><button class="btn small" data-act="cmd" data-n="${k}" data-ep="${ep}" data-cl="92" data-c="SelfTestRequest" ${dis}>Run self-test</button></div>`);
  }
  if (!parts.length) parts.push(`<div class="small muted">No known controls on this endpoint — see attributes below.</div>`);
  const rk = `${k}/${ep}`;
  const cat = categoryFor(n, ep);
  const dts = deviceTypes(n, ep).map(t => DT[t] || "0x" + t.toString(16)).join(", ");
  return `<div class="ep">
    <div class="ephead">
      <div class="ico" style="width:32px;height:32px">${icon(cat)}</div>
      <div style="flex:1;min-width:0"><div class="t">${esc(epTitle(n, ep))}</div><div class="small muted">Endpoint ${ep}${dts ? " · " + esc(dts) : ""}</div></div>
      <button class="iconbtn" data-act="renameep" data-n="${k}" data-ep="${ep}" title="Rename endpoint">${icon("edit")}</button>
      ${visible ? `<button class="iconbtn" data-act="vis" data-n="${k}" data-ep="${ep}" data-v="hide" title="Hide this endpoint">${icon("eyeoff")}</button>`
                : `<button class="iconbtn" data-act="vis" data-n="${k}" data-ep="${ep}" data-v="show" title="Show this endpoint">${icon("eye")}</button>`}
    </div>
    <div class="epbody">${parts.join("")}</div>
    <details class="raw" data-raw="${rk}" ${S.openRaw.has(rk) ? "open" : ""}><summary>${icon("code")}Attributes (${clustersOf(n, ep).length} clusters)</summary>${S.openRaw.has(rk) ? rawHtml(n, ep) : ""}</details>
  </div>`;
}
function fmtVal(v) {
  if (v === null) return "null";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "object") { const s = toJSON(v); return s.length > 600 ? s.slice(0, 600) + " …" : s; }
  return String(v);
}
function rawHtml(n, ep) {
  const by = new Map();
  for (const [key, v] of Object.entries(n.attributes || {})) {
    const [e, c, a] = key.split("/").map(Number);
    if (e !== ep) continue;
    if (!by.has(c)) by.set(c, []);
    by.get(c).push([a, v]);
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([c, list]) =>
    `<div class="cl"><div class="clh"><span>${esc(clName(c))}</span><span class="muted mono">0x${c.toString(16).padStart(4, "0")}</span></div>
    ${list.sort((a, b) => a[0] - b[0]).filter(([a]) => a < 65528 || a === 65532).map(([a, v]) =>
      `<div class="attr"><div class="n">${esc(attrName(c, a))}<span class="muted mono"> ${ep}/${c}/${a}</span></div><div class="v">${esc(fmtVal(v))}</div></div>`).join("")}</div>`).join("");
}
