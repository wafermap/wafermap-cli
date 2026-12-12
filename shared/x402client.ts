import { SOLANA_CAIP, SOLANA_USDC, solanaPaymentSigned, type SolanaPayer } from "./solana";

// A small x402 buyer used by the web app, the CLI, the SDK and the MCP server.
// It pays any x402 endpoint (Wafermap's own /v1 or a third-party service found through
// discovery) that accepts the `exact` scheme in a USD stablecoin we know on an EVM chain
// (USDG on Robinhood Chain; USDC on Base, Arbitrum, Polygon, Arc, Soneium) or USDC on Solana, so every price
// can be checked against the user's caps in dollars. Solana is paid only when the caller passes
// a Solana payer (see ./solana).
// Both protocol versions are handled: v2 (PAYMENT-REQUIRED / PAYMENT-SIGNATURE headers)
// and v1 (402 JSON body / X-PAYMENT header).

export type Hex = `0x${string}`;

/** Anything that can sign EIP-712 typed data for one address (a viem account works). */
export type Signer = {
  address: Hex;
  signTypedData: (args: { domain: any; types: any; primaryType: string; message: any }) => Promise<Hex>;
};

export type ChainKey = "robinhood" | "base" | "arbitrum" | "polygon" | "arc" | "soneium" | "solana";
export type Chain = { key: ChainKey; vm: "evm" | "svm"; id: number; caip: string; v1: string; stable: string; symbol: string; name: string; domain?: { name: string; version: string } };

