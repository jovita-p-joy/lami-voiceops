// Lami VoiceOps — signaling + translation server
//
// Responsibilities:
// 1. Serve the frontend (plain HTML/CSS/JS in ../public)
// 2. WebRTC signaling: let two phones in the same "call room" exchange
//    offer/answer/ICE candidates so they get a direct live audio call.
// 3. Translation lock: enforce server-side that only ONE person can be
//    mid-translation at a time (Start speech / End speech). This is NOT optional —
//    UI-only locking can desync across two phones on flaky networks.
// 4. Translation pipeline: the client does STT itself (Chrome's built-in
//    Web Speech API, on-device, free) and sends the recognized TEXT here.
//    This server calls MyMemory (free, no API key) to translate that text,
//    then broadcasts the translated text back to the room. The receiving
//    client speaks it aloud using the browser's built-in Speech Synthesis
//    (also free, no API key). Swap translateText() below for a paid
//    provider (Google/Azure/Bhashini) later — nothing else changes.

const path = require("path");
// Load settings from server/.env (if present). On Render, the same names
// are set in the dashboard instead, and no .env file exists.
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });

const crypto = require("crypto");
const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");

// ---- Config (all from environment; see .env.example) ----
const config = {
  port: Number(process.env.PORT) || 3000,
  corsOrigin: process.env.CORS_ORIGIN || "*",
  mymemoryEmail: process.env.MYMEMORY_CONTACT_EMAIL || "",
  // Microsoft Translator (Azure): main translator when a key is set, with
  // MyMemory as the automatic backup. Free tier: 2 million characters/month.
  azureTranslatorKey: process.env.AZURE_TRANSLATOR_KEY || "",
  azureTranslatorRegion: process.env.AZURE_TRANSLATOR_REGION || "",
  azureTranslatorUrl: process.env.AZURE_TRANSLATOR_URL || "https://api.cognitive.microsofttranslator.com/translate",
  // Only changed for automated tests (points at a fake translation service).
  mymemoryUrl: process.env.MYMEMORY_URL || "https://api.mymemory.translated.net/get",
  translateTimeoutMs: Number(process.env.TRANSLATE_TIMEOUT_MS) || 8000,
  // How long one person may hold the speaking turn before it's auto-released.
  lockTimeoutMs: Number(process.env.LOCK_TIMEOUT_MS) || 20000,
  // Server voice (Azure Speech text-to-speech). Used only when the
  // listener's browser has no voice for the language (some browsers or
  // phones have no Hindi voice). Leave blank to disable.
  azureSpeechKey: process.env.AZURE_SPEECH_KEY || "",
  azureSpeechRegion: process.env.AZURE_SPEECH_REGION || "",
  ttsUrl: process.env.TTS_URL || "", // tests only; default is built from the region
  ttsTimeoutMs: Number(process.env.TTS_TIMEOUT_MS) || 8000,
  ttsVoices: {
    en: process.env.TTS_VOICE_EN || "en-IN-NeerjaNeural",
    hi: process.env.TTS_VOICE_HI || "hi-IN-SwaraNeural",
  },
  stunUrls: splitList(process.env.STUN_URLS || "stun:stun.l.google.com:19302"),
  turnUrls: splitList(process.env.TURN_URLS || ""),
  turnUsername: process.env.TURN_USERNAME || "",
  turnCredential: process.env.TURN_CREDENTIAL || "",
};

function splitList(value) {
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

// MyMemory rejects queries over 500 bytes; keep a margin.
const MAX_TEXT_BYTES = 480;

const app = express();
app.use(cors({ origin: config.corsOrigin }));
app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.join(__dirname, "..", "public")));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: config.corsOrigin } });

// ---- Health check (Render uses this to know the service is up) ----
app.get("/health", (req, res) => {
  res.json({
    ok: true,
    uptimeSeconds: Math.round(process.uptime()),
    activeCalls: rooms.size,
    translators: microsoftTranslatorEnabled() ? ["microsoft", "mymemory"] : ["mymemory"],
    serverVoice: serverTtsEnabled(),
  });
});

