// Automations: the parts shared by the page (editor, live preview) and the helper (which runs them).
// Pure functions only: no DOM, no imports, so both sides and the unit tests can load this file.
//
//   compile(expr)            formula → { ok, eval(scope), names, error }
//   nodeProps(n)             the values of a device that triggers, conditions and variables can use
//   propValue(n, key)        one of them, in readable units (°C, %, lx …)
//   nodeActions(n)           what actions can do with a device; actionOps() turns one into Matter commands
//   nodeButtons(n), pressOf  buttons (Switch cluster) and which press a Matter event is
//   normalize(a)             checks an automation from the editor; throws with a readable message

/* ---------- formulas ---------- */
// A small, safe expression language (no eval): numbers, true/false, + - * / % ^, comparisons (= == != ≠ < <= ≤ > >= ≥),
// and/or/not (also && || !), a ? b : c, parentheses and the functions in FUNCS. Names are variables.
export const FUNCS = {
  min: (...a) => Math.min(...a), max: (...a) => Math.max(...a),
  clamp: (x, lo, hi) => Math.min(Math.max(x, lo), hi),
  round: (x, d = 0) => { const f = 10 ** d; return Math.round(x * f) / f; },
  floor: Math.floor, ceil: Math.ceil, abs: Math.abs, sqrt: Math.sqrt, log10: Math.log10,
  if: (c, a, b) => (c ? a : b),
  // map(x, from low, from high, to low, to high): linear, clamped to the "to" range
  map: (x, a, b, c, d) => { if (a === b) return c; const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return c + t * (d - c); },
  between: (x, lo, hi) => x >= lo && x <= hi,
};
export const FUNC_ARITY = { min: [1, 99], max: [1, 99], clamp: [3, 3], round: [1, 2], floor: [1, 1], ceil: [1, 1], abs: [1, 1], sqrt: [1, 1],
  log10: [1, 1], if: [3, 3], map: [5, 5], between: [3, 3] };
