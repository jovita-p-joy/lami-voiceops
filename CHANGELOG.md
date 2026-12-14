# Changelog

## v16 — English + Hindi only, reliable translation

### Languages
- **Only English and Hindi** now. Tamil and Malayalam removed from the app, Device check, test mode,
  server and docs (Kannada and Telugu were already gone). The server rejects any other language code.

### Translation you can rely on
- **Microsoft Translator (Azure) is the main translator** when `AZURE_TRANSLATOR_KEY` is set
  (free tier: 2 million characters/month). Neural translation, better and faster than MyMemory for Hindi.
- **MyMemory is the automatic backup.** If Microsoft fails, times out, hits its limit, or returns the wrong
  language, MyMemory is tried at once. The speaker only sees an error if both fail.
- **MyMemory retries once with a tidied sentence.** Speech recognition gives "where are you right now";
  MyMemory had a bad stored entry for exactly that (it came back untranslated in the first real test).
  The retry sends "Where are you right now?", which gets a real machine translation.
- Every result must still be mostly in the listener's script (Devanagari / Latin) before it's spoken.
- Without a Microsoft key the app works as before (MyMemory, now with the retry).

### Visibility
- Each translated sentence records **which translator** handled it: new `translator` column in the CSV,
  shown per sentence and as a count in the test panel ("Translated by: Microsoft 9 · MyMemory 1").
- `/health` lists the active translators and whether the server voice is on.

### Docs
- DEPLOY.md Part D: creating the free **Translator** resource (recommended) and the Speech resource (optional).
- README: languages, call-flow rules (two translators, tidied retry), results note, stack, limitations,
  test counts; diagrams and screenshots updated.

### Verified
- **97/97 server tests** (new: Microsoft request format; 6 Microsoft failure modes falling back to MyMemory;
  both failing; no key; Hindi → English via Microsoft; MyMemory tidied retry incl. the real case; no retry
  when already tidy or on quota; tidySentence; removed languages rejected).
- **74/74 browser checks**: browser tests now run with a fake Microsoft Translator, check the translator is
  recorded, and the server-voice test uses a browser with no Hindi voice.
- Not testable here: the real Microsoft Translator service (needs your key). The request follows its
  documented v3.0 format (key + region headers, `[{"Text": ...}]` body).

## v15.2 — clean dependencies

- `npm audit` reported 2 high-severity warnings in `ws`, used only by the test client
  (`socket.io-client`, a dev dependency). The running app was never affected (0 vulnerabilities).
  Updated with `npm audit fix`: now 0 vulnerabilities in total. 85/85 server tests pass.

## v15.1 — Tamil ↔ Malayalam voice fix

Reported: Tamil ↔ English and Malayalam ↔ Hindi spoke fine, but **Tamil ↔ Malayalam showed a caption
and played no voice, in both directions**.

- A simulated Tamil ↔ Malayalam call with no local voices worked (server voice played both ways), so the
  app flow was fine. The likely cause is the translation itself: for this pair, MyMemory can return text
  that is **still mostly in the source script** with a few words changed. It looks translated in a
  caption, but a Malayalam voice can't read Tamil letters (and vice versa), so it plays silence.
- **Stricter check:** at least **half the letters** must be in the target script (it used to be any one
  letter). Normal mixed text like "आपका Swiggy ऑर्डर" or "OTP 1234 बताइए" still passes.
- **Retry through English:** if a direct translation between two non-English languages fails the
  check, Lami translates source → English → target (e.g. Tamil → English → Malayalam). Pairs with
  English are unaffected.
- If both routes fail, the speaker sees "Couldn't translate that phrase — try saying it a little
  differently" instead of silence.
- Tests: 85/85 server (5 new: script share, English routing used/not used/also fails), 73/73 browser.
  The browser tests' fake translator now returns mostly target-script text, like a real translation.

## v15 — Server voice: translations are spoken in any browser

Found in testing: on the same Windows laptop, **Chrome has no Tamil or Malayalam voice, but Edge does**.
The app can't add voices to a browser, so the server now makes the voice when the browser can't.

