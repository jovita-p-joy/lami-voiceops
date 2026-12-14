// Lami VoiceOps — Test mode
//
// Turn on by opening the app with ?test=1 (remembered on this device;
// ?test=0 turns it off). Adds a "Test" button on the call screen that opens
// a panel with:
//   - per-stage timing for every translated sentence (both directions)
//   - averages and medians per stage
//   - ✓ / ✗ marking: was the speech heard right? was the translation right?
//   - CSV export of the full log
//
// Timing stages (all measured in server-clock time, see app.js clock sync):
//   STT       release -> final transcript ready (speaker's device)
//   Upload    request sent -> server received
//   Translate MyMemory API call (server)
//   Delivery  server broadcast -> listener received
//   Voice     listener received -> voice starts speaking
//   Total     release -> voice starts  (the number for the resume)

(function () {
  const FLAG_KEY = "lami-test-mode";
  const LOG_KEY = "lami-test-log";

  // ---- storage (localStorage can be unavailable; fall back to memory) ----
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
    },
    remove(key) {
      try { localStorage.removeItem(key); } catch {}
    },
  };

  const params = new URLSearchParams(location.search);
  if (params.get("test") === "1") store.set(FLAG_KEY, true);
  if (params.get("test") === "0") store.remove(FLAG_KEY);
  const enabled = store.get(FLAG_KEY, false) === true;

  let rows = enabled ? store.get(LOG_KEY, []) : [];
  if (!Array.isArray(rows)) rows = [];

  const LANGS = { hi: "Hindi", en: "English" };
  const STAGES = [
    ["sttMs", "Speech → text"],
    ["uploadMs", "Upload"],
    ["translateMs", "Translate"],
    ["deliveryMs", "Delivery"],
    ["ttsStartMs", "Voice start"],
    ["totalMs", "Total"],
  ];

  function save() { store.set(LOG_KEY, rows); }

  // ---- stats ----
  function stats(key) {
    const vals = rows.map((r) => r[key]).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (!vals.length) return null;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const mid = Math.floor(vals.length / 2);
    const median = vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    return { n: vals.length, mean, median, min: vals[0], max: vals[vals.length - 1] };
  }

  function accuracy(key) {
    const marked = rows.filter((r) => r[key] === true || r[key] === false);
    return { correct: marked.filter((r) => r[key] === true).length, marked: marked.length };
  }

  const fmtS = (ms) => (Number.isFinite(ms) ? (ms / 1000).toFixed(2) + " s" : "—");

  // ---- CSV ----
  const CSV_COLUMNS = [
    ["n", (r, i) => i + 1],
    ["time", (r) => r.at],
    ["speaker", (r) => r.speakerRole],
    ["from", (r) => LANGS[r.fromLang] || r.fromLang],
    ["to", (r) => LANGS[r.toLang] || r.toLang],
    ["original", (r) => r.original],
    ["translated", (r) => r.translated],
    ["ended_by", (r) => r.endedBy],
    ["stt_ms", (r) => r.sttMs],
    ["upload_ms", (r) => r.uploadMs],
    ["translate_ms", (r) => r.translateMs],
    ["delivery_ms", (r) => r.deliveryMs],
    ["voice_start_ms", (r) => r.ttsStartMs],
    ["total_ms", (r) => r.totalMs],
    ["translator", (r) => r.translator],
    ["voice_status", (r) => r.ttsStatus],
    ["voice", (r) => r.voice],
    ["heard_correctly", (r) => (r.heardOk === true ? "yes" : r.heardOk === false ? "no" : "")],
    ["translated_correctly", (r) => (r.translationOk === true ? "yes" : r.translationOk === false ? "no" : "")],
    ["clock_rtt_ms", (r) => r.clockRttMs],
  ];

  function csvCell(v) {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv() {
    const lines = [CSV_COLUMNS.map((c) => c[0]).join(",")];
    rows.forEach((r, i) => lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(r, i))).join(",")));
    return "﻿" + lines.join("\r\n"); // BOM so Excel shows Hindi text correctly
  }

  function exportCsv() {
    if (!rows.length) return alert("No sentences logged yet.");
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const blob = new Blob([toCsv()], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `lami-test-log-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---- UI ----
  let panel, toggleBtn;

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return node;
  }

  function markButton(row, key, value, label) {
    const active = row[key] === value;
    return el("button", {
      class: "tm-mark" + (active ? (value ? " yes" : " no") : ""),
      title: (value ? "Correct" : "Wrong"),
      onclick: () => {
        row[key] = active ? null : value; // tap again to clear
        save();
        render();
      },
    }, label);
  }

  function render() {
    if (!panel) return;
    const body = panel.querySelector(".tm-body");
    body.replaceChildren();

    // Summary table
    const summary = el("table", { class: "tm-table" },
      el("tr", {}, el("th", {}, "Stage"), el("th", {}, "Avg"), el("th", {}, "Median"), el("th", {}, "n")));
    for (const [key, label] of STAGES) {
      const st = stats(key);
      summary.append(el("tr", { class: key === "totalMs" ? "tm-total" : "" },
        el("td", {}, label), el("td", {}, st ? fmtS(st.mean) : "—"), el("td", {}, st ? fmtS(st.median) : "—"), el("td", {}, st ? st.n : 0)));
    }
    const heard = accuracy("heardOk");
    const trans = accuracy("translationOk");
    const langPairs = [...new Set(rows.map((r) => `${LANGS[r.fromLang] || r.fromLang} → ${LANGS[r.toLang] || r.toLang}`))];

    body.append(
      el("div", { class: "tm-section-title" }, `${rows.length} sentence${rows.length === 1 ? "" : "s"} logged`),
      summary,
      el("div", { class: "tm-acc" },
        `Heard correctly: ${heard.correct}/${heard.marked} marked · Translated correctly: ${trans.correct}/${trans.marked} marked`),
      el("div", { class: "tm-acc" }, langPairs.length ? `Pairs tested: ${langPairs.join(", ")}` : "Pairs tested: none yet"),
      el("div", { class: "tm-acc" }, translatorSummary()),
      el("div", { class: "tm-actions" },
        el("button", { class: "tm-btn", onclick: exportCsv }, "Export CSV"),
        el("button", { class: "tm-btn", onclick: () => window.open("/check.html", "_blank") }, "Device check"),
        el("button", {
          class: "tm-btn danger",
          onclick: () => { if (confirmClear()) { rows = []; save(); render(); } },
        }, "Clear log")),
      el("div", { class: "tm-section-title" }, "Sentences (newest first) — mark each one"),
    );

    if (!rows.length) {
      body.append(el("p", { class: "tm-empty" }, "Translate a sentence on the call and it will appear here."));
    }
    [...rows].reverse().forEach((r, idx) => {
      const n = rows.length - idx;
      body.append(el("div", { class: "tm-row" },
        el("div", { class: "tm-row-head" },
          el("span", {}, `#${n} · ${LANGS[r.fromLang] || r.fromLang} → ${LANGS[r.toLang] || r.toLang}`),
          el("span", { class: "tm-row-total" }, (r.totalMs != null ? fmtS(r.totalMs) : r.ttsStatus) + (r.translator ? ` · ${r.translator}` : ""))),
        el("div", { class: "tm-row-text" }, r.original),
        el("div", { class: "tm-row-text translated" }, r.translated),
        el("div", { class: "tm-row-stages" },
          STAGES.filter(([k]) => k !== "totalMs").map(([k, label]) => `${label} ${fmtS(r[k])}`).join(" · ")),
        el("div", { class: "tm-row-marks" },
          el("span", {}, "Heard right?"), markButton(r, "heardOk", true, "✓"), markButton(r, "heardOk", false, "✗"),
          el("span", {}, "Translation right?"), markButton(r, "translationOk", true, "✓"), markButton(r, "translationOk", false, "✗")),
      ));
    });
  }

  function translatorSummary() {
    const names = { microsoft: "Microsoft", mymemory: "MyMemory", none: "same language" };
    const counts = {};
    rows.forEach((r) => { if (r.translator) counts[r.translator] = (counts[r.translator] || 0) + 1; });
    const parts = Object.entries(counts).map(([k, n]) => `${names[k] || k} ${n}`);
    return parts.length ? `Translated by: ${parts.join(" · ")}` : "Translated by: —";
  }

  function confirmClear() {
    return rows.length === 0 || window.confirm(`Delete all ${rows.length} logged sentences? Export first if you need them.`);
  }

  function buildUi() {
    const header = document.querySelector("#screen-call .call-header");
    toggleBtn = el("button", { class: "tm-toggle", id: "btn-test-panel", onclick: () => { panel.hidden = !panel.hidden; render(); } }, "Test");
    header.append(toggleBtn);

    panel = el("div", { class: "tm-panel", id: "test-panel", hidden: "" },
      el("div", { class: "tm-head" },
        el("strong", {}, "Test mode"),
        el("button", { class: "tm-close", onclick: () => (panel.hidden = true), "aria-label": "Close" }, "×")),
      el("div", { class: "tm-body" }));
    document.querySelector(".phone-frame").append(panel);

    // Small marker on the landing screen so it's obvious test mode is on.
    const landing = document.getElementById("screen-landing");
    landing.append(el("p", { class: "tm-badge" }, "Test mode on · ", el("a", { href: "/check.html" }, "Device check")));
  }

  function updateBadge() {
    if (toggleBtn) toggleBtn.textContent = rows.length ? `Test (${rows.length})` : "Test";
  }

  window.LamiTest = {
    enabled,
    addRow(row) {
      if (!enabled || !row || !row.id) return;
      const existing = rows.find((r) => r.id === row.id);
      if (existing) Object.assign(existing, row, { heardOk: existing.heardOk, translationOk: existing.translationOk });
      else rows.push({ ...row, heardOk: null, translationOk: null });
      save();
      updateBadge();
      if (panel && !panel.hidden) render();
    },
    rows: () => rows,
    toCsv,
    stats,
  };

  if (enabled) {
    buildUi();
    updateBadge();
  }
})();
