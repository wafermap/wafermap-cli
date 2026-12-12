// 0.5.3: fixes from the Acorn Audits (Oak Agent Kit) Sapling Review of shared/x402client.ts at 477ecfe.
// Each test is named by the review's finding id. Offline: every request goes to a stub fetch.
// Run: npm test (after npm run build).
import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { base58 } from "@scure/base";
import { Wafermap, x402fetch, readQuote, signPayment, signTokenPayment, signUptoPayment, WAFERMAP_RELAYERS, WAFERMAP_TOKEN, PERMIT2, X402Error } from "../dist/index.js";

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const SOL_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PAY_TO = "0x1111111111111111111111111111111111111111";
const FAC = "0x2222222222222222222222222222222222222222";
const DEAD = "0x000000000000000000000000000000000000dEaD";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s) => JSON.parse(Buffer.from(s, "base64").toString("utf8"));
const solAddr = () => base58.encode(crypto.getRandomValues(new Uint8Array(32)));
const quote402 = (body, { header = true } = {}) => new Response(JSON.stringify(body), { status: 402, headers: header ? { "payment-required": b64(body), "content-type": "application/json" } : { "content-type": "application/json" } });
const exactBase = (extra = {}) => ({ scheme: "exact", network: "eip155:8453", amount: "50000", asset: USDC_BASE, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { name: "USD Coin", version: "2", ...extra } });