// ---- Client config: ICE servers come from env, not hardcoded in app.js ----
// Note: TURN credentials sent here are visible to the browser at runtime.
// That's unavoidable for WebRTC; it just keeps them out of the source code.
app.get("/api/config", (req, res) => {
  const iceServers = [];
  if (config.stunUrls.length) iceServers.push({ urls: config.stunUrls });
  if (config.turnUrls.length && config.turnUsername && config.turnCredential) {
    iceServers.push({
      urls: config.turnUrls,
      username: config.turnUsername,
      credential: config.turnCredential,
    });
  }
  res.json({ iceServers, serverTts: serverTtsEnabled() });
});

// ---- In-memory state ----
// rooms: callId -> { participants: Set of socket ids, translatingBy: socket id | null, lockTimeout }
const rooms = new Map();


function getRoom(callId) {
  if (!rooms.has(callId)) {
    rooms.set(callId, { participants: new Set(), translatingBy: null, lockTimeout: null });
  }
  return rooms.get(callId);
}

function clearLock(room) {
  if (room.lockTimeout) clearTimeout(room.lockTimeout);
  room.translatingBy = null;
  room.lockTimeout = null;
}

const CALL_CODE = /^[A-Z0-9]{4,8}$/;

// Remove a socket from whatever call it is in, releasing the translation
// lock if it held it, and tell the other person.
function leaveCall(socket, reason) {
  const callId = socket.data.callId;
  if (!callId) return;
  socket.data.callId = null;
  socket.leave(callId);
  const room = rooms.get(callId);
  if (!room) return;
  room.participants.delete(socket.id);
  if (room.translatingBy === socket.id) {
    clearLock(room);
    io.to(callId).emit("translate-ended", { reason: "peer-disconnected" });
  }
  io.to(callId).emit("peer-left", { peerId: socket.id, reason });
  if (room.participants.size === 0) {
    clearLock(room);
    rooms.delete(callId);
  }
}

// True if this socket is currently a participant of callId.
function inCall(socket, callId) {
  const room = rooms.get(callId);
  return Boolean(room && socket.data.callId === callId && room.participants.has(socket.id));
}

