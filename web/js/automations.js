import { backend, prefs } from "./prefs.js";
import { S, nkey } from "./state.js";
import { nodeName } from "./model.js";
import { epTitle } from "./describe.js";
import { esc, icon } from "./icons.js";
import { toast } from "./layers.js";
import { uid } from "./rooms.js";
import {
  ACTIONS, BUILTINS, CONDITIONS, OPS, PRESSES, STEPS, TRIGGERS, UNITS, evaluate, fmtValue, nodeActions, nodeButtons,
  nodeProps, normalize, propInfo, propText, propValue, timeScope,
} from "./autocore.js";

/* ---------- Automations tab ---------- */
// The list of automations, and the editor for one. The helper runs them (automations.mjs); this page only edits.
// The view is rebuilt only on purpose (AU.dirty or render(true)): device updates refresh just the live values
// (data-live), so typing in the editor is never interrupted.
export const AU = { list: [], loaded: false, error: null, edit: null, orig: null, err: null, saving: false, runs: null, delAsk: false, leaveAsk: false, dirty: true };
const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const isWebDemo = () => backend && backend.demo === "web";

async function api(path, opts = {}) {
  const r = await fetch("api/automations" + path, { cache: "no-store", ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) } });
  let j = null; try { j = await r.json(); } catch (e) {}
  // a helper started before automations existed serves the new page but doesn't know these routes yet
  if (r.status === 404 && !j) throw new Error("The companion server is older than this page. Restart it (Ctrl+C, then start it again) and reload the page.");
  if (!r.ok) throw new Error((j && j.error) || `failed (${r.status})`);
  return j;
}
export async function loadAutos() {
  if (!backend) { AU.loaded = true; return; }
  try { AU.list = (await api("")).automations; AU.error = null; } catch (e) { AU.error = e.message; }
  AU.loaded = true;
}
const rerender = () => { AU.dirty = true; const m = document.getElementById("main"); if (m && S.view === "auto") renderAutoView(m); };

export function renderAutoView(main) {
  const fresh = main.dataset.view !== "auto";
  if (fresh) { main.dataset.view = "auto"; AU.dirty = true; if (!AU.edit) loadAutos().then(rerender); }
  if (AU.dirty) { AU.dirty = false; main.innerHTML = `<div class="auto">${AU.edit ? editorHtml() : listHtml()}</div>`; }
  updateLive(main);
}
// every few seconds while the tab is open: run states (list) or the run log (editor). Started by main.js.
export async function pollAutos() {
  if (S.view !== "auto" || !backend || document.hidden) return;
  if (!AU.edit) { await loadAutos(); rerender(); }
  else if (AU.list.some(a => a.id === AU.edit.id)) { await loadAutos(); await loadRuns(); updateRuns(); }
}

/* ---------- names ---------- */
const nodesSorted = () => [...S.nodes.values()].sort((a, b) => nodeName(a).localeCompare(nodeName(b)));
const devName = k => { const n = S.nodes.get(String(k)); return n ? nodeName(n) : k ? `Node ${k} (not found)` : "—"; };
// label of a value, with the endpoint when a device has the same value more than once
function propLabel(n, p, all) {
  if (!n) return p.label;
  const twice = all.filter(x => x.label === p.label).length > 1;
  return twice ? `${epTitle(n, p.ep)} · ${p.label}` : p.label;
}
const groupKinds = g => [...new Set(g.members.flatMap(m => { const [k, ep] = m.split("/"); const n = S.nodes.get(k); return n ? nodeActions(n).filter(a => a.ep === Number(ep)).map(a => a.kind) : []; }))];
const targetKinds = target => {
  if (!target) return [];
  if (target.startsWith("g:")) { const g = prefs.groups.find(g => "g:" + g.id === target); return g ? groupKinds(g) : []; }
  const [k, ep] = target.split("/"), n = S.nodes.get(k);
  return n ? nodeActions(n).filter(a => a.ep === Number(ep)).map(a => a.kind) : [];
};
const targetName = target => {
  if (!target) return "—";
  if (target.startsWith("g:")) { const g = prefs.groups.find(g => "g:" + g.id === target); return g ? g.name : "Deleted group"; }
  const [k, ep] = target.split("/"), n = S.nodes.get(k);
  if (!n) return devName(k);
  const eps = [...new Set(nodeActions(n).map(a => a.ep))];
  return eps.length > 1 ? `${nodeName(n)} · ${epTitle(n, Number(ep))}` : nodeName(n);
};
function testText(x) {
  const n = S.nodes.get(x.node), info = propInfo(n, x.prop);
  const what = `${devName(x.node)} · ${info ? info.label : "?"}`;
  if (x.op === "change") return `${what} changes`;
  return `${what} ${OPS[x.op] || ""} ${propText(info, info && info.kind === "bool" ? !!x.value : x.value)}`;
}
const durText = (v, unit) => Number(v) > 0 ? ` for ${fmtValue(Number(v))} ${unit}` : "";
const daysText = d => !d || !d.length || d.length === 7 ? "" : d.join(",") === "1,2,3,4,5" ? " (Mon–Fri)" : d.join(",") === "6,7" ? " (weekends)" : ` (${d.map(x => DAYS[x - 1]).join(", ")})`;
function triggerText(t) {
  if (t.type === "value") return testText(t) + durText(t.for, t.forUnit);
  if (t.type === "button") return `${devName(t.node)} · ${PRESSES[t.press] || "press"}`;
  if (t.type === "time") return `At ${t.at}${daysText(t.days)}`;
  return "?";
}
function stepText(s) {
  if (s.type === "device") return `${targetName(s.target)}: ${(ACTIONS[s.kind] || {}).label || "?"}${s.expr && ACTIONS[s.kind]?.arg ? ` = ${s.expr}` : ""}`;
  if (s.type === "wait") return `Wait ${s.expr} ${s.unit}`;
  if (s.type === "waituntil") return `Wait until ${testText(s)}`;
  if (s.type === "set") return `${s.name} = ${s.expr}`;
  if (s.type === "check") return `Only if ${s.expr}`;
  return "?";
}
function when(ts) {
  const d = new Date(ts), today = new Date().toDateString() === d.toDateString();
  return (today ? "" : d.toLocaleDateString([], { day: "numeric", month: "short" }) + " ") + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: today ? "2-digit" : undefined });
}
function statusHtml(st) {
  if (!st) return "";
  if (st.running) return `<span class="austat run"><span class="spin"></span>Running</span>`;
  const last = st.lastRun ? `<span class="austat ${st.lastOk ? "ok" : "bad"}" title="${esc(st.lastTrigger || "")}${st.lastError ? " — " + esc(st.lastError) : ""}">${icon(st.lastOk ? "check" : "x")}${when(st.lastRun)}</span>` : `<span class="austat muted">Not run yet</span>`;
  return last;
}

