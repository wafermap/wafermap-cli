// One set of Wafermap tools for agent frameworks (Vercel AI SDK, LangChain, OpenAI Agents SDK). Each kit wraps these
// same specs, so every framework gets the same wallet, the same caps and the same receipts as the CLI and the MCP
// server: payments go through Wafermap (core.ts), which checks the per-payment and daily caps and books every signed
// payment before it leaves the machine.
import { z } from "zod";
import { Wafermap, WafermapError, mergeLog, type Approval, type SpendEntry } from "../core.js";
import { checkBeforeTrade } from "../check.js";
import { keychainGet } from "../keychain.js";
import { openWallet } from "../local.js";
import { config, spendLog } from "../store.js";

export type KitOptions = {
  /** Let the agent execute swaps (always within the per-swap cap). Default false: the agent can only quote. */
  allowSwaps?: boolean;
  /** Called with each image or audio result (as a data: URL) that was left out of the text the model sees. */
  onMedia?: (m: { tool: string; mimeType: string; dataUrl: string }) => void;
  /** Spending history for the wafermap_history tool. The local wallet passes its spend.jsonl; a Wafermap you
   *  built yourself has no history tool unless you pass this. */
  history?: () => SpendEntry[];
};

export type ToolSpec<S extends z.ZodObject<any> = z.ZodObject<any>> = {
  name: string;
  description: string;
  schema: S;
  execute: (input: z.infer<S>) => Promise<unknown>;
};

const NETS = ["robinhood", "solana", "base", "arbitrum", "polygon", "arc", "soneium"] as const;
const net = () => z.enum(NETS).optional().describe("Payment network: robinhood (USDG), or solana, base, arbitrum, polygon, arc or soneium (USDC). Defaults to the wallet's network.");
const swapNet = () => z.enum(["robinhood", "base"]).optional().describe("Swap network: robinhood or base.");

/** Image and audio come back as data: URLs; the model gets a short placeholder instead of megabytes of base64. */
function scrub(tool: string, v: unknown, onMedia?: KitOptions["onMedia"]): unknown {
  if (typeof v === "string" && /^data:(image|audio)\/[\w.+-]+;base64,/.test(v)) {
    const mimeType = v.slice(5, v.indexOf(";"));
    onMedia?.({ tool, mimeType, dataUrl: v });
    return `[${mimeType}, ${Math.round(((v.length - v.indexOf(",") - 1) * 3) / 4 / 1024)} KB${onMedia ? ", passed to onMedia" : ", left out"}]`;
  }
  if (Array.isArray(v)) return v.map((x) => scrub(tool, x, onMedia));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(tool, x, onMedia)]));
  return v;
}

/** A refusal (a cap, a declined approval, a failed call) goes back to the model as data it can read and act on,
 *  never as an exception that ends the run. Nothing was paid unless `paid` says so. */
function refusal(e: unknown) {
  // By shape, not instanceof: a Wafermap built from the main entry and a kit bundle each carry their own class.
  const x = e as any;
  return { error: { code: x instanceof Error && typeof (x as any).code === "string" ? (x as any).code : "error", message: String(x?.message ?? e) } };
}