io.on("connection", (socket) => {
  // --- Join a call room ---
  // callId is the shareable call code generated on the partner's device.
  // join-error reasons:
  //   bad-code        -> not a valid code format
  //   call-not-found  -> customer entered a code nobody is waiting on
  //   call-full       -> two people are already in this call
  //   code-taken      -> partner's random code collided with a live call
  socket.on("join-call", ({ callId, role, language, rejoin, serverTtsLangs } = {}) => {
    const code = typeof callId === "string" ? callId.trim().toUpperCase() : "";
    if (!CALL_CODE.test(code)) return socket.emit("join-error", { reason: "bad-code" });

    // Joining a new call while still in an old one: leave the old one first.
    if (socket.data.callId && socket.data.callId !== code) leaveCall(socket, "left");
    if (socket.data.callId === code) return; // already in this call

    const existing = rooms.get(code);
    const size = existing ? existing.participants.size : 0;
    if (size >= 2) return socket.emit("join-error", { reason: "call-full" });
    if (role === "customer" && size === 0) return socket.emit("join-error", { reason: "call-not-found" });
    if (role === "partner" && size > 0 && !rejoin) return socket.emit("join-error", { reason: "code-taken" });

    const room = getRoom(code);
    room.participants.add(socket.id);
    socket.join(code);
    socket.data.callId = code;
    socket.data.role = role === "partner" ? "partner" : "customer";
    socket.data.language = typeof language === "string" && language ? language : "en";
    // Languages this device has no browser voice for; the server pre-makes
    // audio for these so it's ready the moment the device asks.
    socket.data.serverTtsLangs = Array.isArray(serverTtsLangs)
      ? serverTtsLangs.filter((l) => SUPPORTED_LANGS.has(l))
      : [];

    const others = [...room.participants]
      .filter((id) => id !== socket.id)
      .map((id) => {
        const otherSocket = io.sockets.sockets.get(id);
        return { id, role: otherSocket?.data?.role, language: otherSocket?.data?.language };
      });
    socket.emit("joined", { callId: code, youAre: socket.id, others });
    socket.to(code).emit("peer-joined", { peerId: socket.id, role: socket.data.role, language: socket.data.language });
  });

  // --- End button: leave the call without closing the app ---
  socket.on("leave-call", () => leaveCall(socket, "left"));

  // --- WebRTC signaling relay (offer/answer/ICE) ---
  // Only relay between two people in the same call.
  socket.on("webrtc-signal", ({ to, data } = {}) => {
    const callId = socket.data.callId;
    const room = callId && rooms.get(callId);
    if (!room || !room.participants.has(to) || to === socket.id) return;
    io.to(to).emit("webrtc-signal", { from: socket.id, data });
  });

  // --- Translation lock: "Start speech" pressed ---
  // translate-denied reasons: other-party-translating | no-peer | not-in-call
  socket.on("translate-start", ({ callId } = {}) => {
    if (!inCall(socket, callId)) return socket.emit("translate-denied", { reason: "not-in-call" });
    const room = rooms.get(callId);
    if (room.participants.size < 2) return socket.emit("translate-denied", { reason: "no-peer" });
    if (room.translatingBy && room.translatingBy !== socket.id) {
      return socket.emit("translate-denied", { reason: "other-party-translating" });
    }
    room.translatingBy = socket.id;
    if (room.lockTimeout) clearTimeout(room.lockTimeout);
    room.lockTimeout = setTimeout(() => {
      clearLock(room);
      io.to(callId).emit("translate-ended", { reason: "timeout" });
    }, config.lockTimeoutMs);

    io.to(callId).emit("translate-started", { by: socket.id, role: socket.data.role });
  });

  // --- "End speech" with nothing recognized, recognition error, or upload failure ---
  socket.on("translate-cancel", ({ callId } = {}) => {
    if (!inCall(socket, callId)) return;
    const room = rooms.get(callId);
    if (room.translatingBy === socket.id) {
      clearLock(room);
      io.to(callId).emit("translate-ended", { reason: "cancelled" });
    }
  });

  // --- Stop button: exit translation mode entirely ---
  socket.on("translate-stop-mode", ({ callId } = {}) => {
    if (!inCall(socket, callId)) return;
    io.to(callId).emit("translate-mode-stopped");
  });

  // --- Clock sync for timing measurements ---
  // Each phone's clock differs, so the client pings the server a few times
  // and works out its offset (NTP-style). All timing stamps are then in
  // server time and can be subtracted across devices.
  socket.on("time-sync", (_clientTime, ack) => {
    if (typeof ack === "function") ack(Date.now());
  });

  // --- Timing row for one translated sentence ---
  // The listener's device completes the row (it knows when the voice
  // started) and sends it here; we pass it to both people in the call so
  // either device can export the full log.
  socket.on("utterance-complete", (row) => {
    const callId = socket.data.callId;
    if (!callId || !inCall(socket, callId)) return;
    if (!row || typeof row !== "object" || typeof row.id !== "string") return;
    if (JSON.stringify(row).length > 4000) return;
    io.to(callId).emit("utterance-logged", row);
  });

  socket.on("disconnect", () => leaveCall(socket, "disconnected"));
});

