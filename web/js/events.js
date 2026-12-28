import { applyTheme, backend, defaultWsUrl, prefs, refreshStatus, savePrefs } from "./prefs.js";
import { S, nkey } from "./state.js";
import { connect, send } from "./ws.js";
import { A, endpoints, has, nodeName } from "./model.js";
import { endpointInteresting, epTitle } from "./describe.js";
import { dragging, render, scheduleRender, setDragging } from "./render.js";
import { renderDrawer } from "./drawer.js";
import { applyRead, refreshThread, resetGraphLayout } from "./graph.js";
import { PING_TIMEOUT_S, busy, invoke, nodeOf, openNode, writeAttr } from "./commands.js";
import { askText, chooseImport, closeModal, confirmDataDelete, deleteData, importData, matterDraftChanged, openAdd, openModal, openSettings, renderSettings, saveMatterSource, setMatterMode, setSettingsTab, startQueue, toast } from "./layers.js";
import { groupById, groupEach, groupPower, groupState, memberEp, newRoom, roomName, uid } from "./rooms.js";
import { applyColor, colorCaps, kelvinRgb, openColorPicker, pkAction, rgbCss } from "./color.js";
import { TIP, hideTip } from "./tips.js";
import { openDevice, openHistInfo, openRoom, saveDevName } from "./editor.js";

