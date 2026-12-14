// The speaking turn ("translation lock"): only one person at a time.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, once, never, setupCall } = require("./helpers");

let ctx;
before(async () => {
  ctx = await startServer();
  ctx.lami.config.lockTimeoutMs = 400; // short, so the timeout test is quick
});
after(async () => { await ctx.stop(); });

test("Start speech gives the turn to the speaker and tells both", async () => {
  const { code, partner, customer } = await setupCall(ctx);
  const seenByCustomer = once(customer, "translate-started");
  partner.emit("translate-start", { callId: code });
  assert.equal((await once(partner, "translate-started")).by, partner.id);
  assert.equal((await seenByCustomer).by, partner.id);
});

test("the other person is refused while someone holds the turn", async () => {
  const { code, partner, customer } = await setupCall(ctx);
  partner.emit("translate-start", { callId: code });
  await once(customer, "translate-started");
  customer.emit("translate-start", { callId: code });
  assert.equal((await once(customer, "translate-denied")).reason, "other-party-translating");
});

test("Start speech alone in a call is refused (no-peer)", async () => {
  const p = await ctx.connect();
  p.emit("join-call", { callId: "SOLO1", role: "partner" });
  await once(p, "joined");
  p.emit("translate-start", { callId: "SOLO1" });
  assert.equal((await once(p, "translate-denied")).reason, "no-peer");
});

test("someone outside the call can't take the turn", async () => {
  const { code } = await setupCall(ctx);
  const outsider = await ctx.connect();
  outsider.emit("translate-start", { callId: code });
  assert.equal((await once(outsider, "translate-denied")).reason, "not-in-call");
});

test("cancel releases the turn for both", async () => {
  const { code, partner, customer } = await setupCall(ctx);
  partner.emit("translate-start", { callId: code });
  await once(customer, "translate-started");
  const ended = once(customer, "translate-ended");
  partner.emit("translate-cancel", { callId: code });
  assert.equal((await ended).reason, "cancelled");
  customer.emit("translate-start", { callId: code });
  assert.equal((await once(customer, "translate-started")).by, customer.id);
});

test("only the holder can cancel the turn", async () => {
  const { code, partner, customer } = await setupCall(ctx);
  partner.emit("translate-start", { callId: code });
  await once(customer, "translate-started");
  customer.emit("translate-cancel", { callId: code });
  assert.ok(await never(partner, "translate-ended"));
});

test("a stuck turn is auto-released after the timeout", async () => {
  const { code, partner, customer } = await setupCall(ctx);
  partner.emit("translate-start", { callId: code });
  await once(customer, "translate-started");
  assert.equal((await once(customer, "translate-ended", 2000)).reason, "timeout");
});

test("leaving while holding the turn releases it", async () => {
  const { code, partner, customer } = await setupCall(ctx);
  partner.emit("translate-start", { callId: code });
  await once(customer, "translate-started");
  const ended = once(customer, "translate-ended");
  partner.emit("leave-call");
  assert.equal((await ended).reason, "peer-disconnected");
});

test("disconnecting while holding the turn releases it", async () => {
  const { code, partner, customer } = await setupCall(ctx);
  customer.emit("translate-start", { callId: code });
  await once(partner, "translate-started");
  const ended = once(partner, "translate-ended");
  customer.disconnect();
  assert.equal((await ended).reason, "peer-disconnected");
});
