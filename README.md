# Lami VoiceOps

**Live speech-to-speech translation for calls between delivery partners and customers.**

A delivery partner who speaks Hindi and a customer who speaks English are on a live voice call. When one of them needs to be understood, they tap **Start speech**,
say the sentence, and tap **End speech**. About a second and a half later the other person
hears it spoken in their own language and sees it as a caption. Then the call carries on as normal.

![tests](https://github.com/YOUR-USERNAME/lami-voiceops/actions/workflows/test.yml/badge.svg)

**Live demo:** _add your Render link here_ · **Demo video (60 s):** _add link here_

<p>
  <img src="docs/screenshots/02-language.png" width="200" alt="Language choice">
  <img src="docs/screenshots/03-share-code.png" width="200" alt="Partner shares a call code">
  <img src="docs/screenshots/04-call-customer.png" width="200" alt="Call with translated captions">
  <img src="docs/screenshots/05-test-panel.png" width="200" alt="Test mode with timing">
</p>

---

## The problem

Last-mile delivery in India depends on short phone calls: "Which gate?", "The guard won't let me in",
"Leave it at the door". The partner and the customer often don't share a language. Calls drag on,
orders get delayed, and both sides get frustrated. Lami puts a translator inside the call itself.

## What it does

- **Live WebRTC voice call** between two phones, joined with a 5-character code.
- **Translate on demand.** Start speech → speak → End speech. The other person hears the
  translation in their language and both see captions (original + translation).
- **One speaker at a time.** While one person is translating, the other's button is locked,
  enforced on the server (see [Call flow rules](#call-flow-rules)).
- **English ↔ Hindi**, done properly rather than many languages done badly (see [Language support](#language-support)).
- **Reliable translation.** Microsoft Translator first, MyMemory as an automatic backup, and every
  result checked to really be in the listener's language before it is spoken.
- **Speaks in any browser.** Uses the browser's own voice when it has one, otherwise a server-generated
  voice (Azure Speech).
- **Handles failures out loud.** A blocked mic, wrong code, dropped network, translation
  failure, quota reached or missing voice each show a clear message. Nothing fails silently.
- **Built-in test mode** (`?test=1`): per-stage timing for every sentence, ✓/✗ accuracy
  marking and CSV export, used to produce the [results](#results) below.

## Architecture

```mermaid
flowchart TB
  M["Microsoft Translator<br/>(MyMemory as backup)"]
  S["<b>Lami server</b><br/>Node.js · Express · Socket.io<br/>signaling · speaking-turn lock<br/>/api/translate-text (checks + translate)"]
  A["<b>Partner's phone</b><br/>Chrome<br/>speech recognition · voice output"]
  B["<b>Customer's phone</b><br/>Chrome<br/>speech recognition · voice output"]
  T["STUN / TURN<br/>(connects / relays audio)"]

  S -- "translate text" --> M
  A <-- "Socket.io: signaling, turn lock<br/>HTTPS: recognised text" --> S
  S <-- "Socket.io: signaling, turn lock,<br/>translated text" --> B
  A <== "WebRTC live audio (peer-to-peer)" ==> B
  A -.- T
  B -.- T
```

**Live audio** goes directly between the two phones over WebRTC. It is relayed through TURN only
when a direct path isn't possible, e.g. one phone is on mobile data. **Translation** is a separate,
turn-based path: speech recognition runs in the speaker's browser, only the recognised *text* goes
to the server, the server translates it, and the listener's browser speaks it. That's the
"record → process → deliver as a clip" design: it doesn't intercept the live audio stream.

### One translated turn

```mermaid
sequenceDiagram
  autonumber
  participant P as Speaker's phone
  participant S as Lami server
  participant M as Translator
  participant L as Listener's phone
  P->>S: translate-start (Start speech)
  S-->>P: translate-started (you hold the turn)
  S-->>L: translate-started (button locked)
  Note over P: call mic released,<br/>speech recognition listens
  Note over P: End speech → final text
  P->>S: POST /api/translate-text (text, languages, timing)
  Note over S: sender in the call and holding the turn?<br/>valid input?
  S->>M: translate
  M-->>S: translated text
  Note over S: right script for the target language?
  S-->>L: translated-text (+ timing stamps)
  S-->>P: translate-ended (turn released)
  Note over L: show caption, speak translation
  L->>S: timing row (when the voice started)
  Note over P: call mic restored
```

## Call flow rules

These are deliberate design decisions, not accidents:

| Rule | Why |
|---|---|
| **One speaker at a time.** Start speech takes a turn lock on the server; the other person's Start speech is refused until it's released. | Two people translating at once would cross captions and voices. Locking only in the UI isn't enough: two phones on flaky networks can both think they're free, so the **server** decides. |
| **Two buttons (Start / End speech)** instead of press-and-hold. | Holding a button while talking on a phone is awkward, and a mistimed tap on a single toggle can be read as the wrong half. Two buttons make the current state obvious. |
| **The speaker's call audio pauses while they're being translated.** | Phones won't let WebRTC and speech recognition use the microphone at the same time. Lami hands the mic to recognition and swaps a fresh mic track back into the call afterwards. It also means the listener hears only the translation, not the original over the top. |
| **Auto-stop after 12 s** of listening. | A forgotten End speech, or background noise, can't run on into a huge garbled transcript. |
| **Turn auto-released after 20 s** (server). | If a phone crashes or loses network mid-turn, the other person isn't locked out forever. |
| **Only the turn holder can submit text** (`/api/translate-text` checks call membership and the lock). | Nobody else, inside or outside the call, can inject a translation. |
| **Start speech needs both people present.** | There's no one to translate for otherwise. |
| **Translation must come back mostly in the listener's script** (at least half the letters: Devanagari for Hindi, Latin for English). | Free translation sometimes returns the sentence unchanged ("where are you right now" → "Where are you right now"). Lami won't speak English to a Hindi listener and call it a translation. |
| **Two translators, in order:** Microsoft Translator, then MyMemory. | If the first one fails, times out, hits its limit, or returns the wrong language, the second is tried automatically. The speaker only sees an error if both fail. |
| **MyMemory retries once with a tidied sentence** ("where are you right now" → "Where are you right now?"). | Speech recognition gives lowercase text with no punctuation; MyMemory's crowd-sourced memory sometimes has a bad entry for exactly that text. The tidied version gets a proper machine translation. |

## Results

Measured with the built-in test mode: laptop (partner) ↔ Android phone (customer), app served
through a Cloudflare tunnel, **MyMemory** as the translator (this run was before Microsoft Translator was
added). All stages are measured on one clock: each device
syncs to the server clock, so stages can be compared across devices.

**First run: 10 sentences, English → Hindi**

| Stage | Average | Median |
|---|---|---|
| Speech → text (after End speech) | 0.10 s | 0.10 s |
| Upload (phone → server) | 0.21 s | 0.11 s |
| **Translation (MyMemory API)** | **1.03 s** | 1.03 s |
| Delivery (server → listener) | 0.03 s | 0.03 s |
| Voice starts | 0.18 s | 0.19 s |
| **Total: End speech → translated voice starts** | **1.55 s** | **1.48 s** |

- **Translation is two-thirds of the delay.** This is why Microsoft Translator is now the main
  translator; test mode records which translator handled each sentence, so the next run will show the difference.
- **Speech recognised correctly: 7/10.** Errors were fast, run-together phrases
  ("letting me in" → "lighting mean"). Speech recognition, not translation, is the main
  source of meaning errors.
- **Translated correctly (given the recognised text): 8/10.** Both misses were MyMemory returning
  the English unchanged. Lami now catches this, retries with a tidied sentence, and falls back
  between translators, so the listener never hears the wrong language.

_Hindi → English run, and a run with Microsoft Translator: to be added._

## Language support

**English and Hindi**, both directions.

| | Speech recognition | Translation | Voice |
|---|---|---|---|
| English | ✓ Chrome / Edge | ✓ Microsoft Translator (MyMemory backup) | ✓ browser voice |
| Hindi | ✓ Chrome / Edge | ✓ Microsoft Translator (MyMemory backup) | ✓ browser voice; server voice if the browser has none |

**Why only two?** Kannada, Tamil and Malayalam were built and tried on real devices (Telugu was dropped
earlier). The free translator returned errors for Kannada, Tamil ↔ Malayalam calls showed captions but no
voice, and Chrome on Windows had no Tamil or Malayalam voice. Two languages that work every time beat
six that work sometimes.
The design isn't tied to two: adding a language is a list entry plus testing.

**Voices depend on the browser and phone.** When the listener's browser has no voice for the language,
the server can generate the speech with **Azure Speech** (neural voice: Swara for Hindi) and the phone plays
it as audio. Each device tells the server which voices it lacks when it joins, so the audio is being made
the moment the translation is ready; repeated phrases are cached. Without an Azure Speech key this is off,
and the translation shows as a caption with a message.

## Failure handling

| What goes wrong | What the user sees |
|---|---|
| Microphone blocked / missing / busy, or page not on HTTPS | Specific message with how to fix it |
| Wrong code, call full, server unreachable | Message on the join screen, not an endless "Connecting…" |
| Other person taps End, or their network drops | "The other person left" / "lost connection — waiting"; reconnects automatically when they return |
| Your own network drops | "You're offline — reconnecting…", then rejoins the same call |
| Audio path fails (e.g. TURN down) | "Call audio lost" with advice |
| Speech recognition blocked / offline / unsupported language | Specific message; the turn is released immediately |
| Translation fails, times out, or the daily quota is reached | Speaker sees the reason; the listener is told too |
| Translation comes back in the wrong language | "Couldn't translate that phrase — try saying it differently" |
| No voice for the language in this browser | Server voice plays instead (if set up); otherwise caption only, with a message |
| Server voice fails or monthly voice limit reached | Caption only, with a message |

## Testing

```bash
cd server && npm install && npm test        # 97 server tests, ~7 s
```

- **Server tests (97)** run the real server against fake translation and text-to-speech services. They cover
  joining, WebRTC signal relay, the turn lock and its timeout, who may translate, input validation,
  the translator chain (Microsoft first; 6 ways it can fail and fall back to MyMemory; both failing),
  the MyMemory tidied retry (the real "where are you right now" case), 8 MyMemory failure modes, and the
  server voice: access rules, advance preparation, caching, and Azure failures.
- **Browser tests (74 checks, optional)** run the real app in two headless Chrome browsers with fake
  microphones: a real WebRTC call, network drop and rejoin, blocked mic, timing with one browser's
  clock set 7 s fast, the translator recorded per sentence, CSV export, layout at three screen sizes, and a
  browser **without** a Hindi voice playing the Hindi translation through the server voice.
  `cd e2e && npm install && npx playwright install chromium && npm test`
- Both run on every push via GitHub Actions.
- Real-device testing protocol and test sentences: [TESTING.md](TESTING.md).

## Run it locally

Requires Node 20+ and Chrome or Edge (on phones: Chrome for Android).

```bash
cd server
cp .env.example .env        # Windows: copy .env.example .env
npm install
npm start                   # http://localhost:3000
```

The microphone needs HTTPS on a phone. To try it with a phone, expose your laptop with
`cloudflared tunnel --url http://localhost:3000` and open the `https://…trycloudflare.com` link
on both devices. Settings are listed in [`server/.env.example`](server/.env.example).

## Deploy

One free Render web service runs everything. See [DEPLOY.md](DEPLOY.md).

## Tech stack

| Part | Technology |
|---|---|
| Frontend | Plain HTML, CSS, JavaScript (no framework) |
| Live call | WebRTC (peer-to-peer audio), STUN/TURN |
| Signaling + turn lock | Node.js, Express, Socket.io |
| Speech recognition | Web Speech API (`SpeechRecognition`) in Chrome / Edge |
| Translation | Microsoft Translator (Azure, free tier) with MyMemory as backup, behind the server |
| Voice output | Browser `speechSynthesis`; fallback: Azure Speech neural voices (server) |
| Tests | Node test runner, socket.io-client, Playwright; GitHub Actions |
| Hosting | Render (app), Cloudflare Tunnel (local testing) |

## Limitations

- **Chrome or Edge only** (the Web Speech API for recognition). Firefox and Safari aren't supported.
- **Speech recognition struggles with fast speech**, which causes most meaning errors in testing.
- **Free tiers:** Microsoft Translator 2 million characters/month; MyMemory backup ~1 s per translation and
  about 10,000 characters/day. Without a Microsoft key, MyMemory alone is noticeably weaker.
- **Two languages.** Others were dropped for reliability (see [Language support](#language-support)).
- **Voices depend on the browser and device.** Covered by the Azure server voice when it's set up
  (free tier: 0.5 million characters/month); without it, a missing voice means captions only.
- **Turn-based, not simultaneous:** one person translates at a time, by design.
- **Calls are browser-to-browser**, not real phone calls.

## Future work

- **Production calling layer:** Lami as the call operator over a telecom API (e.g. Exotel,
  Ozonetel, Knowlarity) so partners and customers use normal phone calls. This needs delivery
  platforms to route calls through Lami: a business integration as much as a technical one.
- **More Indian languages** with Microsoft Translator or Bhashini, now that the pipeline checks every result.
- **Pre-translated common delivery phrases** ("Which gate?", "Leave it at the door") served
  instantly from a cache.
- **Optional "Redo" step:** show the speaker what was heard before sending, to catch mishearings.
- **Server-side speech recognition** to remove the dependence on the browser for listening, as the
  server voice already does for speaking.

## Project structure

```
server/          Node.js server: signaling, turn lock, translation endpoint
  index.js
  test/          85 automated tests
public/          Frontend (served by the server)
  index.html, style.css, app.js
  testmode.js    Test mode panel (timing, marking, CSV)
  check.html     Device check page
e2e/             Optional browser tests (Playwright)
docs/screenshots/
TESTING.md       Real-device testing protocol
DEPLOY.md        GitHub + Render steps
render.yaml      Render Blueprint
```

---

Built by _your name(s)_ · B.Sc. Computer Science & Mathematics (Honours), CHRIST (Deemed to be University), Bengaluru
