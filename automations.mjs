// Threadwatch automations: runs the rules made in the page's Automations tab. Used by matter-viewer-server.mjs.
//
// An automation starts when one of its triggers fires (a device value starts to match, possibly for a while;
// a button press; a time of day). If its conditions hold, its variables are worked out and its actions run
// in order. Formulas, the values of devices and the Matter commands come from web/js/autocore.js, which the
// page shares, so the editor's preview and the helper always agree.
//
// Triggers fire on a change only: a value that already matches when the helper starts (or the automation is
// saved) does not fire until it stops matching and matches again.
// Mode "restart": a new trigger stops a run that is still waiting and starts over (a motion light keeps its
// light on while there is motion). Mode "single": triggers are ignored while it runs.
import {
  ACTIONS, OPS, PRESSES, actionOps, compare, evaluate, fmtValue, inTimeRange, nodeActions, normalize,
  parseHHMM, pressOf, propInfo, propText, propValue, seconds, timeScope,
} from "./web/js/autocore.js";

const KEEP_RUNS = 30;                        // run log entries kept per automation

export function createAutomations({ db, nodes, call, timeoutS, groups, log, nodeLabel }) {
  const autos = new Map();                   // id -> automation (as normalized)
  const state = new Map();                   // id -> { run, lastRun, lastOk, lastError, lastSkip, trig: [] }
  const st = id => state.get(id) || state.set(id, { run: null, trig: [] }).get(id);
  const q = {
    all: db.prepare("SELECT id, data FROM automations ORDER BY pos, rowid"),
    upsert: db.prepare(`INSERT INTO automations (id, pos, data) VALUES (?, (SELECT coalesce(max(pos), 0) + 1 FROM automations), ?)
                        ON CONFLICT(id) DO UPDATE SET data = excluded.data`),
    del: db.prepare("DELETE FROM automations WHERE id = ?"),
    run: db.prepare("INSERT INTO automation_runs (ts, id, ok, detail) VALUES (?, ?, ?, ?)"),
    trim: db.prepare(`DELETE FROM automation_runs WHERE id = ? AND ts < coalesce((SELECT ts FROM automation_runs WHERE id = ? ORDER BY ts DESC LIMIT 1 OFFSET ${KEEP_RUNS - 1}), 0)`),
    runs: db.prepare("SELECT ts, ok, detail FROM automation_runs WHERE id = ? ORDER BY ts DESC LIMIT ?"),
    last: db.prepare("SELECT id, ts, ok, detail FROM automation_runs WHERE rowid IN (SELECT max(rowid) FROM automation_runs GROUP BY id)"),
  };
  const name = k => (nodeLabel && nodeLabel(k)) || `Node ${k}`;
  const propLabel = (k, prop) => { const i = propInfo(nodes.get(k), prop); return `${name(k)} · ${i ? i.label : prop}`; };
  const testText = t => {
    const info = propInfo(nodes.get(t.node), t.prop);
    if (t.op === "change") return `${propLabel(t.node, t.prop)} changes`;
    return `${propLabel(t.node, t.prop)} ${OPS[t.op]} ${info && info.kind !== "num" ? propText(info, info.kind === "bool" ? !!t.value : t.value) : propText(info, t.value)}`;
  };

  function load() {
    autos.clear();
    for (const r of q.all.all()) { try { const a = normalize(JSON.parse(r.data)); autos.set(a.id, a); } catch (e) { log(`automation ${r.id} can't be loaded: ${e.message}`); } }
    for (const r of q.last.all()) { const s = st(r.id); s.lastRun = r.ts; s.lastOk = !!r.ok; try { const d = JSON.parse(r.detail); s.lastError = r.ok ? null : d.error; s.lastTrigger = d.trigger; } catch {} }
    prime();
  }

  /* ---------- triggers ---------- */
  // Remembers whether each value trigger matches right now, without firing (start, save, reconnect).
  function prime(only) {
    for (const a of autos.values()) {
      if (only && a.id !== only) continue;
      const s = st(a.id);
      for (const t of s.trig) clearTimeout(t && t.timer);
      s.trig = a.triggers.map(t => {
        if (t.type !== "value") return {};
        const v = propValue(nodes.get(t.node), t.prop);
        // "online" stays unknown until the device has been seen online: a freshly started Matter server lists
        // every device as offline until it has reconnected them
        const known = v !== null && !(t.prop === "online" && v === false);
        return { known, last: v, match: known && t.op !== "change" && compare(v, t.op, t.value), timer: null };
      });
    }
  }
  function checkValue(a, i, t) {
    const s = st(a.id).trig[i]; if (!s) return;
    const v = propValue(nodes.get(t.node), t.prop);
    if (t.op === "change") {
      if (s.known && v !== null && v !== s.last) fire(a, `${propLabel(t.node, t.prop)} changed to ${propText(propInfo(nodes.get(t.node), t.prop), v)}`, v);
      if (v !== null) { s.last = v; s.known = true; }
      return;
    }
    if (!s.known) {
      if (v === null || (t.prop === "online" && v === false)) return;
      s.known = true; s.match = compare(v, t.op, t.value); s.last = v; return;
    }
    s.last = v;
    const m = compare(v, t.op, t.value);
    if (m && !s.match) {
      s.match = true;
      const ms = seconds(t.for, t.forUnit) * 1000;
      if (!ms) fire(a, testText(t), v);
      else s.timer = setTimeout(() => {
        s.timer = null;
        const now = propValue(nodes.get(t.node), t.prop);
        if (compare(now, t.op, t.value)) fire(a, `${testText(t)} for ${fmtValue(t.for)} ${t.forUnit}`, now);
      }, ms);
    } else if (!m && s.match) { s.match = false; clearTimeout(s.timer); s.timer = null; }
  }
  // A device's attributes or availability changed
  function onNodeChange(k) {
    for (const a of autos.values()) {
      if (!a.enabled) continue;
      a.triggers.forEach((t, i) => { if (t.type === "value" && t.node === k) checkValue(a, i, t); });
    }
  }
  // node_event: button presses
  function onEvent(ev) {
    if (!ev || Number(ev.cluster_id) !== 59) return;
    const k = String(ev.node_id), p = pressOf(nodes.get(k), ev);
    if (!p) return;
    for (const a of autos.values()) {
      if (!a.enabled) continue;
      const t = a.triggers.find(t => t.type === "button" && t.node === k && t.ep === Number(ev.endpoint_id) && (t.press === "any" || t.press === p.press));
      if (t) fire(a, `${name(k)}: ${PRESSES[p.press] || p.count + " presses"}`, p.count);
    }
  }
  // Time triggers, checked at the start of every minute
  let minuteTimer = null;
  function tick() {
    const now = new Date(), m = now.getHours() * 60 + now.getMinutes(), wd = now.getDay() || 7;
    for (const a of autos.values()) {
      if (!a.enabled) continue;
      const t = a.triggers.find(t => t.type === "time" && parseHHMM(t.at) === m && (!t.days.length || t.days.includes(wd)));
      if (t) fire(a, `It is ${t.at}`, null);
    }
    minuteTimer = setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
  }
  minuteTimer = setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
  minuteTimer.unref?.();

  function fire(a, text, value) {
    if (!a.enabled) return;
    start(a, { text, value });
  }

  /* ---------- running ---------- */
  function conditionsHold(a, scope, now) {
    const res = a.conditions.map(c => {
      if (c.type === "value") return { ok: compare(propValue(nodes.get(c.node), c.prop), c.op, c.value), text: testText(c) };
      if (c.type === "time") return { ok: inTimeRange(now, parseHHMM(c.from), parseHHMM(c.to), c.days), text: `between ${c.from} and ${c.to}` };
      const r = evaluate(c.expr, scope);
      return { ok: !r.error && !!r.value, text: r.error ? `${c.expr}: ${r.error}` : c.expr };
    });
    if (!res.length) return { ok: true };
    const ok = a.match === "any" ? res.some(r => r.ok) : res.every(r => r.ok);
    return { ok, why: ok ? null : a.match === "any" ? "no condition was met" : `not met: ${res.find(r => !r.ok).text}` };
  }
  // Resolves after ms, or as soon as the run is stopped
  const sleep = (run, ms) => new Promise(resolve => {
    if (run.stopped) return resolve();
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); run.wake = null; resolve(); }
    run.wake = done;
  });
  async function deviceStep(a, step, scope, run) {
    let value = null;
    const def = ACTIONS[step.kind];
    if (def.arg) {
      const r = evaluate(step.expr, scope);
      if (r.error) throw new Error(`${def.arg.label}: ${r.error}`);
      value = typeof r.value === "boolean" ? +r.value : r.value;
    }
    const valueText = def.arg ? ` ${fmtValue(Math.round(value * 10) / 10)} ${def.arg.unit}` : "";
    let targets, label;
    if (step.target.startsWith("g:")) {
      const g = groups().find(g => "g:" + g.id === step.target);
      if (!g) throw new Error("The group no longer exists");
      label = g.name;
      targets = g.members.map(m => { const [k, ep] = m.split("/"); return { k, ep: Number(ep) }; })
        .filter(m => nodes.get(m.k) && nodeActions(nodes.get(m.k)).some(x => x.ep === m.ep && x.kind === step.kind));
      if (!targets.length) throw new Error(`No device in ${g.name} can do this`);
    } else {
      const [k, ep] = step.target.split("/");
      label = name(k);
      if (!nodes.get(k)) throw new Error(`${label} is not known to the Matter server`);
      targets = [{ k, ep: Number(ep) }];
    }
    const results = await Promise.allSettled(targets.map(async m => {
      const n = nodes.get(m.k);
      for (const op of actionOps(n, m.ep, step.kind, value, step.fade)) {
        if (run.stopped) return;
        if (op.cmd) {
          const [cl, cmd, payload, extra] = op.cmd;
          await call("device_command", { node_id: n.node_id, endpoint_id: m.ep, cluster_id: cl, command_name: cmd, payload, response_type: null, ...(extra || {}) }, timeoutS(m.k) * 1000);
        } else await call("write_attribute", { node_id: n.node_id, attribute_path: op.write[0], value: op.write[1] }, timeoutS(m.k) * 1000);
      }
    }));
    const failed = results.map((r, i) => r.status === "rejected" ? `${name(targets[i].k)}: ${r.reason.message === "timeout" ? `no answer within ${timeoutS(targets[i].k)} s` : r.reason.message}` : null).filter(Boolean);
    const text = `${label}: ${def.label}${valueText}`;
    if (failed.length) throw new Error(`${text} failed (${failed.join("; ")})`);
    return text;
  }
  async function start(a, trig) {
    const s = st(a.id), now = new Date();
    if (s.run && a.mode === "single" && !trig.manual) { s.lastSkip = { ts: Date.now(), trigger: trig.text, why: "still running" }; return; }
    const steps = [], t0 = Date.now();
    const scope = { ...timeScope(now), trigger: trig.value ?? null };
    for (const v of a.vars) {
      if (v.src === "device") scope[v.name] = propValue(nodes.get(v.node), v.prop);
      else { const r = evaluate(v.expr, scope); scope[v.name] = r.error ? null : r.value; if (r.error) steps.push({ text: `${v.name}: ${r.error}`, ok: false }); }
    }
    // Conditions first: a trigger whose conditions fail leaves a running sequence alone (a motion light whose
    // own light raised the brightness above the limit must still turn off again).
    if (!trig.skipConditions) {
      const c = conditionsHold(a, scope, now);
      if (!c.ok) { s.lastSkip = { ts: Date.now(), trigger: trig.text, why: c.why }; return; }
    }
    if (s.run) stop(s.run, "started again");
    const run = { stopped: null, wake: null };
    s.run = run;
    let error = null, endNote = null;
    try {
      const vars = a.vars.map(v => `${v.name} = ${scope[v.name] === null ? "—" : fmtValue(scope[v.name])}`);
      if (vars.length) steps.push({ text: vars.join(", "), ok: true });
      for (const step of a.steps) {
        if (run.stopped) break;
        if (step.type === "device") steps.push({ text: await deviceStep(a, step, scope, run), ok: true });
        else if (step.type === "set") {
          const r = evaluate(step.expr, scope);
          if (r.error) throw new Error(`${step.name}: ${r.error}`);
          scope[step.name] = r.value; steps.push({ text: `${step.name} = ${fmtValue(r.value)}`, ok: true });
        } else if (step.type === "check") {
          const r = evaluate(step.expr, scope);
          if (r.error) throw new Error(`${step.expr}: ${r.error}`);
          if (!r.value) { endNote = `Stopped: ${step.expr} is false`; break; }
        } else if (step.type === "wait") {
          const r = evaluate(step.expr, scope);
          if (r.error || typeof r.value !== "number" || r.value < 0) throw new Error(`Wait: ${r.error || "needs a number ≥ 0"}`);
          steps.push({ text: `Waiting ${fmtValue(r.value)} ${step.unit}`, ok: true });
          await sleep(run, seconds(r.value, step.unit) * 1000);
        } else if (step.type === "waituntil") {
          const hold = seconds(step.for, step.forUnit) * 1000, limit = seconds(step.timeout, step.timeoutUnit) * 1000;
          const began = Date.now(); let since = null, done = false;
          steps.push({ text: `Waiting until ${testText(step)}${hold ? ` for ${fmtValue(step.for)} ${step.forUnit}` : ""}`, ok: true });
          while (!run.stopped) {
            const ok = compare(propValue(nodes.get(step.node), step.prop), step.op, step.value);
            since = ok ? since ?? Date.now() : null;
            if (ok && Date.now() - since >= hold) { done = true; break; }
            if (limit && Date.now() - began >= limit) break;
            await sleep(run, 1000);
          }
          if (!done && !run.stopped) steps.push({ text: "Gave up waiting (time limit), continuing", ok: true });
        }
      }
      if (run.stopped) endNote = `Stopped: ${run.stopped}`;
    } catch (e) { error = e.message; }
    finally { if (s.run === run) s.run = null; }
    if (endNote) steps.push({ text: endNote, ok: true });
    if (error) steps.push({ text: error, ok: false });
    const ts = Date.now(), ok = !error;
    Object.assign(s, { lastRun: ts, lastOk: ok, lastError: error, lastTrigger: trig.text });
    try {
      q.run.run(ts, a.id, ok ? 1 : 0, JSON.stringify({ trigger: trig.text, started: t0, steps, error }));
      q.trim.run(a.id, a.id);
    } catch (e) { log("can't save the automation log:", e.message); }
    log(`automation “${a.name}” ${ok ? "ran" : "FAILED"} (${trig.text})${error ? ": " + error : ""}`);
  }
  function stop(run, why) { if (!run || run.stopped) return; run.stopped = why; run.wake?.(); }

  /* ---------- API for the helper ---------- */
  const publicState = id => {
    const s = state.get(id) || {};
    return { running: !!s.run, lastRun: s.lastRun ?? null, lastOk: s.lastOk ?? null, lastError: s.lastError ?? null, lastTrigger: s.lastTrigger ?? null, lastSkip: s.lastSkip ?? null };
  };
  return {
    load, prime: () => prime(), onNodeChange, onEvent,
    list: () => [...autos.values()].map(a => ({ ...a, state: publicState(a.id) })),
    get: id => autos.get(id),
    save(input) {
      const a = normalize(input);
      q.upsert.run(a.id, JSON.stringify(a));
      const was = autos.get(a.id);
      autos.set(a.id, a);
      if (was && !a.enabled) stop(st(a.id).run, "turned off");
      prime(a.id);
      return { ...a, state: publicState(a.id) };
    },
    remove(id) { stop(state.get(id)?.run, "deleted"); for (const t of state.get(id)?.trig || []) clearTimeout(t.timer); q.del.run(id); db.prepare("DELETE FROM automation_runs WHERE id = ?").run(id); autos.delete(id); state.delete(id); },
    runNow(id, withConditions) {
      const a = autos.get(id); if (!a) return false;
      start(a, { text: "Run by hand", value: null, manual: true, skipConditions: !withConditions });
      return true;
    },
    stopRun(id) { stop(state.get(id)?.run, "stopped by hand"); },
    runs: (id, limit = KEEP_RUNS) => q.runs.all(id, limit).map(r => { let d = {}; try { d = JSON.parse(r.detail); } catch {} return { ts: r.ts, ok: !!r.ok, ...d }; }),
    exportAll: () => q.all.all().map(r => JSON.parse(r.data)),
    // replaces every automation (import) or removes all (delete device data); runs inside the caller's transaction
    replaceAll(list) {
      for (const s of state.values()) { stop(s.run, "replaced"); for (const t of s.trig) clearTimeout(t && t.timer); }
      state.clear();
      db.exec("DELETE FROM automations; DELETE FROM automation_runs;");
      for (const x of list || []) { try { const a = normalize(x); q.upsert.run(a.id, JSON.stringify(a)); } catch {} }
    },
    count: () => autos.size,
    close() { clearTimeout(minuteTimer); for (const s of state.values()) stop(s.run, "helper stopped"); },
  };
}
