// Fake MyMemory (GET /get) and fake Azure text-to-speech (POST /tts) for the browser tests.
const http = require("http");

// 0.4 s, 440 Hz tone as an 8-bit WAV: real audio the browser can play.
function toneWav() {
  const rate = 8000, n = 3200;
  const data = Buffer.alloc(n);
  for (let i = 0; i < n; i++) data[i] = 128 + Math.round(60 * Math.sin((2 * Math.PI * 440 * i) / rate));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + n, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate, 28); h.writeUInt16LE(1, 32); h.writeUInt16LE(8, 34); h.write("data", 36); h.writeUInt32LE(n, 40);
  return Buffer.concat([h, data]);
}
const WAV = toneWav();

const TAGS = { hi: "हिंदी", en: "EN" };
const filler = (tag) => Array(12).fill(tag).join(" ");

http.createServer((req, res) => {
  // Fake Microsoft Translator: [{ Text }] -> [{ translations: [{ text }] }]
  if (req.method === "POST" && req.url.startsWith("/translate")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => setTimeout(() => {
      const to = new URL(req.url, "http://x").searchParams.get("to");
      const tag = "MS-" + (TAGS[to] || to);
      const text = JSON.parse(body)[0].Text;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([{ translations: [{ text: `[${tag}] ${text} ${filler(TAGS[to] || to)}`, to }] }]));
    }, 120));
    return;
  }
  if (req.method === "POST" && req.url.startsWith("/tts")) {
    req.resume();
    req.on("end", () => setTimeout(() => { res.writeHead(200, { "content-type": "audio/wav" }); res.end(WAV); }, 150));
    return;
  }

  const u = new URL(req.url, "http://x");
  const q = u.searchParams.get("q"); const to = (u.searchParams.get("langpair") || "|").split("|")[1];
  setTimeout(() => {
    res.setHeader("content-type", "application/json");
    const tag = { hi: "हिंदी", en: "EN", ta: "தமிழ்", ml: "മലയാളം" }[to] || to;
    // "[tag] <original> tag tag …": mostly in the target script, as a real translation is.
    const filler = Array(12).fill(tag).join(" ");
    res.end(JSON.stringify({ responseStatus: 200, responseData: { translatedText: `[${tag}] ${q} ${filler}` } }));
  }, 200);
}).listen(Number(process.argv[2] || 3999));
