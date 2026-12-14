# Testing Lami on real phones

How to collect the numbers for the README and resume: turnaround time and
translation accuracy, English ↔ Hindi.

## 1. Turn on test mode

Open the app with `?test=1` at the end of the link on **both** devices, e.g.

```
https://your-link.trycloudflare.com/?test=1
```

You'll see "Test mode on" on the first screen, and a **Test** button at the top of the call
screen. Test mode is remembered on that device; open with `?test=0` to turn it off.

## 2. Check each device (Device check page)

Open **Device check** (link on the first screen, or `/check.html`) on each phone and the laptop:

1. Tap **Check all translations**.
2. For each language you can speak, tap **Test** under Speech recognition and say a sentence.
3. Tap **Play sample** to hear each available voice.
4. Tap **Copy results as table** and paste it into your notes (one table per device).

A language counts as fully supported on a device only if all three columns are ✓.
Voices differ by browser; Microsoft Edge offers the most. The **Server voice** column checks the
Azure voice Lami uses when the browser has none (needs the Azure Speech key, see DEPLOY.md Part D).
If a voice is missing, translations still arrive as text captions.

## 3. Timing + accuracy runs (plan items #1 and #8)

Set up a call (laptop = partner, phone = customer), both in test mode.

Do both directions, English → Hindi and Hindi → English:

- Say **10 sentences in each direction** from the list below, one per turn:
  **Start speech** → say it → **End speech**.
- Speak normally, at a normal pace. Don't repeat a sentence if it's misheard; that's data.
- After each one, open **Test** and mark it:
  - **Heard right?** ✓ if the original text matches what was said (small spelling
    differences are fine), ✗ if words are wrong or missing.
  - **Translation right?** ✓ if the meaning is correct and usable, ✗ if not.
- When done, tap **Export CSV** and send me the file.

Keep the conditions the same within a run: same network, same room. Write down which
network you used (e.g. "both on home Wi-Fi", "phone on Jio 4G").

### What the timing columns mean

All in milliseconds, measured on one shared clock (the app syncs every device to the server clock):

| Column | From → to |
|---|---|
| `stt_ms` | tap End speech → final recognised text ready |
| `upload_ms` | speaker's phone → server |
| `translate_ms` | Translation API call (the `translator` column says which: `microsoft` or `mymemory`) |
| `delivery_ms` | server → listener's phone |
| `voice_start_ms` | listener receives text → voice starts speaking |
| `total_ms` | **tap End speech → translated voice starts** (the headline number) |

`total_ms` is empty if the voice didn't play; `voice_status` says why
(`no-voice`, `error`, `no-start`). `voice_status` is `spoke` for the browser's own voice and
`spoke-server` for the Azure server voice (its time includes fetching the audio).

## Test sentences

Delivery-call sentences. Say the English ones when speaking English and the Hindi ones when
speaking Hindi.

| # | English | Hindi |
|---|---|---|
| 1 | Where are you right now? | आप अभी कहाँ हैं? |
| 2 | I am standing at the main gate. | मैं मेन गेट पर खड़ा हूँ। |
| 3 | Which floor is your flat on? | आपका फ्लैट किस मंज़िल पर है? |
| 4 | Please come down to collect the order. | कृपया ऑर्डर लेने नीचे आ जाइए। |
| 5 | The security guard is not letting me in. | सिक्योरिटी गार्ड मुझे अंदर नहीं आने दे रहा है। |
| 6 | I will reach in five minutes. | मैं पाँच मिनट में पहुँच जाऊँगा। |
| 7 | Is there a landmark near your house? | आपके घर के पास कोई लैंडमार्क है? |
| 8 | Please leave the parcel at the door. | कृपया पार्सल दरवाज़े पर छोड़ दीजिए। |
| 9 | Do you have change for five hundred rupees? | क्या आपके पास पाँच सौ रुपये का छुट्टा है? |
| 10 | I can't find your building. | मुझे आपकी बिल्डिंग नहीं मिल रही है। |
| 11 | Turn left after the temple. | मंदिर के बाद बाएँ मुड़िए। |
| 12 | Call me when you are outside. | बाहर पहुँचकर मुझे फ़ोन कीजिए। |
| 13 | The road is blocked, I am taking another route. | रास्ता बंद है, मैं दूसरे रास्ते से आ रहा हूँ। |
| 14 | Your food is getting cold. | आपका खाना ठंडा हो रहा है। |
| 15 | Please share your exact location. | कृपया अपनी सही लोकेशन भेजिए। |
| 16 | I have the order with me. | ऑर्डर मेरे पास है। |
| 17 | Is this the right address? | क्या यह सही पता है? |
| 18 | Wait, I am coming down. | रुकिए, मैं नीचे आ रहा हूँ। |
| 19 | The lift is not working. | लिफ्ट काम नहीं कर रही है। |
| 20 | Thank you, have a nice day. | धन्यवाद, आपका दिन अच्छा हो। |

## What to send back

1. The exported CSV(s).
2. The device-check table from each device.
3. One line on the network setup for each run.

From these we fill in the README tables and the resume numbers, e.g.
"~X s average turnaround, English ↔ Hindi; Y of Z test sentences translated correctly".
