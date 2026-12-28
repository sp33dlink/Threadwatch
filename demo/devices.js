// Simulated Matter devices behind a stand-in for the Matter server WebSocket API (used by demo/matter-demo.mjs).
(() => {
  const hexToB64 = h => btoa(String.fromCharCode(...h.match(/../g).map(x => parseInt(x, 16))));
  const big = h => "BIG:" + BigInt("0x" + h).toString();
  const EXT = { br: "1A2B3C4D5E6F7081", light: "A1B2C3D4E5F60718", plug: "B1B2C3D4E5F60728", contact: "C1B2C3D4E5F60738",
    temp: "D1B2C3D4E5F60748", blind: "E1B2C3D4E5F60758", lock: "F1B2C3D4E5F60768", hk: "9F8E7D6C5B4A3921" };
  const nb = (ext, rssi, lqi, child, rx, ftd) => ({ "0": big(ext), "1": 5, "2": 1024, "5": lqi, "6": rssi, "7": rssi - 2, "10": rx, "11": ftd, "13": child });
  const rt = (ext, li, lo) => ({ "0": big(ext), "1": 0, "2": 1, "3": 1, "4": 1, "5": li, "6": lo, "7": 3, "8": true, "9": true });
  function node(id, o) {
    const a = {
      "0/29/0": [{ "0": 22, "1": 1 }], "0/29/1": [29, 31, 40, 48, 49, 51, 53, 60, 62, 63],
      "0/40/1": o.vendor, "0/40/3": o.product, "0/40/5": o.label || "", "0/40/10": o.fw || "1.2.3", "0/40/15": "SN" + id * 1111,
      "0/49/65532": o.wifi ? 1 : 2,
      "0/51/0": [{ "0": o.wifi ? "wlan0" : "thread0", "1": true, "4": hexToB64(o.ext || "0011223344556677"), "6": [hexToB64("fdfbea365fa100010000000000000" + id.toString().padStart(3, "0"))], "7": o.wifi ? 1 : 4, ...(o.ip ? { "5": [hexToB64(o.ip.split(".").map(x => Number(x).toString(16).padStart(2, "0")).join(""))] } : {}) }],
    };
    if (!o.wifi) { a["0/53/0"] = 15; a["0/53/1"] = o.role; a["0/53/2"] = "MyHome-Thread"; a["0/53/5"] = hexToB64("fdfbea365fa10001"); a["0/53/64"] = 0x400 * id; if (o.nb) a["0/53/7"] = o.nb; if (o.rt) a["0/53/8"] = o.rt; }
    else a["0/54/4"] = -58;
    Object.assign(a, o.attrs);
    return { node_id: id, date_commissioned: "2026-11-30T15:20:00", last_interview: "2026-11-30T15:21:00", interview_version: 6, available: o.available !== false, is_bridge: false, attributes: a, attribute_subscriptions: [] };
  }
  const bat = (ep, pct, lvl, desc) => ({ [`${ep}/29/0`]: [{ "0": 17, "1": 1 }], [`${ep}/47/65532`]: 10, [`${ep}/47/0`]: 1, [`${ep}/47/1`]: 0, [`${ep}/47/11`]: 2950, [`${ep}/47/12`]: pct * 2, [`${ep}/47/14`]: lvl, [`${ep}/47/19`]: desc, [`${ep}/47/25`]: 1 });
  const wired = ep => ({ [`${ep}/47/65532`]: 1, [`${ep}/47/0`]: 1, [`${ep}/47/2`]: "Mains" });
  const nodes = [
    node(1, { vendor: "Nanoleaf", product: "Essentials A19", ext: EXT.light, role: 6,
      nb: [nb(EXT.br, -48, 3, false, true, true), nb(EXT.plug, -66, 3, false, true, true), nb(EXT.contact, -71, 2, true, false, false)],
      rt: [rt(EXT.br, 3, 3), rt(EXT.plug, 3, 2)],
      attrs: { ...wired(0), "1/29/0": [{ "0": 269, "1": 1 }], "1/29/1": [3, 6, 8, 768], "1/6/0": true, "1/8/0": 160, "1/8/2": 1, "1/8/3": 254,
        "1/768/65532": 17, "1/768/7": 370, "1/768/8": 2, "1/768/16395": 153, "1/768/16396": 454, "1/768/0": 30, "1/768/1": 200, "1/3/0": 0 } }),
    node(2, { vendor: "Eve Systems", product: "Eve Energy", label: "Coffee machine", ext: EXT.plug, role: 5,
      nb: [nb(EXT.light, -64, 3, false, true, true), nb(EXT.br, -79, 2, false, true, true), nb(EXT.temp, -91, 1, true, false, false), nb(EXT.hk, -60, 3, false, true, true)],
      rt: [rt(EXT.light, 3, 3), rt(EXT.br, 2, 2)],
      attrs: { ...wired(0), "1/29/0": [{ "0": 266, "1": 1 }], "1/29/1": [3, 6], "1/6/0": false, "1/3/0": 0,
        "2/29/0": [{ "0": 1296, "1": 1 }], "2/29/1": [144, 145], "2/144/8": 1210400, "2/144/4": 231200, "2/144/5": 5240, "2/145/1": { "0": 12456000000 } } }),
    node(3, { vendor: "Aqara", product: "Door and Window Sensor P2", label: "Front door", ext: EXT.contact, role: 2,
      nb: [nb(EXT.light, -70, 2, false, true, true)],
      attrs: { ...bat(1, 82, 0, "CR123A"), "1/29/0": [{ "0": 21, "1": 1 }, { "0": 17, "1": 1 }], "1/29/1": [3, 69, 47], "1/69/0": false } }),
    node(4, { vendor: "Eve Systems", product: "Eve Weather", ext: EXT.temp, role: 2,
      nb: [nb(EXT.plug, -90, 1, false, true, true)],
      attrs: { ...bat(0, 11, 1, "CR2450"), "1/29/0": [{ "0": 770, "1": 1 }], "1/29/1": [1026], "1/1026/0": 431,
        "2/29/0": [{ "0": 775, "1": 1 }], "2/29/1": [1029], "2/1029/0": 8650, "3/29/0": [{ "0": 773, "1": 1 }], "3/29/1": [1027], "3/1027/0": 1013 } }),
    node(5, { vendor: "IKEA of Sweden", product: "KADRILJ roller blind", label: "Bedroom blind", ext: EXT.blind, role: 3, available: false,
      attrs: { ...bat(1, 64, 0, "Built-in Li-ion"), "1/29/0": [{ "0": 514, "1": 1 }], "1/29/1": [258, 47], "1/258/14": 7000, "1/258/8": 70 } }),
    node(6, { vendor: "Nuki", product: "Smart Lock Pro", ext: EXT.lock, role: 2,
      nb: [nb(EXT.br, -77, 2, false, true, true)],
      attrs: { ...bat(1, 99, 0, "Power Pack"), "1/29/0": [{ "0": 10, "1": 1 }], "1/29/1": [257, 47], "1/257/0": 1, "1/257/3": 1 } }),
    node(7, { vendor: "tado°", product: "Smart Thermostat X", wifi: true,
      attrs: { ...wired(0), "1/29/0": [{ "0": 769, "1": 1 }], "1/29/1": [513], "1/513/0": 2045, "1/513/18": 2100, "1/513/28": 4, "1/513/65532": 1 } }),
    node(8, { vendor: "Aqara", product: "Motion and Light Sensor P2", ext: "AA00BB11CC22DD33", role: 2,
      attrs: { ...bat(0, 95, 0, "CR2450"), "1/29/0": [{ "0": 263, "1": 1 }], "1/29/1": [1030], "1/1030/0": 1, "2/29/0": [{ "0": 262, "1": 1 }], "2/29/1": [1024], "2/1024/0": 23011 } }),
    node(9, { vendor: "Philips", product: "Hue White Ambiance E27", ext: "1111222233334444", role: 5,
      nb: [nb(EXT.light, -58, 3, false, true, true)],
      attrs: { ...wired(0), "1/29/0": [{ "0": 269, "1": 1 }], "1/29/1": [3, 6, 8, 768], "1/6/0": true, "1/8/0": 200, "1/768/65532": 25, "1/768/7": 58823, "1/768/8": 0, "1/768/0": 200, "1/768/1": 230, "1/768/16395": 153, "1/768/16396": 500 } }),
    node(10, { vendor: "Philips", product: "Hue White Ambiance E27", ext: "5555666677778888", role: 5,
      nb: [nb("1111222233334444", -55, 3, false, true, true)],
      attrs: { ...wired(0), "1/29/0": [{ "0": 269, "1": 1 }], "1/29/1": [3, 6, 8, 768], "1/6/0": true, "1/8/0": 120, "1/768/65532": 25, "1/768/7": 300, "1/768/8": 2, "1/768/0": 30, "1/768/1": 200, "1/768/16395": 153, "1/768/16396": 500 } }),
    node(11, { vendor: "Philips", product: "Hue White Ambiance E27", ext: "9999AAAABBBBCCCC", role: 5,
      nb: [nb("1111222233334444", -61, 3, false, true, true)],
      attrs: { ...wired(0), "1/29/0": [{ "0": 268, "1": 1 }], "1/29/1": [3, 6, 8, 768], "1/6/0": false, "1/8/0": 120, "1/768/65532": 16, "1/768/7": 300, "1/768/8": 2 } }),
    node(12, { vendor: "Eve Systems", product: "Eve MotionBlinds", label: "Patio door blind", ext: "ABCDABCDABCDABCD", role: 5,
      attrs: { ...wired(0), "1/29/0": [{ "0": 514, "1": 1 }], "1/29/1": [6, 258], "1/6/0": false, "1/258/14": 0, "1/258/65532": 5 } }),
    node(13, { vendor: "Eve Systems", product: "Eve MotionBlinds", label: "Living room blind", ext: "DCBADCBADCBADCBA", role: 5,
      attrs: { ...wired(0), "1/29/0": [{ "0": 514, "1": 1 }], "1/29/1": [6, 258], "1/6/0": false, "1/258/14": 0, "1/258/65532": 5 } }),
    // has a web interface: the simulated Matter server answers for it (demo/matter-demo.mjs)
    node(14, { vendor: "Shelly", product: "Plug S Gen3", label: "Desk lamp plug", wifi: true, ip: "127.0.0.1",
      attrs: { ...wired(0), "1/29/0": [{ "0": 266, "1": 1 }], "1/29/1": [3, 6], "1/6/0": true, "1/3/0": 0 } }),
  ];
  const ser = o => JSON.stringify(o).replace(/"BIG:(\d+)"/g, "$1");
  class DemoWS {
    constructor(url) {
      this.url = url; this.readyState = 0;
      window.__demows = this;
      DemoWS.all.add(this);
      setTimeout(() => {
        this.readyState = 1;
        this._emit(ser({ fabric_id: 1, compressed_fabric_id: 123, schema_version: 14, min_supported_schema_version: 1, sdk_version: "matter-server/1.6.1 (matter.js/0.18.1)", wifi_credentials_set: false, thread_credentials_set: false, bluetooth_enabled: false }));
        this.onopen && this.onopen({});
      }, 50);
    }
    _emit(data) { setTimeout(() => this.onmessage && this.onmessage({ data }), 10); }
    // device changes go to every connection, like a real Matter server's subscriptions (the helper runs
    // automations on one connection while the page watches on another)
    _broadcast(data) { for (const w of DemoWS.all) if (w.readyState === 1 && !w.closed) w._emit(data); }
    send(raw) {
      const m = JSON.parse(raw);
      window.__sent = window.__sent || []; window.__sent.push(m);
      const a = m.args;
      // test options (set by matter-demo.mjs from DEMO_DELAY_MS / DEMO_SILENT): slow answers, devices that never answer
      if ((window.DEMO_SILENT || []).includes(a && a.node_id) && ["device_command", "ping_node", "write_attribute"].includes(m.command)) return;
      const reply = result => setTimeout(() => this._emit(ser({ message_id: m.message_id, result })), m.command === "start_listening" ? 0 : window.DEMO_DELAY_MS || 0);
      switch (m.command) {
        case "start_listening": reply(nodes); break;
        case "read_attribute": {
          const n = nodes.find(x => x.node_id === a.node_id);
          reply({ [a.attribute_path]: n.attributes[a.attribute_path] ?? null }); break;
        }
        case "device_command": {
          reply(null);
          if (a.command_name === "On" || a.command_name === "Off") { const n0 = nodes.find(x => x.node_id === a.node_id); n0.attributes[`${a.endpoint_id}/6/0`] = a.command_name === "On"; this._broadcast(ser({ event: "attribute_updated", data: [a.node_id, `${a.endpoint_id}/6/0`, a.command_name === "On"] })); }
          const n = nodes.find(x => x.node_id === a.node_id);
          const upd = (p, v) => { n.attributes[p] = v; this._broadcast(ser({ event: "attribute_updated", data: [a.node_id, p, v] })); };
          if (a.command_name === "Toggle") upd(`${a.endpoint_id}/6/0`, !n.attributes[`${a.endpoint_id}/6/0`]);
          if (a.command_name === "MoveToLevelWithOnOff") upd(`${a.endpoint_id}/8/0`, a.payload.level);
          if (a.command_name === "MoveToColorTemperature") { upd(`${a.endpoint_id}/768/7`, a.payload.colorTemperatureMireds); upd(`${a.endpoint_id}/768/8`, 2); }
          if (a.command_name === "MoveToHueAndSaturation") { upd(`${a.endpoint_id}/768/0`, a.payload.hue); upd(`${a.endpoint_id}/768/1`, a.payload.saturation); upd(`${a.endpoint_id}/768/8`, 0); }
          if (a.command_name === "MoveToColor") { upd(`${a.endpoint_id}/768/3`, a.payload.colorX); upd(`${a.endpoint_id}/768/4`, a.payload.colorY); upd(`${a.endpoint_id}/768/8`, 1); }
          if (a.command_name === "UpOrOpen") upd(`${a.endpoint_id}/258/14`, 0);
          if (a.command_name === "DownOrClose") upd(`${a.endpoint_id}/258/14`, 10000);
          if (a.command_name === "GoToLiftPercentage") upd(`${a.endpoint_id}/258/14`, a.payload.liftPercent100thsValue);
          if (a.command_name === "LockDoor") upd(`${a.endpoint_id}/257/0`, 1);
          if (a.command_name === "UnlockDoor") upd(`${a.endpoint_id}/257/0`, 2);
          if (a.command_name === "SetpointRaiseLower") upd(`${a.endpoint_id}/513/18`, n.attributes[`${a.endpoint_id}/513/18`] + a.payload.amount * 10);
          break;
        }
        case "write_attribute": reply(null); break;
        case "ping_node": reply({ "fdfb::1": true }); break;
        default: reply(null);
      }
    }
    close() { this.readyState = 3; DemoWS.all.delete(this); this.onclose && this.onclose({}); }
  }
  DemoWS.all = new Set();
  window.WebSocket = DemoWS;
  // the coffee machine's power reading changes every 2 s
  setInterval(() => {
    const ws = window.__demows; if (!ws || ws.readyState !== 1 || ws.closed) return;
    ws._broadcast(ser({ event: "attribute_updated", data: [2, "2/144/8", Math.round(1150000 + Math.random() * 120000)] }));
  }, 2000);
  // send a switch event + thread diagnostics shortly after start
  setTimeout(() => {
    const ws = window.__demows; if (!ws) return;
    ws._emit(ser({ event: "thread_diagnostics_updated", data: { extPanIdHex: "dead00beef00cafe", borderRouters: [{ extAddressHex: EXT.br, name: "Living Room Hub", vendorName: "Example", modelName: "Smart Speaker" }] } }));
  }, 600);
})();
