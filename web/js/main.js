import { applyTheme, backend, initBackend, refreshStatus } from "./prefs.js";
import "./json.js";
import { S } from "./state.js";
import { connect } from "./ws.js";
import "./model.js";
import "./link.js";
import "./status.js";
import { loadAvail } from "./offline.js";
import { loadWebui } from "./webui.js";
import { loadBattery } from "./battery.js";
import "./describe.js";
import "./icons.js";
import { render, scheduleRender } from "./render.js";
import "./drawer.js";
import "./graph.js";
import "./commands.js";
import "./events.js";
import { openSettings } from "./layers.js";
import "./rooms.js";
import "./chart.js";
import "./color.js";
import "./tips.js";
import "./editor.js";
import "./order.js";
import { pollAutos } from "./automations.js";

setInterval(() => { if (S.view === "overview" && [...S.lastEvents.keys()].length) scheduleRender(); }, 30000);
applyTheme();
initBackend().then(() => {
  render(); connect(); loadBattery(); loadAvail(); loadWebui(); setTimeout(loadWebui, 15000);   // the helper checks the devices a few seconds after connecting
  if (backend && backend.firstRun) { S.firstRun = true; S.settingsTab = "general"; openSettings(); }   // first start: set up first
});
setInterval(loadAvail, 60 * 1000);
setInterval(loadWebui, 5 * 60 * 1000);
setInterval(pollAutos, 4000);
setInterval(loadBattery, 10 * 60 * 1000);
setInterval(() => refreshStatus().then(scheduleRender), 60 * 60 * 1000);   // picks up a found update
