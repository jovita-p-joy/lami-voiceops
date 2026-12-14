// Shared helpers for the server tests.

// Many tests trigger failures on purpose; keep the server's error logs out
// of the test output. Run with DEBUG=1 to see them.
if (!process.env.DEBUG) {
  console.error = () => {};
  console.warn = () => {};
}
const http = require("http");
const { io: ioClient } = require("socket.io-client");

// Start the real Lami server on a random free port.
async function startServer() {
  const lami = require("../index.js");
  await new Promise((resolve) => lami.server.listen(0, resolve));
  const url = `http://localhost:${lami.server.address().port}`;
  const sockets = [];
  return {
    lami,
    url,
    // Connect a fake phone (socket.io client); closed automatically in stop().
    async connect() {
      const s = ioClient(url, { reconnection: false, forceNew: true });
      sockets.push(s);
      await once(s, "connect");
      return s;
    },
    async stop() {
      sockets.forEach((s) => s.close());
      lami.io.close();
      await new Promise((resolve) => lami.server.close(() => resolve()));
    },
  };
}

// Fake MyMemory. `handler(query)` returns { status, body, delayMs }.
async function startMockTranslator(handler) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const query = Object.fromEntries(u.searchParams);
    calls.push(query);
    const { status = 200, body = {}, delayMs = 0 } = handler(query) || {};
    setTimeout(() => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    }, delayMs);
  });
  await new Promise((resolve) => srv.listen(0, resolve));
  return {
    url: `http://localhost:${srv.address().port}/get`,
    calls,
    setHandler(h) { handler = h; },
    stop: () => new Promise((resolve) => { srv.closeAllConnections?.(); srv.close(() => resolve()); }),
  };
}

// Fake Azure text-to-speech: records each request; `handler(req)` returns
// { status, body (Buffer|string), type, delayMs }.
async function startMockTts(handler) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const call = { method: req.method, headers: req.headers, body };
      calls.push(call);
      const { status = 200, body: out = Buffer.from("FAKEAUDIO"), type = "audio/mpeg", delayMs = 0 } = handler(call) || {};
      setTimeout(() => { res.writeHead(status, { "content-type": type }); res.end(out); }, delayMs);
    });
  });
  await new Promise((resolve) => srv.listen(0, resolve));
  return {
    url: `http://localhost:${srv.address().port}/tts`,
    calls,
    setHandler(h) { handler = h; },
    stop: () => new Promise((resolve) => { srv.closeAllConnections?.(); srv.close(() => resolve()); }),
  };
}

// Resolve with the next `event` on socket `s`, or reject after `ms`.
function once(s, event, ms = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for "${event}"`)), ms);
    s.once(event, (data) => { clearTimeout(timer); resolve(data); });
  });
}

// Resolve true if `event` does NOT arrive within `ms`.
function never(s, event, ms = 300) {
  return new Promise((resolve) => {
    const handler = () => { clearTimeout(timer); resolve(false); };
    const timer = setTimeout(() => { s.off(event, handler); resolve(true); }, ms);
    s.once(event, handler);
  });
}

async function postJson(url, body) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

// Unique call code per test so tests never share a room.
let codeCounter = 0;
function newCode() {
  codeCounter += 1;
  return ("T" + codeCounter.toString(36).toUpperCase() + "XXXX").slice(0, 5);
}

// Partner + customer joined to the same call. Returns { code, partner, customer }.
async function setupCall(ctx, { partnerLang = "en", customerLang = "hi", customerServerTts } = {}) {
  const code = newCode();
  const partner = await ctx.connect();
  const customer = await ctx.connect();
  partner.emit("join-call", { callId: code, role: "partner", language: partnerLang });
  await once(partner, "joined");
  const peerJoined = once(partner, "peer-joined");
  customer.emit("join-call", { callId: code, role: "customer", language: customerLang, serverTtsLangs: customerServerTts });
  await once(customer, "joined");
  await peerJoined;
  return { code, partner, customer };
}

module.exports = { startServer, startMockTranslator, startMockTts, once, never, postJson, newCode, setupCall };
