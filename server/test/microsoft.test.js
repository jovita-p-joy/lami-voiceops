// Microsoft Translator as the main translator, with MyMemory as the backup.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, startMockTranslator, startMockTts, once, postJson, setupCall } = require("./helpers");

let ctx, mm, ms;
const msOk = (text) => ({ type: "application/json", body: JSON.stringify([{ translations: [{ text, to: "hi" }] }]) });
const mmOk = (text) => ({ body: { responseStatus: 200, responseData: { translatedText: text } } });

before(async () => {
  mm = await startMockTranslator(() => mmOk("मेमोरी अनुवाद"));
  ms = await startMockTts(() => msOk("मेरा खाना कहाँ है?")); // generic recording HTTP mock
  ctx = await startServer();
  Object.assign(ctx.lami.config, {
    mymemoryUrl: mm.url,
    azureTranslatorUrl: ms.url,
    azureTranslatorKey: "ms-key",
    azureTranslatorRegion: "centralindia",
    translateTimeoutMs: 500,
  });
});
after(async () => { await ctx.stop(); await mm.stop(); await ms.stop(); });
beforeEach(() => {
  mm.calls.length = 0; ms.calls.length = 0;
  mm.setHandler(() => mmOk("मेमोरी अनुवाद"));
  ms.setHandler(() => msOk("मेरा खाना कहाँ है?"));
  ctx.lami.config.azureTranslatorKey = "ms-key";
});

async function speak(call, text = "where is my food", fromLang = "en", toLang = "hi") {
  call.partner.emit("translate-start", { callId: call.code });
  await once(call.partner, "translate-started");
  const received = once(call.customer, "translated-text", 3000).catch(() => null);
  const res = await postJson(`${ctx.url}/api/translate-text`, { callId: call.code, socketId: call.partner.id, text, fromLang, toLang });
  return { res, msg: res.status === 200 ? await received : null };
}

test("Microsoft is used first, with the right request", async () => {
  const call = await setupCall(ctx);
  const { res, msg } = await speak(call);
  assert.equal(res.status, 200);
  assert.equal(msg.translated, "मेरा खाना कहाँ है?");
  assert.equal(msg.provider, "microsoft");
  assert.equal(mm.calls.length, 0, "MyMemory not needed");
  const req = ms.calls[0];
  assert.equal(req.method, "POST");
  assert.equal(req.headers["ocp-apim-subscription-key"], "ms-key");
  assert.equal(req.headers["ocp-apim-subscription-region"], "centralindia");
  assert.equal(req.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(req.body), [{ Text: "where is my food" }]);
});

test("query string: api-version 3.0, from, to", async () => {
  // The mock records the body; check the URL via a handler that echoes it.
  let seenUrl = "";
  ms.setHandler(() => msOk("ठीक है"));
  const http = require("http");
  const spy = http.createServer((req, r) => { seenUrl = req.url; req.resume(); req.on("end", () => { r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify([{ translations: [{ text: "ठीक है" }] }])); }); });
  await new Promise((resolve) => spy.listen(0, resolve));
  ctx.lami.config.azureTranslatorUrl = `http://localhost:${spy.address().port}/translate`;
  const call = await setupCall(ctx);
  await speak(call);
  ctx.lami.config.azureTranslatorUrl = ms.url;
  spy.close();
  const q = new URL(seenUrl, "http://x").searchParams;
  assert.equal(q.get("api-version"), "3.0");
  assert.equal(q.get("from"), "en");
  assert.equal(q.get("to"), "hi");
});

test("Hindi -> English also goes through Microsoft", async () => {
  ms.setHandler(() => ({ type: "application/json", body: JSON.stringify([{ translations: [{ text: "Where is my food?", to: "en" }] }]) }));
  const call = await setupCall(ctx, { partnerLang: "hi", customerLang: "en" });
  const { msg } = await speak(call, "मेरा खाना कहाँ है", "hi", "en");
  assert.equal(msg.translated, "Where is my food?");
  assert.equal(msg.provider, "microsoft");
});

for (const [name, handler] of [
  ["Microsoft down (500)", () => ({ status: 500, body: "" })],
  ["Microsoft limit reached (429)", () => ({ status: 429, body: "" })],
  ["Microsoft key/quota refused (403)", () => ({ status: 403, body: "" })],
  ["Microsoft too slow", () => ({ ...msOk("देर"), delayMs: 1500 })],
  ["Microsoft returns English for Hindi", () => msOk("where is my food")],
  ["Microsoft returns garbage", () => ({ type: "application/json", body: "{}" })],
]) {
  test(`${name} -> MyMemory backup used`, async () => {
    ms.setHandler(handler);
    const call = await setupCall(ctx);
    const { res, msg } = await speak(call);
    assert.equal(res.status, 200);
    assert.equal(msg.provider, "mymemory");
    assert.equal(msg.translated, "मेमोरी अनुवाद");
    assert.equal(mm.calls.length, 1);
  });
}

test("both translators fail -> speaker told, nothing spoken", async () => {
  ms.setHandler(() => ({ status: 500, body: "" }));
  mm.setHandler(() => ({ status: 500, body: {} }));
  const call = await setupCall(ctx);
  let spoken = false;
  call.customer.on("translated-text", () => (spoken = true));
  const ended = once(call.customer, "translate-ended", 3000);
  const { res } = await speak(call);
  assert.deepEqual([res.status, res.body.error], [502, "translation-failed"]);
  assert.equal((await ended).reason, "error");
  assert.equal(spoken, false);
});

test("without a Microsoft key, only MyMemory is used", async () => {
  ctx.lami.config.azureTranslatorKey = "";
  const call = await setupCall(ctx);
  const { msg } = await speak(call);
  assert.equal(msg.provider, "mymemory");
  assert.equal(ms.calls.length, 0);
});

test("/health lists the active translators", async () => {
  const body = await (await fetch(`${ctx.url}/health`)).json();
  assert.deepEqual(body.translators, ["microsoft", "mymemory"]);
});