// --- Translation endpoint ---
// Client already ran STT in-browser and sends the recognized text here.
// Error codes returned to the client:
//   400 invalid-request     -> bad/missing fields or text too long
//   404/403/409             -> see the participant + lock checks below
//   503 translation-quota        -> free limits used up (every translator tried)
//   502 translation-failed       -> translators down, timed out, or returned junk
//   502 translation-untranslated -> result wasn't in the listener's language
app.post("/api/translate-text", async (req, res) => {
  const tServerRecv = Date.now();
  const { callId, text, fromLang, toLang, socketId, timing } = req.body || {};
  const room = rooms.get(callId);

  // Who may translate: only the person in this call who currently holds
  // the lock. Anyone else is refused, and the lock is left untouched.
  //   404 no-call        -> call doesn't exist (ended)
  //   403 not-in-call    -> sender isn't a participant
  //   409 lock-expired   -> sender no longer holds the lock (20 s timeout)
  if (!room) return res.status(404).json({ ok: false, error: "no-call" });
  if (!room.participants.has(socketId)) return res.status(403).json({ ok: false, error: "not-in-call" });
  if (room.translatingBy !== socketId) return res.status(409).json({ ok: false, error: "lock-expired" });

  const invalid = validateTranslateRequest({ text, fromLang, toLang });
  if (invalid) {
    clearLock(room);
    io.to(callId).emit("translate-ended", { reason: "error" });
    return res.status(400).json({ ok: false, error: "invalid-request", detail: invalid });
  }

  // Release the lock as soon as the text arrives: the speaker is done
  // talking, so the other person may press Start speech while this
  // translation is in flight.
  clearLock(room);
  io.to(callId).emit("translate-processing", {});

  try {
    const tMtStart = Date.now();
    const { translated, provider } = await translateWithProvider(text.trim(), fromLang, toLang);
    const tMtDone = Date.now();

    // Broadcast to the call (if it still exists); each client compares
    // "from" with its own socket id to decide whether to speak it aloud.
    const id = crypto.randomUUID();
    rememberTranslation(room, id, translated, toLang, socketId);
    io.to(callId).emit("translated-text", {
      id,
      from: socketId,
      original: text.trim(),
      translated,
      fromLang,
      translatedLang: toLang,
      provider, // "microsoft" | "mymemory" | "none" (same language)
      // All in server-clock milliseconds; see clock sync above.
      timing: {
        ...cleanClientTiming(timing),
        tServerRecv,
        tMtStart,
        tMtDone,
        tBroadcast: Date.now(),
      },
    });
    io.to(callId).emit("translate-ended", { reason: "complete" });
    res.json({ ok: true, translated });
  } catch (err) {
    const code = err.code === "QUOTA" ? "translation-quota" : err.code === "UNTRANSLATED" ? "translation-untranslated" : "translation-failed";
    console.error(`Translation failed (${code}):`, err.message);
    io.to(callId).emit("translate-ended", { reason: code === "translation-quota" ? "quota" : "error" });
    res.status(code === "translation-quota" ? 503 : 502).json({ ok: false, error: code });
  }
});

// ---- Server voice (text-to-speech) ----
// The listener's phone asks for audio by translation id, never by text, so
// this can't be used as a free text-to-speech service: only someone in the
// call can fetch audio, and only for a sentence that was translated in it.
const RECENT_PER_ROOM = 20;
const audioCache = new Map(); // "lang|text" -> Promise<{ audio, voice }>
const AUDIO_CACHE_MAX = 200;

function serverTtsEnabled() {
  return Boolean(config.azureSpeechKey && (config.azureSpeechRegion || config.ttsUrl));
}

function rememberTranslation(room, id, text, lang, fromSocketId) {
  if (!room.recent) room.recent = new Map();
  room.recent.set(id, { text, lang });
  while (room.recent.size > RECENT_PER_ROOM) room.recent.delete(room.recent.keys().next().value);
  // Start making audio now for any listener whose browser lacks this voice.
  if (!serverTtsEnabled()) return;
  for (const pid of room.participants) {
    if (pid === fromSocketId) continue;
    const s = io.sockets.sockets.get(pid);
    if (s?.data?.serverTtsLangs?.includes(lang)) {
      synthesize(text, lang).catch(() => {}); // cached; errors surface when fetched
      break;
    }
  }
}

