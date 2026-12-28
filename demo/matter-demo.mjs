// Simulated Matter server (WebSocket API) with the demo devices from devices.js.
// Normally started by `node matter-viewer-server.mjs --demo`. On its own:
//   node demo/matter-demo.mjs           → ws://localhost:5590/ws  (PORT env to change, PORT=0 for any free port)
// Simulating a freshly started Matter server (env):
//   DEMO_RECONNECT_MS=3000   every node is listed as unavailable at first and comes back after this delay
//   DEMO_STAY_OFFLINE=7,8    these nodes stay unavailable (e.g. to test the helper's --offline-grace)
// Testing command handling:
//   DEMO_DELAY_MS=1500       every command / ping answers after this delay
//   DEMO_SILENT=9,10         these nodes never answer commands, pings or writes (timeouts)
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";

globalThis.window = globalThis;
window.DEMO_DELAY_MS = Number(process.env.DEMO_DELAY_MS || 0);
window.DEMO_SILENT = (process.env.DEMO_SILENT || "").split(",").filter(Boolean).map(Number);
eval(fs.readFileSync(new URL("./devices.js", import.meta.url), "utf8"));
const DemoWS = globalThis.WebSocket;

function sendFrame(sock, text) {
  const payload = Buffer.from(text);
  let header;
  if (payload.length < 126) header = Buffer.from([0x81, payload.length]);
  else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
  sock.write(Buffer.concat([header, payload]));
}
// "/" stands in for the web interface of the demo device that reports 127.0.0.1 (the Shelly plug)
const DEVICE_PAGE = fs.readFileSync(new URL("./device-page.html", import.meta.url));
const server = http.createServer((q, r) => {
  if (q.method === "GET" && q.url === "/") { r.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return r.end(DEVICE_PAGE); }
  r.writeHead(404); r.end();
});
server.on("upgrade", (req, sock) => {
  const key = req.headers["sec-websocket-key"];
  const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const m = new DemoWS("x");
  const timers = [];
  m.onmessage = ev => {
    const msg = RECONNECT_MS ? JSON.parse(ev.data) : null;
    if (msg && String(msg.message_id).startsWith("start-") && Array.isArray(msg.result)) {
      const up = msg.result.filter(n => n.available);
      for (const n of up) n.available = false;
      for (const n of up) if (!STAY_OFFLINE.has(String(n.node_id)))
        timers.push(setTimeout(() => sendFrame(sock, JSON.stringify({ event: "node_updated", data: { ...n, available: true } })), RECONNECT_MS));
      sendFrame(sock, JSON.stringify(msg));
      return;
    }
    sendFrame(sock, ev.data);
  };
  m.onopen = () => {};
  let buf = Buffer.alloc(0);
  sock.on("data", d => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const op = buf[0] & 15; let len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const masked = buf[1] & 128; const mask = masked ? buf.slice(off, off + 4) : null; if (masked) off += 4;
      if (buf.length < off + len) return;
      let p = buf.slice(off, off + len); buf = buf.slice(off + len);
      if (mask) p = Buffer.from(p.map((b, i) => b ^ mask[i % 4]));
      if (op === 8) { sock.end(); return; }
      if (op === 1) m.send(p.toString());
    }
  });
  sock.on("error", () => {});
  sock.on("close", () => { m.closed = true; DemoWS.all.delete(m); timers.forEach(clearTimeout); });
});
const PORT = Number(process.env.PORT ?? 5590);
const RECONNECT_MS = Number(process.env.DEMO_RECONNECT_MS || 0);
const STAY_OFFLINE = new Set((process.env.DEMO_STAY_OFFLINE || "").split(",").filter(Boolean));
server.listen(PORT, "127.0.0.1", () => console.log(`simulated Matter server on ws://localhost:${server.address().port}/ws`));
