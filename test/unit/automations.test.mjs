// Unit tests for the automations core shared by the page and the helper (web/js/autocore.js)
import test from "node:test";
import assert from "node:assert/strict";
import { compile, evaluate, nodeProps, propValue, propText, propInfo, nodeActions, actionOps, nodeButtons, pressOf,
  normalize, compare, inTimeRange, seconds } from "../../web/js/autocore.js";

const node = (attrs, available = true) => ({ node_id: 7, available, attributes: attrs });
const ev = (s, scope) => { const r = evaluate(s, scope); if (r.error) throw new Error(r.error); return r.value; };

test("formulas: arithmetic, precedence, comparisons and logic", () => {
  assert.equal(ev("1 + 2 * 3"), 7);
  assert.equal(ev("(1 + 2) * 3"), 9);
  assert.equal(ev("2 ^ 3 ^ 2"), 512);              // right-associative
  assert.equal(ev("-2 ^ 2"), -4);
  assert.equal(ev("7 % 4"), 3);
  assert.equal(ev("1 < 2 and 3 >= 3"), true);
  assert.equal(ev("not 1 = 2"), true);              // = compares
  assert.equal(ev("a ≥ 5 && b ≠ 2", { a: 6, b: 3 }), true);
  assert.equal(ev("x > 5 ? 10 : 20", { x: 6 }), 10);
  assert.equal(ev("true + true"), 2);                // yes/no count as 1/0
});

test("formulas: functions", () => {
  assert.equal(ev("clamp(150, 0, 100)"), 100);
  assert.equal(ev("round(3.14159, 2)"), 3.14);
  assert.equal(ev("min(4, 2, 8) + max(1, 9)"), 11);
  assert.equal(ev("if(hour >= 18, 80, 40)", { hour: 19 }), 80);
  assert.equal(ev("between(5, 1, 10)"), true);
  // map: linear and clamped to the target range, also when it falls
  assert.equal(ev("map(10, 10, 300, 100, 20)"), 100);
  assert.equal(ev("map(300, 10, 300, 100, 20)"), 20);
  assert.equal(ev("map(1000, 10, 300, 100, 20)"), 20);
  assert.equal(ev("round(map(155, 10, 300, 100, 20))"), 60);
  assert.equal(ev("Max(1, 2)"), 2);                  // function names ignore case
});

test("formulas: errors name the problem", () => {
  assert.match(evaluate("1 +").error, /ends too early/);
  assert.match(evaluate("foo(1)").error, /Unknown function “foo”/);
  assert.match(evaluate("lux * 2").error, /Unknown name “lux”/);
  assert.match(evaluate("lux * 2", { lux: null }).error, /“lux” has no value/);
  assert.match(evaluate("clamp(1, 2)").error, /takes 3 values/);
  assert.match(evaluate("1 / 0").error, /not a number/);
  assert.match(evaluate("(1 + 2").error, /Missing “\)”/);
  assert.match(evaluate("1 2").error, /Unexpected/);
  assert.match(evaluate("").error, /Empty/);
  assert.deepEqual(compile("a + b * a").names.sort(), ["a", "b"]);
});

test("device values in readable units", () => {
  const n = node({
    "1/29/0": [{ "0": 263 }], "1/1030/0": 1, "2/29/0": [{ "0": 262 }], "2/1024/0": 23011,
    "3/1026/0": 2150, "4/6/0": true, "4/8/0": 127, "4/768/7": 370, "0/47/12": 190, "5/258/14": 2500,
    "6/29/0": [{ "0": 21 }], "6/69/0": true, "7/257/0": 2, "8/144/8": 1210400,
  });
  assert.equal(propValue(n, "1/1030/0"), true);
  assert.equal(propValue(n, "2/1024/0"), 200);         // 10^((23011-1)/10000)
  assert.equal(propValue(n, "3/1026/0"), 21.5);
  assert.equal(propValue(n, "4/8/0"), 50);
  assert.equal(propValue(n, "4/768/7"), 2700);
  assert.equal(propValue(n, "0/47/12"), 95);
  assert.equal(propValue(n, "5/258/14"), 75);          // % open
  assert.equal(propValue(n, "8/144/8"), 1210.4);
  assert.equal(propValue(n, "online"), true);
  assert.equal(propValue(node({}, false), "online"), false);
  assert.equal(propValue(n, "9/1026/0"), null);
  assert.equal(propText(propInfo(n, "6/69/0"), true), "Closed");
  assert.equal(propText(propInfo(n, "7/257/0"), 2), "Unlocked");
  assert.equal(propText(propInfo(n, "3/1026/0"), 21.5), "21.5 °C");
  const keys = nodeProps(n).map(p => p.key);
  assert.ok(keys.includes("1/1030/0") && keys.includes("online") && keys.includes("0/47/12"));
});

test("blinds and sensors don't offer their On/Off", () => {
  const blind = node({ "1/29/0": [{ "0": 514 }], "1/29/1": [6, 258], "1/6/0": false, "1/258/14": 0 });
  assert.ok(!nodeProps(blind).some(p => p.key === "1/6/0"));
  assert.deepEqual(nodeActions(blind).map(a => a.kind), ["open", "close", "stop", "position"]);
});