/** The tool specs for one wallet. Every result is JSON-safe; paid results carry a receipt with the transaction. */
export function wafermapToolSpecs(wm: Wafermap, o: KitOptions = {}): ToolSpec[] {
  const run =
    <S extends z.ZodObject<any>>(name: string, f: (i: z.infer<S>) => Promise<unknown>) =>
    async (i: z.infer<S>) => {
      try {
        // Validated here too: a kit that hands the model a plain JSON schema gets the input unchecked.
        const parsed = schemas.get(name)!.safeParse(i ?? {});
        if (!parsed.success) return { error: { code: "invalid_input", message: parsed.error.issues.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; ") } };
        return scrub(name, await f(parsed.data as z.infer<S>), o.onMedia);
      } catch (e) {
        return refusal(e);
      }
    };
  const schemas = new Map<string, z.ZodObject<any>>();
  const spec = <S extends z.ZodObject<any>>(name: string, description: string, schema: S, f: (i: z.infer<S>) => Promise<unknown>): ToolSpec => {
    schemas.set(name, schema);
    return { name, description, schema, execute: run(name, f) as ToolSpec["execute"] };
  };

  const specs: ToolSpec[] = [
    spec("wafermap_wallet", "The agent wallet: address, USDG/USDC and ETH balances, spending caps and today's spend.", z.object({}), async () => ({
      address: wm.address,
      solanaAddress: wm.solanaAddress,
      balances: await wm.balances(),
      limits: wm.limits,
      spentTodayUsd: Number(wm.spentToday().toFixed(6)),
      network: wm.network,
      swapsEnabled: !!o.allowSwaps,
    })),
    spec(
      "wafermap_resources",
      "List Wafermap's pay-per-call resources (LLMs, image and audio models, web reading, on-chain data, tokenized stocks, prediction markets, workflows), each with an id, a USD price and its input fields.",
      z.object({ query: z.string().optional().describe("Filter by words in the name, summary or category.") }),
      async ({ query }) => {
        const q = query?.toLowerCase();
        return (await wm.resources()).filter((r: any) => !q || `${r.id} ${r.name} ${r.summary} ${r.category}`.toLowerCase().includes(q)).map((r: any) => ({ id: r.id, name: r.name, priceUsd: r.price, category: r.category, summary: r.summary, input: r.input ?? r.fields }));
      },
    ),
    spec(
      "wafermap_call",
      "Run one Wafermap resource and pay its exact price over x402 from the agent wallet, within the per-payment and daily caps. Failed calls are not charged. The answer has the result and a receipt with the transaction.",
      z.object({
        resource: z.string().describe("Resource id from wafermap_resources, e.g. token-due-diligence, prediction-markets, stock-signal."),
        input: z.record(z.string(), z.any()).optional().describe("The resource's input fields."),
        network: net(),
        metered: z.boolean().optional().describe("LLM resources only: sign a ceiling and pay only the tokens used (USDC on base, arbitrum or polygon)."),
      }),
      ({ resource, input, network, metered }) => wm.call(resource, input ?? {}, { network, metered }),
    ),
    spec(
      "wafermap_check_before_trade",
      "Before buying or selling a token, pay for one Wafermap check of it and get a verdict: go, caution, stop or unknown. A tokenized stock ticker gets its DEX price against Chainlink; a token address gets due diligence under rule dd-1. Costs about $0.02, within the caps; the answer has the reason and a receipt.",
      z.object({
        symbol: z.string().optional().describe("Tokenized stock ticker on Robinhood Chain, e.g. NVDA."),
        token: z.string().optional().describe("Token contract address, when it is not a tokenized stock."),
        chain: z.enum(["robinhood", "base"]).optional().describe("Where the token lives: robinhood (default) or base."),
        network: net(),
      }),
      ({ symbol, token, chain, network }) => checkBeforeTrade(wm, { symbol, token, chain, payNetwork: network }),
    ),
    spec(
      "wafermap_discover",
      "Search the open x402 index for third-party paid APIs (search, weather, enrichment, data). Services marked payable can be called with wafermap_pay.",
      z.object({ query: z.string().min(2).describe("What you need, in a few words."), limit: z.number().int().min(1).max(20).optional() }),
      ({ query, limit }) => wm.discover(query, limit ?? 10),
    ),
    spec(
      "wafermap_pay",
      "Call any https x402 URL (for example one found with wafermap_discover) and pay it if it answers 402, within the caps. GET sends input as query parameters, POST as a JSON body.",
      z.object({
        url: z.string().url().startsWith("https://"),
        method: z.enum(["GET", "POST"]).optional(),
        input: z.record(z.string(), z.any()).optional(),
        network: net(),
      }),
      ({ url, method, input, network }) => wm.pay(url, { method, input, network }),
    ),
    spec(
      "wafermap_swap_quote",
      "Quote a swap through the KyberSwap aggregator on Robinhood Chain or Base. Tokens: ETH, WETH, USDG, USDC, Robinhood stock tickers or a 0x address. Amount is in units of the token sold.",
      z.object({ from: z.string(), to: z.string(), amount: z.string().describe('e.g. "0.01"'), network: swapNet() }),
      async ({ from, to, amount, network }) => {
        const q = await wm.swapQuote(from, to, amount, network);
        return { network: q.network, pay: `${q.amountIn} ${q.tokenIn.symbol}`, receiveAbout: `${q.amountOut} ${q.tokenOut.symbol}`, amountInUsd: q.amountInUsd, amountOutUsd: q.amountOutUsd, costPct: q.impactPct, gasUsd: q.gasUsd, swapsEnabled: !!o.allowSwaps };
      },
    ),
  ];
  if (o.allowSwaps)
    specs.push(
      spec(
        "wafermap_swap",
        "Execute a swap from the agent wallet (needs a little ETH for gas), always within the per-swap cap. Only swap when the user explicitly asked for this trade.",
        z.object({ from: z.string(), to: z.string(), amount: z.string(), network: swapNet(), slippagePct: z.number().min(0.05).max(5).optional().describe("Max slippage, default 1%.") }),
        async ({ from, to, amount, network, slippagePct }) => {
          const q = await wm.swapQuote(from, to, amount, network);
          const r = await wm.swap(q, { slippageBps: Math.round((slippagePct ?? 1) * 100) });
          return { swapped: `${q.amountIn} ${q.tokenIn.symbol} to about ${q.amountOut} ${q.tokenOut.symbol}`, minimumOut: r.amountOutMin, tx: r.tx, approveTx: r.approveTx ?? null, network: q.network };
        },
      ),
    );
  if (o.history) {
    const history = o.history;
    specs.push(spec("wafermap_history", "Recent payments and swaps made by this wallet, newest first, with their transactions.", z.object({ limit: z.number().int().min(1).max(200).optional() }), async ({ limit }) => mergeLog(history()).slice(-(limit ?? 30)).reverse()));
  }
  return specs;
}

export type LocalWalletOptions = {
  /** The keystore password. Default: WAFERMAP_PASSWORD, else the OS keychain (`wafermap keychain on`). */
  password?: string;
  /** Called before every payment or swap, after the caps passed. Return false to refuse. */
  approve?: (a: Approval) => boolean | Promise<boolean>;
};

/** The CLI's own wallet: the key from ~/.wafermap/keystore.json, the caps and network from `wafermap limits`, and
 *  every payment written to the same spend.jsonl that `wafermap history` reads. Swaps follow `--mcp-swaps`. */
export function localWallet(o: LocalWalletOptions = {}): { wallet: Wafermap; options: KitOptions } {
  const password = o.password ?? (process.env.WAFERMAP_PASSWORD || keychainGet());
  if (!password) throw new WafermapError("no_password", "No wallet password: pass one, set WAFERMAP_PASSWORD, or run `wafermap keychain on` once.");
  return { wallet: openWallet(password, o.approve), options: { allowSwaps: !!config().mcpSwaps, history: spendLog } };
}

/** A kit's input: your own Wafermap instance, or nothing for the local CLI wallet. */
export type KitInput = { wallet?: Wafermap; password?: string; approve?: LocalWalletOptions["approve"] } & KitOptions;

export function resolveKit(i: KitInput = {}): ToolSpec[] {
  if (i.wallet) return wafermapToolSpecs(i.wallet, i);
  const local = localWallet(i);
  return wafermapToolSpecs(local.wallet, { ...local.options, ...stripUndefined({ allowSwaps: i.allowSwaps, onMedia: i.onMedia, history: i.history }) });
}

const stripUndefined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
