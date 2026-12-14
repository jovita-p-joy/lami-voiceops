// Call screen layout: with 20 captions, the buttons must stay on screen
// and only the captions scroll (bug found in real-phone testing).
const { chromium } = require("playwright");
const URL = process.env.LAMI_URL;
const launch = (args) => chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args });
const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
(async () => {
  const b = await launch(args);
  let ok = true, passed = 0;
  for (const [name, vp] of [["phone 390x700", { width: 390, height: 700 }], ["small phone 360x620", { width: 360, height: 620 }], ["laptop 1280x800", { width: 1280, height: 800 }]]) {
    const p = await (await b.newContext({ viewport: vp, permissions: ["microphone"] })).newPage();
    await p.goto(URL + "/?test=1");
    await p.evaluate(() => showScreen("screen-call"));
    await p.evaluate(() => { for (let i = 1; i <= 20; i++) addCaption("sentence number " + i + " please come down and collect your order", "कृपया नीचे आएँ और अपना ऑर्डर पिक-अप करें " + i, i % 2 === 0); });
    await p.waitForTimeout(300);
    const r = await p.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const end = box("#btn-end-speech"), start = box("#btn-start-speech"), cap = document.querySelector("#captions");
      return { vh: innerHeight, endBottom: Math.round(end.bottom), startBottom: Math.round(start.bottom), captionsScroll: cap.scrollHeight > cap.clientHeight, atBottom: cap.scrollTop + cap.clientHeight >= cap.scrollHeight - 2, pageScroll: document.documentElement.scrollHeight > innerHeight + 1 };
    });
    const pass = r.endBottom <= r.vh && r.startBottom <= r.vh && r.captionsScroll && r.atBottom;
    ok = ok && pass; if (pass) passed++;
    console.log((pass ? "PASS " : "FAIL ") + name, JSON.stringify(r));
    await p.screenshot({ path: require("path").join(__dirname, "screenshots", `layout-${vp.width}.png`) });
  }
  await b.close();
  console.log(`\n${passed} passed, ${3 - passed} failed`);
  process.exit(ok ? 0 : 1);
})();
