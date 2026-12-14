// POST /api/translate-text: permissions, validation, MyMemory responses, timing.
const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, startMockTranslator, once, postJson, setupCall } = require("./helpers");

let ctx, mt;
const ok = (text) => ({ body: { responseStatus: 200, responseData: { translatedText: text } } });

before(async () => {
  mt = await startMockTranslator(() => ok("मेरा खाना कहाँ है"));
  ctx = await startServer();
  ctx.lami.config.mymemoryUrl = mt.url;
  ctx.lami.config.translateTimeoutMs = 500;
  ctx.lami.config.mymemoryEmail = "";
});
after(async () => { await ctx.stop(); await mt.stop(); });
beforeEach(() => { mt.calls.length = 0; mt.setHandler(() => ok("मेरा खाना कहाँ है")); });

// Partner holds the turn and sends text, as the app does.
async function speak(call, body = {}) {
  call.partner.emit("translate-start", { callId: call.code });
  await once(call.partner, "translate-started");
  return postJson(`${ctx.url}/api/translate-text`, {
    callId: call.code, socketId: call.partner.id, text: "where is my food", fromLang: "en", toLang: "hi", ...body,
  });
}

describe("happy path", () => {
  test("translation reaches the listener with timing stamps", async () => {
    const call = await setupCall(ctx);
    const received = once(call.customer, "translated-text");
    const ended = once(call.customer, "translate-ended");
    const res = await speak(call, { timing: { tRelease: 1000, tSttDone: 1100, tRequestSent: 1150, endedBy: "button" } });
    assert.equal(res.status, 200);
    const msg = await received;
    assert.equal(msg.translated, "मेरा खाना कहाँ है");
    assert.equal(msg.original, "where is my food");
    assert.equal(msg.from, call.partner.id);
    assert.equal(msg.fromLang, "en");
    assert.equal(msg.translatedLang, "hi");
    assert.equal(msg.provider, "mymemory", "no Microsoft key here, so MyMemory");
    assert.match(msg.id, /^[0-9a-f-]{36}$/);
    const t = msg.timing;
    assert.equal(t.tRelease, 1000);
    assert.equal(t.endedBy, "button");
    for (const k of ["tServerRecv", "tMtStart", "tMtDone", "tBroadcast"]) assert.ok(Number.isFinite(t[k]), k);
    assert.ok(t.tMtStart <= t.tMtDone && t.tMtDone <= t.tBroadcast);
    assert.equal((await ended).reason, "complete");
  });

  test("MyMemory gets the right language pair and contact email", async () => {
    const call = await setupCall(ctx);
    ctx.lami.config.mymemoryEmail = "me@example.com";
    await speak(call);
    ctx.lami.config.mymemoryEmail = "";
    assert.equal(mt.calls[0].langpair, "en|hi");
    assert.equal(mt.calls[0].q, "where is my food");
    assert.equal(mt.calls[0].de, "me@example.com");
  });

  test("unexpected timing fields from the client are dropped", async () => {
    const call = await setupCall(ctx);
    const received = once(call.customer, "translated-text");
    await speak(call, { timing: { tRelease: "soon", evil: "<x>", endedBy: "hacker", tSttDone: 5 } });
    const t = (await received).timing;
    assert.equal(t.tRelease, undefined);
    assert.equal(t.evil, undefined);
    assert.equal(t.endedBy, undefined);
    assert.equal(t.tSttDone, 5);
  });

  test("same-language pair skips the API", async () => {
    const call = await setupCall(ctx, { customerLang: "en" });
    const res = await speak(call, { toLang: "en" });
    assert.equal(res.body.translated, "where is my food");
    assert.equal(mt.calls.length, 0);
  });
});

describe("who may translate", () => {
  test("unknown call -> 404 no-call", async () => {
    const res = await postJson(`${ctx.url}/api/translate-text`, { callId: "NOPE9", socketId: "x", text: "hi", fromLang: "en", toLang: "hi" });
    assert.deepEqual([res.status, res.body.error], [404, "no-call"]);
  });

  test("someone not in the call -> 403 not-in-call", async () => {
    const call = await setupCall(ctx);
    const outsider = await ctx.connect();
    const res = await postJson(`${ctx.url}/api/translate-text`, { callId: call.code, socketId: outsider.id, text: "hi", fromLang: "en", toLang: "hi" });
    assert.deepEqual([res.status, res.body.error], [403, "not-in-call"]);
  });

  test("participant without the turn -> 409 lock-expired, and the holder keeps it", async () => {
    const call = await setupCall(ctx);
    call.partner.emit("translate-start", { callId: call.code });
    await once(call.partner, "translate-started");
    const res = await postJson(`${ctx.url}/api/translate-text`, { callId: call.code, socketId: call.customer.id, text: "hi", fromLang: "hi", toLang: "en" });
    assert.deepEqual([res.status, res.body.error], [409, "lock-expired"]);
    assert.equal(ctx.lami.rooms.get(call.code).translatingBy, call.partner.id);
    assert.equal(mt.calls.length, 0);
  });
});

