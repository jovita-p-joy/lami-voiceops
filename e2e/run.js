// Runs the browser (end-to-end) tests against a real Lami server.
//
// Starts a fake translation service and the Lami server on spare ports,
// then runs each *.e2e.js file in two headless Chrome browsers with fake
// microphones. Speech recognition and voices are stubbed inside the tests
// that need them (headless Chrome can't run them); everything else is the
// real app: WebRTC calls, signaling, the turn lock, timing, test mode.
//
//   cd e2e
//   npm install
//   npx playwright install chromium      (or set CHROME_PATH to your Chrome)
//   npm test
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const SERVER_PORT = 3190;
const MOCK_PORT = 3191;
const children = [];

function start(cmd, args, env) {
  const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  children.push(child);
  return child;
}

async function waitForHealth(url, ms = 10000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Server did not start: " + url);
}

function runFile(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { env: { ...process.env, LAMI_URL: `http://localhost:${SERVER_PORT}` }, stdio: "inherit" });
    child.on("exit", (code) => resolve(code === 0));
  });
}

(async () => {
  let ok = true;
  try {
    start(process.execPath, [path.join(__dirname, "mock-translator.js"), String(MOCK_PORT)]);
    start(process.execPath, [path.join(__dirname, "..", "server", "index.js")], {
      PORT: String(SERVER_PORT),
      MYMEMORY_URL: `http://localhost:${MOCK_PORT}/get`,
      TRANSLATE_TIMEOUT_MS: "2000",
      TURN_URLS: "",
      // Microsoft Translator on, pointed at the fake endpoint (MyMemory stays the backup).
      AZURE_TRANSLATOR_KEY: "e2e-test-key",
      AZURE_TRANSLATOR_URL: `http://localhost:${MOCK_PORT}/translate`,
      // Server voice on, pointed at the fake Azure endpoint.
      AZURE_SPEECH_KEY: "e2e-test-key",
      AZURE_SPEECH_REGION: "test",
      TTS_URL: `http://localhost:${MOCK_PORT}/tts`,
    });
    await waitForHealth(`http://localhost:${SERVER_PORT}/health`);

    const only = process.argv[2];
    const files = fs.readdirSync(__dirname).filter((f) => f.endsWith(".e2e.js") && (!only || f.includes(only))).sort();
    for (const f of files) {
      console.log(`\n=== ${f} ===`);
      ok = (await runFile(path.join(__dirname, f))) && ok;
    }
  } catch (err) {
    console.error(err);
    ok = false;
  } finally {
    children.forEach((c) => c.kill());
  }
  console.log(ok ? "\nAll end-to-end tests passed." : "\nSome end-to-end tests FAILED.");
  process.exit(ok ? 0 : 1);
})();
