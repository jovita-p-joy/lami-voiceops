# 60-second demo video: script

**Setup:** laptop = delivery partner (English), phone = customer (Hindi). Deployed link or tunnel.
Phone on speaker. Two people make it easier: one on each device. Otherwise put the phone
beside the laptop, far enough apart to avoid echo.

**Recording:**
- Laptop screen: **Win + Alt + R** (Xbox Game Bar) starts/stops recording, with microphone audio.
- Phone screen: Android quick settings → **Screen recorder** (turn on "record audio").
- Easiest: record the laptop screen, and hold the phone up to the laptop camera or show it in a
  corner. Or film both screens with a third phone.
- Join clips in any free editor (Clipchamp is built into Windows). Add captions if the audio is quiet.

## Shot list

| Time | On screen | You say (voice-over) |
|---|---|---|
| 0–6 s | Lami landing screen | "Delivery partners and customers often don't share a language. Lami translates inside the call." |
| 6–14 s | Partner: language → Start new call → code. Customer types the code → **Connected** | "The partner starts a call and shares a code; the customer joins. It's a live WebRTC voice call." |
| 14–28 s | Partner taps **Start speech**, says "I am standing at the main gate", taps **End speech**. Phone shows the Hindi caption and speaks it | "When one of them needs to be understood, they tap Start speech, talk, and tap End. About a second and a half later the other person hears it in Hindi." |
| 28–40 s | Customer replies in Hindi ("रुकिए, मैं नीचे आ रहा हूँ"). Laptop shows the English and speaks it | "It works both ways. Only one person can translate at a time; the server enforces it." |
| 40–50 s | Laptop: tap **Test** → the timing table | "Built-in test mode measures every stage. Most of the 1.5 seconds is the translation API." |
| 50–56 s | Quick: wrong code error, or "The other person left the call" | "Failures like a wrong code or a dropped network show a clear message." |
| 56–60 s | GitHub repo page with the green tests badge | "Node, Socket.io, WebRTC, 97 automated tests. Link in the description." |

## Tips
- Do one practice take. Keep sentences short and speak at a normal pace.
- Before recording, clear the test log or use a fresh call so the screen is tidy.
- If a sentence is misheard, keep it if the rest works. It's honest, and shows the captions.
