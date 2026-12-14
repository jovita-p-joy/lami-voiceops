// ---------- Screen navigation ----------
function showScreen(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
}

document.querySelectorAll("[data-back]").forEach((btn) => {
  btn.addEventListener("click", () => showScreen(btn.dataset.back));
});

document.getElementById("btn-get-started").addEventListener("click", () => showScreen("screen-role"));

// ---------- Role choice ----------
let onboardingRole = null; // "partner" | "customer"
document.querySelectorAll(".role-card").forEach((card) => {
  card.addEventListener("click", () => {
    onboardingRole = card.dataset.role;
    showScreen(onboardingRole === "partner" ? "screen-signup-partner" : "screen-signup-customer");
  });
});

// ---------- Partner sign up ----------
document.getElementById("btn-partner-to-language").addEventListener("click", () => {
  const name = document.getElementById("input-partner-name").value.trim();
  const email = document.getElementById("input-partner-email").value.trim();
  if (!name || !email) return alert("Please enter your name and email.");
  sessionStorage.setItem("lami-name", name);
  sessionStorage.setItem("lami-email", email);
  document.getElementById("btn-language-back").dataset.back = "screen-signup-partner";
  showScreen("screen-language");
});

// ---------- Customer sign up (no delivery details) ----------
document.getElementById("btn-customer-to-language").addEventListener("click", () => {
  const name = document.getElementById("input-customer-name").value.trim();
  if (!name) return alert("Please enter your name.");
  sessionStorage.setItem("lami-name", name);
  document.getElementById("btn-language-back").dataset.back = "screen-signup-customer";
  showScreen("screen-language");
});

document.getElementById("btn-language-back").addEventListener("click", function () {
  showScreen(this.dataset.back || "screen-role");
});

// ---------- Language ----------
// Supported: English and Hindi. (Kannada, Telugu, Tamil and Malayalam were
// tried and dropped: unreliable free translation and voices.) Forget an old
// stored choice from an earlier version.
const SUPPORTED_LANGS = ["en", "hi"];
if (!SUPPORTED_LANGS.includes(sessionStorage.getItem("lami-language"))) sessionStorage.removeItem("lami-language");
let selectedLanguage = null;
document.querySelectorAll("#language-options .option-card").forEach((card) => {
  card.addEventListener("click", () => {
    document.querySelectorAll("#language-options .option-card").forEach((c) => c.classList.remove("active"));
    card.classList.add("active");
    selectedLanguage = card.dataset.lang;
    document.getElementById("btn-language-continue").disabled = false;
  });
});

document.getElementById("btn-language-continue").addEventListener("click", () => {
  sessionStorage.setItem("lami-language", selectedLanguage);
  if (onboardingRole === "partner") {
    showScreen("screen-platforms");
  } else {
    finishCustomerOnboarding();
  }
});

// ---------- Platforms (partner only) ----------
const selectedPlatforms = new Set();
document.querySelectorAll("#platform-options .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    chip.classList.toggle("active");
    const p = chip.dataset.platform;
    chip.classList.contains("active") ? selectedPlatforms.add(p) : selectedPlatforms.delete(p);
  });
});

document.getElementById("platform-search").addEventListener("input", (e) => {
  const q = e.target.value.toLowerCase();
  document.querySelectorAll("#platform-options .chip").forEach((chip) => {
    chip.classList.toggle("hidden", !chip.dataset.platform.toLowerCase().includes(q));
  });
});

document.getElementById("btn-finish-onboarding").addEventListener("click", () => {
  sessionStorage.setItem("lami-platforms", JSON.stringify([...selectedPlatforms]));
  document.getElementById("home-partner-name").textContent = sessionStorage.getItem("lami-name") || "Partner";
  showScreen("screen-home-partner");
});

function finishCustomerOnboarding() {
  document.getElementById("home-customer-name").textContent = sessionStorage.getItem("lami-name") || "Customer";
  showScreen("screen-home-customer");
}

// ---------- Call code create / join ----------
function generateCallCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous chars
  let code = "";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

// Some Android Chrome builds silently refuse to actually produce sound
// from speechSynthesis.speak() the very first time it's called on a page,
// if that first call didn't happen inside a direct user gesture — and our
// real speak() calls happen later, inside an async socket event handler,
// which doesn't count as a gesture. Firing one silent empty utterance
// here, directly inside a click handler, "warms up" the speech engine for
// the rest of the call so later speak() calls actually produce audio.
function primeSpeechSynthesis() {
  // Same idea for the server-voice audio element: phones only allow audio
  // to play later (from a network event) if it was started once inside a
  // tap. Play a tiny silent clip now so later translations can play.
  try {
    ttsAudio.src = SILENT_WAV;
    ttsAudio.play().catch(() => {});
  } catch {}
  if (!("speechSynthesis" in window)) return;
  const primer = new SpeechSynthesisUtterance("");
  primer.volume = 0;
  window.speechSynthesis.speak(primer);
}

// ---------- Server voice (fallback when the browser has no voice) ----------
// One shared <audio> element, unlocked by primeSpeechSynthesis() on a tap.
const ttsAudio = new Audio();
ttsAudio.preload = "auto";
const SILENT_WAV = "data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA";
let serverTtsAvailable = false; // set from /api/config

// The browser's own voice for a language, if it has one.
function findLocalVoice(lang, voices) {
  const bcp = langToBcp47(lang);
  return voices.find((v) => v.lang === bcp) || voices.find((v) => v.lang.replace("_", "-").startsWith(lang + "-") || v.lang === lang) || null;
}