// Names every formula can use, set when an automation runs
export const BUILTINS = {
  trigger: "value of the device value or button that started the automation",
  hour: "hour (0–23)", minute: "minute (0–59)", weekday: "1 = Monday … 7 = Sunday", time: "time of day in hours, e.g. 18.5 for 18:30",
};
class FormulaError extends Error { constructor(msg, pos) { super(msg); this.pos = pos; } }
function tokenize(src) {
  const out = []; let i = 0;
  const ops = ["&&", "||", "==", "!=", "<=", ">=", "≤", "≥", "≠", "+", "-", "*", "/", "%", "^", "(", ")", ",", "?", ":", "<", ">", "=", "!"];
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { out.push({ t: "num", v: Number(num[0]), pos: i }); i += num[0].length; continue; }
    const id = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(i));
    if (id) {
      const w = id[0], lw = w.toLowerCase();
      if (lw === "and" || lw === "or" || lw === "not") out.push({ t: "op", v: { and: "&&", or: "||", not: "!" }[lw], pos: i });
      else if (lw === "true" || lw === "false") out.push({ t: "bool", v: lw === "true", pos: i });
      else out.push({ t: "id", v: w, pos: i });
      i += w.length; continue;
    }
    const op = ops.find(o => src.startsWith(o, i));
    if (!op) throw new FormulaError(`Unexpected “${c}”`, i);
    out.push({ t: "op", v: { "≤": "<=", "≥": ">=", "≠": "!=", "=": "==" }[op] || op, pos: i }); i += op.length;
  }
  out.push({ t: "end", pos: src.length });
  return out;
}
// Pratt parser → tree of closures. Values: numbers and booleans (booleans count as 1/0 in arithmetic).
const BIN = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, "<=": 4, ">": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6, "^": 8 };
function parse(tokens, names) {
  let p = 0;
  const peek = () => tokens[p], next = () => tokens[p++];
  const expect = v => { const t = next(); if (t.t !== "op" || t.v !== v) throw new FormulaError(t.t === "end" ? `Missing “${v}”` : `Expected “${v}”`, t.pos); };
  const n = v => typeof v === "boolean" ? +v : v;
  function primary() {
    const t = next();
    if (t.t === "num" || t.t === "bool") { const v = t.v; return () => v; }
    if (t.t === "id") {
      if (peek().t === "op" && peek().v === "(") {
        const name = t.v.toLowerCase(), f = FUNCS[name];
        if (!f) throw new FormulaError(`Unknown function “${t.v}”`, t.pos);
        next(); const args = [];
        if (!(peek().t === "op" && peek().v === ")")) { do args.push(expr(0)); while (peek().t === "op" && peek().v === "," && next()); }
        expect(")");
        const [lo, hi] = FUNC_ARITY[name];
        if (args.length < lo || args.length > hi) throw new FormulaError(`${name}() takes ${lo === hi ? lo : lo + "–" + (hi > 9 ? "any number of" : hi)} value${hi === 1 ? "" : "s"}`, t.pos);
        if (name === "if") { const [c, a, b] = args; return s => (c(s) ? a(s) : b(s)); }
        return s => f(...args.map(a => n(a(s))));
      }
      const name = t.v; names.add(name);
      return s => {
        if (!(name in s)) throw new FormulaError(`Unknown name “${name}”`, t.pos);
        const v = s[name];
        if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) throw new FormulaError(`“${name}” has no value`, t.pos);
        return v;
      };
    }
    if (t.t === "op" && t.v === "(") { const e = expr(0); expect(")"); return e; }
    if (t.t === "op" && t.v === "-") { const e = expr(7); return s => -n(e(s)); }
    if (t.t === "op" && t.v === "+") return expr(7);
    if (t.t === "op" && t.v === "!") { const e = expr(3); return s => !e(s); }
    throw new FormulaError(t.t === "end" ? "Formula ends too early" : `Unexpected “${t.v}”`, t.pos);
  }
  // precedence climbing; ^ is right-associative, the ternary binds loosest
  function expr(min) {
    let left = primary();
    for (;;) {
      const t = peek();
      if (t.t !== "op") break;
      if (t.v === "?") {
        if (min > 0) break;
        next(); const a = expr(0); expect(":"); const b = expr(0); const c = left;
        left = s => (c(s) ? a(s) : b(s)); continue;
      }
      const prec = BIN[t.v];
      if (!prec || prec < min) break;
      next();
      const right = expr(t.v === "^" ? prec : prec + 1), l = left, op = t.v;
      left = {
        "||": s => !!(l(s) || right(s)), "&&": s => !!(l(s) && right(s)),
        "==": s => n(l(s)) === n(right(s)), "!=": s => n(l(s)) !== n(right(s)),
        "<": s => n(l(s)) < n(right(s)), "<=": s => n(l(s)) <= n(right(s)), ">": s => n(l(s)) > n(right(s)), ">=": s => n(l(s)) >= n(right(s)),
        "+": s => n(l(s)) + n(right(s)), "-": s => n(l(s)) - n(right(s)), "*": s => n(l(s)) * n(right(s)),
        "/": s => n(l(s)) / n(right(s)), "%": s => n(l(s)) % n(right(s)), "^": s => n(l(s)) ** n(right(s)),
      }[op];
    }
    return left;
  }
  const e = expr(0);
  if (peek().t !== "end") throw new FormulaError(`Unexpected “${peek().v}”`, peek().pos);
  return e;
}
const cache = new Map();
// { ok, names: [variables used], eval(scope) → value (throws FormulaError), error, pos }
export function compile(src) {
  src = String(src ?? "");
  if (cache.has(src)) return cache.get(src);
  let out;
  try {
    if (!src.trim()) throw new FormulaError("Empty formula", 0);
    const names = new Set(), fn = parse(tokenize(src), names);
    out = { ok: true, names: [...names], eval: scope => fn(scope || {}) };
  } catch (e) { out = { ok: false, names: [], error: e.message, pos: e.pos ?? 0, eval: () => { throw e; } }; }
  if (cache.size > 500) cache.clear();
  cache.set(src, out);
  return out;
}
// Evaluates and returns { value } or { error }. A number result must be finite.
export function evaluate(src, scope) {
  try {
    const v = compile(src).eval(scope);
    if (typeof v === "number" && !Number.isFinite(v)) return { error: "Result is not a number (division by 0?)" };
    return { value: v };
  } catch (e) { return { error: e.message }; }
}
export const NAME_RE = /^[\p{L}_][\p{L}\p{N}_]*$/u;
export const reservedName = name => ["and", "or", "not", "true", "false"].includes(name.toLowerCase()) || name in BUILTINS || name.toLowerCase() in FUNCS;
export const fmtValue = v => typeof v === "boolean" ? (v ? "true" : "false") : typeof v === "number" ? String(Math.round(v * 1000) / 1000) : String(v);

