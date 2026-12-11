// checkBeforeTrade: one paid Wafermap check before an agent buys or sells a token.
//
//   const wm = new Wafermap({ privateKey, limits: { perPayment: 0.02, perDay: 0.5 } });
//   const c = await checkBeforeTrade(wm, { symbol: "NVDA" });            // tokenized stock
//   const c = await checkBeforeTrade(wm, { token: "0x…" });              // any token on Robinhood Chain
//   if (c.verdict === "stop") return;                                    // your agent decides what each verdict means
//
// What it calls (and pays, through the same caps and spend log as every other Wafermap payment):
//   - symbol: stock-signal, the DEX price of the tokenized stock against the Chainlink price of the real share.
//   - token:  token-due-diligence, whose level comes from Wafermap's published rule dd-1 (docs#dd-1).
// The verdict is worked out here, in code you can read, never by a model:
//   dd-1 "looks normal" → go, "caution" → caution, "high risk" → stop, "insufficient data" → unknown.
//   stock-signal: |premiumPct| up to maxPremiumPct (default 1) → go, above it → caution, no premium → unknown.
// It never throws. A check that could not run (cap reached, no funds, network) comes back as verdict "unknown"
// with ok false and the reason, and nothing is charged for a call that failed.
// Built from the check Omen (omenagent.com) pays for before each BUY or SELL call.
import type { Net, Wafermap } from "./core.js";

export type TradeVerdict = "go" | "caution" | "stop" | "unknown";

export type TradeCheckInput = {
  /** A tokenized stock ticker on Robinhood Chain, e.g. "NVDA". Checked with stock-signal. */
  symbol?: string;
  /** Any token contract address. Checked with token-due-diligence (rule dd-1). Ignored when symbol is set. */
  token?: string;
  /** Where the token lives, for token-due-diligence. Default robinhood. */
  chain?: "robinhood" | "base";
  /** Network to pay on. Default: the wallet's network. */
  payNetwork?: Net;
  /** stock-signal only: the largest DEX vs Chainlink gap, in percent either way, that still counts as "go". Default 1. */
  maxPremiumPct?: number;
};

export type TradeCheck = {
  ok: boolean;
  verdict: TradeVerdict;
  kind: "stock-signal" | "token-due-diligence";
  subject: string;
  /** stock-signal: DEX vs Chainlink in percent. */
  premiumPct: number | null;
  /** stock-signal: the stance; token-due-diligence: the dd-1 level. */
  level: string | null;
  /** Why the verdict is what it is, in one line. */
  why: string;
  summary: string | null;
  receipt: { tx: string; amountUsd: number; network: string } | null;
  error: { code: string; message: string } | null;
};

const DD: Record<string, TradeVerdict> = { "looks normal": "go", caution: "caution", "high risk": "stop", "insufficient data": "unknown" };

export async function checkBeforeTrade(wm: Wafermap, i: TradeCheckInput): Promise<TradeCheck> {
  const stock = typeof i.symbol === "string" && i.symbol.trim() !== "";
  const kind = stock ? "stock-signal" : "token-due-diligence";
  const subject = stock ? i.symbol!.trim().toUpperCase() : String(i.token ?? "").trim();
  const base = { kind, subject, premiumPct: null, level: null, summary: null, receipt: null, error: null } as const;
  if (!stock && !/^0x[0-9a-fA-F]{40}$/.test(subject))
    return { ...base, ok: false, verdict: "unknown", why: "not checked: pass a symbol or a token address", error: { code: "invalid_input", message: "Pass symbol (a tokenized stock ticker) or token (a 0x contract address on Robinhood Chain or Base)." } };
  try {
    const input = stock ? { symbol: subject } : { address: subject, network: i.chain ?? "robinhood" };
    const out = await wm.call(kind, input, { network: i.payNetwork });
    const r = out.result ?? {};
    const receipt = out.receipt ? { tx: out.receipt.tx, amountUsd: out.receipt.amountUsd, network: out.receipt.network } : null;
    if (stock) {
      const premiumPct = typeof r.premiumPct === "number" ? r.premiumPct : null;
      const max = i.maxPremiumPct ?? 1;
      const verdict: TradeVerdict = premiumPct == null ? "unknown" : Math.abs(premiumPct) <= max ? "go" : "caution";
      const why = premiumPct == null ? "no DEX vs Chainlink premium in the answer" : `DEX vs Chainlink ${premiumPct > 0 ? "+" : ""}${premiumPct.toFixed(2)}% (go up to ±${max}%)`;
      return { ...base, ok: true, verdict, premiumPct, level: r.signal?.stance ?? null, why, summary: r.signal?.summary ?? null, receipt };
    }
    const level: string | null = r.rule?.level ?? null;
    const verdict = (level && DD[level]) || "unknown";
    return { ...base, ok: true, verdict, level, why: `rule dd-1: ${level ?? "no level"}${r.rule?.why ? ` (${r.rule.why})` : ""}`, summary: r.verdict?.summary ?? null, receipt };
  } catch (e: any) {
    const code = typeof e?.code === "string" ? e.code : "error";
    return { ...base, ok: false, verdict: "unknown", why: `not checked: ${code}`, error: { code, message: String(e?.message ?? e) } };
  }
}