// Languages this browser can't speak itself; sent to the server when
// joining so it can prepare audio for them in advance.
async function languagesNeedingServerVoice() {
  if (!("speechSynthesis" in window)) return [...SUPPORTED_LANGS];
  const voices = await waitForVoices();
  return SUPPORTED_LANGS.filter((l) => !findLocalVoice(l, voices));
}

const createCallBtn = document.getElementById("btn-create-call");
const joinCallBtn = document.getElementById("btn-join-call");
const callCodeBox = document.getElementById("call-code-box");
const callCodeStatus = document.getElementById("call-code-status");
const partnerError = document.getElementById("partner-error");
const customerError = document.getElementById("customer-error");

function showFormError(el, text) {
  el.textContent = text || "";
  el.hidden = !text;
}

// Messages for things that stop a call from starting at all.
const JOIN_ERROR_MESSAGES = {
  "bad-code": "That code doesn't look right — it should be 5 letters/numbers.",
  "call-not-found": "No call found with that code. Check it with your delivery partner — they must start the call first.",
  "call-full": "That call already has two people in it.",
  "code-taken": "Couldn't create a call code — please tap Start new call again.",
  offline: "Can't reach the Lami server — check your internet and try again.",
};

function micErrorMessage(err) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return "The microphone only works on a secure (https://) link. Open Lami through its https address.";
  }
  switch (err && err.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone access is blocked. Tap the lock icon next to the address bar, allow the microphone, then try again.";
    case "NotFoundError":
      return "No microphone was found on this device.";
    case "NotReadableError":
    case "AbortError":
      return "Your microphone is being used by another app. Close it and try again.";
    default:
      return "Couldn't start the microphone. Please try again.";
  }
}

createCallBtn.addEventListener("click", async () => {
  primeSpeechSynthesis();
  showFormError(partnerError, null);
  if (!socket.connected) return showFormError(partnerError, JOIN_ERROR_MESSAGES.offline);

  const code = generateCallCode();
  createCallBtn.disabled = true;
  document.getElementById("call-code-display").textContent = code;
  callCodeStatus.textContent = "Starting microphone…";
  callCodeBox.hidden = false;

  // Join the signaling room and grab the mic now, but stay on THIS screen
  // so the partner can read the code aloud / share it. We only move to the
  // live call screen once "peer-joined" confirms the customer has joined.
  const ok = await startCall(code, "partner");
  if (!ok) {
    callCodeBox.hidden = true;
    createCallBtn.disabled = false;
  }
});

joinCallBtn.addEventListener("click", async () => {
  primeSpeechSynthesis();
  showFormError(customerError, null);
  const code = document.getElementById("input-join-code").value.trim().toUpperCase();
  if (!code) return showFormError(customerError, "Enter the call code your delivery partner shared.");
  if (!/^[A-Z0-9]{4,8}$/.test(code)) return showFormError(customerError, JOIN_ERROR_MESSAGES["bad-code"]);
  if (!socket.connected) return showFormError(customerError, JOIN_ERROR_MESSAGES.offline);

  joinCallBtn.disabled = true;
  joinCallBtn.textContent = "Joining…";
  // We move to the call screen only when the server confirms with "joined"
  // (a wrong code now shows an error here instead of "Connecting…" forever).
  const ok = await startCall(code, "customer");
  if (!ok) resetJoinButton();
});

function resetJoinButton() {
  joinCallBtn.disabled = false;
  joinCallBtn.textContent = "Join call";
}

document.getElementById("btn-end-call").addEventListener("click", () => {
  const role = currentRole;
  endCall();
  showScreen(role === "partner" ? "screen-home-partner" : "screen-home-customer");
});

// ---------- WebRTC + signaling ----------
const socket = io();

// ---------- Clock sync (for timing measurements) ----------
// Timing stamps come from three devices (speaker, server, listener) whose
// clocks differ. We estimate this device's offset from the server clock
// with a few pings (keeping the fastest round trip, NTP-style), so every
// stamp can be expressed in server time and compared across devices.
let clockOffsetMs = 0;
let clockRttMs = null;

function serverNow() {
  return Date.now() + clockOffsetMs;
}

function pingServerClock() {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const timer = setTimeout(() => resolve(null), 3000);
    socket.emit("time-sync", t0, (serverTime) => {
      clearTimeout(timer);
      const t1 = Date.now();
      resolve({ rtt: t1 - t0, offset: serverTime - (t0 + t1) / 2 });
    });
  });
}

async function syncClock() {
  let best = null;
  for (let i = 0; i < 5; i++) {
    const sample = await pingServerClock();
    if (sample && (!best || sample.rtt < best.rtt)) best = sample;
  }
  if (best) {
    clockOffsetMs = Math.round(best.offset);
    clockRttMs = best.rtt;
  }
}
socket.on("connect", syncClock);
setInterval(() => { if (socket.connected) syncClock(); }, 60000);
let pc = null;
let localStream = null;
let currentCallId = null;
let currentRole = null;
let peerId = null;
let peerLanguage = null; // the other person's chosen language — drives translation target
let isTranslating = false; // am I currently in an active "listening" segment
let translationLockedByOther = false;
let pendingCandidates = []; // ICE candidates that arrived before the offer/answer

// Plain { audio: true } gives the browser no hints, and on a lot of Android
// phones that means raw, un-echo-cancelled mic input — which is the usual
// cause of the other party sounding faint, hollow, or hearing themselves
// back. These constraints ask for the same processing every real calling
// app requests.
const AUDIO_CONSTRAINTS = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