class TtsError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function escapeXml(t) {
  return String(t).replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
}

function synthesize(text, lang) {
  const key = `${lang}|${text}`;
  if (audioCache.has(key)) {
    const hit = audioCache.get(key);
    audioCache.delete(key); // move to newest
    audioCache.set(key, hit);
    return hit;
  }
  const voice = config.ttsVoices[lang];
  const promise = (async () => {
    if (!voice) throw new TtsError(`No server voice for ${lang}`, 400);
    const url = config.ttsUrl || `https://${config.azureSpeechRegion}.tts.speech.microsoft.com/cognitiveservices/v1`;
    const locale = voice.split("-").slice(0, 2).join("-");
    const ssml =
      `<speak version="1.0" xml:lang="${locale}"><voice name="${voice}">` +
      `<prosody rate="-5%">${escapeXml(text)}</prosody></voice></speak>`;
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": config.azureSpeechKey,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
          "User-Agent": "lami-voiceops",
        },
        body: ssml,
        signal: AbortSignal.timeout(config.ttsTimeoutMs),
      });
    } catch (err) {
      throw new TtsError(`TTS unreachable: ${err.name}`, 502);
    }
    if (!res.ok) throw new TtsError(`TTS HTTP ${res.status}`, res.status === 429 ? 429 : 502);
    const audio = Buffer.from(await res.arrayBuffer());
    if (!audio.length) throw new TtsError("TTS returned no audio", 502);
    return { audio, voice, type: res.headers.get("content-type") || "audio/mpeg" };
  })();
  audioCache.set(key, promise);
  promise.catch(() => audioCache.delete(key)); // don't cache failures
  while (audioCache.size > AUDIO_CACHE_MAX) audioCache.delete(audioCache.keys().next().value);
  return promise;
}

function sendAudio(res, result) {
  res.set({ "Content-Type": result.type, "Cache-Control": "private, max-age=3600", "X-Lami-Voice": result.voice });
  res.send(result.audio);
}

function ttsErrorResponse(res, err) {
  console.error("TTS failed:", err.message);
  const code = err.status === 429 ? "tts-quota" : "tts-failed";
  res.status(err.status === 429 ? 503 : 502).json({ ok: false, error: code });
}

// GET /api/tts/:id?callId=&socketId=  -> audio for a translated sentence
//   503 tts-unavailable -> no Azure key configured
//   404 no-call / unknown-id, 403 not-in-call
app.get("/api/tts/:id", async (req, res) => {
  if (!serverTtsEnabled()) return res.status(503).json({ ok: false, error: "tts-unavailable" });
  const room = rooms.get(String(req.query.callId || ""));
  if (!room) return res.status(404).json({ ok: false, error: "no-call" });
  if (!room.participants.has(String(req.query.socketId || ""))) return res.status(403).json({ ok: false, error: "not-in-call" });
  const entry = room.recent && room.recent.get(req.params.id);
  if (!entry) return res.status(404).json({ ok: false, error: "unknown-id" });
  try {
    sendAudio(res, await synthesize(entry.text, entry.lang));
  } catch (err) {
    ttsErrorResponse(res, err);
  }
});

// GET /api/tts-check?lang=xx -> server voice for the FIXED sample sentence
// (Device check page). Translates the fixed sentence first, then speaks it.
app.get("/api/tts-check", async (req, res) => {
  if (!serverTtsEnabled()) return res.status(503).json({ ok: false, error: "tts-unavailable" });
  const lang = String(req.query.lang || "");
  if (!SUPPORTED_LANGS.has(lang)) return res.status(400).json({ ok: false, error: "invalid-request" });
  try {
    const text = lang === "en" ? CHECK_SENTENCE : await translateText(CHECK_SENTENCE, "en", lang);
    sendAudio(res, await synthesize(text, lang));
  } catch (err) {
    if (err instanceof TtsError) return ttsErrorResponse(res, err);
    res.status(502).json({ ok: false, error: "translation-failed" });
  }
});