/* ---------- device values ---------- */
const A = (n, ep, cl, at) => n && n.attributes ? n.attributes[`${ep}/${cl}/${at}`] : undefined;
const F = (o, idx, name) => o == null ? undefined : (o[String(idx)] !== undefined ? o[String(idx)] : o[name]);
const num = v => typeof v === "number" && Number.isFinite(v) ? v : typeof v === "bigint" ? Number(v) : null;
const r1 = v => Math.round(v * 10) / 10;
const deviceTypes = (n, ep) => { const l = A(n, ep, 29, 0); return Array.isArray(l) ? l.map(e => Number(F(e, 0, "deviceType"))) : []; };
function endpointsOf(n) {
  const s = new Set();
  for (const k of Object.keys((n && n.attributes) || {})) s.add(Number(k.split("/")[0]));
  return [...s].sort((a, b) => a - b);
}
const hasCl = (n, ep, cl) => {
  const sl = A(n, ep, 29, 1);
  if (Array.isArray(sl) && sl.map(Number).includes(cl)) return true;
  const pre = `${ep}/${cl}/`;
  return Object.keys((n && n.attributes) || {}).some(k => k.startsWith(pre));
};
const SENSOR_DT = [21, 67, 65, 68, 263, 262, 770, 775, 773, 774, 44, 118, 2128];
const LOCK = { 0: "Not fully locked", 1: "Locked", 2: "Unlocked", 3: "Unlatched" };
const DOOR = { 0: "Open", 1: "Closed", 2: "Jammed", 3: "Forced open", 4: "Error", 5: "Ajar" };
const SYSMODE = { 0: "Off", 1: "Auto", 3: "Cool", 4: "Heat", 5: "Emergency heat", 7: "Fan only", 8: "Dry", 9: "Sleep" };
const FANMODE = { 0: "Off", 1: "Low", 2: "Medium", 3: "High", 4: "On", 5: "Auto", 6: "Smart" };
const AQ = { 0: "Unknown", 1: "Good", 2: "Fair", 3: "Moderate", 4: "Poor", 5: "Very poor", 6: "Extremely poor" };
const SMOKE = { 0: "Normal", 1: "Smoke alarm", 2: "CO alarm", 3: "Battery alert", 4: "Testing", 5: "Hardware fault", 6: "End of service" };
const CONC = { 1037: "CO₂", 1066: "PM2.5", 1069: "PM10", 1068: "PM1", 1070: "TVOC", 1036: "CO", 1043: "NO₂", 1045: "Ozone", 1067: "Formaldehyde", 1071: "Radon" };
// "cluster/attribute" → how to read it. kind: num (with unit), bool (labels for true/false) or enum (options).
const PROPS = {
  "6/0": { label: "Power", kind: "bool", yes: "On", no: "Off", read: v => typeof v === "boolean" ? v : null },
  "8/0": { label: "Brightness", unit: "%", read: v => num(v) === null ? null : Math.round(v / 254 * 100) },
  "768/7": { label: "Color temperature", unit: "K", read: v => num(v) >= 50 && v <= 1000 ? Math.round(1e6 / v / 10) * 10 : null },
  "1030/0": { label: "Motion", kind: "bool", yes: "Detected", no: "Clear", read: v => num(v) === null ? null : !!(v & 1) },
  "1024/0": { label: "Illuminance", unit: "lx", read: v => num(v) === null ? null : v === 0 ? 0 : Math.round(10 ** ((v - 1) / 10000)) },
  "1026/0": { label: "Temperature", unit: "°C", read: v => num(v) === null ? null : r1(v / 100) },
  "1029/0": { label: "Humidity", unit: "%", read: v => num(v) === null ? null : r1(v / 100) },
  "1027/0": { label: "Pressure", unit: "hPa", read: v => num(v) === null ? null : r1(v) },
  "1028/0": { label: "Flow", unit: "m³/h", read: v => num(v) === null ? null : r1(v / 10) },
  "69/0": { label: "State", kind: "bool", yes: "True", no: "False", read: v => typeof v === "boolean" ? v : null },
  "257/0": { label: "Lock", kind: "enum", options: LOCK, read: num },
  "257/3": { label: "Door", kind: "enum", options: DOOR, read: num },
  "258/14": { label: "Position", unit: "% open", read: v => num(v) === null ? null : Math.round(100 - v / 100) },
  "258/8": { label: "Position", unit: "% open", read: v => num(v) === null ? null : 100 - v },
  "513/0": { label: "Room temperature", unit: "°C", read: v => num(v) === null ? null : r1(v / 100) },
  "513/18": { label: "Heat to", unit: "°C", read: v => num(v) === null ? null : r1(v / 100) },
  "513/17": { label: "Cool to", unit: "°C", read: v => num(v) === null ? null : r1(v / 100) },
  "513/28": { label: "Thermostat mode", kind: "enum", options: SYSMODE, read: num },
  "514/0": { label: "Fan mode", kind: "enum", options: FANMODE, read: num },
  "514/3": { label: "Fan speed", unit: "%", read: num },
  "144/8": { label: "Power use", unit: "W", read: v => num(v) === null ? null : r1(num(v) / 1000) },
  "144/4": { label: "Voltage", unit: "V", read: v => num(v) === null ? null : r1(num(v) / 1000) },
  "144/5": { label: "Current", unit: "A", read: v => num(v) === null ? null : Math.round(num(v)) / 1000 },
  "145/1": { label: "Energy", unit: "kWh", read: v => { const e = num(F(v, 0, "energy")); return e === null ? null : Math.round(e / 1e3) / 1e3; } },
  "47/12": { label: "Battery", unit: "%", read: v => num(v) === null ? null : Math.round(v / 2) },
  "91/0": { label: "Air quality", kind: "enum", options: AQ, read: num },
  "92/0": { label: "Alarm", kind: "enum", options: SMOKE, read: num },
};
for (const [c, label] of Object.entries(CONC)) PROPS[`${c}/0`] = { label, read: v => num(v) === null ? null : r1(v) };
// The boolean state cluster means different things per device type
function boolStateDef(n, ep) {
  const dts = deviceTypes(n, ep);
  if (dts.includes(67)) return { ...PROPS["69/0"], label: "Leak", yes: "Detected", no: "Dry" };
  if (dts.includes(65)) return { ...PROPS["69/0"], label: "Freeze", yes: "Freezing", no: "OK" };
  if (dts.includes(68)) return { ...PROPS["69/0"], label: "Rain", yes: "Raining", no: "Dry" };
  return { ...PROPS["69/0"], label: "Contact", yes: "Closed", no: "Open" };
}
export const ONLINE = { key: "online", ep: 0, label: "Online", kind: "bool", yes: "Online", no: "Offline" };
function propDef(n, key) {
  if (key === "online") return ONLINE;
  const [ep, cl, at] = key.split("/");
  if (cl === "69" && at === "0") return boolStateDef(n, Number(ep));
  return PROPS[`${cl}/${at}`] || null;
}
// [{ key: "ep/cluster/attr" or "online", ep, label, unit, kind, yes, no, options }] for every value the device has
export function nodeProps(n) {
  const out = [];
  for (const ep of endpointsOf(n)) {
    if (ep === 0 && !Object.keys(n.attributes).some(k => k.startsWith("0/47/12"))) continue;
    const seen = new Set(), dts = deviceTypes(n, ep), cover = hasCl(n, ep, 258);
    const sensor = dts.some(t => SENSOR_DT.includes(t)) && !dts.includes(2128);
    for (const path of Object.keys(n.attributes)) {
      const [e, cl, at] = path.split("/");
      if (Number(e) !== ep || seen.has(path)) continue;
      if (cl === "258" && at === "8" && n.attributes[`${ep}/258/14`] !== undefined) continue;   // 100ths win
      if ((cl === "6" || cl === "8") && (cover || sensor)) continue;      // blinds' and sensors' useless On/Off and level
      const def = propDef(n, path);
      if (!def) continue;
      seen.add(path);
      out.push({ key: path, ep, label: def.label, unit: def.unit || "", kind: def.kind || "num", yes: def.yes, no: def.no, options: def.options });
    }
  }
  out.sort((a, b) => a.ep - b.ep);
  out.push({ ...ONLINE });
  return out;
}
export function propInfo(n, key) { const d = n && propDef(n, key); return d ? { key, label: d.label, unit: d.unit || "", kind: d.kind || "num", yes: d.yes, no: d.no, options: d.options } : null; }
// The value in readable units (number or boolean), null if the device doesn't report it (yet)
export function propValue(n, key) {
  if (!n) return null;
  if (key === "online") return n.available !== false;
  const d = propDef(n, key);
  if (!d || !n.attributes) return null;
  const raw = n.attributes[key];
  if (raw === undefined || raw === null) return null;
  try { const v = d.read(raw); return v === undefined ? null : v; } catch { return null; }
}
// "Detected" / "21.5 °C" / "Locked"
export function propText(info, v) {
  if (v === null || v === undefined) return "—";
  if (!info) return fmtValue(v);
  if (info.kind === "bool") return v ? info.yes : info.no;
  if (info.kind === "enum") return (info.options && info.options[v]) ?? String(v);
  return fmtValue(v) + (info.unit ? " " + info.unit : "");
}