// ICE servers (STUN + TURN) come from the server's environment via
// /api/config, so no credentials live in this file. STUN alone fails when
// one side is on mobile data behind carrier-grade NAT; TURN relays the
// audio in that case. If /api/config fails, fall back to Google's public
// STUN (works on the same network, may fail across mobile data).
const FALLBACK_RTC_CONFIG = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
let rtcConfigPromise = null;

function loadRtcConfig() {
  if (!rtcConfigPromise) {
    rtcConfigPromise = fetch("/api/config")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((cfg) => {
        serverTtsAvailable = Boolean(cfg && cfg.serverTts);
        return cfg && Array.isArray(cfg.iceServers) && cfg.iceServers.length ? { iceServers: cfg.iceServers } : FALLBACK_RTC_CONFIG;
      })
      .catch((err) => {
        console.warn("Could not load /api/config, using STUN only:", err);
        rtcConfigPromise = null; // retry on the next call
        return FALLBACK_RTC_CONFIG;
      });
  }
  return rtcConfigPromise;
}
loadRtcConfig();

function setCallStatus(text) {
  document.getElementById("call-status").textContent = text;
}

function setPulse(on) {
  document.getElementById("pulse-ring").classList.toggle("active", on);
}

// Make sure we hold a live microphone track (it may have been stopped for
// speech recognition, or never started).
async function ensureLiveMic() {
  const live = localStream && localStream.getAudioTracks().some((t) => t.readyState === "live");
  if (live) return localStream;
  localStream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS });
  return localStream;
}

// Build a fresh RTCPeerConnection. Called when a call starts, and again
// whenever the other person leaves or either side reconnects — a fresh
// connection on both ends is the only reliable way to re-establish audio.
async function createPeerConnection() {
  if (pc) { pc.close(); pc = null; }
  pendingCandidates = [];
  const rtcConfig = await loadRtcConfig();
  pc = new RTCPeerConnection(rtcConfig);
  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  const thisPc = pc;

  pc.ontrack = (event) => {
    const remoteAudio = document.getElementById("remote-audio");
    remoteAudio.srcObject = event.streams[0];
    remoteAudio.volume = 1;

    // Mobile Chrome can silently block autoplay of a stream that only
    // arrives via an async network event (not a direct click) — try to
    // play explicitly, and if it's blocked, surface a tap-to-enable
    // prompt rather than failing silently with no audio.
    remoteAudio.play().catch(() => {
      setTranslateBanner("Tap anywhere to enable audio");
      const unlock = () => {
        remoteAudio.play().catch(() => {});
        setTranslateBanner(null);
        document.removeEventListener("click", unlock);
        document.removeEventListener("touchend", unlock);
      };
      document.addEventListener("click", unlock);
      document.addEventListener("touchend", unlock);
    });
  };

  pc.onicecandidate = (event) => {
    if (event.candidate && peerId) {
      socket.emit("webrtc-signal", { to: peerId, data: { candidate: event.candidate } });
    }
  };

  // Audio path health: report drops instead of going silent.
  pc.onconnectionstatechange = () => {
    if (pc !== thisPc) return; // an old connection we've already replaced
    switch (pc.connectionState) {
      case "connected":
        setCallStatus("Connected");
        setPulse(true);
        break;
      case "disconnected":
        setCallStatus("Connection unstable — reconnecting…");
        setPulse(false);
        break;
      case "failed":
        setCallStatus("Call audio lost");
        setPulse(false);
        flashBanner("Audio connection failed. Tap End and start the call again. If one phone is on mobile data, the TURN relay may be down.", 6000);
        break;
    }
  };
}

// Returns true once the mic is on and the join request has been sent;
// false (with a message already shown) if the mic couldn't start.
async function startCall(callId, role) {
  currentCallId = callId;
  currentRole = role;
  document.getElementById("call-role-label").textContent = role;
  setCallStatus("Connecting…");
  captionsEl.innerHTML = "";
  setPeerPresent(false);

  try {
    localStream = null;
    await ensureLiveMic();
  } catch (err) {
    console.error("getUserMedia failed:", err);
    showFormError(role === "partner" ? partnerError : customerError, micErrorMessage(err));
    currentCallId = null;
    currentRole = null;
    return false;
  }

  await createPeerConnection();
  const myLanguage = sessionStorage.getItem("lami-language") || "en";
  const serverTtsLangs = await languagesNeedingServerVoice();
  socket.emit("join-call", { callId, role, language: myLanguage, serverTtsLangs });
  if (role === "partner") callCodeStatus.textContent = "Waiting for customer to join…";
  return true;
}

function stopMic() {
  if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
}

function endCall() {
  socket.emit("leave-call");
  abortRecognition();
  isTranslating = false;
  translationLockedByOther = false;
  if (pc) { pc.close(); pc = null; }
  stopMic();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  setPulse(false);
  setCallStatus("Connecting…");
  setTranslateBanner(null, { force: true });
  callCodeBox.hidden = true;
  createCallBtn.disabled = false;
  resetJoinButton();
  currentCallId = null;
  currentRole = null;
  peerId = null;
  peerLanguage = null;
}

socket.on("joined", async ({ others }) => {
  if (!currentCallId) return;
  if (currentRole === "customer") showScreen("screen-call");
  if (others.length > 0) {
    // I'm second to join -> I make the offer.
    peerId = others[0].id;
    peerLanguage = others[0].language || null;
    setPeerPresent(true);
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit("webrtc-signal", { to: peerId, data: { sdp: offer } });
    } catch (err) {
      console.error("Could not create offer:", err);
      flashBanner("Couldn't set up the call audio. Tap End and try again.", 4000);
    }
  }
});