// Only accept the timing fields we expect, as plain numbers.
function cleanClientTiming(timing) {
  const out = {};
  if (!timing || typeof timing !== "object") return out;
  for (const key of ["tRelease", "tSttDone", "tRequestSent"]) {
    if (Number.isFinite(timing[key])) out[key] = timing[key];
  }
  if (["button", "timer", "auto"].includes(timing.endedBy)) out.endedBy = timing.endedBy;
  return out;
}

// --- Device check page: translate a FIXED sample sentence ---
// Lets check.html confirm translation works for each language without
// opening an endpoint that translates arbitrary text for anyone.
const CHECK_SENTENCE = "Where are you? I am at the gate.";
const CHECK_TARGETS = new Set(["hi"]);

app.get("/api/check-translate", async (req, res) => {
  const to = String(req.query.to || "");
  if (!CHECK_TARGETS.has(to)) return res.status(400).json({ ok: false, error: "invalid-request" });
  const started = Date.now();
  try {
    const translated = await translateText(CHECK_SENTENCE, "en", to);
    res.json({ ok: true, source: CHECK_SENTENCE, translated, ms: Date.now() - started });
  } catch (err) {
    const code = err.code === "QUOTA" ? "translation-quota" : "translation-failed";
    res.status(code === "translation-quota" ? 503 : 502).json({ ok: false, error: code });
  }
});

// Languages Lami supports: English and Hindi. (Kannada, Telugu, Tamil and
// Malayalam were tried and dropped: unreliable free translation and voices.)
const SUPPORTED_LANGS = new Set(["en", "hi"]);

function validateTranslateRequest({ text, fromLang, toLang }) {
  if (typeof text !== "string" || !text.trim()) return "text is empty";
  if (Buffer.byteLength(text, "utf8") > MAX_TEXT_BYTES) return "text too long";
  if (!SUPPORTED_LANGS.has(fromLang)) return "bad fromLang";
  if (!SUPPORTED_LANGS.has(toLang)) return "bad toLang";
  return null;
}

// ---- Translation ----
// Two translators, tried in order:
//   1. Microsoft Translator (Azure) — if AZURE_TRANSLATOR_KEY is set.
//      Neural translation; much better and faster than MyMemory for Hindi.
//   2. MyMemory — free, no key. Always available as the backup.
// Whatever comes back must be in the listener's language (script check
// below); otherwise the next translator is tried. The first good result wins.
//
// MyMemory notes: MYMEMORY_CONTACT_EMAIL (optional) raises its free daily
// limit from 5,000 to 10,000 characters. When its quota runs out it still
// answers HTTP 200 with a warning sentence as the "translation"; the checks
// in extractTranslation() catch that.
class TranslationError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code; // "QUOTA" | "UPSTREAM" | "UNTRANSLATED"
  }
}

function microsoftTranslatorEnabled() {
  return Boolean(config.azureTranslatorKey);
}

async function translateText(text, fromLang, toLang) {
  return (await translateWithProvider(text, fromLang, toLang)).translated;
}

async function translateWithProvider(text, fromLang, toLang) {
  if (fromLang === toLang) return { translated: text, provider: "none" };
  const attempts = [];
  if (microsoftTranslatorEnabled()) attempts.push(["microsoft", translateViaMicrosoft]);
  attempts.push(["mymemory", translateViaMyMemory]);

  let lastError;
  for (const [provider, fn] of attempts) {
    try {
      return { translated: await fn(text, fromLang, toLang), provider };
    } catch (err) {
      lastError = err;
      console.warn(`Translator ${provider} failed (${err.code}): ${err.message}`);
    }
  }
  throw lastError;
}