/* ---------- comparisons (triggers, conditions, "wait until") ---------- */
export const OPS = { "==": "is", "!=": "is not", ">": "is above", ">=": "is at least", "<": "is below", "<=": "is at most" };
export function compare(v, op, target) {
  if (v === null || v === undefined) return false;
  if (typeof v === "boolean") v = +v;
  if (typeof target === "boolean") target = +target;
  target = Number(target);
  switch (op) {
    case "==": return v === target; case "!=": return v !== target;
    case ">": return v > target; case ">=": return v >= target;
    case "<": return v < target; case "<=": return v <= target;
  }
  return false;
}

/* ---------- buttons ---------- */
// Switch cluster (59). With the multi-press feature a single press arrives as MultiPressComplete with count 1;
// without it as ShortRelease. A long press is LongPress.
export const PRESSES = { single: "Pressed once", double: "Pressed twice", triple: "Pressed three times", long: "Long press", any: "Any press" };
export function nodeButtons(n) {
  return endpointsOf(n).filter(ep => hasCl(n, ep, 59)).map(ep => {
    const fm = Number(A(n, ep, 59, 65532) || 0), max = Number(A(n, ep, 59, 2) || 0);
    const multi = !!(fm & 16);
    const presses = ["single", ...(multi ? ["double", ...(max >= 3 ? ["triple"] : [])] : []), ...(fm & 8 || fm & 2 || !fm ? ["long"] : []), "any"];
    return { ep, multi, presses };
  });
}
// ev: { endpoint_id, cluster_id, event_id, data } → "single" | "double" | "triple" | "long" | null (with the count for multi-press)
export function pressOf(n, ev) {
  if (!ev || Number(ev.cluster_id) !== 59) return null;
  const multi = !!(Number(A(n, ev.endpoint_id, 59, 65532) || 0) & 16);
  const id = Number(ev.event_id);
  if (id === 2) return { press: "long", count: 1 };
  if (multi && id === 6) {
    const c = Number(F(ev.data, 1, "totalNumberOfPressesCounted") ?? 1);
    return { press: { 1: "single", 2: "double", 3: "triple" }[c] || "multi", count: c };
  }
  if (!multi && id === 3) return { press: "single", count: 1 };
  return null;
}