socket.on("join-error", ({ reason }) => {
  const message = JOIN_ERROR_MESSAGES[reason] || "Couldn't join the call. Please try again.";
  const onCallScreen = document.getElementById("screen-call").classList.contains("active");
  const role = currentRole;
  endCall();
  if (onCallScreen) {
    // e.g. we reconnected after a network drop but the call had already ended
    showScreen(role === "partner" ? "screen-home-partner" : "screen-home-customer");
    showFormError(role === "partner" ? partnerError : customerError,
      reason === "call-not-found" ? "The call ended while you were offline." : message);
  } else {
    showFormError(role === "partner" ? partnerError : customerError, message);
  }
});

// Fires when the other person joins (or rejoins after a network drop).
// For the partner this is also what moves them off the "share this code"
// screen — we deliberately do NOT navigate to screen-call until this fires,
// so the partner can read the code out before the call UI takes over.
socket.on("peer-joined", ({ peerId: id, language }) => {
  peerId = id;
  peerLanguage = language || null;
  setPeerPresent(true);
  callCodeStatus.textContent = "Customer joined! Connecting…";
  setCallStatus("Connecting…");
  if (currentRole === "partner") showScreen("screen-call");
});

socket.on("peer-left", async ({ reason }) => {
  if (!currentCallId) return;
  peerId = null;
  setPeerPresent(false);
  setPulse(false);
  setCallStatus(reason === "disconnected" ? "Other person lost connection — waiting for them…" : "The other person left the call");
  // Get ready for them to come back: fresh connection, ready for a new offer.
  try {
    await ensureLiveMic();
    await createPeerConnection();
  } catch (err) {
    console.error("Could not reset the call after peer left:", err);
  }
});

socket.on("webrtc-signal", async ({ from, data }) => {
  if (!pc) return;
  peerId = from;
  try {
    if (data.sdp) {
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      // Candidates that arrived early can be applied now.
      for (const c of pendingCandidates) await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      pendingCandidates = [];
      if (data.sdp.type === "offer") {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("webrtc-signal", { to: from, data: { sdp: answer } });
      }
    } else if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      else pendingCandidates.push(data.candidate);
    }
  } catch (err) {
    console.error("Signaling error:", err);
    flashBanner("Call setup hit a problem. If you can't hear each other, tap End and start again.", 4000);
  }
});

// ---------- Your own connection to the server ----------
// If this phone's internet drops, the server removes us from the call.
// When it comes back, rejoin the same call automatically.
socket.on("disconnect", () => {
  if (!currentCallId) return;
  abortRecognition();
  isTranslating = false;
  translationLockedByOther = false;
  setPeerPresent(false);
  setCallStatus("You're offline — reconnecting…");
  setPulse(false);
});

socket.io.on("reconnect", async () => {
  if (!currentCallId) return;
  setCallStatus("Back online — rejoining…");
  try {
    await ensureLiveMic();
    await createPeerConnection();
    const myLanguage = sessionStorage.getItem("lami-language") || "en";
    const serverTtsLangs = await languagesNeedingServerVoice();
    socket.emit("join-call", { callId: currentCallId, role: currentRole, language: myLanguage, rejoin: true, serverTtsLangs });
  } catch (err) {
    console.error("Rejoin failed:", err);
    flashBanner(micErrorMessage(err), 5000);
  }
});

// ---------- Translation: Start speech / End speech cycle (STT -> MT -> TTS) ----------
const startSpeechBtn = document.getElementById("btn-start-speech");
const endSpeechBtn = document.getElementById("btn-end-speech");
const translateBanner = document.getElementById("translate-banner");
const translateBannerText = document.getElementById("translate-banner-text");
const captionsEl = document.getElementById("captions");

// Two kinds of banner text:
//  - state text ("Listening…", "Translating…") via setTranslateBanner()
//  - short-lived messages (errors, notices) via flashBanner(), which stay
//    up for their full duration even if a state change tries to clear the
//    banner — otherwise an error would vanish the instant the lock resets.
let flashTimer = null;

function showBanner(text) {
  translateBanner.hidden = false;
  translateBannerText.textContent = text;
}

function setTranslateBanner(text, { force = false } = {}) {
  if (!text) {
    if (flashTimer && !force) return; // let the current message finish
    clearTimeout(flashTimer);
    flashTimer = null;
    translateBanner.hidden = true;
    return;
  }
  clearTimeout(flashTimer);
  flashTimer = null;
  showBanner(text);
}

function flashBanner(text, ms = 3000) {
  clearTimeout(flashTimer);
  showBanner(text);
  flashTimer = setTimeout(() => {
    flashTimer = null;
    translateBanner.hidden = true;
  }, ms);
}

// Start speech is only usable when someone is on the other end, nobody
// else holds the lock, and this browser can recognise speech.
let peerPresent = false;
function setPeerPresent(present) {
  peerPresent = present;
  refreshSpeechButtons();
  if (present && !SpeechRecognition) {
    flashBanner("This browser can't recognise speech, so Start speech is off. Use Chrome or Edge to speak; you'll still hear translations here.", 6000);
  }
}

function refreshSpeechButtons() {
  const canStart = peerPresent && !isTranslating && !translationLockedByOther && Boolean(SpeechRecognition);
  startSpeechBtn.disabled = !canStart;
  endSpeechBtn.disabled = !isTranslating;
}