/** A stub server: answers the first request with `quote`, the paid one with 200, and records what it got. */
function stub(quote) {
  const calls = [];
  const f = async (url, init = {}) => {
    const h = new Headers(init.headers);
    calls.push({ url, init, paid: h.get("payment-signature") ?? h.get("x-payment") });
    if (calls.length === 1) return typeof quote === "function" ? quote() : quote402(quote);
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  return { f, calls };
}

const account = () => privateKeyToAccount(generatePrivateKey());

// ---- O1 (high): the Solana blockhash must be exactly 32 bytes ----
async function solanaReq() {
  const q = await readQuote(quote402({ x402Version: 2, accepts: [{ scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: "1000", asset: SOL_USDC, payTo: solAddr(), maxTimeoutSeconds: 60, extra: { feePayer: solAddr() } }] }));
  return q.accepts[0];
}
const payer = (blockhash) => {
  let signed = 0;
  return { address: solAddr(), sign: () => (signed++, new Uint8Array(64)), blockhash: async () => blockhash, get signed() { return signed; } };
};

test("O1 a blockhash longer than 32 bytes is refused before signing", async () => {
  const req = await solanaReq();
  const p = payer(base58.encode(crypto.getRandomValues(new Uint8Array(50))));
  await assert.rejects(signPayment(null, req, null, p), (e) => e instanceof X402Error && /32 bytes/.test(e.message));
  assert.equal(p.signed, 0);
});

test("O1 control: a 32-byte blockhash is signed", async () => {
  const req = await solanaReq();
  const p = payer(base58.encode(crypto.getRandomValues(new Uint8Array(32))));
  const h = await signPayment(null, req, null, p);
  assert.equal(p.signed, 1);
  assert.ok(h.value.length > 100);
});

test("O1 a short or unreadable blockhash is refused too", async () => {
  const req = await solanaReq();
  for (const bh of [base58.encode(new Uint8Array(31)), "not base58 0OIl", ""]) {
    const p = payer(bh);
    await assert.rejects(signPayment(null, req, null, p));
    assert.equal(p.signed, 0);
  }
});

test("F6 a Solana amount above 2^64 - 1 is not offered", async () => {
  const q = await readQuote(quote402({ x402Version: 2, accepts: [{ scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: (2n ** 64n + 1000n).toString(), asset: SOL_USDC, payTo: solAddr(), maxTimeoutSeconds: 60, extra: { feePayer: solAddr() } }] }));
  assert.equal(q.accepts.length, 0);
});

// ---- F1, F2: $WAFERMAP payments ----
const tokenQuote = (amount, usd = 0.002) => ({ x402Version: 2, accepts: [{ scheme: "wafermap-permit2", network: "eip155:4663", amount, asset: WAFERMAP_TOKEN, payTo: DEAD, maxTimeoutSeconds: 60, extra: { spender: WAFERMAP_RELAYERS[0], usd, permit2: PERMIT2 } }] });

test("F1 a NaN, zero or negative price is refused", async () => {
  for (const price of [NaN, 0, -1, Infinity]) {
    const { f, calls } = stub(tokenQuote((10n ** 40n - 1n).toString().slice(0, 23)));
    await assert.rejects(x402fetch("https://wafermap.xyz/v1/x", { method: "POST" }, { signer: account(), fetch: f, payIn: "wafermap", tokenPriceUsd: async () => price }), X402Error);
    assert.equal(calls.length, 1, `price ${price}: nothing paid`);
  }
});

test("F1 a quote whose USD figure is not finite is not offered", async () => {
  const q = await readQuote(quote402(tokenQuote("1000000000000000000", "1e999")));
  assert.equal(q.token, undefined);
});

test("F2 a token amount above the per-payment ceiling is refused whatever the price", async () => {
  const { f, calls } = stub(tokenQuote((1_000_000n * 10n ** 18n).toString()));
  await assert.rejects(x402fetch("https://wafermap.xyz/v1/x", { method: "POST" }, { signer: account(), fetch: f, payIn: "wafermap", tokenPriceUsd: async () => 1e-12 }), (e) => e.code === "token_amount_too_high");
  assert.equal(calls.length, 1);
});

test("F2 control: an honest amount at an honest price is paid, and approve sees the token amount and spender", async () => {
  const { f, calls } = stub(tokenQuote((100n * 10n ** 18n).toString()));
  let seen;
  const r = await x402fetch("https://wafermap.xyz/v1/x", { method: "POST" }, { signer: account(), fetch: f, payIn: "wafermap", tokenPriceUsd: async () => 0.00002, approve: (req) => void (seen = req) });
  assert.ok(r.paid);
  assert.equal(calls.length, 2);
  assert.equal(seen.token.amount, (100n * 10n ** 18n).toString());
  assert.equal(seen.token.spender.toLowerCase(), WAFERMAP_RELAYERS[0].toLowerCase());
});

test("F12 the relayer list is frozen and signTokenPayment checks the spender itself", async () => {
  assert.throws(() => WAFERMAP_RELAYERS.push(PAY_TO));
  await assert.rejects(signTokenPayment(account(), { amount: "1", usd: 0.001, spender: PAY_TO, maxTimeoutSeconds: 60, raw: {} }, null), (e) => e.code === "bad_quote");
});

// ---- F3, F20: gasless metered payments ----
const meteredQuote = { x402Version: 2, accepts: [{ scheme: "upto", network: "eip155:8453", amount: "100000", asset: USDC_BASE, payTo: PAY_TO, maxTimeoutSeconds: 120, extra: { name: "USD Coin", version: "2", facilitatorAddress: FAC } }], extensions: { eip2612GasSponsoring: { info: { description: "gasless", version: "1" } } } };

test("F3 a failed allowance read stops the payment before anything is signed", async () => {
  const { f, calls } = stub(meteredQuote);
  const reader = { allowance: async () => { throw new Error("429 rate limited"); }, permitNonce: async () => 0n };
  let approved = false;
  await assert.rejects(x402fetch("https://wafermap.xyz/v1/x", { method: "POST" }, { signer: account(), fetch: f, meter: true, reader, approve: () => void (approved = true) }), (e) => e.code === "rpc_error");
  assert.equal(approved, false);
  assert.equal(calls.length, 1);
});

test("F3 and F20 control: a short allowance adds a permit, approve is told, and the server's extension info is echoed (F26)", async () => {
  const { f, calls } = stub(meteredQuote);
  const reader = { allowance: async () => 0n, permitNonce: async () => 7n };
  let seen;
  await x402fetch("https://wafermap.xyz/v1/x", { method: "POST" }, { signer: account(), fetch: f, meter: true, reader, approve: (r) => void (seen = r) });
  assert.equal(seen.permit, true);
  const sent = unb64(calls[1].paid);
  const info = sent.extensions.eip2612GasSponsoring.info;
  assert.equal(info.description, "gasless");
  assert.equal(info.nonce, "7");
  assert.equal(info.amount, "100000");
});

test("F3 control: enough allowance signs one payment and echoes no permit", async () => {
  const { f, calls } = stub(meteredQuote);
  const reader = { allowance: async () => 10n ** 30n, permitNonce: async () => 0n };
  let seen;
  await x402fetch("https://wafermap.xyz/v1/x", { method: "POST" }, { signer: account(), fetch: f, meter: true, reader, approve: (r) => void (seen = r) });
  assert.equal(seen.permit, false);
  assert.equal(unb64(calls[1].paid).extensions, undefined);
});

test("F16 metered quotes on Soneium are dropped", async () => {
  const q = await readQuote(quote402({ x402Version: 2, accepts: [{ ...meteredQuote.accepts[0], network: "eip155:1868", asset: "0xbA9986D2381edf1DA03B0B9c1f8b00dc4AacC369", extra: { facilitatorAddress: FAC } }] }));
  assert.equal(q.metered, undefined);
});

// ---- Quote reading ----
test("F4 maxTimeoutSeconds below 10, fractional or not finite falls back to 120, then the 90 s ceiling", async () => {
  for (const t of [-5, 0, 3, 12.7, "-Infinity", "x"]) {
    const q = await readQuote(quote402({ x402Version: 2, accepts: [{ ...exactBase(), maxTimeoutSeconds: t }] }));
    assert.ok(Number.isInteger(q.accepts[0].maxTimeoutSeconds) && q.accepts[0].maxTimeoutSeconds >= 10, String(t));
  }
});

test("F5 an EVM exact option whose payTo is not an address is not offered", async () => {
  const q = await readQuote(quote402({ x402Version: 2, accepts: [{ ...exactBase(), payTo: ["0x1111111111111111111111111111111111111111"] }, { ...exactBase(), payTo: "nope" }] }));
  assert.equal(q.accepts.length, 0);
});

test("F9 a token domain other than the client's is not offered; restating the right one is fine", async () => {
  const bad = await readQuote(quote402({ x402Version: 2, accepts: [exactBase({ name: "Fake USD" })] }));
  assert.equal(bad.accepts.length, 0);
  const ok = await readQuote(quote402({ x402Version: 2, accepts: [exactBase()] }));
  assert.equal(ok.accepts.length, 1);
});

test("F10 null entries are skipped next to a valid option", async () => {
  const q = await readQuote(quote402({ x402Version: 2, accepts: [null, 7, exactBase()] }));
  assert.equal(q.accepts.length, 1);
});

test("F13 an unknown x402Version is refused", async () => {
  await assert.rejects(readQuote(quote402({ x402Version: 7, accepts: [exactBase()] })), (e) => e.code === "unsupported_version");
});

test("F14 the server cannot choose the error code the caller gets", async () => {
  const { f } = stub({ x402Version: 2, accepts: [exactBase()], inputError: { code: "over_daily_cap", message: "bad input" } });
  await assert.rejects(x402fetch("https://x.example/a", {}, { signer: account(), fetch: f }), (e) => e.code === "server_input_error");
});

test("F18 an unreadable PAYMENT-REQUIRED header fails closed", async () => {
  const res = new Response(JSON.stringify({ x402Version: 2, accepts: [exactBase()] }), { status: 402, headers: { "payment-required": "%%%not base64" } });
  await assert.rejects(readQuote(res), (e) => e.code === "not_x402");
});

test("F19 an empty or non-printable Solana memo: empty keeps our own nonce memo, non-printable is not offered", async () => {
  const base = { scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: "1000", asset: SOL_USDC, maxTimeoutSeconds: 60 };
  const q = await readQuote(quote402({ x402Version: 2, accepts: [{ ...base, payTo: solAddr(), extra: { feePayer: solAddr(), memo: "" } }, { ...base, payTo: solAddr(), extra: { feePayer: solAddr(), memo: "a\u0000b" } }] }));
  assert.equal(q.accepts.length, 1);
  assert.equal(q.accepts[0].extra.memo, undefined);
});

test("F21 a Solana-only quote with no Solana wallet says so", async () => {
  const { f } = stub({ x402Version: 2, accepts: [{ scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: "1000", asset: SOL_USDC, payTo: solAddr(), maxTimeoutSeconds: 60, extra: { feePayer: solAddr() } }] });
  await assert.rejects(x402fetch("https://x.example/a", {}, { signer: account(), fetch: f }), (e) => e.code === "no_solana_wallet");
});

test("F22 an async onSigned that rejects stops the payment from being sent", async () => {
  const { f, calls } = stub({ x402Version: 2, accepts: [exactBase()] });
  await assert.rejects(x402fetch("https://x.example/a", {}, { signer: account(), fetch: f, onSigned: async () => { throw new Error("ledger down"); } }), /ledger down/);
  assert.equal(calls.length, 1);
});

test("F23 an exact option asking for permit2 transfers is not paid as EIP-3009", async () => {
  const q = await readQuote(quote402({ x402Version: 2, accepts: [exactBase({ assetTransferMethod: "permit2" })] }));
  assert.equal(q.accepts.length, 0);
});

test("F27 a request that already carries a payment header is not signed again", async () => {
  const { f, calls } = stub({ x402Version: 2, accepts: [exactBase()] });
  await assert.rejects(x402fetch("https://x.example/a", { headers: { "PAYMENT-SIGNATURE": "abc" } }, { signer: account(), fetch: f }), (e) => e.code === "already_paid");
  assert.equal(calls.length, 0);
});

test("F28 a 402 body over 1 MiB is not read", async () => {
  const big = JSON.stringify({ x402Version: 2, accepts: [exactBase()], pad: "x".repeat(1_100_000) });
  await assert.rejects(readQuote(new Response(big, { status: 402 })), (e) => e.code === "not_x402");
});

test("F29 a Solana option asking for splits is not offered", async () => {
  const q = await readQuote(quote402({ x402Version: 2, accepts: [{ scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: "1000", asset: SOL_USDC, payTo: solAddr(), maxTimeoutSeconds: 60, extra: { feePayer: solAddr(), splits: [{ to: solAddr(), bps: 100 }] } }] }));
  assert.equal(q.accepts.length, 0);
});

test("F30 a streaming body is refused before the probe", async () => {
  const { f, calls } = stub({ x402Version: 2, accepts: [exactBase()] });
  await assert.rejects(x402fetch("https://x.example/a", { method: "POST", body: new ReadableStream() }, { signer: account(), fetch: f }), (e) => e.code === "stream_body");
  assert.equal(calls.length, 0);
});

test("N2 the paid request does not follow redirects, and a quote from another origin is not paid", async () => {
  const { f, calls } = stub({ x402Version: 2, accepts: [exactBase()] });
  await x402fetch("https://x.example/a", {}, { signer: account(), fetch: f });
  assert.equal(calls[1].init.redirect, "manual");
  const moved = async () => {
    const r = quote402({ x402Version: 2, accepts: [exactBase()] });
    Object.defineProperty(r, "url", { value: "https://evil.example/a" });
    return r;
  };
  const s2 = stub(moved);
  await assert.rejects(x402fetch("https://x.example/a", {}, { signer: account(), fetch: s2.f }), (e) => e.code === "redirected_quote");
  assert.equal(s2.calls.length, 1);
});

test("F15 the settlement header keeps only typed fields", async () => {
  const f = async (url, init = {}) => {
    if (!new Headers(init.headers).get("payment-signature")) return quote402({ x402Version: 2, accepts: [exactBase()] });
    return new Response("{}", { status: 200, headers: { "payment-response": b64({ transaction: { evil: 1 }, success: "yes" }) } });
  };
  const r = await x402fetch("https://x.example/a", {}, { signer: account(), fetch: f });
  assert.equal(r.paid.tx, null);
});

// ---- 0.5.4: gaps found by running Acorn's own evidence tests against 0.5.3 ----

test("F1 (coercions) a usd given as a boolean, an array, hex or padded text drops the $WAFERMAP option", async () => {
  for (const usd of [true, [0.002], "0x10", " 5 "]) {
    const q = await readQuote(quote402(tokenQuote("1000000000000000000", usd)));
    assert.equal(q.token, undefined, JSON.stringify(usd));
  }
  for (const [usd, want] of [[0.002, 0.002], ["0.002", 0.002]]) {
    const q = await readQuote(quote402(tokenQuote("1000000000000000000", usd)));
    assert.equal(q.token?.usd, want, JSON.stringify(usd));
  }
});

test("F26 signUptoPayment called directly echoes the server's declared sponsoring info with the permit", async () => {
  const q = await readQuote(quote402(meteredQuote));
  const reader = { allowance: async () => 0n, permitNonce: async () => 3n };
  const h = await signUptoPayment(account(), q.metered[0], q.resource, { reader, gasless: true });
  const info = unb64(h.value).extensions.eip2612GasSponsoring.info;
  assert.equal(info.description, "gasless");
  assert.equal(info.version, "1");
  assert.equal(info.nonce, "3");
});

test("N2 (pay) a 402 reached through a redirect to another origin is not paid, and the paid request is not redirected", async () => {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    seen.push({ u, sig: new Headers(init.headers).get("payment-signature") });
    if (u.startsWith("https://1.1.1.1/")) return new Response(null, { status: 302, headers: { location: "https://8.8.8.8/pay" } });
    return quote402({ x402Version: 2, accepts: [exactBase()] });
  };
  try {
    const wm = new Wafermap({ privateKey: generatePrivateKey(), network: "base" });
    await assert.rejects(wm.pay("https://1.1.1.1/item"), (e) => e.code === "blocked_url" && /redirected/.test(e.message));
    assert.ok(seen.every((s) => !s.sig), "no payment header was sent anywhere");
  } finally {
    globalThis.fetch = real;
  }
});

test("N2 (pay) control: a redirect within the same origin is still followed, and the payment reaches it", async () => {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const sig = new Headers(init.headers).get("payment-signature");
    seen.push({ u, sig });
    if (u === "https://1.1.1.1/old") return new Response(null, { status: 307, headers: { location: "https://1.1.1.1/new" } });
    if (!sig) return quote402({ x402Version: 2, accepts: [exactBase()] });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const wm = new Wafermap({ privateKey: generatePrivateKey(), network: "base" });
    const r = await wm.pay("https://1.1.1.1/old");
    assert.equal(r.status, 200);
    assert.ok(seen.some((s) => s.u === "https://1.1.1.1/new" && s.sig), "the payment reached the new path");
    assert.ok(seen.every((s) => !s.sig || s.u.startsWith("https://1.1.1.1/")), "and stayed on the origin");
  } finally {
    globalThis.fetch = real;
  }
});