/* ---------- events ---------- */
document.addEventListener("click", async ev => {
  if (ev.target.closest("a[href]:not([data-act])")) return;                 // a link (e.g. a device's web interface) only opens itself
  const t = ev.target.closest("[data-act]"); if (!t) return;
  const a = t.dataset.act, k = t.dataset.n, ep = t.dataset.ep;
  if (["toggle", "cmd", "lock", "unlock", "setp", "vis", "rename", "renameep", "identify", "ping", "interview", "rawall", "refreshnode"].includes(a)) ev.stopPropagation();
  switch (a) {
    case "view": S.view = t.dataset.v; render(); if (S.view === "thread") setTimeout(() => refreshThread(true), 50); break;
    case "open": openNode(k); break;
    case "opengroup": S.selected = "g:" + t.dataset.g; S.confirm = null; renderDrawer(); break;
    case "pick": { const id = t.dataset.item; S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); render(); break; }
    case "selectmode": S.selecting = !S.selecting; S.sel.clear(); render(); break;
    case "groupby": prefs.groupBy = t.dataset.v; savePrefs(); render(); break;
    case "mkgroup": {
      const keys = [...S.sel].filter(x => !x.startsWith("g:"));
      const ns = keys.map(nodeOf).filter(Boolean);
      if (ns.length < 2) break;
      const name = await askText("New group", "", "For example “Living room ceiling lamp”.");
      if (!name || !name.trim()) break;
      const rooms = [...new Set(ns.map(x => prefs.nodeRoom[nkey(x.node_id)] || ""))];
      const members = ns.map(x => `${nkey(x.node_id)}/${memberEp(x)}`);
      for (const gr of prefs.groups) gr.members = gr.members.filter(m => !members.includes(m));
      prefs.groups.push({ id: uid(), name: name.trim(), room: rooms.length === 1 ? rooms[0] : "", members, collapse: rooms.length === 1 });
      prefs.groups = prefs.groups.filter(gr => gr.members.length);
      savePrefs(); S.selecting = false; S.sel.clear(); render(); toast(`Group "${name.trim()}" created`); break;
    }
    case "gcover": { const g = groupById(t.dataset.g); if (g) await groupEach(g, m => invoke(m.k, m.ep, 258, t.dataset.c), "covers"); break; }
    case "room": openRoom(t.dataset.r); break;
    case "devedit": openDevice(k); break;
    case "devicon": if (t.dataset.i) prefs.nodeIcon[k] = t.dataset.i; else delete prefs.nodeIcon[k]; savePrefs(); render(); renderDrawer(); openDevice(k, false); break;
    case "roomicon": { const r = prefs.rooms.find(x => x.id === t.dataset.r); if (r) { r.icon = t.dataset.i; savePrefs(); openRoom(r.id); render(); } break; }
    case "roomdel2": {
      const id = t.dataset.r;
      prefs.rooms = prefs.rooms.filter(r => r.id !== id);
      for (const [nk, r] of Object.entries(prefs.nodeRoom)) if (r === id) delete prefs.nodeRoom[nk];
      for (const g of prefs.groups) if (g.room === id) g.room = "";
      savePrefs(); closeModal(); render(); break;
    }
    case "histinfo": openHistInfo(); break;
    case "demoinfo": openModal(backend && backend.demo === "web" ? `<h2>Demo</h2>
      <p class="small muted">This demo runs entirely in your browser with simulated devices, so try anything: switch, rename,
      record values, add rooms. Nothing is sent anywhere, and a reload starts it fresh.</p>
      <p class="small muted">To watch your own Matter devices, run Threadwatch on a computer in your home network:
      <a href="https://github.com/sp33dlink/Threadwatch#getting-started" target="_blank" rel="noopener">getting started on GitHub</a>.</p>
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" data-act="modalclose">OK</button></div>` : `<h2>Demo mode</h2>
      <p class="small muted">These devices are simulated, so try anything: switch, rename, record values, add rooms. Changes go to a
      throwaway database that is deleted when the server stops. Your real devices and data are not touched.</p>
      <p class="small muted">To use your own devices, start without <span class="mono">--demo</span>:</p>
      <pre class="mono" style="background:var(--panel2);padding:10px;border-radius:8px;white-space:pre-wrap">node matter-viewer-server.mjs --matter</pre>
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" data-act="modalclose">OK</button></div>`); break;
    case "gtoggle": { const g = groupById(t.dataset.g); if (g) await groupPower(g, !groupState(g).on); break; }
    case "gon": { const g = groupById(t.dataset.g); if (g) await groupPower(g, true); break; }
    case "goff": { const g = groupById(t.dataset.g); if (g) await groupPower(g, false); break; }
    case "grename": { const g = groupById(t.dataset.g); const v = g && await askText("Group name", g.name); if (v && v.trim()) { g.name = v.trim(); savePrefs(); render(); renderDrawer(); } break; }
    case "gdelete": {
      const key = "gdel:" + t.dataset.g;
      if (S.confirm !== key) { S.confirm = key; renderDrawer(); setTimeout(() => { if (S.confirm === key) { S.confirm = null; renderDrawer(); } }, 4000); break; }
      prefs.groups = prefs.groups.filter(x => x.id !== t.dataset.g); S.confirm = null; S.selected = null; savePrefs(); render(); toast("Group removed (the devices are unchanged)"); break;
    }
    case "gremove": {
      const g = groupById(t.dataset.g); if (!g) break;
      g.members = g.members.filter(m => m !== t.dataset.m);
      if (!g.members.length) { prefs.groups = prefs.groups.filter(x => x !== g); S.selected = null; }
      savePrefs(); render(); break;
    }
    case "track": {
      const sr = t.dataset.s;
      if (prefs.tracked[sr]) delete prefs.tracked[sr]; else prefs.tracked[sr] = { label: t.dataset.l || sr };
      savePrefs(); for (const key of [...S.hist.keys()]) if (key.startsWith(sr + "|")) S.hist.delete(key);
      render(); if (prefs.tracked[sr]) toast("Recording history for this value"); break;
    }
    case "cardhide": { const key = t.dataset.key; if (prefs.cardHide[key]) delete prefs.cardHide[key]; else prefs.cardHide[key] = 1; savePrefs(); render(); break; }
    case "hrange": S.histRange[t.dataset.n] = t.dataset.r; renderDrawer(); break;
    case "roomdel": {
      const id = t.dataset.r;
      prefs.rooms = prefs.rooms.filter(r => r.id !== id);
      for (const [nk, r] of Object.entries(prefs.nodeRoom)) if (r === id) delete prefs.nodeRoom[nk];
      for (const g of prefs.groups) if (g.room === id) g.room = "";
      savePrefs(); openSettings(); render(); break;
    }
    case "roomadd": { if (await newRoom()) { savePrefs(); openSettings(); render(); } break; }
    case "keepapply": prefs.keepDays = S.keepPending; S.keepPending = null; savePrefs(); setTimeout(openSettings, 600); break;
    case "keepcancel": S.keepPending = null; openSettings(); break;
    case "untrack": delete prefs.tracked[t.dataset.s]; savePrefs(); openSettings(); render(); break;
    case "close": if (ev.target === t || t.classList.contains("iconbtn")) { S.selected = null; renderDrawer(); } break;
    case "filter": S.filter = t.dataset.f; S.linksAll.clear(); render(); break;
    case "linksall": S.linksAll.add(t.dataset.n); render(); break;
    case "toggle": {                                         // the switch flips only once the device confirmed
      const n = nodeOf(k); if (!n) break;
      await busy(`${k}/${ep}/toggle`, async () => { const was = !!A(n, ep, 6, 0); if (await invoke(k, ep, 6, "Toggle")) n.attributes[`${ep}/6/0`] = !was; });
      break;
    }
    case "cmd": await invoke(k, ep, t.dataset.cl, t.dataset.c); break;
    case "lock": await invoke(k, ep, 257, "LockDoor", {}, { timed_request_timeout_ms: 10000 }); break;
    case "unlock": {
      const key = `${k}/${ep}/unlock`;
      if (S.confirm !== key) { S.confirm = key; renderDrawer(); setTimeout(() => { if (S.confirm === key) { S.confirm = null; renderDrawer(); } }, 4000); break; }
      S.confirm = null; await invoke(k, ep, 257, "UnlockDoor", {}, { timed_request_timeout_ms: 10000 }); break;
    }
    case "setp": await invoke(k, ep, 513, "SetpointRaiseLower", { mode: Number(t.dataset.m), amount: Number(t.dataset.a) }); break;
    case "vis": {
      const n = nodeOf(k); const key = `${k}/${ep}`;
      const want = t.dataset.v; const auto = endpointInteresting(n, Number(ep));
      if ((want === "show") === auto) delete prefs.vis[key]; else prefs.vis[key] = want;
      savePrefs(); render(); break;
    }
    case "rename": case "renameep": {
      const key = a === "rename" ? k : `${k}/${ep}`;
      const n = nodeOf(k);
      const cur = a === "rename" ? nodeName(n) : epTitle(n, Number(ep));
      const v = await askText(a === "rename" ? "Device name" : "Endpoint name", cur, "Stored only in this viewer. Leave empty to reset.");
      if (v === null) break;
      if (v.trim()) prefs.aliases[key] = v.trim(); else delete prefs.aliases[key];
      savePrefs(); render(); renderDrawer(); break;
    }
    case "identify": {
      const n = nodeOf(k); const ep1 = endpoints(n).find(e => e > 0 && has(n, e, 3)) ?? endpoints(n).find(e => has(n, e, 3));
      if (ep1 === undefined) { toast("This device has no Identify cluster", true); break; }
      await busy(`${k}/identify`, async () => { if (await invoke(k, ep1, 3, "Identify", { identifyTime: 10 })) toast("Identify sent (10 s)"); });
      break;
    }
    case "ping": {
      await busy(`${k}/ping`, async () => {
        try { const r = await send("ping_node", { node_id: nodeOf(k).node_id, attempts: 1 }, PING_TIMEOUT_S * 1000);
          const ok = r && Object.values(r).some(Boolean);
          toast(ok ? "Ping OK: " + Object.entries(r).filter(([, v]) => v).map(([ip]) => ip).join(", ") : "No response to ping", !ok);
        } catch (e) { toast("Ping failed: " + (e.message === "timeout" ? `no answer within ${PING_TIMEOUT_S} s` : e.message), true); }
      });
      break;
    }
    case "interview": toast("Re-interviewing… this can take a while for sleepy devices");
      try { await send("interview_node", { node_id: nodeOf(k).node_id }, 180000); toast("Interview done"); } catch (e) { toast("Interview failed: " + e.message, true); } break;
    case "refreshnode": {
      const n = nodeOf(k); toast("Reading Thread data…");
      for (const p of ["0/53/1", "0/53/7", "0/53/8", "0/53/0", "0/53/64", "0/51/0"]) { try { applyRead(n, p, await send("read_attribute", { node_id: n.node_id, attribute_path: p }, 30000)); } catch (e) {} }
      scheduleRender(); break;
    }
    case "rawall": { const key = k + "/*"; S.openRaw.has(key) ? S.openRaw.delete(key) : S.openRaw.add(key); renderDrawer(); break; }
    case "threadrefresh": refreshThread(false); break;
    case "relayout": resetGraphLayout(); render(); break;
    case "reconnect": { const v = document.getElementById("wsurl").value.trim(); prefs.wsUrl = v; savePrefs(); if (S.ws) { const w = S.ws; S.ws = null; w.close(); } connect(); break; }
    case "settings": openSettings(); break;
    case "add": openAdd(); break;
    case "modalclose": closeModal(); break;
    case "colorpick": openColorPicker({ k, ep: t.dataset.ep }); break;
    case "gcolorpick": openColorPicker({ g: t.dataset.g }); break;
    case "pkmem": case "pkwhite": case "pkpreset": case "pkedit": case "pkdel": case "pksave": pkAction(a, t); break;
    case "startqueue": startQueue(); break;
    case "savesettings": {
      const v = document.getElementById("wsurl2").value.trim(); prefs.wsUrl = v; savePrefs(); closeModal();
      if (S.ws) { const w = S.ws; S.ws = null; w.close(); } connect(); break;
    }
    case "stab": setSettingsTab(t.dataset.v); break;
    case "theme": prefs.theme = t.dataset.v; savePrefs(); applyTheme(); renderSettings(); break;
    case "msrcsave": saveMatterSource(); break;
    case "datadelete": confirmDataDelete(); break;
    case "datadeleteok": deleteData(); break;
    case "dataimportok": importData(); break;
    case "databack": openSettings(); break;
    case "resetvis": prefs.vis = {}; savePrefs(); toast("Endpoint visibility reset"); render(); break;
    case "openDash": window.open(defaultWsUrl().replace(/^ws/, "http").replace(/\/ws$/, "/"), "_blank"); break;
  }
});
document.addEventListener("toggle", ev => {
  const d = ev.target; if (!(d instanceof HTMLDetailsElement) || !d.dataset.raw) return;
  const key = d.dataset.raw;
  if (d.open && !S.openRaw.has(key)) { S.openRaw.add(key); renderDrawer(); }
  else if (!d.open && S.openRaw.has(key)) { S.openRaw.delete(key); }
}, true);
document.addEventListener("pointerdown", ev => { if (ev.target.matches && ev.target.matches('input[type=range]')) setDragging(true); });
window.addEventListener("pointerup", () => { if (dragging) { setDragging(false); setTimeout(scheduleRender, 400); } });
document.addEventListener("input", ev => {
  const t = ev.target;
  if (t.id === "hahost" || t.id === "msurl") { matterDraftChanged(); return; }
  if (t.id === "search") { S.search = t.value; const pos = t.selectionStart; render(); const s = document.getElementById("search"); if (s) { s.focus(); s.setSelectionRange(pos, pos); } return; }
  if (t.type === "range") {
    const v = Number(t.value), out = t.parentElement.querySelector(".val");
    if (!out) return;
    if (t.dataset.act === "level" || t.dataset.act === "glevel") out.textContent = Math.round(v / 254 * 100) + "%";
    if (t.dataset.act === "ct" || t.dataset.act === "gct") {
      out.textContent = v + " K"; t.classList.remove("idle"); t.style.setProperty("--thumb", rgbCss(kelvinRgb(v)));
      const btn = document.querySelector(t.dataset.g ? `.colorbtn[data-g="${t.dataset.g}"]` : `.colorbtn[data-n="${t.dataset.n}"][data-ep="${t.dataset.ep}"]`);
      if (btn) btn.style.background = rgbCss(kelvinRgb(v));
    }
    if (t.dataset.act === "cover" || t.dataset.act === "fanpct" || t.dataset.act === "gcoverpos") out.textContent = v + "%";
  }
});
document.addEventListener("change", async ev => {
  const t = ev.target, a = t.dataset.act, k = t.dataset.n, ep = t.dataset.ep;
  if (!a) return;
  const v = Number(t.value);
  setDragging(false);
  if (a === "level") await invoke(k, ep, 8, "MoveToLevelWithOnOff", { level: v, transitionTime: 0, optionsMask: 0, optionsOverride: 0 });
  if (a === "ct") await applyColor(k, ep, { ct: Math.round(1e6 / v) });
  if (a === "cover") await invoke(k, ep, 258, "GoToLiftPercentage", { liftPercent100thsValue: (100 - v) * 100 });
  if (a === "fanpct") await writeAttr(k, `${ep}/514/2`, v);
  if (a === "write") { t.blur(); await writeAttr(k, t.dataset.path, v); }
  if (a === "modesel") { t.blur(); await invoke(k, ep, 80, "ChangeToMode", { newMode: v }); }
  if (["noderoom", "groom", "bulkroom"].includes(a)) {
    t.blur();
    let room = t.value;
    if (room === "__new") { room = await newRoom(); if (!room) { render(); return; } }
    if (a === "noderoom") { if (room) prefs.nodeRoom[k] = room; else delete prefs.nodeRoom[k]; }
    if (a === "groom") { const g = groupById(t.dataset.g); if (g) g.room = room || ""; }
    if (a === "bulkroom") {
      if (room === "__none") room = "";
      for (const id of S.sel) {
        if (id.startsWith("g:")) { const g = groupById(id.slice(2)); if (g) g.room = room; }
        else if (room) prefs.nodeRoom[id] = room; else delete prefs.nodeRoom[id];
      }
      toast(`${S.sel.size} moved to ${roomName(room) || "no room"}`); S.selecting = false; S.sel.clear();
    }
    savePrefs(); render(); return;
  }
  if (a === "ngroup") {
    t.blur();
    const n = nodeOf(k), mk = `${k}/${memberEp(n)}`;
    for (const g of prefs.groups) g.members = g.members.filter(m => !m.startsWith(k + "/"));
    if (t.value === "__new") {
      const name = await askText("New group");
      if (name && name.trim()) prefs.groups.push({ id: uid(), name: name.trim(), room: prefs.nodeRoom[k] || "", members: [mk] });
    } else if (t.value) { const g = groupById(t.value); if (g) g.members.push(mk); }
    prefs.groups = prefs.groups.filter(g => g.members.length);
    savePrefs(); render(); return;
  }
  if (a === "gadd") { t.blur(); const g = groupById(t.dataset.g); if (g && t.value) { for (const o of prefs.groups) o.members = o.members.filter(m => m !== t.value); g.members.push(t.value); prefs.groups = prefs.groups.filter(x => x.members.length); savePrefs(); render(); } return; }
  if (a === "devname") { saveDevName(k, t.value); return; }
  if (a === "devtype") { if (t.value) prefs.nodeType[k] = t.value; else delete prefs.nodeType[k]; savePrefs(); render(); return; }
  if (a === "cmdtimeout") { if (v >= 1) { prefs.cmdTimeout = v; savePrefs(); renderDrawer(); } return; }
  if (a === "nodetimeout") { if (v >= 1) prefs.nodeTimeout[k] = v; else delete prefs.nodeTimeout[k]; savePrefs(); t.blur(); renderDrawer(); return; }
  if (a === "msrc") { setMatterMode(t.value); return; }
  if (a === "dataimport") { chooseImport(t.files && t.files[0]); t.value = ""; return; }
  if (a === "updatecheck") { prefs.updateCheck = t.checked; savePrefs(); setTimeout(() => refreshStatus().then(render), 4000); return; }
  if (a === "keepdays") {
    const d = Number(t.value);
    if (d < backend.keepDays) { S.keepPending = d; openSettings(); }           // shortening deletes data → confirm first
    else { prefs.keepDays = d; S.keepPending = null; savePrefs(); setTimeout(openSettings, 600); }
    return;
  }
  if (a === "gcollapse") { const g = groupById(t.dataset.g); if (g) { g.collapse = t.checked; savePrefs(); render(); } return; }
  if (a === "gcoverpos") { const g = groupById(t.dataset.g); if (g) await groupEach(g, m => invoke(m.k, m.ep, 258, "GoToLiftPercentage", { liftPercent100thsValue: (100 - v) * 100 }), "covers"); }
  if (a === "glevel") { const g = groupById(t.dataset.g); if (g) await groupEach(g, m => has(m.n, m.ep, 8) && invoke(m.k, m.ep, 8, "MoveToLevelWithOnOff", { level: v, transitionTime: 0, optionsMask: 0, optionsOverride: 0 })); }
  if (a === "gct") { const g = groupById(t.dataset.g); if (g) await groupEach(g, m => has(m.n, m.ep, 768) && colorCaps(m.n, m.ep).ct && applyColor(m.k, m.ep, { ct: Math.round(1e6 / v) }), "lights"); }
  if (a === "roomname") { const r = prefs.rooms.find(x => x.id === t.dataset.r); if (r && t.value.trim()) { r.name = t.value.trim(); savePrefs(); render(); } return; }
  if (a === "roomname2") { const r = prefs.rooms.find(x => x.id === t.dataset.r); if (r && t.value.trim()) { r.name = t.value.trim(); savePrefs(); render(); } return; }
  scheduleRender();
});
document.addEventListener("keydown", ev => {
  if (ev.key === "Enter" && ev.target.id === "devname") { saveDevName(ev.target.dataset.n, ev.target.value); closeModal(); return; }
  if (ev.key === "Escape") { if (TIP.pinned) hideTip(); else if (document.getElementById("modal").classList.contains("open")) closeModal(); else { S.selected = null; renderDrawer(); } } });
document.addEventListener("keydown", ev => { if (ev.key === "Enter" && (ev.target.id === "hahost" || ev.target.id === "msurl")) { ev.preventDefault(); saveMatterSource(); } });