const barStatus = st => statusHtml(st) + (st && st.running ? ` <button class="btn small" data-act="austop">Stop</button>` : "");

/* ---------- list ---------- */
function listHtml() {
  const head = `<div class="auhead"><h2>Automations</h2><span class="spacer"></span>
    ${backend ? `<button class="btn" data-act="auexample" title="A motion light whose brightness follows the room's brightness">${icon("motion")}<span>Example: motion light</span></button>
    <button class="btn primary" data-act="aunew">${icon("plus")}<span>New automation</span></button>` : ""}</div>`;
  if (!backend) return head + `<div class="empty"><h2>Automations need the companion server</h2>It runs them, also while no page is open. Start it with <span class="mono">node matter-viewer-server.mjs</span> and open <span class="mono">http://localhost:5581</span>.</div>`;
  const note = isWebDemo() ? `<p class="small muted aunote">In this browser demo automations can be made and edited, but they don't run: that needs the companion server.</p>` : "";
  if (!AU.loaded) return head + `<div class="empty">Loading…</div>`;
  if (AU.error) return head + `<div class="empty" style="color:var(--bad)">${esc(AU.error)}</div>`;
  if (!AU.list.length) return head + note + `<div class="empty"><h2>No automations yet</h2>
    An automation starts when something happens (a device value, a button press, a time), checks its conditions
    and then controls devices. Values can be computed with formulas and variables, for example a light's brightness from the room's brightness.
    <div class="row" style="justify-content:center;margin-top:14px"><button class="btn" data-act="auexample">${icon("motion")}Start from an example</button><button class="btn primary" data-act="aunew">${icon("plus")}New automation</button></div></div>`;
  return head + note + `<div class="aulist">${AU.list.map(a => {
    const then = a.steps.filter(s => s.type === "device").map(stepText);
    return `<div class="aurow ${a.enabled ? "" : "off"}" data-act="auopen" data-id="${esc(a.id)}">
      <button class="sw ${a.enabled ? "on" : ""}" data-act="auenable" data-id="${esc(a.id)}" title="${a.enabled ? "On — click to turn off" : "Off — click to turn on"}"></button>
      <div class="aumain"><div class="title">${esc(a.name)}</div>
        <div class="sub"><b>When</b> ${esc(a.triggers.map(triggerText).join(" or ") || "only by hand")}${a.conditions.length ? ` <b>if</b> ${a.conditions.length} condition${a.conditions.length > 1 ? "s" : ""}` : ""}
        <b>then</b> ${esc(then.slice(0, 2).join(", ") || a.steps.map(stepText)[0] || "")}${then.length > 2 ? ` +${then.length - 2}` : ""}</div></div>
      ${statusHtml(a.state)}
    </div>`;
  }).join("")}</div>`;
}

