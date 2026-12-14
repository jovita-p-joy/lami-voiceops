# Deploying Lami (GitHub + Render)

About 20 minutes. Commands are for Windows PowerShell. You'll end up with:
- a GitHub repo with tests running automatically, and
- a permanent `https://…onrender.com` link that works on any phone.

---

## Part A: Put the code on GitHub

### 1. Check Git is installed
```
git --version
```
If it says "not recognized", run `winget install --id Git.Git`, then close and reopen PowerShell.

First time only, tell Git who you are:
```
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

### 2. Create an empty repo on GitHub
On github.com, click **New repository**:
- Name: `lami-voiceops`
- **Public** (recruiters need to see it)
- **Don't** tick "Add a README" (we already have one)

### 3. Push the code
In PowerShell, inside the project folder (the one containing `README.md`, `server`, `public`):
```
git init
git add .
git commit -m "Lami VoiceOps: live translated calls"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/lami-voiceops.git
git push -u origin main
```
(Replace `YOUR-USERNAME`.) A browser window may open to sign in to GitHub.

### 4. Check nothing private was uploaded
```
git ls-files | findstr .env
```
This should print **only** `server/.env.example`. If `server/.env` appears, tell me before going further.

### 5. Check the tests run
On GitHub, open your repo → **Actions** tab. The "tests" workflow should go green in 2–3 minutes.
Then in `README.md`, replace `YOUR-USERNAME` in the badge line with your GitHub username, and push:
```
git add README.md
git commit -m "Fix badge link"
git push
```

---

## Part B: Deploy on Render (free)

### 1. Sign up
Go to render.com → **Sign up with GitHub**.

### 2. Create the service from the Blueprint
**New +** → **Blueprint** → pick `lami-voiceops`. Render reads `render.yaml` and asks for values:

| Setting | What to enter |
|---|---|
| `MYMEMORY_CONTACT_EMAIL` | Your email (raises the free translation limit) |
| `CORS_ORIGIN` | Leave **empty** for now |
| `TURN_URLS` | `turn:openrelay.metered.ca:80,turn:openrelay.metered.ca:443,turn:openrelay.metered.ca:443?transport=tcp` |
| `TURN_USERNAME` | `openrelayproject` |
| `TURN_CREDENTIAL` | `openrelayproject` |

The TURN values are Open Relay's public demo credentials (the same ones in `.env.example`). They're
shared by everyone and may stop working. For a reliable demo, create a free account with a TURN
provider (e.g. Metered) and paste your own values instead.

| `AZURE_TRANSLATOR_KEY` | Your Microsoft Translator key (see **Part D**). Recommended. Leave empty to use MyMemory only |
| `AZURE_TRANSLATOR_REGION` | Your Translator resource's region, e.g. `centralindia` |
| `AZURE_SPEECH_KEY` | Optional: Azure Speech key for the server voice (see **Part D**) |
| `AZURE_SPEECH_REGION` | Your Speech resource's region, e.g. `centralindia` |

Click **Apply**. The first deploy takes a few minutes.

### 3. Check it's live
When the dashboard shows **Live**, copy your URL (e.g. `https://lami-voiceops.onrender.com`) and open:
```
https://lami-voiceops.onrender.com/health
```
You should see `{"ok":true,...}`.

### 4. Lock CORS to your URL
Service → **Environment** → set `CORS_ORIGIN` to your URL (no trailing slash) → **Save**.
Render redeploys automatically.

### 5. Test on real devices
Open the URL in Chrome on the laptop and the phone and make a call. Add `/?test=1` for test mode.
Also try it with the **phone on mobile data**: that's the two-network test (plan item #7).
If audio fails only on mobile data, the TURN credentials are the problem (see step 2).

### Good to know
- **The free plan sleeps after ~15 minutes without visitors.** The next visit takes up to a
  minute to wake it. **Open the link a minute before any demo or interview.**
- Every `git push` to `main` redeploys automatically.
- Logs: Render dashboard → your service → **Logs**.

---

## Part D: Azure keys (free): better translation, and the server voice

One Azure account, two free resources. **Translator is the important one.**

| Resource | What it does | Free tier |
|---|---|---|
| **Translator** (recommended) | Main translator for English ↔ Hindi; much better and faster than MyMemory, which stays as the backup | 2 million characters / month |
| **Speech** (optional) | Speaks Hindi from the server when a browser has no Hindi voice | 0.5 million characters / month |

### Sign in
Go to **portal.azure.com**. As a student you can use **Azure for Students** with your college email.

### Translator
1. **Create a resource** → search **Translator** → choose **Translator** → **Create**.
2. Fill in:
   - Resource group: **Create new** → `lami`
   - Region: **Central India**
   - Name: e.g. `lami-translator` (must be unique)
   - Pricing tier: **Free F0**
3. **Review + create** → **Create** → wait for "Deployment complete" → **Go to resource**.
4. Open **Keys and Endpoint**. Copy **KEY 1** and the **Location/Region** (e.g. `centralindia`).
5. Put them in `server\.env`:
   ```
   AZURE_TRANSLATOR_KEY=paste-key-1-here
   AZURE_TRANSLATOR_REGION=centralindia
   ```
   Restart `npm start`. Check: open `http://localhost:3000/health`. It should list
   `"translators":["microsoft","mymemory"]`.

### Speech (optional)
Same steps, but search **Speech** (Azure AI Speech), name it e.g. `lami-speech`, pricing tier **Free F0**,
and put its key in `AZURE_SPEECH_KEY` / `AZURE_SPEECH_REGION`. Check: **Device check** → **Server voice**
column → **Play** for Hindi.

### On Render
Service → **Environment** → add the same values → **Save**.

Never put keys in the code or commit `.env`. They stay in `.env` locally and in Render's settings.

---

## Part C: Finish the README
1. Put the Render link in the **Live demo** line at the top of `README.md`.
2. Upload the 60-second demo video (see `DEMO.md`) to YouTube (Unlisted is fine) or Google Drive
   (anyone with the link can view) and add the link.
3. Fill in the Hindi → English results, and a run with Microsoft Translator, when you have them.
4. Replace "_your name(s)_" at the bottom.
5. `git add . && git commit -m "Add demo links" && git push`
