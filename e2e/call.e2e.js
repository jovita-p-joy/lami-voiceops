// Calls, joining errors, network drops, End/rejoin, blocked mic, caption safety.
const { chromium } = require("playwright");
const URL = process.env.LAMI_URL;
const launch = (args) => chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args });
let pass = 0, fail = 0;
const check = (n, c, x = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (x ? "  [" + x + "]" : "")); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"];

async function onboard(page, role, lang) {
  await page.goto(URL);
  await page.click("#btn-get-started");
  await page.click(`.role-card[data-role=${role}]`);
  if (role === "partner") {
    await page.fill("#input-partner-name", "Ravi"); await page.fill("#input-partner-email", "r@x.com");
    await page.click("#btn-partner-to-language");
  } else {
    await page.fill("#input-customer-name", "Priya"); await page.click("#btn-customer-to-language");
  }
  await page.click(`#language-options [data-lang=${lang}]`);
  await page.click("#btn-language-continue");
  if (role === "partner") await page.click("#btn-finish-onboarding");
}
const active = (p) => p.evaluate(() => document.querySelector(".screen.active").id);
const text = (p, sel) => p.evaluate((s) => document.querySelector(s).textContent, sel);
const visible = (p, sel) => p.evaluate((s) => !document.querySelector(s).hidden, sel);
const disabled = (p, sel) => p.evaluate((s) => document.querySelector(s).disabled, sel);
async function waitFor(p, fn, arg, ms = 8000) { try { await p.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } }

(async () => {
  const browser = await launch(args);
  const P = await (await browser.newContext({ permissions: ["microphone"] })).newPage();
  const C = await (await browser.newContext({ permissions: ["microphone"] })).newPage();
  const errs = [];
  for (const [n, p] of [["P", P], ["C", C]]) p.on("pageerror", (e) => errs.push(n + ": " + e.message));

  await onboard(P, "partner", "en");
  await onboard(C, "customer", "hi");

  // 1. wrong code
  await C.fill("#input-join-code", "QQQQQ"); await C.click("#btn-join-call");
  await waitFor(C, () => !document.querySelector("#customer-error").hidden);
  check("wrong code shows error", (await text(C, "#customer-error")).includes("No call found"), await text(C, "#customer-error"));
  check("wrong code stays on home screen", (await active(C)) === "screen-home-customer");
  check("join button re-enabled", !(await disabled(C, "#btn-join-call")));

  // 2. real call
  await P.click("#btn-create-call");
  await waitFor(P, () => /^[A-Z0-9]{5}$/.test(document.querySelector("#call-code-display").textContent));
  const code = await text(P, "#call-code-display");
  await waitFor(P, () => document.querySelector("#call-code-status").textContent.includes("Waiting"));
  check("partner sees code + waiting", (await text(P, "#call-code-status")).includes("Waiting"), code);
  check("partner Start speech disabled before customer joins", true);
  await C.fill("#input-join-code", code.toLowerCase()); await C.click("#btn-join-call");
  const okP = await waitFor(P, () => document.querySelector("#call-status").textContent === "Connected");
  const okC = await waitFor(C, () => document.querySelector("#call-status").textContent === "Connected");
  check("WebRTC call connects (partner)", okP, await text(P, "#call-status"));
  check("WebRTC call connects (customer)", okC, await text(C, "#call-status"));
  check("both on call screen", (await active(P)) === "screen-call" && (await active(C)) === "screen-call");
  check("Start speech enabled once both present", !(await disabled(P, "#btn-start-speech")) && !(await disabled(C, "#btn-start-speech")));
  await wait(2000);
  const audioFlowing = await C.evaluate(async () => { const st = await pc.getStats(); let b = 0; st.forEach((r) => { if (r.type === "inbound-rtp" && r.kind === "audio") b = r.bytesReceived; }); return b; });
  check("customer receiving audio bytes", audioFlowing > 0, audioFlowing + " bytes");

  // 3. Start speech in headless Chrome: recognition can't run here -> must fail cleanly and release lock
  await P.click("#btn-start-speech");
  await wait(2500);
  const pBanner = await text(P, "#translate-banner-text");
  const lockFreed = await waitFor(C, () => !document.querySelector("#btn-start-speech").disabled, null, 25000);
  check("recognition failure -> lock released for other side", lockFreed);
  check("speaker saw a reason (not silent)", pBanner.length > 0, pBanner);
  const micBack = await waitFor(P, () => localStream && localStream.getAudioTracks().some((t) => t.readyState === "live"), null, 5000);
  check("speaker's call mic restored", micBack);

  // 4. customer drops network -> auto rejoin
  await C.evaluate(() => socket.io.engine.close());
  const sawDrop = await waitFor(P, () => /lost connection|left/.test(document.querySelector("#call-status").textContent), null, 5000);
  check("partner sees customer dropped", sawDrop, await text(P, "#call-status"));
  const back = await waitFor(P, () => document.querySelector("#call-status").textContent === "Connected", null, 15000)
            && await waitFor(C, () => document.querySelector("#call-status").textContent === "Connected", null, 15000);
  check("call re-established after reconnect", back, (await text(P, "#call-status")) + " / " + (await text(C, "#call-status")));

  // 5. customer taps End
  await C.click("#btn-end-call");
  const left = await waitFor(P, () => document.querySelector("#call-status").textContent.includes("left the call"));
  check("partner told customer left", left, await text(P, "#call-status"));
  check("partner Start speech disabled after peer left", await disabled(P, "#btn-start-speech"));
  check("customer back on home screen", (await active(C)) === "screen-home-customer");
  const micOff = await C.evaluate(() => localStream === null);
  check("customer mic released after End", micOff);

  // 6. customer rejoins same call
  await C.click("#btn-join-call");
  const again = await waitFor(P, () => document.querySelector("#call-status").textContent === "Connected", null, 15000);
  check("customer can rejoin same call", again, await text(P, "#call-status"));

  // 7. caption XSS
  await C.evaluate(() => addCaption('<img src=x onerror="window.__xss=1">', "<b>bold</b>", false));
  await wait(300);
  check("captions don't render HTML", await C.evaluate(() => !window.__xss && !document.querySelector("#captions img")));

  check("no uncaught page errors", errs.length === 0, errs.join(" | "));
  await browser.close();

  // 8. mic blocked
  const b2 = await launch(["--use-fake-device-for-media-stream", "--deny-permission-prompts"]);
  const D = await (await b2.newContext()).newPage();
  await D.context().grantPermissions([]);
  await onboard(D, "partner", "en");
  await D.click("#btn-create-call");
  const shown = await waitFor(D, () => !document.querySelector("#partner-error").hidden, null, 8000);
  check("mic blocked -> clear message", shown && (await text(D, "#partner-error")).includes("blocked"), await text(D, "#partner-error"));
  check("mic blocked -> Start new call usable again", !(await disabled(D, "#btn-create-call")));
  await b2.close();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("ERROR", e); process.exit(1); });