// Microsoft Translator v3: POST /translate?api-version=3.0&from=xx&to=yy
// body [{ "Text": "..." }] -> [{ "translations": [{ "text": "...", "to": "yy" }] }]
async function translateViaMicrosoft(text, fromLang, toLang) {
  const params = new URLSearchParams({ "api-version": "3.0", from: fromLang, to: toLang });
  const headers = {
    "Ocp-Apim-Subscription-Key": config.azureTranslatorKey,
    "Content-Type": "application/json",
  };
  if (config.azureTranslatorRegion) headers["Ocp-Apim-Subscription-Region"] = config.azureTranslatorRegion;

  let response;
  try {
    response = await fetch(`${config.azureTranslatorUrl}?${params}`, {
      method: "POST",
      headers,
      body: JSON.stringify([{ Text: text }]),
      signal: AbortSignal.timeout(config.translateTimeoutMs),
    });
  } catch (err) {
    throw new TranslationError(`Microsoft Translator unreachable: ${err.name}`, "UPSTREAM");
  }
  if (response.status === 429 || response.status === 403) {
    throw new TranslationError(`Microsoft Translator HTTP ${response.status} (limit)`, "QUOTA");
  }
  if (!response.ok) throw new TranslationError(`Microsoft Translator HTTP ${response.status}`, "UPSTREAM");

  let data;
  try {
    data = await response.json();
  } catch {
    throw new TranslationError("Microsoft Translator returned non-JSON", "UPSTREAM");
  }
  const translated = data?.[0]?.translations?.[0]?.text;
  if (typeof translated !== "string" || !translated.trim()) {
    throw new TranslationError("Microsoft Translator returned no text", "UPSTREAM");
  }
  if (!looksTranslated(translated, text, toLang)) {
    throw new TranslationError(`Microsoft result not in target language: "${translated}"`, "UNTRANSLATED");
  }
  return translated.trim();
}

// MyMemory, with one retry: its memory sometimes holds a bad entry for the
// exact lowercase, unpunctuated text that speech recognition produces (seen
// in testing: "where are you right now" came back untranslated). A tidied
// version ("Where are you right now?") misses that entry and gets a real
// machine translation.
async function translateViaMyMemory(text, fromLang, toLang) {
  try {
    return await queryMyMemory(text, fromLang, toLang);
  } catch (err) {
    const tidy = tidySentence(text, fromLang);
    if (err.code !== "UNTRANSLATED" || tidy === text) throw err;
    console.warn(`MyMemory untranslated; retrying as "${tidy}"`);
    return queryMyMemory(tidy, fromLang, toLang);
  }
}

const QUESTION_START = /^(where|what|when|who|whom|whose|why|how|which|is|are|am|was|were|do|does|did|can|could|will|would|shall|should|may|have|has)\b/i;
const HINDI_QUESTION = /(क्या|कहाँ|कहां|कब|कौन|क्यों|कैसे|कितना|कितने|कितनी)/;

// "where are you right now" -> "Where are you right now?"
function tidySentence(text, lang) {
  let t = String(text).trim().replace(/\s+/g, " ");
  if (!t) return t;
  t = t[0].toUpperCase() + t.slice(1);
  if (/[.?!।]$/.test(t)) return t;
  if (lang === "en") return t + (QUESTION_START.test(t) ? "?" : ".");
  if (lang === "hi") return t + (HINDI_QUESTION.test(t) ? "?" : "।");
  return t + ".";
}