function addCaption(original, translated, mine) {
  const bubble = document.createElement("div");
  bubble.className = "caption-bubble " + (mine ? "mine" : "theirs");
  // textContent, not innerHTML: recognised speech and API output are
  // untrusted text and must never be rendered as HTML.
  const originalEl = document.createElement("div");
  originalEl.className = "caption-original";
  originalEl.textContent = original;
  const translatedEl = document.createElement("div");
  translatedEl.className = "caption-translated";
  translatedEl.textContent = translated;
  bubble.append(originalEl, translatedEl);
  captionsEl.appendChild(bubble);
  captionsEl.scrollTop = captionsEl.scrollHeight;
}

// Speech recognition setup (Chrome/Edge Web Speech API — this is the STT step)
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognizer = null;
let recognizedTranscript = "";

// Language codes for Chrome's speech recognition and voices. Whether a
// given phone actually has each one (especially a voice) varies by device
// — check.html shows what the current device supports.
const BCP47_BY_LANG = {
  hi: "hi-IN",
  en: "en-IN",
};

function langToBcp47(lang) {
  return BCP47_BY_LANG[lang] || "en-IN";
}

// On phones, Chrome will not let WebRTC's live mic capture and the
// Speech Recognition mic capture run at the same time — only one can
// hold the microphone hardware. So while translating, we fully release
// the call's mic track, run recognition, then re-acquire a fresh mic
// track and swap it back into the live call via replaceTrack().
async function releaseCallMicForRecognition() {
  if (!localStream) return;
  localStream.getAudioTracks().forEach((t) => t.stop());
}

async function reacquireCallMic() {
  if (!pc || !currentCallId) return; // call already ended
  try {
    if (localStream) localStream.getTracks().forEach((t) => t.stop());
    const newStream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS });
    const newTrack = newStream.getAudioTracks()[0];
    const sender = pc && pc.getSenders().find((s) => s.track === null || (s.track && s.track.kind === "audio"));
    if (sender) await sender.replaceTrack(newTrack);
    localStream = newStream;
  } catch (err) {
    console.error("Could not reacquire microphone after translation:", err);
    flashBanner("Mic reconnect failed — you may need to rejoin the call.", 2500);
  }
}

// True while the user has deliberately tapped "stop" — lets us tell the
// difference between "recognition ended because we asked it to" and
// "recognition ended on its own" (a short pause, a dip in the network
// used for cloud recognition, etc.).
let stoppingDeliberately = false;

// Timing for the current turn (server-clock ms). See clock sync above.
let turnTiming = {};

// Safety cap: if nobody taps "End speech", auto-finalize after this long
// so a stuck/noisy session can't run away into a huge garbled transcript
// (see the "smile smile mayonnaise..." case — that got as bad as it did
// because the recognizer was left running a long time uninterrupted).
const MAX_LISTEN_MS = 12000;
let maxListenTimer = null;

async function startRecognition(spokenLang) {
  recognizedTranscript = "";
  turnTiming = {};
  stoppingDeliberately = false;
  if (!SpeechRecognition) {
    // Release the lock straight away; previously it stayed held for 20 s.
    socket.emit("translate-cancel", { callId: currentCallId });
    flashBanner("Speech recognition isn't supported in this browser. Use Chrome or Edge.", 4000);
    return;
  }

  // Give the browser a beat to fully release the call's mic track before
  // requesting it again for recognition — starting immediately after
  // stop() can still trigger "cannot record now" on some phones.
  await releaseCallMicForRecognition();
  await new Promise((r) => setTimeout(r, 300));

  launchRecognizer(spokenLang);
}

// Some Android speech-recognition builds don't cleanly finalize an
// utterance once — they keep re-finalizing a GROWING guess of the same
// sentence: "where" (final), then "where is" (final), then "where is my
// food" (final). Naively appending every "final" segment is what produced
// "where where is where is my where is my food". This merges a new final
// segment in correctly: if it's just a longer version of what we already
// have, REPLACE; if it's a shorter/stale echo of what we have, ignore it;
// only APPEND when it's genuinely new content after a real pause.
function mergeFinalSegment(rawSegment) {
  const seg = rawSegment.trim();
  if (!seg) return;
  const prev = recognizedTranscript.trim();
  if (!prev) {
    recognizedTranscript = seg;
    return;
  }
  const prevLower = prev.toLowerCase();
  const segLower = seg.toLowerCase();
  if (segLower === prevLower) return;
  if (segLower.startsWith(prevLower)) {
    recognizedTranscript = seg;
  } else if (prevLower.startsWith(segLower)) {
    // stale/shorter revision arriving after a longer one — ignore
  } else {
    recognizedTranscript = prev + " " + seg;
  }
}

// Recognition errors that end the attempt (as opposed to a mishearing).
const LANGUAGE_NAMES = { hi: "Hindi", en: "English" };
const RECOGNITION_FATAL_ERRORS = {
  "not-allowed": "Speech recognition is blocked — allow microphone access for this site and try again.",
  "service-not-allowed": "Speech recognition is turned off in this browser. Use Chrome with Google speech services enabled.",
  network: "Speech recognition needs internet — check your connection and try again.",
  "audio-capture": "Couldn't use the microphone for speech — close other apps using it and try again.",
  "language-not-supported": (lang) => `This device can't recognise ${LANGUAGE_NAMES[lang] || lang} speech.`,
};

// Stop listening without sending anything, free the lock, show why.
function failRecognition(message) {
  abortRecognition();
  socket.emit("translate-cancel", { callId: currentCallId });
  flashBanner(message, 4500);
}

