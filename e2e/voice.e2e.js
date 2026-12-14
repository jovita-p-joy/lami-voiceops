// Server voice: a browser with NO Hindi voice still plays the Hindi
// translation, using audio made on the server.
const { chromium } = require("playwright");
const URL = process.env.LAMI_URL;
const launch = (args) => chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args });
let pass = 0, fail = 0;
const check = (n, c, x = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (x !== "" ? "  [" + x + "]" : "")); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"];

// Fake speech recognition; a voice list with ONLY English (no Hindi voice).
const STUBS = `
  (() => {
    class FakeRec {
      start() { this._t = setTimeout(() => { const r = [{ transcript: window.__say || "where are you" }]; r.isFinal = true;
        this.onresult && this.onresult({ resultIndex: 0, results: [r] }); }, 300); }
      stop() { setTimeout(() => this.onend && this.onend(), 200); }
      abort() { clearTimeout(this._t); }
    }
    window.SpeechRecognition = FakeRec; window.webkitSpeechRecognition = FakeRec;
    class FakeUtt { constructor(t) { this.text = t; } }
    window.SpeechSynthesisUtterance = FakeUtt;
    const voices = [{ lang: "en-IN", name: "Local English" }];
    Object.defineProperty(window, "speechSynthesis", { value: {
      getVoices: () => voices, speaking: false, cancel() {}, onvoiceschanged: null,
      speak(u) { window.__spokenLocally = (window.__spokenLocally || []).concat(u.text); if (u.text) setTimeout(() => u.onstart && u.onstart(), 80); },
    }});
  })();`;

async function onboard(page, role, lang) {
  await page.goto(URL + "/?test=1");
  await page.click("#btn-get-started");
  await page.click(`.role-card[data-role=${role}]`);
  if (role === "partner") { await page.fill("#input-partner-name", "Ravi"); await page.fill("#input-partner-email", "r@x.com"); await page.click("#btn-partner-to-language"); }
  else { await page.fill("#input-customer-name", "Priya"); await page.click("#btn-customer-to-language"); }
  await page.click(`#language-options [data-lang=${lang}]`);
  await page.click("#btn-language-continue");
  if (role === "partner") await page.click("#btn-finish-onboarding");
}
async function waitFor(p, fn, arg, ms = 8000) { try { await p.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } }

(async () => {
  const browser = await launch(args);
  const ctxP = await browser.newContext({ permissions: ["microphone"] });
  const ctxC = await browser.newContext({ permissions: ["microphone"] });
  await ctxP.addInitScript(STUBS); await ctxC.addInitScript(STUBS);
  const P = await ctxP.newPage(), C = await ctxC.newPage();
  const errs = []; for (const [n, p] of [["P", P], ["C", C]]) p.on("pageerror", (e) => errs.push(n + ": " + e.message));

  await onboard(P, "partner", "en");
  await onboard(C, "customer", "hi");
  await P.click("#btn-create-call");
  await waitFor(P, () => /^[A-Z0-9]{5}$/.test(document.querySelector("#call-code-display").textContent));
  await C.fill("#input-join-code", await P.textContent("#call-code-display"));
  await C.click("#btn-join-call");
  check("call connects", await waitFor(C, () => document.querySelector("#call-status").textContent === "Connected"));
  check("app knows the server voice is available", await C.evaluate(() => serverTtsAvailable === true));
  check("customer browser reports it lacks a Hindi voice", JSON.stringify(await C.evaluate(() => languagesNeedingServerVoice())) === '["hi"]');

  // Partner speaks English -> customer (Hindi, no local voice) should hear the server voice
  await P.click("#btn-start-speech"); await wait(700); await P.click("#btn-end-speech");
  check("Hindi caption shown", await waitFor(C, () => document.querySelector("#captions").textContent.includes("[MS-हिंदी] where are you")));
  check("timing row logged", await waitFor(P, () => LamiTest.rows().length === 1, null, 12000));
  const row = await P.evaluate(() => LamiTest.rows()[0]);
  check("voice played from the server", row.ttsStatus === "spoke-server", row.ttsStatus);
  check("server voice name recorded", row.voice === "hi-IN-SwaraNeural", row.voice);
  check("total time measured", Number.isFinite(row.totalMs) && row.totalMs > 0, row.totalMs);
  check("audio element actually played", await C.evaluate(() => ttsAudio.currentTime > 0 || ttsAudio.ended));
  check("Hindi NOT sent to the (missing) local voice", await C.evaluate(() => !(window.__spokenLocally || []).some((t) => t.includes("हिंदी"))));

  // Reverse: customer speaks Hindi -> partner (English, HAS local voice) uses the browser voice
  await waitFor(C, () => !document.querySelector("#btn-start-speech").disabled);
  await C.evaluate(() => (window.__say = "आप कहाँ हैं"));
  await C.click("#btn-start-speech"); await wait(700); await C.click("#btn-end-speech");
  check("reverse row logged", await waitFor(P, () => LamiTest.rows().length === 2, null, 12000));
  const row2 = await P.evaluate(() => LamiTest.rows()[1]);
  check("English uses the local browser voice", row2.ttsStatus === "spoke" && row2.voice === "Local English", `${row2.ttsStatus} / ${row2.voice}`);

  // Device check: server voice column
  const K = await ctxC.newPage();
  await K.goto(URL + "/check.html");
  await waitFor(K, () => document.querySelector("#out").value.includes("Server voice"));
  await K.click("tr:nth-child(2) td:nth-child(4) .small-btn"); // Hindi row, server voice Play
  check("device check: Hindi server voice plays", await waitFor(K, () => document.querySelector("#out").value.includes("| Hindi | not tested | ✗ no voice in this browser | ✓ works |"), null, 8000),
    (await K.inputValue("#out")).split("\n").find((l) => l.includes("Hindi")));

  check("no uncaught page errors", errs.length === 0, errs.join(" | "));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("ERROR", e); process.exit(1); });