async function queryMyMemory(text, fromLang, toLang) {
  const params = new URLSearchParams({ q: text, langpair: `${fromLang}|${toLang}` });
  if (config.mymemoryEmail) params.set("de", config.mymemoryEmail);
  const url = `${config.mymemoryUrl}?${params}`;

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(config.translateTimeoutMs) });
  } catch (err) {
    throw new TranslationError(`MyMemory unreachable: ${err.name}`, "UPSTREAM");
  }
  if (response.status === 429) throw new TranslationError("MyMemory rate limited", "QUOTA");
  if (!response.ok) throw new TranslationError(`MyMemory HTTP ${response.status}`, "UPSTREAM");

  let data;
  try {
    data = await response.json();
  } catch {
    throw new TranslationError("MyMemory returned non-JSON", "UPSTREAM");
  }
  return extractTranslation(data, { source: text, toLang });
}

// Each target language must come back in its own script. MyMemory's
// crowd-sourced memory sometimes returns the source text unchanged for
// short common phrases (seen in testing: "where are you right now" ->
// "Where are you right now" for en -> hi), which we must not speak to a
// Hindi listener as if it were a translation.
const TARGET_SCRIPT = {
  hi: /[\u0900-\u097F]/, // Devanagari
  en: /[A-Za-z]/,
};

function normalise(t) {
  return String(t).toLowerCase().replace(/[\s.,!?;:'"\u0964-\u0965-]+/g, " ").trim();
}

// Share of the letters in `text` that are in the target script (0..1).
// A result that is mostly still in the source script (e.g. English with one
// Hindi word) looks translated in a caption, but a Hindi voice reads it
// badly or not at all. So at least half the letters must be in the target script.
const MIN_TARGET_SCRIPT_SHARE = 0.5;
function targetScriptShare(text, script) {
  const letters = String(text).match(/\p{L}/gu) || [];
  if (!letters.length) return 0;
  return letters.filter((ch) => script.test(ch)).length / letters.length;
}

function looksTranslated(out, source, toLang) {
  if (typeof out !== "string" || !out.trim()) return false;
  const script = TARGET_SCRIPT[String(toLang || "").split("-")[0]];
  if (script && targetScriptShare(out, script) < MIN_TARGET_SCRIPT_SHARE) return false;
  // Same text back is only fine if the source was already in that script.
  if (source && normalise(out) === normalise(source) && !(script && script.test(source))) return false;
  return true;
}

function extractTranslation(data, { source, toLang } = {}) {
  const translated = data?.responseData?.translatedText;
  const status = Number(data?.responseStatus);
  const looksLikeQuotaWarning =
    typeof translated === "string" && /MYMEMORY WARNING|YOU USED ALL AVAILABLE FREE TRANSLATIONS/i.test(translated);

  if (data?.quotaFinished === true || status === 429 || looksLikeQuotaWarning) {
    throw new TranslationError("MyMemory free quota used up", "QUOTA");
  }
  if (status && status !== 200) {
    throw new TranslationError(`MyMemory status ${status}: ${data?.responseDetails || ""}`, "UPSTREAM");
  }
  if (typeof translated !== "string" || !translated.trim()) {
    throw new TranslationError("No translation returned", "UPSTREAM");
  }
  if (!toLang || looksTranslated(translated, source, toLang)) return translated.trim();

  // Main answer is unusable: try MyMemory's alternative matches, best first.
  const alternatives = (Array.isArray(data.matches) ? data.matches : [])
    .filter((m) => m && looksTranslated(m.translation, source, toLang))
    .sort((a, b) => (Number(b.match) || 0) - (Number(a.match) || 0) || (Number(b.quality) || 0) - (Number(a.quality) || 0));
  if (alternatives.length) {
    console.warn(`MyMemory main result not in target language; using alternative match for "${source}"`);
    return alternatives[0].translation.trim();
  }
  throw new TranslationError(`Result not in target language: "${translated}"`, "UNTRANSLATED");
}

if (require.main === module) {
  server.listen(config.port, () => {
    console.log(`Lami VoiceOps server running on http://localhost:${config.port}`);
  });
}

module.exports = { app, server, io, rooms, config, audioCache, extractTranslation, looksTranslated, targetScriptShare, tidySentence, validateTranslateRequest, escapeXml };