// Stop the recognizer silently (no send). Safe to call any time.
function abortRecognition() {
  clearTimeout(maxListenTimer);
  stoppingDeliberately = true;
  if (recognizer) {
    recognizer.onend = null;
    recognizer.onresult = null;
    recognizer.onerror = null;
    try { recognizer.abort(); } catch {}
    recognizer = null;
  }
}

function launchRecognizer(spokenLang) {
  recognizer = new SpeechRecognition();
  recognizer.lang = langToBcp47(spokenLang);
  recognizer.continuous = true;
  recognizer.interimResults = true;

  recognizer.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) mergeFinalSegment(transcript);
      else interim += transcript;
    }
    // Show what's being heard live, so the speaker can tell recognition is
    // actually working (and catch a mishearing early) instead of talking
    // into what feels like a dead button.
    const preview = (recognizedTranscript + " " + interim).trim();
    if (preview) setTranslateBanner(preview);
  };

  recognizer.onerror = (e) => {
    console.warn("Speech recognition error:", e.error);
    // "no-speech" just means a moment of silence and "aborted" means we
    // stopped it ourselves — neither is worth interrupting the user for.
    if (e.error === "no-speech" || e.error === "aborted") return;
    const fatal = RECOGNITION_FATAL_ERRORS[e.error];
    if (fatal) {
      failRecognition(typeof fatal === "function" ? fatal(spokenLang) : fatal);
    } else {
      setTranslateBanner("Couldn't hear you clearly — keep going, still listening…");
    }
  };

  // If it ends on its own (Android sometimes cuts continuous recognition
  // short), treat that exactly like the user tapped "End speech": finalize
  // and send whatever was captured, rather than silently relistening
  // (relistening mid-utterance is what caused overlapping/duplicate text
  // in an earlier version of this).
  recognizer.onend = () => {
    clearTimeout(maxListenTimer);
    if (!stoppingDeliberately && isTranslating) {
      turnTiming.tRelease = serverNow();
      turnTiming.endedBy = "auto";
      finishRecognitionAndSend();
    }
  };

  try {
    recognizer.start();
  } catch (err) {
    console.error("recognizer.start() failed:", err);
    failRecognition("Couldn't start listening — please try again.");
    return;
  }
  clearTimeout(maxListenTimer);
  maxListenTimer = setTimeout(() => {
    if (isTranslating) {
      setTranslateBanner("That's a long one — sending what we've got…");
      requestEndSpeech("timer");
    }
  }, MAX_LISTEN_MS);
}

function finishRecognitionAndSend() {
  stoppingDeliberately = true;
  clearTimeout(maxListenTimer);
  turnTiming.tSttDone = serverNow(); // final transcript ready
  const text = recognizedTranscript.trim();
  if (!text) {
    flashBanner("Didn't catch anything — try again.", 1500);
    socket.emit("translate-cancel", { callId: currentCallId });
    return;
  }
  const myLang = sessionStorage.getItem("lami-language") || "en";
  // Translate INTO whatever language the other person on the call
  // actually picked (now that there are 5 languages, not just a
  // Hindi<->English toggle). Fall back to the old toggle only if we
  // somehow never learned the peer's language.
  const toLang = peerLanguage || (myLang === "hi" ? "en" : "hi");
  sendForTranslation(text, myLang, toLang);
}

function stopRecognitionAndSend() {
  if (!recognizer) return;
  stoppingDeliberately = true;
  clearTimeout(maxListenTimer);
  recognizer.onend = () => finishRecognitionAndSend();
  recognizer.stop();
}

function requestEndSpeech(endedBy = "button") {
  if (!isTranslating) return;
  // "Release" moment: when the speaker said they're done.
  turnTiming.tRelease = serverNow();
  turnTiming.endedBy = endedBy;
  endSpeechBtn.disabled = true; // prevent a double-tap while we're wrapping up
  stopRecognitionAndSend();
}

// Two explicit buttons instead of one press/hold or tap-toggle button —
// less ambiguous about what state you're in, and there's no risk of a
// mistimed tap being read as the wrong half of a toggle.
startSpeechBtn.addEventListener("click", (e) => {
  e.preventDefault();
  if (translationLockedByOther || isTranslating || !peerPresent) return;
  if (!socket.connected) return flashBanner("You're offline — wait until you're reconnected.", 3000);
  socket.emit("translate-start", { callId: currentCallId });
});

endSpeechBtn.addEventListener("click", (e) => {
  e.preventDefault();
  requestEndSpeech();
});

const DENIED_MESSAGES = {
  "other-party-translating": "Other party is translating — please wait.",
  "no-peer": "Wait for the other person to join first.",
  "not-in-call": "You're not connected to this call any more — tap End and rejoin.",
};
socket.on("translate-denied", ({ reason } = {}) => {
  flashBanner(DENIED_MESSAGES[reason] || DENIED_MESSAGES["other-party-translating"], 2500);
});

socket.on("translate-started", ({ by }) => {
  const iAmHolding = by === socket.id;
  isTranslating = iAmHolding;
  translationLockedByOther = !iAmHolding;

  if (iAmHolding) {
    // The call's raw audio track gets released inside startRecognition()
    // (phones won't let WebRTC and Speech Recognition hold the mic at
    // the same time), so the other party naturally stops hearing us
    // the moment recognition takes over.
    refreshSpeechButtons();
    setTranslateBanner("Listening…");
    const myLang = sessionStorage.getItem("lami-language") || "en";
    startRecognition(myLang);
  } else {
    refreshSpeechButtons();
    setTranslateBanner("Other party is speaking — translating…");
  }
});

