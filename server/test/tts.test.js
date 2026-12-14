// Server voice (Azure text-to-speech fallback).
const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, startMockTranslator, startMockTts, once, postJson, setupCall } = require("./helpers");

let ctx, mt, tts;
const HI = "आप कहाँ हैं";

before(async () => {
  mt = await startMockTranslator(() => ({ body: { responseStatus: 200, responseData: { translatedText: HI } } }));
  tts = await startMockTts(() => ({ body: Buffer.from("AUDIO-" + Date.now()) }));
  ctx = await startServer();
  Object.assign(ctx.lami.config, { mymemoryUrl: mt.url, ttsUrl: tts.url, azureSpeechKey: "test-key", azureSpeechRegion: "centralindia", ttsTimeoutMs: 500 });
});
after(async () => { await ctx.stop(); await mt.stop(); await tts.stop(); });
beforeEach(() => {
  tts.calls.length = 0;
  tts.setHandler(() => ({ body: Buffer.from("AUDIO-" + Math.random()) }));
  ctx.lami.audioCache.clear();
  ctx.lami.config.azureSpeechKey = "test-key";
});

// Partner (en) speaks; customer (hi) receives. Returns the translated-text message.
async function translateToHindi(call, text = "where are you") {
  call.partner.emit("translate-start", { callId: call.code });
  await once(call.partner, "translate-started");
  const received = once(call.customer, "translated-text");
  const res = await postJson(`${ctx.url}/api/translate-text`, { callId: call.code, socketId: call.partner.id, text, fromLang: "en", toLang: "hi" });
  assert.equal(res.status, 200);
  return received;
}
const ttsUrl = (call, id, socketId = call.customer.id) =>
  `${ctx.url}/api/tts/${id}?callId=${call.code}&socketId=${socketId}`;

describe("config", () => {
  test("/api/config says whether the server voice is available", async () => {
    assert.equal((await (await fetch(`${ctx.url}/api/config`)).json()).serverTts, true);
    ctx.lami.config.azureSpeechKey = "";
    assert.equal((await (await fetch(`${ctx.url}/api/config`)).json()).serverTts, false);
  });

  test("without a key, audio requests get 503 tts-unavailable", async () => {
    const call = await setupCall(ctx, { customerLang: "hi" });
    const msg = await translateToHindi(call);
    ctx.lami.config.azureSpeechKey = "";
    const res = await fetch(ttsUrl(call, msg.id));
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "tts-unavailable");
    assert.equal(tts.calls.length, 0);
  });
});

describe("making audio", () => {
  test("listener gets audio for a translated sentence, with the right voice and request", async () => {
    const call = await setupCall(ctx, { customerLang: "hi" });
    const msg = await translateToHindi(call);
    const res = await fetch(ttsUrl(call, msg.id));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "audio/mpeg");
    assert.equal(res.headers.get("x-lami-voice"), "hi-IN-SwaraNeural");
    assert.match(Buffer.from(await res.arrayBuffer()).toString(), /^AUDIO-/);
    const req = tts.calls[0];
    assert.equal(req.method, "POST");
    assert.equal(req.headers["ocp-apim-subscription-key"], "test-key");
    assert.equal(req.headers["content-type"], "application/ssml+xml");
    assert.equal(req.headers["x-microsoft-outputformat"], "audio-24khz-48kbitrate-mono-mp3");
    assert.match(req.body, /xml:lang="hi-IN"/);
    assert.match(req.body, /<voice name="hi-IN-SwaraNeural">/);
    assert.ok(req.body.includes(HI));
  });

  test("each language uses its own voice", async () => {
    const voices = ctx.lami.config.ttsVoices;
    assert.equal(voices.hi, "hi-IN-SwaraNeural");
    assert.equal(voices.en, "en-IN-NeerjaNeural");
  });

  test("audio is prepared in advance when the listener said its browser lacks the voice", async () => {
    const call = await setupCall(ctx, { customerLang: "hi", customerServerTts: ["hi"] });
    await translateToHindi(call);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(tts.calls.length, 1, "synthesised before anyone asked");
  });

  test("no advance audio when the listener's browser has the voice", async () => {
    const call = await setupCall(ctx, { customerLang: "hi", customerServerTts: [] });
    await translateToHindi(call);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(tts.calls.length, 0);
  });

  test("the same sentence is only synthesised once (cache)", async () => {
    const call = await setupCall(ctx, { customerLang: "hi" });
    const a = await translateToHindi(call);
    await fetch(ttsUrl(call, a.id));
    const b = await translateToHindi(call); // same translated text
    const res = await fetch(ttsUrl(call, b.id));
    assert.equal(res.status, 200);
    assert.equal(tts.calls.length, 1);
  });

  test("special characters are escaped in the SSML", () => {
    assert.equal(ctx.lami.escapeXml(`a<b>&"c'`), "a&lt;b&gt;&amp;&quot;c&apos;");
  });
});