/* ---------- editor ---------- */
const blank = () => ({ id: uid(), name: "", enabled: true, mode: "restart", match: "all", triggers: [newItem("triggers", "value")], conditions: [], vars: [], steps: [newItem("steps", "device")] });
function newItem(list, type) {
  if (list === "triggers") return type === "button" ? { type, node: "", ep: null, press: "single" } : type === "time" ? { type, at: "07:00", days: [] }
    : { type: "value", node: "", prop: "", op: "==", value: true, for: 0, forUnit: "s" };
  if (list === "conditions") return type === "time" ? { type, from: "18:00", to: "23:00", days: [] } : type === "formula" ? { type, expr: "" } : { type: "value", node: "", prop: "", op: "==", value: true };
  if (list === "vars") return { name: "", src: "device", node: "", prop: "" };
  return type === "wait" ? { type, expr: "5", unit: "min" } : type === "set" ? { type, name: "", expr: "" } : type === "check" ? { type, expr: "" }
    : type === "waituntil" ? { type, node: "", prop: "", op: "==", value: false, for: 2, forUnit: "min", timeout: 0, timeoutUnit: "min" }
    : { type: "device", target: "", kind: "", expr: "", fade: 0 };
}
const isNew = () => !AU.list.some(a => a.id === AU.edit.id);
const changed = () => JSON.stringify(AU.edit) !== AU.orig;
function openEditor(a) {
  AU.edit = JSON.parse(JSON.stringify(a)); AU.orig = JSON.stringify(AU.edit);
  for (const k of ["triggers", "conditions", "vars", "steps"]) AU.edit[k] = AU.edit[k] || [];
  delete AU.edit.state; AU.orig = JSON.stringify(AU.edit);
  AU.err = null; AU.delAsk = false; AU.leaveAsk = false; AU.runs = null;
  rerender(); window.scrollTo(0, 0);
  if (!isNew()) loadRuns().then(updateRuns);
}
async function loadRuns() { if (!AU.edit) return; try { AU.runs = await api(`/${AU.edit.id}/runs`); } catch (e) { AU.runs = []; } }

