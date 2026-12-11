// Framework kits: the same wallet, caps and receipts through the Vercel AI SDK, LangChain and the OpenAI Agents SDK.
// A local mock x402 server quotes $0.05 in USDC on Base. Run: npm test (after npm run build).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generatePrivateKey } from "viem/accounts";
import { Wafermap, mergeLog } from "../dist/index.js";
import { wafermapTools as aiTools, wafermapToolSpecs } from "../dist/kits/ai.js";
import { wafermapTools as lcTools } from "../dist/kits/langchain.js";
import { wafermapTools as oaTools } from "../dist/kits/openai-agents.js";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

async function mockServer() {
  const payments = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url.startsWith("/api/")) {
        res.writeHead(404, { "content-type": "application/json" });
        return res.end("{}");
      }
      const sig = req.headers["payment-signature"];
      if (!sig) {
        const quote = { x402Version: 2, resource: { url: req.url }, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "50000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: "0x000000000000000000000000000000000000dEaD", maxTimeoutSeconds: 60, extra: { name: "USD Coin", version: "2" } }] };
        res.writeHead(402, { "payment-required": b64(quote), "content-type": "application/json" });
        return res.end(JSON.stringify(quote));
      }
      payments.push(sig);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ resource: "r", result: { ok: true, image: "data:image/png;base64," + "A".repeat(4096) }, receipt: { network: "eip155:8453", asset: "USDC", amountUsd: 0.05, payer: "x", tx: "0xabc", ms: 1 } }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, payments, close: () => new Promise((r) => (server.closeAllConnections(), server.close(r))) };
}

function wallet(baseUrl, limits = {}) {
  const log = [];
  const wm = new Wafermap({ privateKey: generatePrivateKey(), baseUrl, network: "base", limits: { perPayment: 0.1, perDay: 0.1, ...limits }, ledger: { entries: () => log, record: (e) => void log.push(e) } });
  return { wm, log };
}

test("specs: swaps and history only when asked for", () => {
  const { wm } = wallet("http://127.0.0.1:1");
  const names = (o) => wafermapToolSpecs(wm, o).map((s) => s.name);
  assert.deepEqual(names(), ["wafermap_wallet", "wafermap_resources", "wafermap_call", "wafermap_check_before_trade", "wafermap_discover", "wafermap_pay", "wafermap_swap_quote"]);
  assert.ok(names({ allowSwaps: true }).includes("wafermap_swap"));
  assert.ok(names({ history: () => [] }).includes("wafermap_history"));
});

test("Vercel AI SDK: a model's tool call pays once, returns the receipt, keeps media out of the context", async () => {
  const { generateText, stepCountIs } = await import("ai");
  const { MockLanguageModelV4 } = await import("ai/test");
  const s = await mockServer();
  try {
    const { wm, log } = wallet(s.url);
    const media = [];
    let step = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () =>
        step++ === 0
          ? { content: [{ type: "tool-call", toolCallId: "c1", toolName: "wafermap_call", input: JSON.stringify({ resource: "r", input: { q: 1 } }) }], finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] }
          : { content: [{ type: "text", text: "done" }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] },
    });
    const r = await generateText({ model, tools: aiTools({ wallet: wm, onMedia: (m) => media.push(m) }), stopWhen: stepCountIs(3), prompt: "go" });
    const out = r.steps[0].toolResults[0].output;
    assert.equal(out.receipt.tx, "0xabc");
    assert.match(out.result.image, /^\[image\/png, 3 KB, passed to onMedia\]$/);
    assert.equal(media.length, 1);
    assert.equal(s.payments.length, 1);
    assert.equal(mergeLog(log)[0].status, "ok");
    assert.equal(r.text, "done");
  } finally {
    await s.close();
  }
});

test("LangChain: the daily cap refuses the third call and the model gets the reason, not an exception", async () => {
  const s = await mockServer();
  try {
    const { wm } = wallet(s.url);
    const call = lcTools({ wallet: wm }).find((t) => t.name === "wafermap_call");
    const a = JSON.parse(await call.invoke({ resource: "r" }));
    assert.equal(a.receipt.tx, "0xabc");
    JSON.parse(await call.invoke({ resource: "r" }));
    const c = JSON.parse(await call.invoke({ resource: "r" }));
    assert.equal(c.error.code, "over_daily_cap");
    assert.equal(s.payments.length, 2);
  } finally {
    await s.close();
  }
});

test("OpenAI Agents SDK: the per-payment cap refuses before anything is signed", async () => {
  const s = await mockServer();
  try {
    const { wm, log } = wallet(s.url, { perPayment: 0.01 });
    const pay = oaTools({ wallet: wm }).find((t) => t.name === "wafermap_pay");
    assert.equal(pay.strict, false);
    // The schema is plain JSON for the SDK, so the kit validates the input itself: only https URLs are paid.
    const out = JSON.parse(await pay.invoke({}, JSON.stringify({ url: `${s.url}/svc` })));
    assert.equal(out.error.code, "invalid_input");
    assert.equal(s.payments.length, 0);
    assert.equal(log.length, 0);
    const call = oaTools({ wallet: wm }).find((t) => t.name === "wafermap_call");
    const r = JSON.parse(await call.invoke({}, JSON.stringify({ resource: "r" })));
    assert.equal(r.error.code, "over_payment_cap");
    assert.equal(s.payments.length, 0);
  } finally {
    await s.close();
  }
});