describe("who can get audio", () => {
  test("someone outside the call -> 403", async () => {
    const call = await setupCall(ctx, { customerLang: "hi" });
    const msg = await translateToHindi(call);
    const outsider = await ctx.connect();
    assert.equal((await fetch(ttsUrl(call, msg.id, outsider.id))).status, 403);
  });

  test("an id that wasn't translated in this call -> 404 (can't be used as a free TTS)", async () => {
    const call = await setupCall(ctx, { customerLang: "hi" });
    const res = await fetch(ttsUrl(call, "00000000-0000-0000-0000-000000000000"));
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error, "unknown-id");
  });

  test("a translation from another call can't be fetched", async () => {
    const callA = await setupCall(ctx, { customerLang: "hi" });
    const callB = await setupCall(ctx, { customerLang: "hi" });
    const msg = await translateToHindi(callA);
    assert.equal((await fetch(ttsUrl(callB, msg.id))).status, 404);
  });

  test("unknown call -> 404", async () => {
    assert.equal((await fetch(`${ctx.url}/api/tts/x?callId=NOPE1&socketId=y`)).status, 404);
  });
});

describe("Azure failures", () => {
  for (const [name, handler, status, error] of [
    ["bad key (401)", () => ({ status: 401, body: "" }), 502, "tts-failed"],
    ["quota (429)", () => ({ status: 429, body: "" }), 503, "tts-quota"],
    ["too slow", () => ({ delayMs: 1500 }), 502, "tts-failed"],
    ["empty audio", () => ({ body: Buffer.alloc(0) }), 502, "tts-failed"],
  ]) {
    test(`${name} -> ${status} ${error}`, async () => {
      tts.setHandler(handler);
      const call = await setupCall(ctx, { customerLang: "hi" });
      const msg = await translateToHindi(call);
      const res = await fetch(ttsUrl(call, msg.id));
      assert.equal(res.status, status);
      assert.equal((await res.json()).error, error);
    });
  }

  test("a failure isn't cached; the next request tries again", async () => {
    tts.setHandler(() => ({ status: 500, body: "" }));
    const call = await setupCall(ctx, { customerLang: "hi" });
    const msg = await translateToHindi(call);
    assert.equal((await fetch(ttsUrl(call, msg.id))).status, 502);
    tts.setHandler(() => ({ body: Buffer.from("AUDIO-ok") }));
    assert.equal((await fetch(ttsUrl(call, msg.id))).status, 200);
  });
});

describe("device check", () => {
  test("/api/tts-check speaks the fixed sample in the requested language", async () => {
    const res = await fetch(`${ctx.url}/api/tts-check?lang=hi`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-lami-voice"), "hi-IN-SwaraNeural");
    assert.ok(tts.calls.at(-1).body.includes(HI));
    assert.equal(mt.calls.at(-1).q, "Where are you? I am at the gate.");
  });

  test("/api/tts-check rejects unsupported languages", async () => {
    assert.equal((await fetch(`${ctx.url}/api/tts-check?lang=ta`)).status, 400);
  });
});