### How it works
- When the listener's browser **has** a voice for the language, it's used as before (instant, free).
- When it **doesn't**, the server generates the speech with **Azure Speech** neural voices
  (Tamil: Pallavi, Malayalam: Sobhana, Hindi: Swara, English: Neerja) and the phone plays it as audio.
  Same result in Chrome, Edge, Android and Windows.
- Each device tells the server, when it joins, which languages it has no voice for. The server
  starts making that audio as soon as the translation is ready, so it's waiting when the phone asks.
- Audio is cached (200 most recent), so repeated phrases ("Where are you?") are instant.
- Audio unlocking on the Start/Join tap, so phones don't block playback later. If a phone still blocks
  it, a "Tap anywhere to hear the translation" prompt appears.
- **Off unless configured**: set `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` (free tier: 0.5 million
  characters/month). Without them, behaviour is exactly as before.

### Safety
- Audio is requested **by translation id, never by text**: only someone in the call can fetch it, and
  only for a sentence translated in that call (last 20 kept). So it can't be used as a free TTS service.
- The Device check endpoint only speaks the fixed sample sentence.
- The Azure key lives only on the server (`.env` / Render settings).

### Device check
- New **Server voice** column with a Play button per language; the copied table includes it.

### Test mode
- `voice_status` = `spoke-server` when the server voice was used; the voice name is recorded.

### Docs
- DEPLOY.md **Part D**: creating a free Azure Speech resource, step by step.
- README: language table, failure handling, stack, limitations and test counts updated.