describe("input validation", () => {
  for (const [name, body, detail] of [
    ["empty text", { text: "   " }, "text is empty"],
    ["text over 480 bytes", { text: "क".repeat(200) }, "text too long"],
    ["bad fromLang", { fromLang: "english!" }, "bad fromLang"],
    ["bad toLang", { toLang: "" }, "bad toLang"],
  ]) {
    test(`${name} -> 400 and the turn is released`, async () => {
      const call = await setupCall(ctx);
      const ended = once(call.customer, "translate-ended");
      const res = await speak(call, body);
      assert.deepEqual([res.status, res.body.error, res.body.detail], [400, "invalid-request", detail]);
      assert.equal((await ended).reason, "error");
      assert.equal(mt.calls.length, 0);
    });
  }
});

describe("MyMemory retry with a tidied sentence", () => {
  test("untranslated raw text -> retried capitalised + punctuated -> works", async () => {
    // Real case from testing: "where are you right now" came back in English.
    mt.setHandler((q) => (q.q === "where are you right now" ? ok("Where are you right now") : ok("आप अभी कहाँ हैं?")));
    const call = await setupCall(ctx);
    const received = once(call.customer, "translated-text");
    const res = await speak(call, { text: "where are you right now" });
    assert.equal(res.status, 200);
    const msg = await received;
    assert.equal(msg.translated, "आप अभी कहाँ हैं?");
    assert.equal(msg.provider, "mymemory");
    assert.deepEqual(mt.calls.map((c) => c.q), ["where are you right now", "Where are you right now?"]);
  });

  test("no retry when the text is already tidy", async () => {
    mt.setHandler(() => ok("Where is my food?"));
    const call = await setupCall(ctx);
    const res = await speak(call, { text: "Where is my food?" });
    assert.deepEqual([res.status, res.body.error], [502, "translation-untranslated"]);
    assert.equal(mt.calls.length, 1);
  });

  test("no retry for other failures (e.g. quota)", async () => {
    mt.setHandler(() => ({ status: 429, body: {} }));
    const call = await setupCall(ctx);
    await speak(call);
    assert.equal(mt.calls.length, 1);
  });
});

describe("MyMemory failures", () => {
  const cases = [
    ["quota warning inside a 200 response", () => ok("MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY."), 503, "translation-quota", "quota"],
    ["quotaFinished flag", () => ({ body: { responseStatus: 200, quotaFinished: true, responseData: { translatedText: "x" } } }), 503, "translation-quota", "quota"],
    ["HTTP 429", () => ({ status: 429, body: {} }), 503, "translation-quota", "quota"],
    ["HTTP 500", () => ({ status: 500, body: {} }), 502, "translation-failed", "error"],
    ["error status in body", () => ({ body: { responseStatus: 403, responseDetails: "INVALID LANGUAGE PAIR", responseData: { translatedText: "INVALID" } } }), 502, "translation-failed", "error"],
    ["empty translation", () => ok("  "), 502, "translation-failed", "error"],
    ["too slow (timeout)", () => ({ ...ok("देर"), delayMs: 1500 }), 502, "translation-failed", "error"],
    ["English sent back for Hindi (seen in real testing)", () => ok("Where is my food"), 502, "translation-untranslated", "error"],
  ];
  for (const [name, handler, status, error, reason] of cases) {
    test(`${name} -> ${status} ${error}, nothing spoken`, async () => {
      mt.setHandler(handler);
      const call = await setupCall(ctx);
      let spoken = false;
      call.customer.on("translated-text", () => (spoken = true));
      const ended = once(call.customer, "translate-ended", 3000);
      const res = await speak(call);
      assert.deepEqual([res.status, res.body.error], [status, error]);
      assert.equal((await ended).reason, reason);
      assert.equal(spoken, false);
    });
  }

  test("bad main result but a good alternative match -> uses the alternative", async () => {
    mt.setHandler(() => ({ body: {
      responseStatus: 200,
      responseData: { translatedText: "Where is my food" },
      matches: [
        { translation: "Where is my food", match: 1 },
        { translation: "मेरा खाना किधर है", match: 0.7 },
        { translation: "मेरा खाना कहाँ है", match: 0.9 },
      ],
    } }));
    const call = await setupCall(ctx);
    const received = once(call.customer, "translated-text");
    assert.equal((await speak(call)).status, 200);
    assert.equal((await received).translated, "मेरा खाना कहाँ है");
  });
});
