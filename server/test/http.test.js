// Small HTTP endpoints: health, client config, device-check translation, timing relay.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, startMockTranslator, once, never, setupCall } = require("./helpers");

let ctx, mt;
before(async () => {
  mt = await startMockTranslator(() => ({ body: { responseStatus: 200, responseData: { translatedText: "आप कहाँ हैं? मैं गेट पर हूँ।" } } }));
  ctx = await startServer();
  ctx.lami.config.mymemoryUrl = mt.url;
});
after(async () => { await ctx.stop(); await mt.stop(); });

test("GET /health", async () => {
  const body = await (await fetch(`${ctx.url}/health`)).json();
  assert.equal(body.ok, true);
  assert.ok(Number.isInteger(body.activeCalls));
  assert.deepEqual(body.translators, ["mymemory"], "no Microsoft key in this test");
});

test("GET /api/config: STUN only when no TURN is configured", async () => {
  const c = ctx.lami.config;
  Object.assign(c, { stunUrls: ["stun:example.org:3478"], turnUrls: [], turnUsername: "", turnCredential: "" });
  const body = await (await fetch(`${ctx.url}/api/config`)).json();
  assert.deepEqual(body.iceServers, [{ urls: ["stun:example.org:3478"] }]);
});

test("GET /api/config: TURN included when fully configured", async () => {
  Object.assign(ctx.lami.config, { turnUrls: ["turn:t.example.org:443"], turnUsername: "u", turnCredential: "p" });
  const body = await (await fetch(`${ctx.url}/api/config`)).json();
  assert.deepEqual(body.iceServers[1], { urls: ["turn:t.example.org:443"], username: "u", credential: "p" });
});

test("GET /api/config: half-configured TURN is left out", async () => {
  Object.assign(ctx.lami.config, { turnUrls: ["turn:t.example.org:443"], turnUsername: "u", turnCredential: "" });
  const body = await (await fetch(`${ctx.url}/api/config`)).json();
  assert.equal(body.iceServers.length, 1);
});

test("GET /api/check-translate translates the fixed sample only", async () => {
  const res = await (await fetch(`${ctx.url}/api/check-translate?to=hi`)).json();
  assert.equal(res.ok, true);
  assert.equal(res.translated, "आप कहाँ हैं? मैं गेट पर हूँ।");
  assert.equal(mt.calls.at(-1).q, "Where are you? I am at the gate.");
  assert.equal(mt.calls.at(-1).langpair, "en|hi");
  assert.equal((await fetch(`${ctx.url}/api/check-translate?to=fr`)).status, 400);
  assert.equal((await fetch(`${ctx.url}/api/check-translate?to=ta`)).status, 400, "Tamil removed");
  assert.equal((await fetch(`${ctx.url}/api/check-translate?to=hi&q=anything`)).status, 200);
  assert.equal(mt.calls.at(-1).q, "Where are you? I am at the gate.", "extra q param is ignored");
});

test("time-sync answers with the server clock", async () => {
  const s = await ctx.connect();
  const before = Date.now();
  const serverTime = await new Promise((resolve) => s.emit("time-sync", before, resolve));
  assert.ok(serverTime >= before - 5 && serverTime <= Date.now() + 5);
});

test("utterance-complete is shared with both people in the call", async () => {
  const { partner, customer } = await setupCall(ctx);
  const row = { id: "abc", totalMs: 1500 };
  const p = once(partner, "utterance-logged");
  const c = once(customer, "utterance-logged");
  customer.emit("utterance-complete", row);
  assert.deepEqual(await p, row);
  assert.deepEqual(await c, row);
});

test("utterance-complete is ignored from outsiders, without an id, or when oversized", async () => {
  const { partner } = await setupCall(ctx);
  const outsider = await ctx.connect();
  outsider.emit("utterance-complete", { id: "x" });
  assert.ok(await never(partner, "utterance-logged"));
  partner.emit("utterance-complete", { totalMs: 1 });
  partner.emit("utterance-complete", { id: "big", junk: "x".repeat(5000) });
  assert.ok(await never(partner, "utterance-logged"));
});

test("frontend is served", async () => {
  const html = await (await fetch(`${ctx.url}/`)).text();
  assert.match(html, /<title>Lami/);
  assert.equal((await fetch(`${ctx.url}/check.html`)).status, 200);
});