/* ---------- actions ---------- */
// What an action can do with an endpoint. arg: the value it needs (a formula), in readable units.
export const ACTIONS = {
  on: { label: "Turn on" }, off: { label: "Turn off" }, toggle: { label: "Toggle" },
  level: { label: "Set brightness", arg: { label: "Brightness", unit: "%", min: 0, max: 100, def: "100" }, fade: true },
  ct: { label: "Set color temperature", arg: { label: "Color temperature", unit: "K", min: 1000, max: 10000, def: "2700" } },
  open: { label: "Open" }, close: { label: "Close" }, stop: { label: "Stop" },
  position: { label: "Set position", arg: { label: "Position", unit: "% open", min: 0, max: 100, def: "50" } },
  lock: { label: "Lock" }, unlock: { label: "Unlock" },
  heat: { label: "Set heating to", arg: { label: "Temperature", unit: "°C", min: 5, max: 35, def: "21" } },
  fan: { label: "Set fan speed", arg: { label: "Speed", unit: "%", min: 0, max: 100, def: "50" } },
  identify: { label: "Identify (blink)" },
};
// [{ ep, kind }] for one device
export function nodeActions(n) {
  const out = [];
  for (const ep of endpointsOf(n)) {
    if (ep === 0) continue;
    const dts = deviceTypes(n, ep), cover = hasCl(n, ep, 258);
    const sensor = dts.some(t => SENSOR_DT.includes(t)) && !dts.includes(2128);
    if (hasCl(n, ep, 6) && !cover && !sensor) out.push({ ep, kind: "on" }, { ep, kind: "off" }, { ep, kind: "toggle" });
    if (hasCl(n, ep, 8) && !cover && !sensor) out.push({ ep, kind: "level" });
    if (hasCl(n, ep, 768)) {
      const fm = Number(A(n, ep, 768, 65532) || 0), caps = Number(A(n, ep, 768, 16394) || 0);
      if (fm & 16 || caps & 16 || A(n, ep, 768, 7) != null) out.push({ ep, kind: "ct" });
    }
    if (cover) out.push({ ep, kind: "open" }, { ep, kind: "close" }, { ep, kind: "stop" }, { ep, kind: "position" });
    if (hasCl(n, ep, 257)) out.push({ ep, kind: "lock" }, { ep, kind: "unlock" });
    if (hasCl(n, ep, 513) && A(n, ep, 513, 18) !== undefined) out.push({ ep, kind: "heat" });
    if (hasCl(n, ep, 514)) out.push({ ep, kind: "fan" });
    if (hasCl(n, ep, 3)) out.push({ ep, kind: "identify" });
  }
  return out;
}
const clampN = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
// The Matter commands for one action on one endpoint: [{ cmd: [cluster, name, payload, extra] } | { write: [path, value] }].
// value is the formula's result in the action's units; fade in seconds.
export function actionOps(n, ep, kind, value, fade = 0) {
  const tt = Math.round(clampN(Number(fade) || 0, 0, 6553) * 10);
  const opt = { optionsMask: 0, optionsOverride: 0 };
  const v = Number(value);
  switch (kind) {
    case "on": return [{ cmd: [6, "On", {}] }];
    case "off": return [{ cmd: [6, "Off", {}] }];
    case "toggle": return [{ cmd: [6, "Toggle", {}] }];
    case "level": {
      if (v <= 0) return hasCl(n, ep, 6) ? [{ cmd: [6, "Off", {}] }] : [{ cmd: [8, "MoveToLevelWithOnOff", { level: 0, transitionTime: tt, ...opt }] }];
      return [{ cmd: [8, "MoveToLevelWithOnOff", { level: clampN(Math.round(v / 100 * 254), 1, 254), transitionTime: tt, ...opt }] }];
    }
    case "ct": {
      const mn = Number(A(n, ep, 768, 16395)) || 153, mx = Number(A(n, ep, 768, 16396)) || 500;
      const ops = A(n, ep, 6, 0) === false ? [{ cmd: [6, "On", {}] }] : [];
      return [...ops, { cmd: [768, "MoveToColorTemperature", { colorTemperatureMireds: Math.round(clampN(1e6 / clampN(v, 1000, 10000), mn, mx)), transitionTime: tt, ...opt }] }];
    }
    case "open": return [{ cmd: [258, "UpOrOpen", {}] }];
    case "close": return [{ cmd: [258, "DownOrClose", {}] }];
    case "stop": return [{ cmd: [258, "StopMotion", {}] }];
    case "position": return [{ cmd: [258, "GoToLiftPercentage", { liftPercent100thsValue: Math.round((100 - clampN(v, 0, 100)) * 100) }] }];
    case "lock": return [{ cmd: [257, "LockDoor", {}, { timed_request_timeout_ms: 10000 }] }];
    case "unlock": return [{ cmd: [257, "UnlockDoor", {}, { timed_request_timeout_ms: 10000 }] }];
    case "heat": return [{ write: [`${ep}/513/18`, Math.round(clampN(v, 0, 40) * 100)] }];
    case "fan": return [{ write: [`${ep}/514/2`, Math.round(clampN(v, 0, 100))] }];
    case "identify": return [{ cmd: [3, "Identify", { identifyTime: 10 }] }];
  }
  return [];
}