const sel = (path, options, cur, attrs = "") => `<select class="sel" data-au="${path}" ${attrs}>${options.map(([v, l, extra]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? "selected" : ""} ${extra || ""}>${esc(l)}</option>`).join("")}</select>`;
const unitSel = (path, cur, units = ["s", "min", "h"]) => sel(path, units.map(u => [u, u]), cur);
const num = (path, v, w = 64, attrs = "") => `<input class="txt num" type="number" data-au="${path}" data-type="num" value="${esc(v ?? "")}" style="width:${w}px" ${attrs}>`;
const formula = (path, v, ph = "e.g. 100 - lux / 5", unit = "") => `<span class="auf"><input class="txt mono" data-au="${path}" data-formula="1" value="${esc(v || "")}" placeholder="${esc(ph)}" spellcheck="false" autocomplete="off">${unit ? `<span class="muted small">${esc(unit)}</span>` : ""}<span class="aupv" data-live="f" data-path="${path}"></span></span>`;
function deviceSel(path, cur, filter = () => true, ph = "Choose device…") {
  const opts = [["", ph], ...nodesSorted().filter(filter).map(n => [nkey(n.node_id), nodeName(n)])];
  if (cur && !S.nodes.has(String(cur))) opts.push([cur, devName(cur)]);
  return sel(path, opts, cur);
}
function propSel(path, nodeK, cur, kinds) {
  const n = S.nodes.get(String(nodeK));
  if (!n) return "";
  const all = nodeProps(n).filter(p => !kinds || kinds.includes(p.kind));
  const opts = all.map(p => [p.key, propLabel(n, p, all)]);
  if (cur && !opts.some(o => o[0] === cur)) opts.unshift([cur, "Unknown value"]);
  return sel(path, cur ? opts : [["", "Choose value…"], ...opts], cur);
}
// op + target for a device value; allowChange adds "changes"
function testHtml(base, x, allowChange) {
  const n = S.nodes.get(String(x.node)), info = n && x.prop ? propInfo(n, x.prop) : null;
  if (!info) return "";
  const ops = info.kind === "num" ? Object.entries(OPS) : [["==", "is"], ["!=", "is not"]];
  if (allowChange) ops.push(["change", "changes"]);
  let tgt = "";
  if (x.op !== "change") {
    if (info.kind === "bool") tgt = sel(`${base}.value`, [["true", info.yes], ["false", info.no]], String(!!x.value), 'data-type="bool"');
    else if (info.kind === "enum") tgt = sel(`${base}.value`, Object.entries(info.options).map(([v, l]) => [v, l]), x.value, 'data-type="num"');
    else tgt = `${num(`${base}.value`, x.value, 84, 'step="any"')}<span class="muted small">${esc(info.unit)}</span>`;
  }
  return `${sel(`${base}.op`, ops, x.op)}${tgt}<span class="aunow" data-live="v" data-n="${esc(x.node)}" data-p="${esc(x.prop)}"></span>`;
}
const daysHtml = (path, d) => `<span class="audays">${DAYS.map((l, i) => `<button class="${(d || []).includes(i + 1) ? "act" : ""}" data-act="auday" data-path="${path}" data-d="${i + 1}">${l}</button>`).join("")}</span>`;
const itemTools = (list, i, len, move) => `<span class="autools">${move ? `<button class="iconbtn" data-act="aumove" data-list="${list}" data-i="${i}" data-d="-1" ${i === 0 ? "disabled" : ""} title="Move up">${icon("up")}</button><button class="iconbtn" data-act="aumove" data-list="${list}" data-i="${i}" data-d="1" ${i === len - 1 ? "disabled" : ""} title="Move down">${icon("down")}</button>` : ""}<button class="iconbtn" data-act="audel" data-list="${list}" data-i="${i}" title="Remove">${icon("x")}</button></span>`;
const typeSel = (list, i, types, cur) => `<select class="sel autype" data-act="autype" data-list="${list}" data-i="${i}">${Object.entries(types).map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;

function triggerHtml(t, i, len) {
  const p = `triggers.${i}`;
  let body = "";
  if (t.type === "value") body = `${deviceSel(`${p}.node`, t.node)}${propSel(`${p}.prop`, t.node, t.prop)}${testHtml(p, t, true)}
    ${t.op !== "change" && t.prop ? `<span class="aufor"><span class="muted small">for</span>${num(`${p}.for`, t.for, 56, 'min="0"')}${unitSel(`${p}.forUnit`, t.forUnit)}</span>` : ""}`;
  if (t.type === "button") {
    const n = S.nodes.get(String(t.node)), btns = n ? nodeButtons(n) : [];
    const b = btns.find(x => x.ep === Number(t.ep)) || btns[0];
    body = `${deviceSel(`${p}.node`, t.node, n => nodeButtons(n).length > 0, nodesSorted().some(n => nodeButtons(n).length) ? "Choose button…" : "No buttons found")}
      ${btns.length > 1 ? sel(`${p}.ep`, btns.map(x => [x.ep, epTitle(n, x.ep)]), t.ep, 'data-type="num"') : ""}
      ${b ? sel(`${p}.press`, b.presses.map(x => [x, PRESSES[x]]), t.press) : ""}`;
  }
  if (t.type === "time") body = `<span class="muted small">at</span><input class="txt" type="time" data-au="${p}.at" value="${esc(t.at)}">${daysHtml(`${p}.days`, t.days)}`;
  return `<div class="auitem">${typeSel("triggers", i, TRIGGERS, t.type)}${body}${itemTools("triggers", i, len)}</div>`;
}
function conditionHtml(c, i, len) {
  const p = `conditions.${i}`;
  let body = "";
  if (c.type === "value") body = `${deviceSel(`${p}.node`, c.node)}${propSel(`${p}.prop`, c.node, c.prop)}${testHtml(p, c, false)}`;
  if (c.type === "time") body = `<span class="muted small">between</span><input class="txt" type="time" data-au="${p}.from" value="${esc(c.from)}"><span class="muted small">and</span><input class="txt" type="time" data-au="${p}.to" value="${esc(c.to)}">${daysHtml(`${p}.days`, c.days)}`;
  if (c.type === "formula") body = formula(`${p}.expr`, c.expr, "e.g. lux < 50 and hour >= 17");
  return `<div class="auitem">${typeSel("conditions", i, CONDITIONS, c.type)}${body}${itemTools("conditions", i, len)}</div>`;
}
function varHtml(v, i, len) {
  const p = `vars.${i}`;
  const src = sel(`${p}.src`, [["device", "device value"], ["formula", "formula"]], v.src);
  const body = v.src === "device" ? `${deviceSel(`${p}.node`, v.node)}${propSel(`${p}.prop`, v.node, v.prop, ["num", "bool", "enum"])}<span class="aupv" data-live="var" data-i="${i}"></span>`
    : formula(`${p}.expr`, v.expr, "e.g. round(map(lux, 10, 300, 100, 20))");
  return `<div class="auitem"><input class="txt mono auvar" data-au="${p}.name" value="${esc(v.name)}" placeholder="name" spellcheck="false" autocomplete="off"><span class="aueq">=</span>${src}${body}${itemTools("vars", i, len)}</div>`;
}
function stepHtml(s, i, len) {
  const p = `steps.${i}`;
  let body = "";
  if (s.type === "device") {
    const devs = nodesSorted().flatMap(n => { const eps = [...new Set(nodeActions(n).map(a => a.ep))]; return eps.map(ep => [`${nkey(n.node_id)}/${ep}`, eps.length > 1 ? `${nodeName(n)} · ${epTitle(n, ep)}` : nodeName(n)]); });
    const grps = prefs.groups.filter(g => groupKinds(g).length).map(g => [`g:${g.id}`, g.name]);
    const opt = ([v, l]) => `<option value="${esc(v)}" ${v === s.target ? "selected" : ""}>${esc(l)}</option>`;
    const missing = s.target && !devs.some(d => d[0] === s.target) && !grps.some(g => g[0] === s.target) ? opt([s.target, targetName(s.target) + " (not found)"]) : "";
    body = `<select class="sel" data-au="${p}.target"><option value="">Choose device or group…</option>${missing}${grps.length ? `<optgroup label="Groups">${grps.map(opt).join("")}</optgroup>` : ""}<optgroup label="Devices">${devs.map(opt).join("")}</optgroup></select>`;
    const kinds = targetKinds(s.target);
    if (s.target) body += sel(`${p}.kind`, (kinds.includes(s.kind) || !s.kind ? [] : [[s.kind, (ACTIONS[s.kind] || {}).label || s.kind]]).concat(kinds.map(k => [k, ACTIONS[k].label])), s.kind);
    const def = ACTIONS[s.kind];
    if (def && def.arg) body += formula(`${p}.expr`, s.expr, def.arg.def, def.arg.unit);
    if (def && def.fade) body += `<span class="aufor"><span class="muted small">fade</span>${num(`${p}.fade`, s.fade || 0, 52, 'min="0" step="0.5"')}<span class="muted small">s</span></span>`;
  }
  if (s.type === "wait") body = `${formula(`${p}.expr`, s.expr, "5")}${unitSel(`${p}.unit`, s.unit)}`;
  if (s.type === "waituntil") body = `${deviceSel(`${p}.node`, s.node)}${propSel(`${p}.prop`, s.node, s.prop)}${testHtml(p, s, false)}
    ${s.prop ? `<span class="aufor"><span class="muted small">for</span>${num(`${p}.for`, s.for, 56, 'min="0"')}${unitSel(`${p}.forUnit`, s.forUnit)}</span>
    <span class="aufor"><span class="muted small">give up after</span>${num(`${p}.timeout`, s.timeout, 56, 'min="0" title="0 = never"')}${unitSel(`${p}.timeoutUnit`, s.timeoutUnit)}</span>` : ""}`;
  if (s.type === "set") body = `<input class="txt mono auvar" data-au="${p}.name" value="${esc(s.name)}" placeholder="name" spellcheck="false" autocomplete="off"><span class="aueq">=</span>${formula(`${p}.expr`, s.expr)}`;
  if (s.type === "check") body = formula(`${p}.expr`, s.expr, "e.g. brightness > 0");
  return `<div class="auitem"><span class="aunum">${i + 1}</span>${typeSel("steps", i, STEPS, s.type)}${body}${itemTools("steps", i, len, true)}</div>`;
}
function editorHtml() {
  const a = AU.edit, dirty = changed(), fresh = isNew();
  const section = (title, hint, list, items, addLabel, extra = "") => `<section class="ausec"><h3>${title}${hint ? `<span class="muted small">${hint}</span>` : ""}${extra}</h3>
    ${items}<button class="btn small auadd" data-act="auadd" data-list="${list}">${icon("plus")}${addLabel}</button></section>`;
  const st = AU.list.find(x => x.id === a.id)?.state;
  return `<div class="aubar">
      <button class="btn ghost" data-act="auback" title="Back to the list">${icon("up", "i back")}<span>Automations</span></button>
      <input class="txt auname" data-au="name" value="${esc(a.name)}" placeholder="Name, e.g. Hallway motion light">
      <button class="sw ${a.enabled ? "on" : ""}" data-act="autoggle" title="${a.enabled ? "On" : "Off"}"></button>
      <span class="spacer"></span>
      <span id="austatus">${fresh ? "" : barStatus(st)}</span>
      ${!isWebDemo() ? `<button class="btn" data-act="aurun" title="Run the actions now, without checking the conditions${dirty ? " (saves first)" : ""}">${icon("refresh")}<span>Run now</span></button>` : ""}
      ${fresh ? "" : `<button class="btn danger" data-act="${AU.delAsk ? "audelok" : "audelask"}">${AU.delAsk ? "Really delete?" : "Delete"}</button>`}
      <button class="btn primary" data-act="ausave" ${dirty || fresh ? "" : "disabled"}>${AU.saving ? `<span class="spin"></span>` : ""}Save</button>
    </div>
    ${AU.leaveAsk ? `<div class="aumsg warn"><span>This automation has unsaved changes.</span><span class="spacer"></span><button class="btn small" data-act="auleaveno">Keep editing</button><button class="btn small danger" data-act="auleaveok">Discard changes</button></div>` : ""}
    ${AU.err ? `<div class="aumsg bad">${esc(AU.err)}</div>` : ""}
    ${section("When", "any of these happens", "triggers", a.triggers.map((t, i) => triggerHtml(t, i, a.triggers.length)).join("") || `<p class="small muted auempty">No trigger: the automation only runs with Run now.</p>`, "Trigger")}
    ${section("Only if", a.conditions.length > 1 ? "" : "conditions are checked when it starts", "conditions", a.conditions.map((c, i) => conditionHtml(c, i, a.conditions.length)).join(""), "Condition",
      a.conditions.length > 1 ? `<span class="seg mini auseg">${[["all", "all are true"], ["any", "any is true"]].map(([v, l]) => `<button class="${a.match === v ? "act" : ""}" data-act="aumatch" data-v="${v}">${l}</button>`).join("")}</span>` : "")}
    ${section("Variables", "names for values that formulas can use; worked out when it starts", "vars", a.vars.map((v, i) => varHtml(v, i, a.vars.length)).join(""), "Variable")}
    ${section("Then", "in this order", "steps", a.steps.map((s, i) => stepHtml(s, i, a.steps.length)).join(""), "Action")}
    <section class="ausec"><h3>If it is triggered again while it runs</h3>
      <div class="seg">${[["restart", "Start over"], ["single", "Ignore the new trigger"]].map(([v, l]) => `<button class="${a.mode === v ? "act" : ""}" data-act="aumode" data-v="${v}">${l}</button>`).join("")}</div>
      <p class="small muted" style="margin:6px 0 0">${a.mode === "restart" ? "A wait that is still running is cut short and the actions start again: a motion light stays on while there is motion." : "The running actions finish first; triggers in the meantime are ignored."}</p></section>
    <details class="ausec auhelp"><summary>Formulas</summary><div class="small">
      <p>Numbers, <span class="mono">+ - * / % ^</span>, comparisons <span class="mono">= != &lt; &lt;= &gt; &gt;=</span>, <span class="mono">and or not</span>, <span class="mono">a ? b : c</span> and parentheses.
      Yes/no values count as 1 and 0.</p>
      <p><b>Functions:</b> <span class="mono">min(a, b, …) max(a, b, …) clamp(x, low, high) round(x, digits) floor ceil abs sqrt log10 if(cond, a, b) between(x, low, high)</span>,
      and <span class="mono">map(x, from low, from high, to low, to high)</span>: scales x linearly and keeps the result in the "to" range,
      e.g. <span class="mono">map(lux, 10, 300, 100, 20)</span> gives 100 % at 10 lx and below, 20 % at 300 lx and above.</p>
      <p><b>Always available:</b> ${Object.entries(BUILTINS).map(([k, v]) => `<span class="mono">${k}</span> (${esc(v)})`).join(", ")}, and the variables above.</p></div></details>
    ${fresh ? "" : `<section class="ausec"><h3>Last runs</h3><div id="auruns">${runsHtml()}</div></section>`}`;
}
function runsHtml() {
  if (!AU.runs) return `<p class="small muted">Loading…</p>`;
  const st = AU.list.find(x => x.id === AU.edit.id)?.state;
  const skip = st && st.lastSkip && (!AU.runs[0] || st.lastSkip.ts > AU.runs[0].ts)
    ? `<p class="small muted">Last triggered ${when(st.lastSkip.ts)} by ${esc(st.lastSkip.trigger)}, but didn't run: ${esc(st.lastSkip.why)}.</p>` : "";
  if (!AU.runs.length) return skip + `<p class="small muted">Not run yet.</p>`;
  return skip + AU.runs.map(r => `<details class="aurun"><summary><span class="austat ${r.ok ? "ok" : "bad"}">${icon(r.ok ? "check" : "x")}${when(r.ts)}</span><span class="small">${esc(r.trigger || "")}</span>${r.error ? `<span class="small bad">${esc(r.error)}</span>` : ""}</summary>
    <ol class="small">${(r.steps || []).map(s => `<li class="${s.ok ? "" : "bad"}">${esc(s.text)}</li>`).join("")}</ol></details>`).join("");
}
function updateRuns() {
  const el = document.getElementById("auruns"); if (!el || !AU.edit) return;
  const open = [...el.querySelectorAll("details")].map(d => d.open);
  el.innerHTML = runsHtml();
  el.querySelectorAll("details").forEach((d, i) => { if (open[i]) d.open = true; });
  const s = document.getElementById("austatus"); if (s) s.innerHTML = barStatus(AU.list.find(x => x.id === AU.edit.id)?.state);
}

/* ---------- live values and formula previews ---------- */
// A scope like the one a run gets: the time now, trigger = current value of the first value trigger,
// the variables in order. set-actions add their names for the actions after them.
function previewScopes() {
  const a = AU.edit, scope = { ...timeScope() };
  const vt = a.triggers.find(t => t.type === "value" && t.prop);
  scope.trigger = vt ? propValue(S.nodes.get(String(vt.node)), vt.prop) : a.triggers.some(t => t.type === "button") ? 1 : null;
  const out = new Map(), varVals = [];
  for (const v of a.vars) {
    let r;
    if (v.src === "device") { const val = propValue(S.nodes.get(String(v.node)), v.prop); r = val === null ? { error: v.prop ? "no value yet" : "" } : { value: val }; }
    else { r = evaluate(v.expr, scope); out.set(`vars.${a.vars.indexOf(v)}.expr`, r); }
    varVals.push(r);
    if (v.name) scope[v.name] = r.error ? null : r.value;
  }
  a.conditions.forEach((c, i) => { if (c.type === "formula") out.set(`conditions.${i}.expr`, evaluate(c.expr, scope)); });
  const s2 = { ...scope };
  a.steps.forEach((s, i) => {
    if (s.expr === undefined) return;
    const r = evaluate(s.expr, s2);
    out.set(`steps.${i}.expr`, r);
    if (s.type === "set" && s.name) s2[s.name] = r.error ? null : r.value;
  });
  return { out, varVals };
}
function updateLive(root) {
  if (!AU.edit) return;
  const { out, varVals } = previewScopes();
  for (const el of root.querySelectorAll('[data-live="f"]')) {
    const r = out.get(el.dataset.path), inp = el.parentElement.querySelector("input");
    const empty = inp && !inp.value.trim();
    el.textContent = !r || empty ? "" : r.error ? r.error : "= " + fmtValue(typeof r.value === "number" ? Math.round(r.value * 100) / 100 : r.value);
    el.classList.toggle("bad", !!(r && r.error && !empty));
    if (inp) inp.classList.toggle("bad", !!(r && r.error && !empty && !/has no value|no value yet/.test(r.error)));
  }
  for (const el of root.querySelectorAll('[data-live="var"]')) {
    const r = varVals[Number(el.dataset.i)], v = AU.edit.vars[Number(el.dataset.i)];
    el.textContent = !r ? "" : r.error ? r.error : "= " + propText(propInfo(S.nodes.get(String(v.node)), v.prop), r.value);
    el.classList.toggle("bad", false);
  }
  for (const el of root.querySelectorAll('[data-live="v"]')) {
    const n = S.nodes.get(el.dataset.n), v = propValue(n, el.dataset.p);
    el.textContent = n && el.dataset.p ? `now ${propText(propInfo(n, el.dataset.p), v)}` : "";
  }
}

/* ---------- editing ---------- */
function getPath(path) { return path.split(".").reduce((o, k) => o == null ? o : o[k], AU.edit); }
function setPath(path, value) {
  const keys = path.split("."), last = keys.pop();
  const obj = keys.reduce((o, k) => o[k], AU.edit);
  obj[last] = value;
  return obj;
}
// a value test after choosing a device or value: sensible operator and value for it
function resetTest(x, allowChange) {
  const n = S.nodes.get(String(x.node));
  if (!x.prop || !n || !nodeProps(n).some(p => p.key === x.prop)) {
    const props = n ? nodeProps(n) : [];
    x.prop = (props.find(p => p.key !== "online" && !/\/47\/12$/.test(p.key)) || props[0] || {}).key || "";
  }
  const info = n && propInfo(n, x.prop);
  if (!info) return;
  if (info.kind === "bool") { x.op = x.op === "change" && allowChange ? "change" : "=="; x.value = true; }
  else if (info.kind === "enum") { x.op = x.op === "change" && allowChange ? "change" : "=="; x.value = Number(Object.keys(info.options)[0]); }
  else { x.op = x.op === "change" && allowChange ? "change" : ">"; const v = propValue(n, x.prop); x.value = v === null ? 0 : Math.round(v); }
}
const varNameFor = info => {
  let base = (info.label || "value").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "") || "value";
  if (base === "illuminance") base = "lux";
  if (base === "time" || base === "trigger") base += "_value";
  let name = base, i = 2;
  while (AU.edit.vars.some(v => v.name === name)) name = base + i++;
  return name;
};
function onChange(t, structural) {
  const path = t.dataset.au;
  let v = t.type === "checkbox" ? t.checked : t.value;
  if (t.dataset.type === "num") v = v === "" ? "" : Number(v);
  if (t.dataset.type === "bool") v = v === "true";
  const obj = setPath(path, v), field = path.split(".").pop();
  if (!structural) return;
  // follow-up changes that keep an item consistent
  const list = path.split(".")[0];
  if (field === "node" && "prop" in obj) { obj.prop = ""; resetTest(obj, list === "triggers"); }
  if (field === "node" && list === "triggers" && obj.type === "button") { const b = nodeButtons(S.nodes.get(String(obj.node)))[0]; obj.ep = b ? b.ep : null; obj.press = b ? b.presses[0] : "single"; }
  if (field === "ep" && obj.type === "button") { const b = nodeButtons(S.nodes.get(String(obj.node))).find(x => x.ep === obj.ep); if (b && !b.presses.includes(obj.press)) obj.press = b.presses[0]; }
  if (field === "prop" && list !== "vars") resetTest(obj, list === "triggers");
  if ((field === "prop" || field === "node") && list === "vars" && obj.src === "device") {
    if (field === "node") { const props = nodeProps(S.nodes.get(String(obj.node))); obj.prop = (props.find(p => p.key !== "online" && !/\/47\/12$/.test(p.key)) || props[0] || {}).key || ""; }
    const info = propInfo(S.nodes.get(String(obj.node)), obj.prop);
    if (info && (!obj.name || obj.autoName)) { obj.name = varNameFor(info); obj.autoName = true; }
  }
  if (field === "src") { if (v === "formula") { delete obj.node; delete obj.prop; obj.expr = obj.expr || ""; } else { delete obj.expr; obj.node = ""; obj.prop = ""; } }
  if (field === "op" && v !== "change" && obj.value === undefined) resetTest(obj, true);
  if (field === "target") { const kinds = targetKinds(v); obj.kind = kinds.includes(obj.kind) ? obj.kind : kinds.includes("level") ? "level" : kinds[0] || ""; }
  if ((field === "target" || field === "kind") && list === "steps") { const def = ACTIONS[obj.kind]; if (def && def.arg && !String(obj.expr || "").trim()) obj.expr = def.arg.def; if (def && !def.arg) delete obj.expr; }
  rerender();
}
// a clean copy for saving: no editor-only fields
function cleaned() {
  const a = JSON.parse(JSON.stringify(AU.edit));
  for (const v of a.vars) delete v.autoName;
  return a;
}
async function save() {
  let a;
  try { a = normalize(cleaned()); } catch (e) { AU.err = e.message; rerender(); return false; }
  AU.saving = true; AU.err = null; rerender();
  try {
    const saved = await api("/" + a.id, { method: "PUT", body: JSON.stringify(a) });
    const i = AU.list.findIndex(x => x.id === saved.id);
    if (i >= 0) AU.list[i] = saved; else AU.list.push(saved);
    AU.edit = JSON.parse(JSON.stringify(saved)); delete AU.edit.state; AU.orig = JSON.stringify(AU.edit);
    toast(`Saved${saved.enabled ? "" : " (off)"}`);
    if (AU.runs === null) AU.runs = [];
    return true;
  } catch (e) { AU.err = e.message; return false; }
  finally { AU.saving = false; rerender(); }
}
function example() {
  const nodes = nodesSorted();
  const findProp = re => { for (const n of nodes) { const p = nodeProps(n).find(p => re.test(p.key)); if (p) return { k: nkey(n.node_id), p: p.key }; } return null; };
  const motion = findProp(/\/1030\/0$/), lux = findProp(/\/1024\/0$/);
  const grp = prefs.groups.find(g => groupKinds(g).includes("level"));
  let light = grp ? `g:${grp.id}` : "";
  if (!light) for (const n of nodes) { const a = nodeActions(n).find(a => a.kind === "level"); if (a) { light = `${nkey(n.node_id)}/${a.ep}`; break; } }
  const a = blank();
  a.name = "Motion light";
  a.triggers = [{ type: "value", node: motion ? motion.k : "", prop: motion ? motion.p : "", op: "==", value: true, for: 0, forUnit: "s" }];
  a.vars = [lux ? { name: "lux", src: "device", node: lux.k, prop: lux.p } : { name: "lux", src: "formula", expr: "50" },
    { name: "brightness", src: "formula", expr: "round(map(lux, 10, 300, 100, 20))" }];
  a.conditions = [{ type: "formula", expr: "lux < 400" }];
  a.steps = [{ type: "device", target: light, kind: light ? "level" : "", expr: "brightness", fade: 1 },
    { type: "waituntil", node: motion ? motion.k : "", prop: motion ? motion.p : "", op: "==", value: false, for: 2, forUnit: "min", timeout: 0, timeoutUnit: "min" },
    { type: "device", target: light, kind: light ? "off" : "", fade: 0 }];
  openEditor(a);
}