const USDC_DOMAIN = { name: "USD Coin", version: "2" };
export const PAY_CHAINS: Chain[] = [
  { key: "robinhood", vm: "evm", id: 4663, caip: "eip155:4663", v1: "robinhood", stable: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", symbol: "USDG", name: "Robinhood Chain", domain: { name: "Global Dollar", version: "1" } },
  { key: "solana", vm: "svm", id: 0, caip: SOLANA_CAIP, v1: "solana", stable: SOLANA_USDC, symbol: "USDC", name: "Solana" },
  { key: "base", vm: "evm", id: 8453, caip: "eip155:8453", v1: "base", stable: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", name: "Base", domain: USDC_DOMAIN },
  { key: "arbitrum", vm: "evm", id: 42161, caip: "eip155:42161", v1: "arbitrum", stable: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", symbol: "USDC", name: "Arbitrum", domain: USDC_DOMAIN },
  { key: "polygon", vm: "evm", id: 137, caip: "eip155:137", v1: "polygon", stable: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", symbol: "USDC", name: "Polygon", domain: USDC_DOMAIN },
  // EIP-712 domains read from the token contracts (name(), version()) and checked against DOMAIN_SEPARATOR().
  { key: "arc", vm: "evm", id: 5042, caip: "eip155:5042", v1: "arc", stable: "0x3600000000000000000000000000000000000000", symbol: "USDC", name: "Arc", domain: { name: "USDC", version: "2" } },
  { key: "soneium", vm: "evm", id: 1868, caip: "eip155:1868", v1: "soneium", stable: "0xbA9986D2381edf1DA03B0B9c1f8b00dc4AacC369", symbol: "USDC.e", name: "Soneium", domain: { name: "Bridged USDC (Soneium)", version: "2" } },
];
export const EVM_CHAINS = PAY_CHAINS.filter((c) => c.vm === "evm");
export const CHAIN_KEYS = PAY_CHAINS.map((c) => c.key);

export type Requirement = {
  version: 1 | 2;
  chain: Chain;
  /** Base units, 6 decimals. */
  amount: string;
  usd: number;
  payTo: string;
  asset: string;
  maxTimeoutSeconds: number;
  /** EVM: the token's EIP-712 domain. Solana: the facilitator's fee payer and an optional memo. */
  extra: { name?: string; version?: string; feePayer?: string; memo?: string };
  /** The requirement exactly as the server sent it (echoed back in the payment). */
  raw: any;
  /** Metered quotes only: the server announced eip2612GasSponsoring, so a missing Permit2 approval can be signed. */
  gasless?: boolean;
  /** Metered quotes only: an EIP-2612 permit for exactly the ceiling will be signed too (read before approve). */
  permit?: boolean;
  /** Metered quotes only: the server's eip2612GasSponsoring declaration, echoed back with the permit. */
  sponsoring?: Record<string, any>;
  /** $WAFERMAP payments only: the token amount signed (base units, 18 decimals) and who may spend it. */
  token?: { amount: string; spender: Hex };
};

export type Quote = { version: 1 | 2; resource: any; extensions?: Record<string, any>; accepts: Requirement[]; offered: string[]; inputError?: { code: string; message: string; serverCode?: string }; token?: TokenRequirement; metered?: Requirement[]; meterInfo?: MeterInfo };

// ---- Metered calls (x402 scheme "upto", Permit2 through the x402 upto proxy) ----
// The client signs a Permit2 transfer of at most the quoted ceiling. Only the x402 upto proxy (fixed here, never
// taken from the server) can spend it, only to the quote's payTo, and only when called by the facilitator named in
// the quote; the server then settles what the call used. Caps count the full ceiling, because that is what was
// signed. When the wallet has not approved Permit2 for the token, an EIP-2612 permit for exactly the ceiling rides
// along (extension eip2612GasSponsoring), so no gas is needed.
export const UPTO_PROXY = "0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002";
/** Chains where the upto proxy has code (checked on chain 12 Dec 2026). Metered quotes elsewhere are dropped. */
const UPTO_CHAINS: readonly ChainKey[] = Object.freeze(["robinhood", "base", "arbitrum", "polygon", "arc"] as ChainKey[]);
/** The longest a metered authorization stays valid: long answers settle after the model finishes. */
export const MAX_METERED_SECONDS = 300;
export type MeterInfo = { inputPer1kTokensUsd: number; outputPer1kTokensUsd: number; ceilingUsd: number; minimumUsd: number };
/** Reads the client needs for an EIP-2612 permit: the owner's Permit2 allowance and its permit nonce on the token. */
export type ChainReader = { allowance: (chain: Chain, owner: Hex, token: Hex) => Promise<bigint>; permitNonce: (chain: Chain, owner: Hex, token: Hex) => Promise<bigint> };
const UPTO_TYPES = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "witness", type: "Witness" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
  Witness: [
    { name: "to", type: "address" },
    { name: "facilitator", type: "address" },
    { name: "validAfter", type: "uint256" },
  ],
} as const;
const EIP2612_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/** Signs a metered payment for at most `req.amount` (the ceiling). Adds an EIP-2612 permit when the Permit2
 *  allowance is short and the server announced eip2612GasSponsoring. */
/** Whether a gasless metered payment needs an EIP-2612 permit, and its nonce. Both reads happen before anything is
 *  signed (and before `approve`); a failed read stops the payment instead of being taken as zero. */
export async function permitPlan(reader: ChainReader, chain: Chain, owner: Hex, token: Hex, ceiling: bigint): Promise<{ nonce: bigint } | null> {
  let allowance: bigint;
  try {
    allowance = await reader.allowance(chain, owner, token);
  } catch (e: any) {
    throw new X402Error("rpc_error", `Could not read the Permit2 allowance on ${chain.name} (${String(e?.shortMessage ?? e?.message ?? "no answer").slice(0, 120)}). Nothing was signed; try again.`);
  }
  if (allowance >= ceiling) return null;
  try {
    return { nonce: await reader.permitNonce(chain, owner, token) };
  } catch (e: any) {
    throw new X402Error("rpc_error", `Could not read the permit nonce on ${chain.name} (${String(e?.shortMessage ?? e?.message ?? "no answer").slice(0, 120)}). Nothing was signed; try again.`);
  }
}

export async function signUptoPayment(signer: Signer, req: Requirement, resource: any, opts: { reader?: ChainReader; gasless?: boolean; plan?: { nonce: bigint } | null; extensions?: Record<string, any> } = {}): Promise<{ name: string; value: string; deadline: number }> {
  const fac = String(req.raw?.extra?.facilitatorAddress ?? "");
  if (!/^0x[0-9a-fA-F]{40}$/.test(fac)) throw new X402Error("bad_quote", "The metered quote names no facilitator. Nothing was signed.");
  if (!UPTO_CHAINS.includes(req.chain.key)) throw new X402Error("bad_quote", `Metered payments are not supported on ${req.chain.name}. Nothing was signed.`);
  const plan = opts.plan !== undefined ? opts.plan : opts.gasless && opts.reader ? await permitPlan(opts.reader, req.chain, signer.address, req.asset as Hex, BigInt(req.amount)) : null;
  const nonce = BigInt(randomNonce()) >> 8n;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + Math.min(req.maxTimeoutSeconds, MAX_METERED_SECONDS));
  const max = BigInt(req.amount);
  const witness = { to: req.payTo as Hex, facilitator: fac as Hex, validAfter: 0n };
  let signature: Hex;
  try {
    signature = await signer.signTypedData({ domain: { name: "Permit2", chainId: req.chain.id, verifyingContract: PERMIT2 as Hex }, types: UPTO_TYPES, primaryType: "PermitWitnessTransferFrom", message: { permitted: { token: req.asset as Hex, amount: max }, spender: UPTO_PROXY as Hex, nonce, deadline, witness } });
  } catch (e: any) {
    throw new X402Error("sign_rejected", e?.shortMessage ?? e?.message ?? "Signature rejected.");
  }
  // Echo the sponsoring extension the server declared (as the reference client does), with ours merged over its
  // info. Taken from the quote itself when the caller passes nothing (Acorn F26).
  const given = opts.extensions ?? (req.sponsoring ? { eip2612GasSponsoring: req.sponsoring } : undefined);
  let extensions: Record<string, any> | undefined = given && Object.keys(given).length ? { ...given } : undefined;
  if (opts.gasless && plan) {
    const pn = plan.nonce;
    let ps: Hex;
    try {
      ps = await signer.signTypedData({ domain: { name: req.extra.name, version: req.extra.version, chainId: req.chain.id, verifyingContract: req.asset as Hex }, types: EIP2612_TYPES, primaryType: "Permit", message: { owner: signer.address, spender: PERMIT2 as Hex, value: max, nonce: pn, deadline } });
    } catch (e: any) {
      throw new X402Error("sign_rejected", e?.shortMessage ?? e?.message ?? "Signature rejected.");
    }
    const declared = extensions?.eip2612GasSponsoring;
    const info = { from: signer.address, asset: req.asset, spender: PERMIT2, amount: max.toString(), nonce: pn.toString(), deadline: deadline.toString(), signature: ps, version: "1" };
    extensions = { ...(extensions ?? {}), eip2612GasSponsoring: { ...(declared && typeof declared === "object" ? declared : {}), info: { ...(declared?.info && typeof declared.info === "object" ? declared.info : {}), ...info } } };
  } else if (extensions?.eip2612GasSponsoring) {
    // No permit was signed: do not echo a sponsoring request we are not using.
    delete extensions.eip2612GasSponsoring;
    if (!Object.keys(extensions).length) extensions = undefined;
  }
  const permit2Authorization = { from: signer.address, permitted: { token: req.asset, amount: req.amount }, spender: UPTO_PROXY, nonce: nonce.toString(), deadline: deadline.toString(), witness: { to: req.payTo, facilitator: fac, validAfter: "0" } };
  return { name: "PAYMENT-SIGNATURE", value: b64encode(JSON.stringify({ x402Version: 2, resource, accepted: req.raw, payload: { signature, permit2Authorization }, ...(extensions ? { extensions } : {}) })), deadline: Number(deadline) };
}

// ---- Paying Wafermap in $WAFERMAP (Permit2, burned) ----
// A Permit2 PermitTransferFrom lets its spender send the tokens anywhere, so the client trusts the quote for nothing
// it can check itself:
//   - it signs only when the caller asks (`payIn: "wafermap"`), and the Wafermap SDK asks only for its own resources;
//   - the spender must be one of WAFERMAP_RELAYERS, fixed in this code, so a lookalike or compromised server
//     cannot name itself;
//   - the quote must name the canonical Permit2, the $WAFERMAP token and the dead address;
//   - the token amount is valued at the market price read by the client itself (GeckoTerminal), and refused when it
//     is worth more than the quote's USD figure allows; caps count the higher of the two.
export const WAFERMAP_TOKEN = "0xfda080f64d84c989cfc50ff18253542cfe502db3";
export const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
export const DEAD = "0x000000000000000000000000000000000000dEaD";
export const TOKEN_SCHEME = "wafermap-permit2";
/** Wafermap's relayer wallets, the only spenders this client signs a $WAFERMAP permit for. Empty: paying in
 *  $WAFERMAP is off in this build. A new relayer address ships as a new client release. */
export const WAFERMAP_RELAYERS: readonly string[] = Object.freeze(["0xD21547a387a9CfFb747211983c91f457742Ef00D"]);
/** The most $WAFERMAP one payment may take, whatever the price says (Acorn Audits F2): 100,000 tokens. Wafermap's
 *  quotes are far below it; a caller can lower it with `maxTokenAmount`. */
export const MAX_TOKEN_AMOUNT = 100_000n * 10n ** 18n;
/** A permit may be worth at most this much more than the quote says (price moves between quote and check). */
const TOKEN_VALUE_SLACK = 1.25;

/** $WAFERMAP in USD, read by the client itself from GeckoTerminal. Throws when it cannot be read. */
export async function wafermapPriceUsd(f: typeof fetch = fetch): Promise<number> {
  let res: Response;
  try {
    res = await f(`https://api.geckoterminal.com/api/v2/simple/networks/robinhood/token_price/${WAFERMAP_TOKEN}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new X402Error("price_unavailable", "The $WAFERMAP market price could not be read, so the amount cannot be checked. Nothing was signed; pay in USDG or USDC.");
  }
  const j: any = await readJsonCapped(res);
  const p = Number(j?.data?.attributes?.token_prices?.[WAFERMAP_TOKEN]);
  if (!res.ok || !Number.isFinite(p) || !(p > 0)) throw new X402Error("price_unavailable", "The $WAFERMAP market price could not be read, so the amount cannot be checked. Nothing was signed; pay in USDG or USDC.");
  return p;
}
export type TokenRequirement = { amount: string; usd: number; spender: Hex; maxTimeoutSeconds: number; raw: any };
const PERMIT_TYPES = {
  PermitTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
} as const;

function tokenOption(r: any): TokenRequirement | undefined {
  const e = r?.extra ?? {};
  const same = (a: unknown, b: string) => String(a ?? "").toLowerCase() === b.toLowerCase();
  if (r?.scheme !== TOKEN_SCHEME || r.network !== "eip155:4663" || !same(r.asset, WAFERMAP_TOKEN) || !same(r.payTo, DEAD) || !same(e.permit2, PERMIT2)) return;
  if (typeof r.amount !== "string" || !/^\d{1,40}$/.test(r.amount) || typeof e.spender !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(e.spender)) return;
  // A number, or a plain decimal string; no booleans, arrays, hex or padding (Acorn F1, coercions).
  const usd = typeof e.usd === "number" ? e.usd : typeof e.usd === "string" && /^\d+(\.\d+)?$/.test(e.usd) ? Number(e.usd) : NaN;
  if (!Number.isFinite(usd) || !(usd > 0)) return;
  const relayer = WAFERMAP_RELAYERS.find((a) => same(e.spender, a));
  if (!relayer) return;
  return { amount: r.amount, usd, spender: relayer as Hex, maxTimeoutSeconds: timeoutOf(r.maxTimeoutSeconds), raw: r };
}

/** Signs a Permit2 transfer of exactly the quoted $WAFERMAP to Wafermap's relayer, valid for at most 120 s. */
export async function signTokenPayment(signer: Signer, t: TokenRequirement, resource: any, maxTokenAmount: bigint = MAX_TOKEN_AMOUNT): Promise<{ name: string; value: string; deadline: number }> {
  if (!WAFERMAP_RELAYERS.some((a) => a.toLowerCase() === String(t.spender).toLowerCase())) throw new X402Error("bad_quote", "The $WAFERMAP spender is not a Wafermap relayer. Nothing was signed.");
  if (!/^\d{1,40}$/.test(t.amount) || BigInt(t.amount) > maxTokenAmount) throw new X402Error("token_amount_too_high", `The quote asks for more $WAFERMAP than one payment may take. Nothing was signed.`);
  const nonce = BigInt(randomNonce()) >> 8n; // any unused uint256; 248 random bits
  const deadline = BigInt(Math.floor(Date.now() / 1000) + Math.min(t.maxTimeoutSeconds, 120));
  const permitted = { token: WAFERMAP_TOKEN as Hex, amount: BigInt(t.amount) };
  let signature: Hex;
  try {
    signature = await signer.signTypedData({ domain: { name: "Permit2", chainId: 4663, verifyingContract: PERMIT2 as Hex }, types: PERMIT_TYPES, primaryType: "PermitTransferFrom", message: { permitted, spender: t.spender, nonce, deadline } });
  } catch (e: any) {
    throw new X402Error("sign_rejected", e?.shortMessage ?? e?.message ?? "Signature rejected.");
  }
  const payload = { owner: signer.address, permit: { permitted: { token: WAFERMAP_TOKEN, amount: t.amount }, nonce: nonce.toString(), deadline: deadline.toString() }, signature };
  return { name: "PAYMENT-SIGNATURE", value: b64encode(JSON.stringify({ x402Version: 2, resource, accepted: t.raw, payload })), deadline: Number(deadline) };
}

export class X402Error extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// UTF-8 safe base64 with globals that exist in browsers, Workers and Node 18+.
const b64encode = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
/** Seconds a server may give a payment: whole, at least 10, else the 120 s default. Ceilings apply on top. */
const timeoutOf = (x: unknown): number => {
  const n = Number(x);
  return Number.isFinite(n) && n >= 10 ? Math.floor(n) : 120;
};
/** Server text quoted in our own messages, cut short. */
const clip = (s: unknown, n = 200) => String(s).slice(0, n);
const MAX_BODY_BYTES = 1 << 20;
/** JSON from a response, read up to 1 MiB; null when it is longer or not JSON. */
async function readJsonCapped(res: Response): Promise<any> {
  try {
    if (!res.body) return JSON.parse((await res.text()).slice(0, MAX_BODY_BYTES));
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
    const all = new Uint8Array(n);
    let o = 0;
    for (const p of parts) all.set(p, o), (o += p.length);
    return JSON.parse(new TextDecoder().decode(all));
  } catch {
    return null;
  }
}
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const b64decode = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

function chainOf(network: unknown, version: 1 | 2): Chain | undefined {
  if (typeof network !== "string") return;
  const n = network.toLowerCase();
  // v2 names networks in CAIP-2; some v2 servers still use the v1 name, which is unambiguous, so it is kept.
  return PAY_CHAINS.find((c) => c.v1 === n || (version === 2 && c.caip.toLowerCase() === n));
}

/** Read a 402 response into a quote. Only payable requirements are kept in `accepts`. */
export async function readQuote(res: Response): Promise<Quote> {
  let body: any = null;
  const header = res.headers.get("payment-required");
  if (header) {
    try {
      body = JSON.parse(b64decode(header));
    } catch {
      throw new X402Error("not_x402", "The service sent a PAYMENT-REQUIRED header that could not be read. Nothing was signed.");
    }
    // Wafermap and some servers put details (inputError, metered prices) only in the body.
    const extra = await readJsonCapped(res);
    if (extra && typeof extra === "object" && body && typeof body === "object") for (const k of ["inputError", "metered"]) if (body[k] === undefined && extra[k] !== undefined) body[k] = extra[k];
  } else body = await readJsonCapped(res);
  if (!body || typeof body !== "object" || !Array.isArray(body.accepts)) throw new X402Error("not_x402", "The service answered 402 without x402 payment details.");
  const v = body.x402Version === undefined ? 2 : Number(body.x402Version);
  if (v !== 1 && v !== 2) throw new X402Error("unsupported_version", `The service asks for x402 version ${clip(body.x402Version, 20)}; this client speaks versions 1 and 2. Nothing was signed.`);
  const version: 1 | 2 = v;
  const accepts: Requirement[] = [];
  const offered: string[] = [];
  let token: TokenRequirement | undefined;
  const metered: Requirement[] = [];
  for (const r of body.accepts) {
    if (!r || typeof r !== "object") continue;
    offered.push(`${clip(r.scheme ?? "?", 40)}/${clip(r.network ?? "?", 60)}`);
    if (r?.scheme === TOKEN_SCHEME) {
      token ??= tokenOption(r);
      continue;
    }
    const x = r.extra && typeof r.extra === "object" ? r.extra : {};
    // EVM token domain: the client's own. A server may restate it, but not change it (a wrong one only fails).
    const domainOk = (ch: Chain) => (x.name === undefined && x.version === undefined) || (x.name === ch.domain!.name && x.version === ch.domain!.version);
    if (r.scheme === "upto" && version === 2) {
      const ch = chainOf(r.network, version);
      if (ch && ch.vm === "evm" && UPTO_CHAINS.includes(ch.key) && typeof r.asset === "string" && r.asset.toLowerCase() === ch.stable.toLowerCase() && typeof r.amount === "string" && /^\d{1,30}$/.test(r.amount) && typeof x.facilitatorAddress === "string" && ADDR.test(x.facilitatorAddress) && typeof r.payTo === "string" && ADDR.test(r.payTo) && domainOk(ch))
        metered.push({ version, chain: ch, amount: r.amount, usd: Number(r.amount) / 1e6, payTo: r.payTo, asset: ch.stable, maxTimeoutSeconds: timeoutOf(r.maxTimeoutSeconds), extra: ch.domain!, raw: r });
      continue;
    }
    const chain = chainOf(r.network, version);
    if (!chain || r.scheme !== "exact" || typeof r.asset !== "string") continue;
    if (chain.vm === "evm" ? r.asset.toLowerCase() !== chain.stable.toLowerCase() : r.asset !== chain.stable) continue;
    const amount = version === 1 ? r.maxAmountRequired : r.amount;
    if (typeof amount !== "string" || !/^\d{1,30}$/.test(amount)) continue;
    if (typeof r.payTo !== "string") continue;
    let extra: Requirement["extra"];
    if (chain.vm === "svm") {
      if (typeof x.feePayer !== "string" || BigInt(amount) > 2n ** 64n - 1n) continue;
      // One plain transfer of the whole amount, version 0: drop options that ask for something else.
      if ((Array.isArray(x.splits) && x.splits.length) || x.ataCreationRequired === true || (Array.isArray(x.transactionVersions) && !x.transactionVersions.some((t: unknown) => t === 0 || t === "0" || t === "v0"))) continue;
      if (x.memo !== undefined && (typeof x.memo !== "string" || !/^[\x20-\x7e]{0,256}$/.test(x.memo))) continue;
      extra = { feePayer: x.feePayer, ...(x.memo ? { memo: x.memo } : {}) };
    } else {
      if (!ADDR.test(r.payTo) || !domainOk(chain)) continue;
      // `exact` is signed as EIP-3009; options asking for another transfer method or flow are not ours to pay.
      if ((x.assetTransferMethod !== undefined && x.assetTransferMethod !== "eip3009") || (x.paymentFlow !== undefined && x.paymentFlow !== "authorization")) continue;
      extra = chain.domain!;
    }
    accepts.push({ version, chain, amount, usd: Number(amount) / 1e6, payTo: r.payTo, asset: chain.stable, maxTimeoutSeconds: timeoutOf(r.maxTimeoutSeconds), extra, raw: r });
  }
  // The server's own code travels as data; the caller always gets the one fixed code.
  const inputError = body.inputError?.message ? { code: "server_input_error", message: clip(body.inputError.message, 300), serverCode: clip(body.inputError.code ?? "invalid_input", 60) } : undefined;
  const m = body.metered;
  const meterInfo = m && Number.isFinite(Number(m.ceilingUsd)) ? { inputPer1kTokensUsd: Number(m.inputPer1kTokensUsd), outputPer1kTokensUsd: Number(m.outputPer1kTokensUsd), ceilingUsd: Number(m.ceilingUsd), minimumUsd: Number(m.minimumUsd) } : undefined;
  const gasless = !!body.extensions?.eip2612GasSponsoring;
  const declared = body.extensions?.eip2612GasSponsoring;
  const sponsoring = declared && typeof declared === "object" && !Array.isArray(declared) ? declared : undefined;
  const extensions = body.extensions && typeof body.extensions === "object" && !Array.isArray(body.extensions) ? body.extensions : undefined;
  return { version, resource: body.resource ?? null, ...(extensions ? { extensions } : {}), accepts, offered, inputError, ...(token ? { token } : {}), ...(metered.length ? { metered: metered.map((q) => ({ ...q, gasless, ...(sponsoring ? { sponsoring } : {}) })) } : {}), ...(meterInfo ? { meterInfo } : {}) };
}

/** Pick the requirement to pay: the first preferred chain that is offered. */
export function choose(q: Quote, prefer: ChainKey[] = CHAIN_KEYS): Requirement {
  for (const k of prefer) {
    const r = q.accepts.find((a) => a.chain.key === k);
    if (r) return r;
  }
  throw new X402Error("no_supported_payment", q.offered.length ? `This service only accepts ${[...new Set(q.offered)].join(", ")}. Wafermap pays USDG on Robinhood Chain, USDC on Solana, Base, Arbitrum, Polygon or Arc, or USDC.e on Soneium.` : "The service offered no payment option.");
}

const TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

/** The longest an EVM payment authorization stays valid, whatever the server allows. Whoever receives
 *  a signed payment can execute it until then, so this bounds how long "failed calls cost $0" rests on
 *  the server's word. Long enough for a slow resource plus settlement (Wafermap needs at least 60 s). */
export const MAX_VALIDITY_SECONDS = 90;

const randomNonce = (): Hex => ("0x" + [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("")) as Hex;

/** Sign the payment for the exact amount and return the header to send: an EIP-3009 transfer on
 *  EVM chains, a partially signed USDC transfer transaction on Solana. */
export async function signPayment(signer: Signer, req: Requirement, resource: any, solana?: SolanaPayer): Promise<{ name: string; value: string; auth?: SignedAuth; sol?: SignedSol }> {
  if (req.chain.vm === "svm") {
    if (!solana) throw new X402Error("no_solana_wallet", "This payment is on Solana and no Solana wallet was given.");
    let transaction: string;
    let sol: SignedSol;
    try {
      const s = await solanaPaymentSigned(solana, { amount: req.amount, payTo: req.payTo, asset: req.asset, feePayer: req.extra.feePayer!, memo: req.extra.memo });
      transaction = s.transaction;
      sol = { sig: s.signature, memo: s.memo, blockhash: s.blockhash, ...(s.slot !== undefined ? { slot: s.slot } : {}) };
    } catch (e: any) {
      if (e?.name === "TimeoutError" || e?.cause?.name === "TimeoutError") throw e; // the caller reports time-outs
      throw new X402Error("sign_failed", e?.message ?? "Could not build the Solana payment.");
    }
    if (req.version === 1) return { name: "X-PAYMENT", value: b64encode(JSON.stringify({ x402Version: 1, scheme: "exact", network: req.raw.network, payload: { transaction } })), sol };
    return { name: "PAYMENT-SIGNATURE", value: b64encode(JSON.stringify({ x402Version: 2, resource, accepted: req.raw, payload: { transaction } })), sol };
  }
  const nonce = randomNonce();
  const validBefore = BigInt(Math.floor(Date.now() / 1000) + Math.min(req.maxTimeoutSeconds, MAX_VALIDITY_SECONDS));
  const message = { from: signer.address, to: req.payTo, value: BigInt(req.amount), validAfter: 0n, validBefore, nonce };
  let signature: Hex;
  try {
    signature = await signer.signTypedData({ domain: { name: req.extra.name, version: req.extra.version, chainId: req.chain.id, verifyingContract: req.asset as Hex }, types: TYPES, primaryType: "TransferWithAuthorization", message });
  } catch (e: any) {
    throw new X402Error("sign_rejected", e?.shortMessage ?? e?.message ?? "Signature rejected.");
  }
  const authorization = { from: signer.address, to: req.payTo, value: req.amount, validAfter: "0", validBefore: validBefore.toString(), nonce };
  const auth = { nonce, validBefore: Number(validBefore) };
  if (req.version === 1) return { name: "X-PAYMENT", value: b64encode(JSON.stringify({ x402Version: 1, scheme: "exact", network: req.raw.network, payload: { signature, authorization } })), auth };
  return { name: "PAYMENT-SIGNATURE", value: b64encode(JSON.stringify({ x402Version: 2, resource, accepted: req.raw, payload: { signature, authorization } })), auth };
}

/** Settlement details a server returns after a paid call, when it sends them. */
export function readSettlement(res: Response): { tx?: string; network?: string; success?: boolean; errorReason?: string } | null {
  const h = res.headers.get("payment-response") ?? res.headers.get("x-payment-response");
  if (!h) return null;
  try {
    const j = JSON.parse(b64decode(h));
    if (!j || typeof j !== "object" || Array.isArray(j)) return null;
    const tx = [j.transaction, j.txHash, j.tx].find((t) => typeof t === "string");
    return { ...(tx ? { tx } : {}), ...(typeof j.network === "string" ? { network: j.network } : {}), ...(typeof j.success === "boolean" ? { success: j.success } : {}), ...(typeof j.errorReason === "string" ? { errorReason: clip(j.errorReason) } : {}) };
  } catch {
    return null;
  }
}

/** What an EVM payment authorized on-chain: anyone holding it can execute it until `validBefore`
 *  (unix seconds), once. `authorizationState(from, nonce)` on the token says whether it was used. */
export type SignedAuth = { nonce: Hex; validBefore: number };
/** What a Solana payment can be found by on-chain later (see checkSolanaPayment): our signature, its
 *  memo, its blockhash and the slot that blockhash was read at. */
export type SignedSol = { sig: string; memo: string; blockhash: string; slot?: number };
export type Signed = { req: Requirement; from: string; metered?: { ceiling: string; deadline: number; nonce?: string }; auth?: SignedAuth; sol?: SignedSol; token?: { amount: string; spender?: string; deadline?: number; nonce?: string } };
export type PaidCall = { res: Response; paid: (Signed & { tx: string | null }) | null };

/**
 * Fetch an x402 resource, paying once when it answers 402.
 * `approve` sees the chosen requirement before anything is signed; throw to stop.
 * `onSigned` runs once the payment is signed and before it is sent: from then on the payment
 * can be executed whatever the server answers (or if it never answers), so a spend limit has to
 * count it here, at its full amount, not from what the server reports back.
 */
export async function x402fetch(
  url: string,
  init: RequestInit,
  opts: { signer: Signer | (() => Promise<Signer>); solana?: SolanaPayer; prefer?: ChainKey[]; approve?: (req: Requirement) => Promise<void> | void; onSigned?: (s: Signed) => void | Promise<void>; fetch?: typeof fetch; payIn?: "stablecoin" | "wafermap"; tokenPriceUsd?: () => Promise<number>; meter?: boolean; reader?: ChainReader; maxTokenAmount?: bigint },
): Promise<PaidCall> {
  const f = opts.fetch ?? fetch;
  const given = new Headers(init.headers);
  if (given.has("payment-signature") || given.has("x-payment")) throw new X402Error("already_paid", "The request already carries a payment header; it was not signed again.");
  if (typeof ReadableStream !== "undefined" && init.body instanceof ReadableStream) throw new X402Error("stream_body", "A streaming request body cannot be sent twice (once to read the price, once to pay). Pass a string or buffer.");
  const first = await f(url, init);
  if (first.status !== 402) return { res: first, paid: null };
  // A quote reached through a redirect belongs to another origin than the one asked: do not pay it.
  if (first.url && new URL(first.url).origin !== new URL(url).origin) throw new X402Error("redirected_quote", `${new URL(url).host} redirected to ${new URL(first.url).host} before asking for payment. Nothing was signed.`);
  const quote = await readQuote(first);
  // Some servers (Wafermap among them) quote even when the input is wrong; never sign for that.
  if (quote.inputError) throw new X402Error(quote.inputError.code, quote.inputError.serverCode ? `${quote.inputError.message} (${quote.inputError.serverCode})` : quote.inputError.message);
  // The paid request goes to the URL that quoted (a same-origin redirect was already followed to reach it) and
  // never follows a redirect elsewhere: the payment header stays with the origin that quoted.
  const paidUrl = first.url && new URL(first.url).origin === new URL(url).origin ? first.url : url;
  const send = (header: { name: string; value: string }) => {
    const headers = new Headers(init.headers);
    headers.set(header.name, header.value);
    return f(paidUrl, { ...init, headers, redirect: "manual" });
  };
  if (opts.payIn === "wafermap") {
    const t = quote.token;
    if (!t) throw new X402Error("token_not_offered", "This call is not offered in $WAFERMAP right now (or not to a known Wafermap relayer). Pay in USDG or USDC.");
    const cap = opts.maxTokenAmount !== undefined && opts.maxTokenAmount < MAX_TOKEN_AMOUNT ? opts.maxTokenAmount : MAX_TOKEN_AMOUNT;
    // A ceiling on tokens that needs no price: a wrong or moved price cannot take more than this.
    if (BigInt(t.amount) > cap) throw new X402Error("token_amount_too_high", `The quote asks for ${(Number(BigInt(t.amount) / 10n ** 12n) / 1e6).toLocaleString("en-US")} $WAFERMAP, more than one payment may take. Nothing was signed.`);
    // Value what would be signed at the client's own market price; the quote's USD figure is only a claim.
    const price = await (opts.tokenPriceUsd ?? (() => wafermapPriceUsd(f)))();
    if (!Number.isFinite(price) || !(price > 0)) throw new X402Error("price_unavailable", "The $WAFERMAP price given is not a positive number, so the amount cannot be checked. Nothing was signed.");
    const value = (Number(t.amount) / 1e18) * price;
    if (!Number.isFinite(value) || value > t.usd * TOKEN_VALUE_SLACK + 0.0005) throw new X402Error("price_mismatch", `The quote asks for $WAFERMAP worth about $${Number.isFinite(value) ? value.toFixed(4) : "?"} at the market price, more than the $${t.usd} it states. Nothing was signed.`);
    const usd = Math.max(t.usd, Math.round(value * 1e6) / 1e6);
    // For caps and the ledger it is a Robinhood Chain payment worth `usd`; the token amount and spender travel with it.
    const req: Requirement = { version: 2, chain: PAY_CHAINS[0], amount: String(Math.round(usd * 1e6)), usd, payTo: DEAD, asset: WAFERMAP_TOKEN, maxTimeoutSeconds: t.maxTimeoutSeconds, extra: {}, raw: t.raw, token: { amount: t.amount, spender: t.spender } };
    if (opts.approve) await opts.approve(req);
    const signer = typeof opts.signer === "function" ? await opts.signer() : opts.signer;
    const header = await signTokenPayment(signer, t, quote.resource, cap);
    const signed: Signed = { req, from: signer.address, token: { amount: t.amount, spender: t.spender, deadline: header.deadline } };
    await opts.onSigned?.(signed);
    const res = await send(header);
    return { res, paid: { ...signed, tx: readSettlement(res)?.tx ?? null } };
  }
  if (opts.meter) {
    // Metered: pay the tokens used, up to the quoted ceiling, on a network the server meters on.
    const pref = (opts.prefer ?? CHAIN_KEYS).filter((k) => k !== "solana");
    const found = pref.map((k) => quote.metered?.find((q) => q.chain.key === k)).find(Boolean);
    if (!found) throw new X402Error("metered_not_offered", quote.metered?.length ? `Metered calls are offered on ${quote.metered.map((q) => q.chain.name).join(", ")}; pick one of those networks.` : "This call is not offered as a metered (pay per token) call. Pay the flat price instead.");
    const signer = typeof opts.signer === "function" ? await opts.signer() : opts.signer;
    // Whether a second signature (the EIP-2612 permit) is needed is decided before approve, and shown to it.
    const plan = found.gasless && opts.reader ? await permitPlan(opts.reader, found.chain, signer.address, found.asset as Hex, BigInt(found.amount)) : null;
    const req: Requirement = { ...found, permit: !!plan };
    if (opts.approve) await opts.approve(req);
    const declared = quote.extensions?.eip2612GasSponsoring;
    const header = await signUptoPayment(signer, req, quote.resource, { gasless: !!req.gasless, plan, extensions: declared ? { eip2612GasSponsoring: declared } : undefined });
    const signed: Signed = { req, from: signer.address, metered: { ceiling: req.amount, deadline: header.deadline } };
    await opts.onSigned?.(signed);
    const res = await send(header);
    return { res, paid: { ...signed, tx: readSettlement(res)?.tx ?? null } };
  }
  const prefer = opts.prefer ?? CHAIN_KEYS;
  if (!opts.solana && quote.accepts.length && quote.accepts.every((a) => a.chain.vm === "svm")) throw new X402Error("no_solana_wallet", "This service is paid only on Solana and no Solana wallet was given.");
  const req = choose(quote, prefer.filter((k) => k !== "solana" || opts.solana));
  if (opts.approve) await opts.approve(req);
  const svm = req.chain.vm === "svm";
  const signer = svm ? null : typeof opts.signer === "function" ? await opts.signer() : opts.signer;
  const header = await signPayment(signer!, req, quote.resource, opts.solana);
  const signed: Signed = { req, from: svm ? opts.solana!.address : signer!.address, ...(header.auth ? { auth: header.auth } : {}), ...(header.sol ? { sol: header.sol } : {}) };
  await opts.onSigned?.(signed);
  const res = await send(header);
  return { res, paid: { ...signed, tx: readSettlement(res)?.tx ?? null } };
}