socket.on("translate-processing", () => {
  setTranslateBanner("Translating…");
});

// What each side sees when a translation round ends without success.
// (The speaker also gets a specific reason from the HTTP response.)
const ENDED_MESSAGES = {
  timeout: { mine: "Took too long — the turn timed out. Please try again.", theirs: "Their turn timed out." },
  quota: { mine: null, theirs: "Their message couldn't be translated (free limit reached)." },
  error: { mine: null, theirs: "Their message couldn't be translated — they may try again." },
};

socket.on("translate-ended", async ({ reason } = {}) => {
  const wasHolding = isTranslating;
  if (wasHolding && reason === "timeout") abortRecognition();
  isTranslating = false;
  translationLockedByOther = false;
  refreshSpeechButtons();
  setTranslateBanner(null);

  const msg = ENDED_MESSAGES[reason] && ENDED_MESSAGES[reason][wasHolding ? "mine" : "theirs"];
  if (msg) flashBanner(msg, 3500);

  // Only the person who held the button had their mic track stopped —
  // bring the live call audio back for them now that translation is done.
  if (wasHolding) await reacquireCallMic();
});

socket.on("translate-mode-stopped", () => {
  setTranslateBanner(null);
});

// Receiving side: get the translated text and speak it aloud (TTS step)
socket.on("translated-text", async (msg) => {
  const { id, from, original, translated, fromLang, translatedLang, timing, provider } = msg;
  const mine = from === socket.id;
  addCaption(original, translated, mine);
  if (mine) return;

  const tReceived = serverNow();
  const tts = await speakText(translated, translatedLang, id);

  // This device knows when the voice started, so it completes the timing
  // row and shares it with both people in the call.
  socket.emit("utterance-complete", buildTimingRow({ id, original, translated, fromLang, translatedLang, timing, tReceived, tts, provider }));
});

// Turn raw server-clock stamps into per-stage durations (ms).
function buildTimingRow({ id, original, translated, fromLang, translatedLang, timing = {}, tReceived, tts, provider }) {
  const d = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round(b - a)) : null);
  return {
    id,
    at: new Date().toISOString(),
    speakerRole: currentRole === "partner" ? "customer" : "partner",
    fromLang,
    toLang: translatedLang,
    original,
    translated,
    endedBy: timing.endedBy || null,
    sttMs: d(timing.tRelease, timing.tSttDone),          // recognition finalising after release
    uploadMs: d(timing.tRequestSent, timing.tServerRecv), // speaker -> server
    translateMs: d(timing.tMtStart, timing.tMtDone),      // MyMemory API
    deliveryMs: d(timing.tBroadcast, tReceived),          // server -> listener
    ttsStartMs: tts.tStart ? d(tReceived, tts.tStart) : null, // until voice starts
    totalMs: tts.tStart ? d(timing.tRelease, tts.tStart) : null, // release -> voice starts
    translator: provider || null,                       // "microsoft" | "mymemory"
    ttsStatus: tts.status,
    voice: tts.voice || null,
    clockRttMs,
  };
}

// Every finished row (from either direction) lands here on both devices.
socket.on("utterance-logged", (row) => {
  if (window.LamiTest) window.LamiTest.addRow(row);
});

// Chrome often returns an EMPTY voice list on the very first call to
// getVoices() — voices load asynchronously and fire a 'voiceschanged'
// event once ready. Calling speak() before that finishes can silently
// produce no sound at all (no error, nothing audible) if no matching
// voice is available yet. This waits for voices to be ready first.
let voicesReadyPromise = null;
function waitForVoices() {
  if (voicesReadyPromise) return voicesReadyPromise;
  voicesReadyPromise = new Promise((resolve) => {
    const existing = window.speechSynthesis.getVoices();
    if (existing.length > 0) return resolve(existing);
    window.speechSynthesis.onvoiceschanged = () => resolve(window.speechSynthesis.getVoices());
    // Fallback in case 'voiceschanged' never fires on this browser.
    setTimeout(() => resolve(window.speechSynthesis.getVoices()), 1000);
  });
  return voicesReadyPromise;
}

