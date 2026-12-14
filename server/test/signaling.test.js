// Joining, leaving, WebRTC signal relay, reconnects.
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { startServer, once, never, newCode, setupCall } = require("./helpers");

let ctx;
before(async () => { ctx = await startServer(); });
after(async () => { await ctx.stop(); });

describe("joining a call", () => {
  test("partner creates a call and waits alone", async () => {
    const p = await ctx.connect();
    p.emit("join-call", { callId: newCode(), role: "partner", language: "en" });
    const joined = await once(p, "joined");
    assert.deepEqual(joined.others, []);
  });

  test("customer joins and both learn each other's language", async () => {
    const code = newCode();
    const p = await ctx.connect(), c = await ctx.connect();
    p.emit("join-call", { callId: code, role: "partner", language: "en" });
    await once(p, "joined");
    const peerJoined = once(p, "peer-joined");
    c.emit("join-call", { callId: code, role: "customer", language: "hi" });
    const joined = await once(c, "joined");
    assert.equal(joined.others.length, 1);
    assert.equal(joined.others[0].language, "en");
    assert.equal(joined.others[0].role, "partner");
    const pj = await peerJoined;
    assert.equal(pj.language, "hi");
    assert.equal(pj.role, "customer");
  });

  test("call codes are case-insensitive", async () => {
    const code = newCode();
    const p = await ctx.connect(), c = await ctx.connect();
    p.emit("join-call", { callId: code, role: "partner" });
    await once(p, "joined");
    c.emit("join-call", { callId: code.toLowerCase(), role: "customer" });
    assert.equal((await once(c, "joined")).callId, code);
  });

  test("badly formatted code is refused", async () => {
    const c = await ctx.connect();
    for (const bad of ["", "AB", "ABC DE", "<script>", "TOOLONGCODE1"]) {
      c.emit("join-call", { callId: bad, role: "customer" });
      assert.equal((await once(c, "join-error")).reason, "bad-code", `code ${JSON.stringify(bad)}`);
    }
  });

  test("customer with a code nobody is waiting on gets call-not-found", async () => {
    const c = await ctx.connect();
    c.emit("join-call", { callId: newCode(), role: "customer" });
    assert.equal((await once(c, "join-error")).reason, "call-not-found");
  });

  test("third person is refused with call-full", async () => {
    const { code } = await setupCall(ctx);
    const third = await ctx.connect();
    third.emit("join-call", { callId: code, role: "customer" });
    assert.equal((await once(third, "join-error")).reason, "call-full");
  });

  test("second partner on a live code gets code-taken", async () => {
    const code = newCode();
    const p1 = await ctx.connect(), p2 = await ctx.connect();
    p1.emit("join-call", { callId: code, role: "partner" });
    await once(p1, "joined");
    p2.emit("join-call", { callId: code, role: "partner" });
    assert.equal((await once(p2, "join-error")).reason, "code-taken");
  });

  test("joining a new call leaves the old one", async () => {
    const { partner, customer } = await setupCall(ctx);
    const left = once(partner, "peer-left");
    const newCall = newCode();
    customer.emit("join-call", { callId: newCall, role: "partner" });
    await once(customer, "joined");
    assert.equal((await left).reason, "left");
  });
});

describe("WebRTC signal relay", () => {
  test("offer/answer/ICE reach the other person in the call", async () => {
    const { partner, customer } = await setupCall(ctx);
    const got = once(partner, "webrtc-signal");
    customer.emit("webrtc-signal", { to: partner.id, data: { sdp: { type: "offer", sdp: "v=0" } } });
    const msg = await got;
    assert.equal(msg.from, customer.id);
    assert.equal(msg.data.sdp.type, "offer");

    const ice = once(customer, "webrtc-signal");
    partner.emit("webrtc-signal", { to: customer.id, data: { candidate: { candidate: "c1" } } });
    assert.equal((await ice).data.candidate.candidate, "c1");
  });

  test("signals are not relayed to someone outside the call", async () => {
    const { partner } = await setupCall(ctx);
    const outsider = await ctx.connect();
    partner.emit("webrtc-signal", { to: outsider.id, data: { sdp: "x" } });
    assert.ok(await never(outsider, "webrtc-signal"));
  });

  test("someone outside the call can't send signals into it", async () => {
    const { partner } = await setupCall(ctx);
    const outsider = await ctx.connect();
    outsider.emit("webrtc-signal", { to: partner.id, data: { sdp: "x" } });
    assert.ok(await never(partner, "webrtc-signal"));
  });
});

describe("leaving and reconnecting", () => {
  test("End (leave-call) tells the other person", async () => {
    const { partner, customer } = await setupCall(ctx);
    const left = once(partner, "peer-left");
    customer.emit("leave-call");
    const msg = await left;
    assert.equal(msg.reason, "left");
    assert.equal(msg.peerId, customer.id);
  });

  test("a dropped connection tells the other person 'disconnected'", async () => {
    const { partner, customer } = await setupCall(ctx);
    const left = once(customer, "peer-left");
    partner.disconnect();
    assert.equal((await left).reason, "disconnected");
  });

  test("customer can rejoin after leaving", async () => {
    const { code, customer } = await setupCall(ctx);
    customer.emit("leave-call");
    await new Promise((r) => setTimeout(r, 50));
    customer.emit("join-call", { callId: code, role: "customer" });
    assert.equal((await once(customer, "joined")).others.length, 1);
  });

  test("partner reconnecting with rejoin flag gets back into the call", async () => {
    const { code, partner, customer } = await setupCall(ctx);
    const left = once(customer, "peer-left");
    partner.disconnect();
    await left;
    const partner2 = await ctx.connect();
    const back = once(customer, "peer-joined");
    partner2.emit("join-call", { callId: code, role: "partner", rejoin: true });
    assert.equal((await once(partner2, "joined")).others.length, 1);
    assert.equal((await back).role, "partner");
  });

  test("call is removed when everyone leaves", async () => {
    const { code, partner, customer } = await setupCall(ctx);
    partner.emit("leave-call");
    customer.emit("leave-call");
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(ctx.lami.rooms.has(code), false);
    const late = await ctx.connect();
    late.emit("join-call", { callId: code, role: "customer" });
    assert.equal((await once(late, "join-error")).reason, "call-not-found");
  });
});