/* ---------- the automation itself ---------- */
export const TRIGGERS = { value: "Device value", button: "Button", time: "Time" };
export const CONDITIONS = { value: "Device value", time: "Time of day", formula: "Formula" };
export const STEPS = { device: "Control a device", wait: "Wait", waituntil: "Wait until", set: "Set a variable", check: "Continue only if" };
export const UNITS = { s: 1, min: 60, h: 3600 };
export const seconds = (v, unit) => (Number(v) || 0) * (UNITS[unit] || 1);
const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
export const parseHHMM = s => { const m = HHMM.exec(String(s || "").trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const days = d => Array.isArray(d) ? [...new Set(d.map(Number).filter(x => x >= 1 && x <= 7))].sort() : [];
// Builtins for a moment in time
export function timeScope(date = new Date()) {
  const wd = date.getDay() || 7;
  return { hour: date.getHours(), minute: date.getMinutes(), weekday: wd, time: Math.round((date.getHours() + date.getMinutes() / 60) * 1000) / 1000 };
}
// from/to as minutes since midnight; to < from wraps past midnight
export function inTimeRange(date, from, to, dayList) {
  const m = date.getHours() * 60 + date.getMinutes(), wd = date.getDay() || 7;
  const prevWd = wd === 1 ? 7 : wd - 1;
  if (from <= to) return m >= from && m < to && (!dayList.length || dayList.includes(wd));
  if (m >= from) return !dayList.length || dayList.includes(wd);
  return m < to && (!dayList.length || dayList.includes(prevWd));     // after midnight: counts for the day it started
}
// Checks and cleans an automation from the editor. Throws Error with a message for the user.
export function normalize(a) {
  if (!a || typeof a !== "object") throw new Error("Not an automation");
  const fail = msg => { throw new Error(msg); };
  const str = (v, max = 200) => String(v ?? "").slice(0, max);
  const formula = (src, where) => { const c = compile(src); if (!c.ok) fail(`${where}: ${c.error}`); return str(src, 500); };
  const node = v => { const s = str(v, 40); if (!/^\d+$/.test(s)) fail("Choose a device"); return s; };
  const prop = v => { const s = str(v, 40); if (!/^(online|\d+\/\d+\/\d+)$/.test(s)) fail("Choose a value"); return s; };
  const target = v => typeof v === "boolean" ? v : Number.isFinite(Number(v)) && String(v).trim() !== "" ? Number(v) : fail("Enter a value to compare with");
  const dur = (v, unit) => ({ for: Math.max(0, Number(v) || 0), forUnit: UNITS[unit] ? unit : "s" });
  const valueTest = (x, allowChange) => {
    const op = x.op === "change" && allowChange ? "change" : OPS[x.op] ? x.op : fail("Choose how to compare");
    return { node: node(x.node), prop: prop(x.prop), op, ...(op === "change" ? {} : { value: target(x.value) }) };
  };
  const triggers = (Array.isArray(a.triggers) ? a.triggers : []).slice(0, 20).map(t => {
    if (t.type === "value") return { type: "value", ...valueTest(t, true), ...dur(t.for, t.forUnit) };
    if (t.type === "button") return { type: "button", node: node(t.node), ep: Number(t.ep) || 0, press: PRESSES[t.press] ? t.press : "any" };
    if (t.type === "time") return { type: "time", at: parseHHMM(t.at) !== null ? str(t.at, 5).trim().padStart(5, "0") : fail("Enter a time like 07:30"), days: days(t.days) };
    return fail("Unknown trigger");
  });
  const conditions = (Array.isArray(a.conditions) ? a.conditions : []).slice(0, 20).map(c => {
    if (c.type === "value") return { type: "value", ...valueTest(c, false) };
    if (c.type === "time") {
      if (parseHHMM(c.from) === null || parseHHMM(c.to) === null) fail("Enter times like 18:00");
      return { type: "time", from: str(c.from, 5).trim().padStart(5, "0"), to: str(c.to, 5).trim().padStart(5, "0"), days: days(c.days) };
    }
    if (c.type === "formula") return { type: "formula", expr: formula(c.expr, "Condition") };
    return fail("Unknown condition");
  });
  const names = new Set();
  const varName = v => {
    const s = str(v, 40).trim();
    if (!NAME_RE.test(s)) fail(`“${s}” can't be a variable name: use letters, digits and _ and start with a letter`);
    if (reservedName(s)) fail(`“${s}” is a built-in name`);
    return s;
  };
  const vars = (Array.isArray(a.vars) ? a.vars : []).slice(0, 30).map(v => {
    const name = varName(v.name);
    if (names.has(name)) fail(`The variable “${name}” is defined twice`);
    names.add(name);
    if (v.src === "device") return { name, src: "device", node: node(v.node), prop: prop(v.prop) };
    return { name, src: "formula", expr: formula(v.expr, `Variable ${name}`) };
  });
  const steps = (Array.isArray(a.steps) ? a.steps : []).slice(0, 50).map(s => {
    if (s.type === "device") {
      const kind = ACTIONS[s.kind] ? s.kind : fail("Choose what to do with the device");
      const tgt = str(s.target, 40);
      if (!/^(\d+\/\d+|g:[\w-]+)$/.test(tgt)) fail("Choose a device or group");
      const out = { type: "device", target: tgt, kind };
      if (ACTIONS[kind].arg) out.expr = formula(s.expr, ACTIONS[kind].label);
      if (ACTIONS[kind].fade && Number(s.fade) > 0) out.fade = Math.min(600, Number(s.fade));
      return out;
    }
    if (s.type === "wait") return { type: "wait", expr: formula(s.expr, "Wait"), unit: UNITS[s.unit] ? s.unit : "s" };
    if (s.type === "waituntil") return { type: "waituntil", ...valueTest(s, false), ...dur(s.for, s.forUnit), timeout: Math.max(0, Number(s.timeout) || 0), timeoutUnit: UNITS[s.timeoutUnit] ? s.timeoutUnit : "min" };
    if (s.type === "set") { const name = varName(s.name); names.add(name); return { type: "set", name, expr: formula(s.expr, `Variable ${name}`) }; }
    if (s.type === "check") return { type: "check", expr: formula(s.expr, "Continue only if") };
    return fail("Unknown action");
  });
  if (!steps.length) fail("Add at least one action");
  return {
    id: /^[\w-]{1,40}$/.test(String(a.id || "")) ? String(a.id) : fail("Missing id"),
    name: str(a.name, 120).trim() || "Automation",
    enabled: a.enabled !== false,
    mode: a.mode === "single" ? "single" : "restart",
    match: a.match === "any" ? "any" : "all",
    triggers, conditions, vars, steps,
  };
}