test("actions become Matter commands", () => {
  const light = node({ "1/29/0": [{ "0": 269 }], "1/29/1": [3, 6, 8, 768], "1/6/0": false, "1/8/0": 100, "1/768/7": 300, "1/768/16395": 153, "1/768/16396": 454 });
  assert.deepEqual(nodeActions(light).map(a => a.kind), ["on", "off", "toggle", "level", "ct", "identify"]);
  assert.equal(actionOps(light, 1, "level", 50)[0].cmd[2].level, 127);
  assert.equal(actionOps(light, 1, "level", 0.1)[0].cmd[2].level, 1);          // above 0 stays on
  assert.deepEqual(actionOps(light, 1, "level", 0)[0].cmd.slice(0, 2), [6, "Off"]);
  assert.equal(actionOps(light, 1, "level", 80, 2)[0].cmd[2].transitionTime, 20);
  const ct = actionOps(light, 1, "ct", 2700);
  assert.deepEqual(ct[0].cmd.slice(0, 2), [6, "On"]);                         // off: switched on first
  assert.equal(ct[1].cmd[2].colorTemperatureMireds, 370);
  assert.equal(actionOps(light, 1, "ct", 1000)[1].cmd[2].colorTemperatureMireds, 454);   // the light's warmest
  const lock = node({ "1/29/1": [257], "1/257/0": 1 });
  assert.equal(actionOps(lock, 1, "unlock")[0].cmd[3].timed_request_timeout_ms, 10000);
  const thermo = node({ "1/29/1": [513], "1/513/18": 2000 });
  assert.deepEqual(actionOps(thermo, 1, "heat", 21.5), [{ write: ["1/513/18", 2150] }]);
  const blind = node({ "1/29/1": [258], "1/258/14": 0 });
  assert.equal(actionOps(blind, 1, "position", 30)[0].cmd[2].liftPercent100thsValue, 7000);
});

test("button presses", () => {
  const multi = node({ "1/29/1": [59], "1/59/65532": 2 | 16 | 8, "1/59/2": 2 });
  const plain = node({ "1/29/1": [59], "1/59/65532": 2 | 8 });
  assert.deepEqual(nodeButtons(multi)[0].presses, ["single", "double", "long", "any"]);
  assert.deepEqual(nodeButtons(plain)[0].presses, ["single", "long", "any"]);
  const e = (id, data = {}) => ({ endpoint_id: 1, cluster_id: 59, event_id: id, data });
  assert.equal(pressOf(multi, e(6, { totalNumberOfPressesCounted: 2 })).press, "double");
  assert.equal(pressOf(multi, e(6, { "1": 1 })).press, "single");
  assert.equal(pressOf(multi, e(3)), null);           // with multi-press, a release isn't a press on its own
  assert.equal(pressOf(plain, e(3)).press, "single");
  assert.equal(pressOf(plain, e(2)).press, "long");
  assert.equal(pressOf(plain, { ...e(3), cluster_id: 6 }), null);
});

test("comparisons and time ranges", () => {
  assert.ok(compare(true, "==", true) && compare(true, "==", 1) && !compare(null, "<", 5) && compare(4, "<=", "4"));
  const at = (h, m, day = 3) => new Date(2026, 11, day, h, m);        // 3 Dec 2026 is a Thursday (4)
  assert.ok(inTimeRange(at(19, 0), 18 * 60, 23 * 60, []));
  assert.ok(!inTimeRange(at(23, 0), 18 * 60, 23 * 60, []));
  assert.ok(inTimeRange(at(2, 0), 22 * 60, 6 * 60, []));              // past midnight
  assert.ok(inTimeRange(at(2, 0, 4), 22 * 60, 6 * 60, [4]));          // Friday 2:00 belongs to Thursday night
  assert.ok(!inTimeRange(at(2, 0, 3), 22 * 60, 6 * 60, [4]));
  assert.equal(seconds(2, "min"), 120);
});

test("normalize checks what the editor saves", () => {
  const base = { id: "a1", name: " Hall ", triggers: [{ type: "value", node: "8", prop: "1/1030/0", op: "==", value: true }],
    vars: [{ name: "lux", src: "device", node: "8", prop: "2/1024/0" }], steps: [{ type: "device", target: "1/1", kind: "level", expr: "100 - lux / 5" }] };
  const a = normalize(base);
  assert.equal(a.name, "Hall");
  assert.equal(a.mode, "restart");
  assert.deepEqual(a.triggers[0], { type: "value", node: "8", prop: "1/1030/0", op: "==", value: true, for: 0, forUnit: "s" });
  assert.throws(() => normalize({ ...base, steps: [] }), /at least one action/);
  assert.throws(() => normalize({ ...base, steps: [{ ...base.steps[0], expr: "100 -" }] }), /Set brightness: Formula ends too early/);
  assert.throws(() => normalize({ ...base, vars: [{ name: "2x", src: "formula", expr: "1" }] }), /can't be a variable name/);
  assert.throws(() => normalize({ ...base, vars: [{ name: "hour", src: "formula", expr: "1" }] }), /built-in/);
  assert.throws(() => normalize({ ...base, vars: [base.vars[0], base.vars[0]] }), /defined twice/);
  assert.throws(() => normalize({ ...base, triggers: [{ type: "time", at: "25:00" }] }), /time like 07:30/);
  assert.equal(normalize({ ...base, triggers: [{ type: "time", at: "7:05", days: [5, 1, 9, 1] }] }).triggers[0].at, "07:05");
  assert.deepEqual(normalize({ ...base, triggers: [{ type: "time", at: "7:05", days: [5, 1, 9, 1] }] }).triggers[0].days, [1, 5]);
  assert.throws(() => normalize({ ...base, steps: [{ type: "device", target: "x", kind: "on" }] }), /device or group/);
});
