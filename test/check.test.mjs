// checkBeforeTrade: which resource it pays for, and how the answer becomes a verdict (no network: call() is stubbed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBeforeTrade } from "../dist/index.js";

const stub = (result, receipt = { tx: "0xabc", amountUsd: 0.02, network: "eip155:4663" }) => {
  const calls = [];
  return { calls, call: async (id, input, o) => (calls.push({ id, input, o }), { resource: id, result, receipt }) };
};

test("a ticker pays stock-signal; the premium decides go or caution", async () => {
  const w = stub({ premiumPct: 0.11, signal: { stance: "bearish", summary: "s" } });
  const c = await checkBeforeTrade(w, { symbol: " nvda " });
  assert.deepEqual(w.calls[0].id, "stock-signal");
  assert.deepEqual(w.calls[0].input, { symbol: "NVDA" });
  assert.equal(c.verdict, "go");
  assert.equal(c.level, "bearish");
  assert.equal(c.receipt.tx, "0xabc");
  assert.equal((await checkBeforeTrade(stub({ premiumPct: -2.4 }), { symbol: "TSLA" })).verdict, "caution");
  assert.equal((await checkBeforeTrade(stub({ premiumPct: 2.4 }), { symbol: "TSLA", maxPremiumPct: 3 })).verdict, "go");
  assert.equal((await checkBeforeTrade(stub({}), { symbol: "TSLA" })).verdict, "unknown");
});

test("an address pays token-due-diligence; dd-1 levels map one to one", async () => {
  const token = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
  const w = stub({ rule: { level: "caution", why: "main pool under 7 days old" } });
  const c = await checkBeforeTrade(w, { token, chain: "base" });
  assert.equal(w.calls[0].id, "token-due-diligence");
  assert.deepEqual(w.calls[0].input, { address: token, network: "base" });
  assert.equal(c.verdict, "caution");
  assert.match(c.why, /main pool under 7 days old/);
  for (const [level, v] of [["looks normal", "go"], ["high risk", "stop"], ["insufficient data", "unknown"], ["something new", "unknown"]])
    assert.equal((await checkBeforeTrade(stub({ rule: { level } }), { token })).verdict, v);
});

test("never throws: a refused payment or a bad input is 'unknown', with the reason", async () => {
  const fail = { call: async () => { throw Object.assign(new Error("over the cap"), { code: "over_daily_cap" }); } };
  const c = await checkBeforeTrade(fail, { symbol: "NVDA" });
  assert.equal(c.ok, false);
  assert.equal(c.verdict, "unknown");
  assert.equal(c.error.code, "over_daily_cap");
  let called = false;
  const bad = await checkBeforeTrade({ call: async () => { called = true; } }, { token: "not-an-address" });
  assert.equal(bad.error.code, "invalid_input");
  assert.equal(called, false);
});
