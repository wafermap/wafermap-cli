// 0.5.1: tool-boundary fixes from a security report (5 Dec 2026). Resource ids are plain slugs, so a
// path like `x/../m/seller` can no longer slip past the marketplace checks, and pay() only reaches
// public https hosts, redirects included. Run: npm test (after npm run build).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generatePrivateKey } from "viem/accounts";
import { Wafermap } from "../dist/index.js";

function wallet(extra = {}) {
  const log = [];
  const wm = new Wafermap({ privateKey: generatePrivateKey(), network: "base", limits: { perPayment: 0.1, perDay: 1 }, ledger: { entries: () => log, record: (e) => void log.push(e) }, ...extra });
  return { wm, log };
}

test("call() refuses ids that are not plain slugs, before any request", async () => {
  const { wm, log } = wallet();
  for (const id of ["./m/seller-listing", "x/../m/seller-listing", "../api/holder", "m/../market-brief", "a//b", "a/", "/a", "a%2f..", "a?b", "a#b", "a\\b", ""]) {
    await assert.rejects(wm.call(id), (e) => e.code === "bad_resource", id);
  }
  await assert.rejects(wm.call("m/seller-listing", {}, { payIn: "wafermap" }), (e) => e.code === "token_not_offered");
  assert.equal(log.length, 0);
});

test("pay() refuses local, private and metadata hosts by default", async () => {
  const { wm, log } = wallet();
  for (const url of [
    "http://example.com/x",
    "https://127.0.0.1/x",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.5/x",
    "https://192.168.1.1/x",
    "https://[::1]/x",
    "https://[::ffff:127.0.0.1]/x",
    "https://localhost/x",
    "https://api.localhost/x",
    "https://printer.local/x",
    "https://user:pw@example.com/x",
    "https://2130706433/x",
  ]) {
    await assert.rejects(wm.pay(url), (e) => e.code === "blocked_url", url);
  }
  assert.equal(log.length, 0);
});

test("pay() does not follow a redirect from a public host to a private one", async () => {
  const seen = [];
  const fake = async (url, init) => {
    seen.push(String(url));
    assert.equal(init.redirect, "manual");
    return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    const { wm } = wallet();
    await assert.rejects(wm.pay("https://93.184.215.14/x"), (e) => e.code === "blocked_url");
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(seen, ["https://93.184.215.14/x"]);
});

test("allowPrivateHosts lets a developer test their own local x402 server", async () => {
  const s = createServer((req, res) => (res.writeHead(200, { "content-type": "application/json" }), res.end('{"ok":true}')));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${s.address().port}/free`;
    await assert.rejects(wallet().wm.pay(url), (e) => e.code === "blocked_url");
    const out = await wallet({ allowPrivateHosts: true }).wm.pay(url);
    assert.deepEqual(out.result, { ok: true });
  } finally {
    s.close();
  }
});
