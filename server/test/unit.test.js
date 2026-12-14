// Pure functions: MyMemory response parsing, language checks, validation.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { extractTranslation, looksTranslated, tidySentence, validateTranslateRequest } = require("../index.js");

test("looksTranslated: right script per language", () => {
  assert.equal(looksTranslated("मेरा खाना", "my food", "hi"), true);
  assert.equal(looksTranslated("my food", "my food", "hi"), false);
  assert.equal(looksTranslated("my food", "मेरा खाना", "en"), true);
  assert.equal(looksTranslated("मेरा खाना", "मेरा खाना", "en"), false);
});

test("looksTranslated: mostly source-script output is rejected", () => {
  // e.g. the English sentence back with one Hindi word in it
  assert.equal(looksTranslated("where is my खाना right now please", "where is my food right now please", "hi"), false);
  assert.equal(looksTranslated("मेरा food कहाँ है", "where is my food", "hi"), true, "mostly Hindi with one English word is fine");
});

test("tidySentence: capitalise and punctuate for the MyMemory retry", () => {
  assert.equal(tidySentence("where are you right now", "en"), "Where are you right now?");
  assert.equal(tidySentence("i am at the main gate", "en"), "I am at the main gate.");
  assert.equal(tidySentence("  leave it   at the door ", "en"), "Leave it at the door.");
  assert.equal(tidySentence("Already punctuated!", "en"), "Already punctuated!");
  assert.equal(tidySentence("आप कहाँ हैं", "hi"), "आप कहाँ हैं?");
  assert.equal(tidySentence("मैं गेट पर हूँ", "hi"), "मैं गेट पर हूँ।");
});

test("looksTranslated: numbers and mixed text are fine", () => {
  assert.equal(looksTranslated("मैं 5 मिनट में पहुँच जाऊँगा", "I will reach in 5 minutes", "hi"), true);
  assert.equal(looksTranslated("OTP 1234 बताइए", "Tell OTP 1234", "hi"), true);
  assert.equal(looksTranslated("आपका Swiggy ऑर्डर आ गया है", "Your Swiggy order has arrived", "hi"), true);
});

test("extractTranslation: normal answer", () => {
  assert.equal(extractTranslation({ responseStatus: 200, responseData: { translatedText: " नमस्ते " } }, { source: "hello", toLang: "hi" }), "नमस्ते");
});

test("extractTranslation: without language info it only checks for errors", () => {
  assert.equal(extractTranslation({ responseStatus: 200, responseData: { translatedText: "anything" } }), "anything");
});

test("extractTranslation: error codes", () => {
  const code = (data, opts) => { try { extractTranslation(data, opts); return "ok"; } catch (e) { return e.code; } };
  assert.equal(code({ responseStatus: 200, responseData: { translatedText: "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS" } }), "QUOTA");
  assert.equal(code({ responseStatus: 429, responseData: {} }), "QUOTA");
  assert.equal(code({ responseStatus: 403, responseData: { translatedText: "x" } }), "UPSTREAM");
  assert.equal(code({}), "UPSTREAM");
  assert.equal(code({ responseStatus: 200, responseData: { translatedText: "hello" } }, { source: "hello", toLang: "hi" }), "UNTRANSLATED");
});

test("validateTranslateRequest", () => {
  const v = (o) => validateTranslateRequest({ text: "hi", fromLang: "en", toLang: "hi", ...o });
  assert.equal(v({}), null);
  assert.equal(v({ text: 42 }), "text is empty");
  assert.equal(v({ text: "" }), "text is empty");
  assert.equal(v({ text: "a".repeat(481) }), "text too long");
  assert.equal(v({ text: "a".repeat(480) }), null);
  assert.equal(v({ fromLang: "EN" }), "bad fromLang");
  assert.equal(v({ fromLang: "hi", toLang: "en" }), null);
  for (const removed of ["ta", "ml", "kn", "te"]) assert.equal(v({ toLang: removed }), "bad toLang", `${removed} removed`);
  assert.equal(v({ toLang: "hi-IN" }), "bad toLang");
  assert.equal(v({ toLang: "hi;drop" }), "bad toLang");
});
