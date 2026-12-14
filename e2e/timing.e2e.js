// Test mode: per-stage timing with clock sync (one browser 7 s fast), marking, CSV, device check.
const { chromium } = require("playwright");
const URL = process.env.LAMI_URL;
const launch = (args) => chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args });
let pass = 0, fail = 0;
const check = (n, c, x = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (x !== "" ? "  [" + x + "]" : "")); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"];

// Stub only the two browser speech APIs headless Chrome can't run.
const STUBS = (skewMs) => `
  (() => {
    const realNow = Date.now; Date.now = () => realNow() + ${skewMs};
    class FakeRec {
      start() { this._t = setTimeout(() => {
        const res = [{ transcript: window.__say || "where is my food" }]; res.isFinal = true;
        this.onresult && this.onresult({ resultIndex: 0, results: [res] }); }, 300); }
      stop() { setTimeout(() => this.onend && this.onend(), 250); }   // 250 ms to finalise
      abort() { clearTimeout(this._t); }
    }
    window.SpeechRecognition = FakeRec; window.webkitSpeechRecognition = FakeRec;
    class FakeUtt { constructor(t) { this.text = t; } }
    window.SpeechSynthesisUtterance = FakeUtt;
    const voices = [{ lang: "hi-IN", name: "Fake Hindi" }, { lang: "en-IN", name: "Fake English" }];
    Object.defineProperty(window, "speechSynthesis", { value: {
      getVoices: () => voices, speaking: false, cancel() {}, onvoiceschanged: null,
      speak(u) { window.__spoken = (window.__spoken || []).concat(u.text); if (u.text) setTimeout(() => u.onstart && u.onstart(), 120); },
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
const between = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;

(async () => {
  const browser = await launch(args);
  const ctxP = await browser.newContext({ permissions: ["microphone"], acceptDownloads: true });
  const ctxC = await browser.newContext({ permissions: ["microphone"] });
  await ctxP.addInitScript(STUBS(0));
  await ctxC.addInitScript(STUBS(7000)); // customer's clock is 7 s fast
  const P = await ctxP.newPage(), C = await ctxC.newPage();
  const errs = []; for (const [n, p] of [["P", P], ["C", C]]) p.on("pageerror", (e) => errs.push(n + ": " + e.message));

  await onboard(P, "partner", "en");
  await onboard(C, "customer", "hi");
  check("Test button only appears in test mode", await P.evaluate(() => !!document.querySelector("#btn-test-panel")));
  check("only English + Hindi offered", JSON.stringify(await P.evaluate(() => [...document.querySelectorAll("#language-options [data-lang]")].map((b) => b.dataset.lang))) === '["hi","en"]');
  check("Hindi speech code", (await P.evaluate(() => langToBcp47("hi"))) === "hi-IN");

  await P.click("#btn-create-call");
  await waitFor(P, () => /^[A-Z0-9]{5}$/.test(document.querySelector("#call-code-display").textContent));
  const code = await P.textContent("#call-code-display");
  await C.fill("#input-join-code", code); await C.click("#btn-join-call");
  check("call connects", await waitFor(P, () => document.querySelector("#call-status").textContent === "Connected") && await waitFor(C, () => document.querySelector("#call-status").textContent === "Connected"));
  const offC = await C.evaluate(() => clockOffsetMs);
  check("clock sync detects customer's 7 s skew", between(-offC, 6800, 7200), `offset ${offC} ms`);

  // ---- partner speaks English -> customer hears Hindi ----
  await P.click("#btn-start-speech"); await wait(700); await P.click("#btn-end-speech");
  check("row logged on partner device", await waitFor(P, () => LamiTest.rows().length === 1));
  check("row logged on customer device", await waitFor(C, () => LamiTest.rows().length === 1));
  const r1 = await P.evaluate(() => LamiTest.rows()[0]);
  console.log("   row 1:", JSON.stringify({ stt: r1.sttMs, up: r1.uploadMs, mt: r1.translateMs, del: r1.deliveryMs, tts: r1.ttsStartMs, total: r1.totalMs, status: r1.ttsStatus }));
  check("text + direction recorded", r1.original === "where is my food" && r1.translated.startsWith("[MS-हिंदी] where is my food") && r1.fromLang === "en" && r1.toLang === "hi" && r1.speakerRole === "partner");
  check("STT stage ≈ 250 ms (stub)", between(r1.sttMs, 200, 500), r1.sttMs);
  check("translate stage ≈ 120 ms (fake Microsoft)", between(r1.translateMs, 100, 450), r1.translateMs);
  check("delivery small despite 7 s clock skew", between(r1.deliveryMs, 0, 300), r1.deliveryMs);
  check("voice start ≈ 120 ms (stub)", between(r1.ttsStartMs, 100, 400), r1.ttsStartMs);
  const sum = r1.sttMs + r1.uploadMs + r1.translateMs + r1.deliveryMs + r1.ttsStartMs;
  check("total ≈ sum of stages", Math.abs(r1.totalMs - sum) <= 120, `total ${r1.totalMs} vs sum ${sum}`);
  check("voice status 'spoke' with voice name", r1.ttsStatus === "spoke" && r1.voice === "Fake Hindi");
  check("translated by Microsoft (main translator)", r1.translator === "microsoft", r1.translator);
  check("customer actually spoke the translation", (await C.evaluate(() => window.__spoken.some((t) => t.startsWith("[MS-हिंदी] where is my food")))));

  // ---- customer speaks Hindi -> partner hears English ----
  await waitFor(C, () => !document.querySelector("#btn-start-speech").disabled);
  await C.evaluate(() => (window.__say = "मेरा खाना कहाँ है"));
  await C.click("#btn-start-speech"); await wait(700); await C.click("#btn-end-speech");
  check("reverse direction logged", await waitFor(P, () => LamiTest.rows().length === 2));
  const r2 = await P.evaluate(() => LamiTest.rows()[1]);
  check("reverse row correct", r2.fromLang === "hi" && r2.toLang === "en" && r2.speakerRole === "customer" && r2.original === "मेरा खाना कहाँ है", JSON.stringify({ f: r2.fromLang, t: r2.toLang, s: r2.speakerRole }));
  check("reverse delivery small (skewed speaker)", between(r2.uploadMs, 0, 300) && between(r2.totalMs, 500, 2000), `upload ${r2.uploadMs}, total ${r2.totalMs}`);

  // ---- auto-end path (recognizer stops on its own) ----
  await waitFor(P, () => !document.querySelector("#btn-start-speech").disabled);
  await P.click("#btn-start-speech");
  await waitFor(P, () => isTranslating && !stoppingDeliberately && recognizedTranscript.length > 0);
  await P.evaluate(() => recognizer.onend());
  check("auto-ended turn logged", await waitFor(P, () => LamiTest.rows().length === 3));
  check("ended_by = auto", (await P.evaluate(() => LamiTest.rows()[2].endedBy)) === "auto");

  // ---- panel, marking, CSV ----
  check("Test badge shows count", (await P.textContent("#btn-test-panel")) === "Test (3)");
  await P.click("#btn-test-panel");
  check("panel opens with averages", (await P.textContent("#test-panel")).includes("3 sentences logged"));
  const marks = await P.$$(".tm-row-marks");
  await (await marks[0].$$(".tm-mark"))[0].click(); // newest row: heard ✓
  await (await (await P.$$(".tm-row-marks"))[0].$$(".tm-mark"))[3].click(); // translation ✗
  check("accuracy summary updates", (await P.textContent("#test-panel")).includes("Heard correctly: 1/1 marked · Translated correctly: 0/1 marked"));
  const dl = P.waitForEvent("download");
  await P.click("text=Export CSV");
  const download = await dl;
  const csv = require("fs").readFileSync(await download.path(), "utf8");
  const lines = csv.replace(/^﻿/, "").trim().split(/\r\n/);
  check("CSV downloads with header + 3 rows", lines.length === 4 && lines[0].startsWith("n,time,speaker,from,to,original"), download.suggestedFilename());
  check("CSV keeps Hindi text + marks", csv.includes("मेरा खाना कहाँ है") && lines[3].includes(",yes,no,"), lines[3].slice(-40));
  check("CSV has Excel BOM", csv.charCodeAt(0) === 0xfeff);

  // ---- persistence ----
  await P.reload();
  check("log survives reload", (await P.evaluate(() => LamiTest.rows().length)) === 3 && (await P.evaluate(() => LamiTest.rows()[2].heardOk)) === true);

  // ---- device check page ----
  const K = await ctxP.newPage();
  await K.goto(URL + "/check.html");
  await K.click("#btn-translate-all");
  check("device check: translations run", await waitFor(K, () => document.querySelector("#out").value.includes("| English | not tested | ✓ available | not tested | — |"), null, 10000), (await K.inputValue("#out")).split("\n").find((l) => l.includes("English")));
  check("device check: Hindi voice + translation", await waitFor(K, () => document.querySelector("#out").value.includes("| Hindi | not tested | ✓ available | not tested | ✓ works |"), null, 10000), (await K.inputValue("#out")).split("\n").find((l) => l.includes("Hindi")));
  await K.click("tr:nth-child(2) .small-btn"); // Hindi STT test (stub hears text)
  check("device check: speech test reports", await waitFor(K, () => document.querySelector("#out").value.includes("| Hindi | ✓ works")));

  // ---- test mode off ----
  const plain = await (await browser.newContext()).newPage();
  await plain.goto(URL);
  check("no Test button without ?test=1", await plain.evaluate(() => !document.querySelector("#btn-test-panel") && window.LamiTest.enabled === false));

  check("no uncaught page errors", errs.length === 0, errs.join(" | "));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("ERROR", e); process.exit(1); });