// Speaks the text and resolves with what happened, for the timing log:
// { status: "spoke" | "spoke-server" | "no-voice" | "unsupported" | "error" | "no-start",
//   tStart (server-clock ms when the voice started), voice }
async function speakText(text, lang, id) {
  if (!("speechSynthesis" in window)) {
    if (serverTtsAvailable && id) return speakViaServer(id, lang);
    console.warn("This browser does not support speech synthesis (TTS).");
    flashBanner("This browser can't speak translations — read the caption instead.", 3500);
    return { status: "unsupported" };
  }
  const targetBcp47 = langToBcp47(lang);
  const voices = await waitForVoices();
  // Prefer an exact language match; fall back to a matching language
  // family (e.g. any "en-*" voice) rather than failing silently.
  const voice = findLocalVoice(lang, voices);

  // No voice in this browser: use the server voice if it's set up.
  if (!voice && serverTtsAvailable && id) return speakViaServer(id, lang);

  if (!voice) {
    console.warn(`No TTS voice available for "${targetBcp47}" on this device/browser.`);
    // Voices vary by browser and phone; Microsoft Edge offers the most.
    flashBanner(`No ${LANGUAGE_NAMES[lang] || lang} voice in this browser — showing text only. Try Microsoft Edge, or install the voice on the phone.`, 4500);
    // Don't call speak() with no voice at all — on some Android builds this
    // does nothing audible anyway, so skip straight to just showing text
    // (the caption bubble already has it) instead of a silent no-op call.
    return { status: "no-voice" };
  }

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = targetBcp47;
  if (voice) utterance.voice = voice;
  // Force max volume and a touch slower than default — on a phone that's
  // also mid-WebRTC-call, the OS often routes page audio through the
  // earpiece/communication channel at a lower level than normal media
  // playback, which is what tends to make the translated voice hard to
  // hear even though nothing is actually broken. This is the software-side
  // fix; the other half is making sure the phone isn't in earpiece mode —
  // put it on speaker before the demo.
  utterance.volume = 1;
  utterance.rate = 0.92;
  // Report back once the voice starts (or fails, or never starts).
  let settle;
  const result = new Promise((resolve) => { settle = resolve; });
  let settled = false;
  const finish = (r) => { if (!settled) { settled = true; settle({ voice: voice.name, ...r }); } };
  const noStartTimer = setTimeout(() => finish({ status: "no-start" }), 8000);
  utterance.onstart = () => { clearTimeout(noStartTimer); finish({ status: "spoke", tStart: serverNow() }); };
  utterance.onerror = (e) => {
    console.error("Speech synthesis error:", e.error);
    clearTimeout(noStartTimer);
    finish({ status: "error" });
    // "interrupted"/"canceled" just mean a newer message replaced this one.
    if (e.error !== "interrupted" && e.error !== "canceled") {
      flashBanner("Couldn't play the translated voice — read the caption instead.", 3500);
    }
  };
  console.log(`Speaking (${targetBcp47}):`, text);
  // IMPORTANT: calling speechSynthesis.speak() in the same tick right
  // after cancel() is a known Chrome bug — the new utterance gets
  // silently dropped with no error and no sound at all. Only cancel if
  // something is actually mid-speech, and give it a beat to actually stop
  // before queuing the next one.
  if (window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel();
    await new Promise((r) => setTimeout(r, 120));
  }
  window.speechSynthesis.speak(utterance);
  return result;
}

// Fetch the server-made audio for translation `id` and play it.
// Resolves like speakText: { status: "spoke-server" | "error" | "no-start", tStart, voice }
async function speakViaServer(id, lang) {
  let res;
  try {
    const q = new URLSearchParams({ callId: currentCallId || "", socketId: socket.id || "" });
    res = await fetch(`/api/tts/${encodeURIComponent(id)}?${q}`);
  } catch {
    flashBanner("Couldn't load the translated voice — read the caption instead.", 3500);
    return { status: "error" };
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    flashBanner(body.error === "tts-quota"
      ? "Voice limit reached for this month — read the caption instead."
      : "Couldn't load the translated voice — read the caption instead.", 3500);
    return { status: "error" };
  }
  const voice = res.headers.get("X-Lami-Voice") || "server voice";
  const url = URL.createObjectURL(await res.blob());

  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve({ voice, ...r }); } };
    const noStartTimer = setTimeout(() => finish({ status: "no-start" }), 10000);
    ttsAudio.onplaying = () => { clearTimeout(noStartTimer); finish({ status: "spoke-server", tStart: serverNow() }); };
    ttsAudio.onerror = () => {
      clearTimeout(noStartTimer);
      finish({ status: "error" });
      flashBanner("Couldn't play the translated voice — read the caption instead.", 3500);
    };
    ttsAudio.onended = () => URL.revokeObjectURL(url);
    ttsAudio.src = url;
    ttsAudio.volume = 1;
    ttsAudio.play().catch((err) => {
      if (err && err.name === "NotAllowedError") {
        // The phone blocked autoplay: play on the next tap instead.
        setTranslateBanner("Tap anywhere to hear the translation");
        const unlock = () => {
          document.removeEventListener("click", unlock);
          document.removeEventListener("touchend", unlock);
          setTranslateBanner(null, { force: true });
          ttsAudio.play().catch(() => finish({ status: "error" }));
        };
        document.addEventListener("click", unlock);
        document.addEventListener("touchend", unlock);
      }
    });
  });
}

const TRANSLATE_ERROR_MESSAGES = {
  "translation-quota": "Free translation limit reached — try again later.",
  "translation-failed": "Translation service didn't respond — please try again.",
  "translation-untranslated": "Couldn't translate that phrase — try saying it a little differently.",
  "invalid-request": "That was too long to translate — try a shorter sentence.",
  "lock-expired": "Took too long — your turn timed out. Please try again.",
  "no-call": "This call has ended.",
  "not-in-call": "You're not connected to this call any more — tap End and rejoin.",
  network: "Translation failed — check your internet connection.",
};

async function sendForTranslation(text, fromLang, toLang) {
  let errorCode = null;
  try {
    const res = await fetch("/api/translate-text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callId: currentCallId,
        text,
        fromLang,
        toLang,
        socketId: socket.id,
        timing: { ...turnTiming, tRequestSent: serverNow() },
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      errorCode = body.error || "translation-failed";
    }
  } catch (err) {
    console.error("Translation request failed", err);
    errorCode = "network";
  }

  if (errorCode) {
    // The server already released the lock for its own errors; this covers
    // the network case where the request never arrived.
    if (errorCode === "network") socket.emit("translate-cancel", { callId: currentCallId });
    flashBanner(TRANSLATE_ERROR_MESSAGES[errorCode] || TRANSLATE_ERROR_MESSAGES["translation-failed"], 3000);
  }
}