document.addEventListener("click", async ev => {
  const t = ev.target.closest("[data-act]"); if (!t || !t.dataset.act.startsWith("au")) return;
  const a = t.dataset.act;
  if (a === "auenable") ev.stopPropagation();
  switch (a) {
    case "aunew": openEditor(blank()); break;
    case "auexample": example(); break;
    case "auopen": { const x = AU.list.find(x => x.id === t.dataset.id); if (x) openEditor(x); break; }
    case "auenable": {
      const x = AU.list.find(x => x.id === t.dataset.id); if (!x) break;
      const body = { ...x, enabled: !x.enabled }; delete body.state;
      try { const saved = await api("/" + x.id, { method: "PUT", body: JSON.stringify(body) }); Object.assign(x, saved); } catch (e) { toast(e.message, true); }
      rerender(); break;
    }
    case "auback": if (changed() && !AU.leaveAsk) { AU.leaveAsk = true; rerender(); break; } /* falls through */
    case "auleaveok": AU.edit = null; AU.leaveAsk = false; await loadAutos(); rerender(); break;
    case "auleaveno": AU.leaveAsk = false; rerender(); break;
    case "autoggle": AU.edit.enabled = !AU.edit.enabled; rerender(); break;
    case "aumatch": AU.edit.match = t.dataset.v; rerender(); break;
    case "aumode": AU.edit.mode = t.dataset.v; rerender(); break;
    case "ausave": await save(); break;
    case "aurun": {
      if ((changed() || isNew()) && !(await save())) break;
      try { await api(`/${AU.edit.id}/run`, { method: "POST" }); toast("Running the actions…"); } catch (e) { toast(e.message, true); break; }
      for (const ms of [700, 2500]) setTimeout(async () => { await loadAutos(); await loadRuns(); updateRuns(); }, ms);
      break;
    }
    case "austop": try { await api(`/${AU.edit.id}/stop`, { method: "POST" }); } catch (e) {} await loadAutos(); rerender(); break;
    case "audelask": AU.delAsk = true; rerender(); setTimeout(() => { if (AU.delAsk) { AU.delAsk = false; rerender(); } }, 4000); break;
    case "audelok":
      try { await api("/" + AU.edit.id, { method: "DELETE" }); } catch (e) { toast(e.message, true); break; }
      toast(`Deleted “${AU.edit.name || "Automation"}”`); AU.edit = null; AU.delAsk = false; await loadAutos(); rerender(); break;
    case "auadd": { const list = t.dataset.list; const def = { triggers: "value", conditions: "value", vars: "device", steps: "device" }[list]; AU.edit[list].push(newItem(list, def)); rerender(); break; }
    case "audel": AU.edit[t.dataset.list].splice(Number(t.dataset.i), 1); rerender(); break;
    case "aumove": {
      const l = AU.edit[t.dataset.list], i = Number(t.dataset.i), j = i + Number(t.dataset.d);
      if (j < 0 || j >= l.length) break;
      [l[i], l[j]] = [l[j], l[i]]; rerender(); break;
    }
    case "auday": {
      const d = Number(t.dataset.d), list = getPath(t.dataset.path) || [];
      setPath(t.dataset.path, list.includes(d) ? list.filter(x => x !== d) : [...list, d].sort()); rerender(); break;
    }
  }
});
document.addEventListener("change", ev => {
  const t = ev.target;
  if (t.dataset.act === "autype") {
    const list = t.dataset.list, i = Number(t.dataset.i), old = AU.edit[list][i];
    const item = newItem(list, t.value);
    for (const k of ["node", "prop"]) if (old[k] && k in item) item[k] = old[k];     // keep the device when switching
    if (item.prop) resetTest(item, list === "triggers");
    AU.edit[list][i] = item; rerender(); return;
  }
  if (!t.dataset.au || !AU.edit) return;
  if (t.tagName === "SELECT" || t.type === "time") { onChange(t, true); return; }
  onChange(t, false);
});
document.addEventListener("input", ev => {
  const t = ev.target;
  if (!t.dataset.au || !AU.edit || t.tagName === "SELECT") return;
  onChange(t, false);
  if (t.dataset.au.endsWith(".name") && t.dataset.au.startsWith("vars.")) delete getPath(t.dataset.au.replace(/\.name$/, "")).autoName;
  const save = document.querySelector('[data-act="ausave"]');
  if (save) save.disabled = !(changed() || isNew());
  const m = document.getElementById("main"); if (m) updateLive(m);
});