### Verified
- **80/80 server tests** (19 new): voice on/off by config, correct voice and request format per language,
  advance preparation only when needed, caching, SSML escaping, access rules (outsider 403, unknown id 404,
  another call's id 404), Azure failures (bad key, quota, timeout, empty audio), failures not cached,
  device-check voice.
- **73/73 browser checks** (14 new in `voice.e2e.js`): a browser with only English/Hindi voices gets the
  Tamil translation as **real audio from the server**, the English direction still uses the local
  voice, and the Device check plays the Tamil server voice.
- Not testable here: the real Azure service (needs your key). The request format follows Azure's
  REST API (key header, SSML body, MP3 output).

### Also kept
- Small wording changes made after v14 (not in this chat): "use Chrome or Edge" hints in the app,
  Device check and README.

## v14 — Batch 5: README, diagrams, deploy (plan items #5, #6, #10)

### Languages: now English, Hindi, Malayalam, Tamil
- **Removed Kannada** (MyMemory returned errors for Kannada; no voice on the test devices) and
  **Telugu** (no voice on the test devices), based on real Device check results.
- Server only accepts `en`, `hi`, `ml`, `ta`; an old stored Kannada/Telugu choice is forgotten.

### Docs
- **README.md**: problem, features, architecture diagram, translated-turn sequence diagram,
  **call flow rules** with the reason for each, first-run results (1.55 s average, per-stage
  breakdown, accuracy), language support table, failure handling, testing, run locally,
  tech stack, limitations, future work.
- **docs/**: real screenshots of the app (phone size, using the real first-run sentences and
  timings), plus `architecture.png/.svg` and `translation-turn.png/.svg` for the report.
  Both diagrams were checked with the Mermaid renderer, so they display on GitHub.
- **DEPLOY.md**: GitHub + Render, step by step for Windows PowerShell.
- **DEMO.md**: 60-second demo video shot list and voice-over.

### Deploy
- **render.yaml**: one free Render web service (build/start from `server/`, health check `/health`,
  Node 22, settings prompted on first deploy).
- `.node-version` pins Node 22.

### Fix
- Language cards stretched to fill the screen when there were fewer options. They're normal size now.

### Verified
- 61/61 server tests, 59/59 browser checks (call, timing, layout).
- README: every linked file and anchor exists.

## v13 — Batch 4: automated tests (plan item #9)

### Server tests: `cd server && npm test`
**61 tests**, built-in Node test runner (no extra tools), about 5 seconds, run against the real server
on a random port with a fake translation service:

| File | Tests | Covers |
|---|---|---|
| `signaling.test.js` | 16 | join, wrong/bad/full/taken codes, case-insensitive codes, offer/answer/ICE relay, no relay to or from outsiders, End, drops, rejoin, room clean-up |
| `lock.test.js` | 9 | speaking turn: take, deny, no-peer, outsiders, cancel, only holder cancels, timeout auto-release, release on leave/disconnect |
| `translate.test.js` | 20 | happy path with timing stamps, MyMemory params, client timing sanitised, same-language skip, 404/403/409 permissions, 4 validation cases, 8 MyMemory failures (quota ×3, HTTP 500, error status, empty, timeout, **English sent back for Hindi**), alternative-match fallback |
| `http.test.js` | 9 | /health, /api/config (STUN only / TURN / half-configured TURN), /api/check-translate, clock sync, timing-row relay and its guards, frontend served |
| `unit.test.js` | 6 | script check for all 6 languages, MyMemory parsing and error codes, input validation |

Ran 3 times in a row with no flaky failures.

### Browser tests (optional): `cd e2e && npm install && npx playwright install chromium && npm test`
**59 checks** in headless Chrome with fake microphones, against a real server:
- `call.e2e.js` (24): real WebRTC call with audio flowing, wrong code, recognition failure,
  network drop and auto-rejoin, End and rejoin, blocked mic, caption HTML safety
- `timing.e2e.js` (32): per-stage timing with one browser's clock 7 s fast, both directions,
  auto-end, ✓/✗ marking, CSV export, log persistence, device check page
- `layout.e2e.js` (3): buttons stay on screen with 20 captions at three screen sizes
Set `CHROME_PATH` to use your installed Chrome instead of downloading one.

### GitHub Actions
- `.github/workflows/test.yml`: server tests on Node 20 and 22, then browser tests, on every push.
  Layout screenshots are saved as a build artifact.

### Server change
- Speaking-turn timeout is now configurable (`LOCK_TIMEOUT_MS`, default 20 s) so the timeout
  test runs in under a second.

## v12.1 — fixes from the first real-phone test run

- **End speech button disappeared after ~9 captions.** The call screen grew with every
  caption and pushed the buttons off the bottom. (Sentence 10 in the test log shows
  `ended_by = timer`: the 12 s auto-stop sent it because End speech couldn't be reached.)
  Now the buttons stay pinned and only the captions scroll. Checked at 390×700, 360×620 and
  laptop size with 20 captions.
- **Untranslated text was spoken as a "translation".** MyMemory returned
  "where are you right now" → "Where are you right now" (English) for en → hi in sentences 1–2.
  The server now checks the result is in the target language's script
  (Devanagari/Kannada/Tamil/Telugu/Malayalam/Latin). If not, it uses one of MyMemory's
  alternative matches; if none is valid, the speaker sees "Couldn't translate that phrase —
  try saying it a little differently" and nothing wrong is spoken.
- Regression: 32/32 Batch 3, 24/24 Batch 2 browser checks and 30/30 server checks pass.

## v12 — Batch 3: measurement (plan items #1, #2, #8)

### Malayalam
- Added Malayalam (മലയാളം) as a sixth language: speech recognition `ml-IN`, voice, translation.
  Whether a phone has a Malayalam *voice* varies; see Device check.

### Test mode (open the app with `?test=1`)
- **Test** button on the call screen opens a panel with:
  - every translated sentence, in both directions, with its per-stage timing
  - **average and median per stage**, including the headline *total* (End speech → voice starts)
  - **✓ / ✗ marking** per sentence: *heard right?* and *translation right?*, with running accuracy
  - language pairs tested so far
  - **Export CSV**: one row per sentence, all stages and marks, opens correctly in Excel
    including Hindi/Malayalam text
- The log is kept on the device across reloads (Clear log button to reset).
- Off by default; normal users never see it.

### How timing is measured
- Stages: speech-to-text finalising, upload, translation API, delivery, voice start, total.
- Three devices' clocks don't agree, so each device syncs to the server clock (NTP-style,
  best of 5 pings, re-synced every minute) and every timestamp is in server time.
- The listener's device completes the row (it knows when the voice started) and shares it,
  so **either device can export the full log**.
- Voice outcome recorded: `spoke`, `no-voice`, `error`, `no-start`.

### Device check page (`/check.html`)
- For each of the 6 languages on *this* device: speech recognition (live test), voice
  available (with a sample to play), translation (checks a fixed sample sentence).
- **Copy results as table**, ready for the README.
- New server endpoint `GET /api/check-translate?to=xx`, which only translates a fixed
  sentence, so it can't be misused as a free translator.

### Testing guide
- New `TESTING.md`: step-by-step protocol, 20 delivery-call test sentences (English + Hindi),
  what each timing column means, and what to send back.

### Other
- `MYMEMORY_URL` setting (for automated tests only).
- Language list scrolls on short screens.

### Verified
- **32/32 browser checks**, two headless Chrome browsers running the real app, with the
  speech APIs stubbed (headless Chrome can't run them) and a fake translation service
  that takes 200 ms:
  - The customer's clock was set **7 s fast**; clock sync measured −7000 ms and every
    stage still came out right (delivery 2–5 ms, not 7 s).
  - The stub delays (STT 250 ms, translation ~200 ms, voice 120 ms) were measured
    correctly, and total = sum of stages.
  - Both directions, auto-ended turns, ✓/✗ marking, CSV download (Hindi text, Excel BOM),
    log survives reload, Device check table, test mode hidden by default.
- Regression: **24/24** Batch 2 browser checks and **30/30** server checks still pass.

## v11 — Batch 2: failure handling (plan item #3)

Every failure now shows a clear on-screen message instead of hanging or going silent.

### Starting / joining a call
| Situation | Before | Now |
|---|---|---|
| Microphone blocked | Uncaught error, nothing happens | "Microphone access is blocked. Tap the lock icon…" and the button works again |
| No mic / mic busy / page not on https | Same | Specific message for each |
| Customer enters a wrong code | Stuck on "Connecting…" forever | "No call found with that code…" and stays on the join screen |
| Third person tries to join | Joins and breaks the call | "That call already has two people in it." |
| Server unreachable | Nothing happens | "Can't reach the Lami server — check your internet." |
| Two partners get the same random code | Second partner joins as the "customer" | Refused; partner taps Start new call again |

### During a call
| Situation | Now |
|---|---|
| Other person taps End | "The other person left the call"; Start speech turns off; ready for them to rejoin |
| Other person's internet drops | "Other person lost connection — waiting for them…"; call reconnects automatically when they're back |
| Your own internet drops | "You're offline — reconnecting…", then rejoins the same call automatically |
| Call ended while you were offline | Taken back to home: "The call ended while you were offline." |
| Audio path fails (e.g. TURN down) | "Call audio lost" + advice, instead of silence |
| Start speech before the other person joins | Button stays disabled; server also refuses |

### During translation
| Situation | Now |
|---|---|
| Speech recognition blocked, needs internet, mic busy, language unsupported | Specific message; turn ends at once (previously the "keep going" message showed for all errors) |
| Browser has no speech recognition | Start speech is disabled with a note; previously the lock stayed held for 20 s |
| Turn times out (20 s) | Both sides told; speaker's mic is restored |
| Translation fails / daily limit hit | Speaker gets the reason; **the other person is now told too** ("Their message couldn't be translated") |
| Voice playback fails | "Couldn't play the translated voice — read the caption instead." |
| Error messages vanished instantly | Messages now stay up for their full duration even when the turn resets |

### Server rules (security + correctness)
- Only people in a call can send signals, take a turn, or translate in it. WebRTC signals are only relayed between the two people in the same call.
- `/api/translate-text` only accepts text from the person **holding the turn**: 404 `no-call`, 403 `not-in-call`, 409 `lock-expired`.
- New `leave-call` event: tapping End now actually leaves the call on the server. Before, the room kept you until the browser closed, so the other person was never told.
- Call codes are validated (4–8 letters/numbers, case-insensitive).
- Join errors: `bad-code`, `call-not-found`, `call-full`, `code-taken`.

### Other fixes found along the way
- ICE candidates that arrive before the offer/answer are queued instead of throwing errors.
- Each (re)connection uses a fresh RTCPeerConnection on both sides, so rejoining works reliably.
- The old mic track is stopped before a new one is taken (it used to leak after translating).
- Signaling and offer errors are caught and shown instead of failing silently.

### Verified
- **30/30 server checks** with simulated clients: every join rule, lock rule, translate-endpoint
  permission, failure code, End, drop and rejoin, and room clean-up.
- **24/24 browser checks** with two headless Chrome browsers and fake microphones, running the
  real app: wrong code, a real WebRTC call with audio flowing, recognition failure releasing the
  lock and restoring the mic, network drop with auto-rejoin, End and rejoin, blocked microphone,
  captions not rendering HTML, no uncaught errors.
- Still needs real phones: actual speech recognition and voice output, mobile data.

## v10 — Batch 1: clean-up and config (plan item #4)

### Config moved out of code
- New `server/.env.example` lists every setting. Copy it to `server/.env` to run locally.
  `.env` is git-ignored.
- TURN credentials are no longer hardcoded in `public/app.js`. The browser now fetches
  ICE servers from a new `GET /api/config` endpoint, which reads them from env.
  If that request fails, it falls back to STUN only.
- The MyMemory contact email is no longer hardcoded. Set `MYMEMORY_CONTACT_EMAIL` in `.env`
  (optional; it raises the free limit from 5,000 to 10,000 characters/day).
- New settings: `CORS_ORIGIN`, `TRANSLATE_TIMEOUT_MS`, `STUN_URLS`, `TURN_URLS`,
  `TURN_USERNAME`, `TURN_CREDENTIAL`.
- Added `dotenv` and a root `.gitignore` (node_modules, .env, logs).

### Bug fixes
- **Quota warning spoken as a translation.** When MyMemory's free quota runs out it still
  returns HTTP 200 and puts a warning in the translated text. The server now detects this
  and returns `503 translation-quota`. The speaker sees "Free translation limit reached",
  and nothing is spoken to the other person.
- **HTML injection in captions.** Captions were built with `innerHTML` from recognised speech
  and API output. They now use `textContent`.

### Hardening
- `POST /api/translate-text` validates input: non-empty text, at most 480 bytes (MyMemory's
  limit is 500), and valid language codes. Bad input returns `400 invalid-request`.
- MyMemory calls time out after 8 s (configurable), so a hung request can't keep the lock held.
- Different failures get different messages on screen: quota used up, service down,
  sentence too long, no internet.
- Same-language pairs (e.g. en → en) skip the API call.
- New `GET /health` endpoint (for Render and for checking the server is up).

### Housekeeping
- `index.js` exports `app`/`server` and only starts listening when run directly
  (prepares for automated tests in Batch 4). `socket.io-client` added as a dev dependency.
- Comments updated from "long-press" to the current Start speech / End speech buttons.
- `package.json`: version 1.1.0, Node >= 18.17 required (built-in `fetch`). (Raised to Node >= 20 in v13.)

### Verified
- Server starts; `/health`, `/api/config` and the static frontend respond.
- Validation rejects empty text and bad language codes.
- Quota and error detection checked against sample MyMemory responses: a normal
  translation passes; the quota warning text, the `quotaFinished` flag, a 403 status and an
  empty result are all rejected with the right code.
- Two simulated clients: join, signal relay, lock taken, second party denied, cancel,
  disconnect. All work as before.
- Not testable here (needs real phones): mic, speech recognition, TTS, real MyMemory calls.
