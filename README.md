# wafermap

The CLI, SDK and MCP server behind [Wafermap](https://wafermap.xyz): an x402 wallet for AI agents. One local, encrypted key that can:

- **call** Wafermap's pay-per-call resources (LLMs, image and audio models, web reading, on-chain data, tokenized stocks, prediction markets)
- **discover** third-party x402 services in the open x402 index and **pay** them
- **swap** tokens through the KyberSwap aggregator

Every payment is checked against a per-payment cap and a daily cap before anything is signed. Swaps have their own per-swap cap. Payments settle in USDG on Robinhood Chain or USDC on Solana, Base, Arbitrum, Polygon, Arc or Soneium and are gasless; swaps need a little ETH for gas.

## Install

```bash
npm i -g @wafermapxyz/cli
wafermap init
```

The command is `wafermap`. The package is **`@wafermapxyz/cli`** on npm (the `wafermapxyz` scope, after the wafermap.xyz domain), the same build as https://wafermap.xyz/cli/wafermap.tgz and this repository. The bare name `wafermap` on npm is **not** this package: the registry refuses it for everyone. Coming from the tarball install? Run `npm rm -g wafermap` first; your wallet in `~/.wafermap` stays.

`init` creates a key and encrypts it with your password (scrypt + AES-256-GCM) in `~/.wafermap/keystore.json`. Back it up with `wafermap export-key`. Then send a few dollars of USDC on Solana to the Solana address it prints, or USDG (Robinhood Chain) or USDC (Base, Arbitrum, Polygon) to its EVM address.

The Solana address comes from the same key (derived with HMAC-SHA256), so one backup covers both. `wafermap export-key --solana` prints the Solana secret key in the form Phantom and Solflare import. `wafermap address` shows both addresses.

## CLI

```bash
wafermap balance
wafermap doctor            # version, MCP clients, caps, funds and service; pays nothing
wafermap limits --per-payment 0.1 --per-day 1 --per-swap 25 --network robinhood
wafermap resources stock
wafermap call prediction-markets query="fed rates"
wafermap call flux-2-dev prompt="a glossy silicon wafer" --out wafer.png
wafermap discover weather
wafermap pay https://x402.agentindex.world/weather city=Jakarta
wafermap swap 0.01 ETH USDG
wafermap history
wafermap statement --month 2026-11 --out nov.json
wafermap statement --verify nov.json
```

Add `--yes` to skip the confirmation prompt (caps still apply), `--network base`, `arbitrum`, `polygon`, `arc`, `soneium` or `solana` to pay in USDC on that network (swaps run on `robinhood` or `base`). Set `WAFERMAP_PASSWORD` to avoid the password prompt in scripts.

## Claude Code plugin

```
/plugin marketplace add wafermap/wafermap-cli
/plugin install wafermap@wafermap
```

The plugin adds two MCP servers and a skill:
- `wafermap-catalog`: the remote catalog at https://wafermap.xyz/mcp. It browses resources and input schemas, works without setup, and cannot pay.
- `wafermap`: this CLI's MCP server (`npx -y @wafermapxyz/cli@0.5 mcp`), which is the wallet.
- A skill that tells Claude to check prices first and report the transaction of every payment.

Set the wallet up once in a terminal (`init`, `keychain on`, `limits`, then fund the address; see [Install](#install)), then reconnect `wafermap` with `/mcp`. `/wafermap:setup` checks each step without touching the password. The plugin files are in [`plugin/`](plugin); the marketplace is [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json).

## Codex plugin

```bash
codex plugin marketplace add wafermap/wafermap-cli
codex plugin add wafermap@wafermap
```

It is the same plugin as for Claude Code: the remote catalog (`wafermap-catalog`), the local wallet server (`wafermap`) and the skill. The wallet setup is the same too: `init`, `keychain on`, `limits`, then fund the address. Start a new Codex session afterwards so the `wafermap` server connects. The Codex manifest is [`plugin/plugin.json`](plugin/plugin.json) and the marketplace is [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json).

## Cursor plugin

The same plugin has a Cursor manifest, [`plugin/.cursor-plugin/plugin.json`](plugin/.cursor-plugin/plugin.json), and this repository is a Cursor marketplace ([`.cursor-plugin/marketplace.json`](.cursor-plugin/marketplace.json)). It is listed on [cursor.directory](https://cursor.directory/plugins/wafermap), where each MCP server has an Add to Cursor button. Until it is in the Cursor Marketplace, you can also install the whole plugin locally:

```bash
git clone https://github.com/wafermap/wafermap-cli
mkdir -p ~/.cursor/plugins/local
cp -R wafermap-cli/plugin ~/.cursor/plugins/local/wafermap
```

Then run Developer: Reload Window. Cursor reads its MCP servers from [`plugin/cursor/mcp.json`](plugin/cursor/mcp.json): the same catalog and local wallet server. The wallet setup is the same as above.

## Skill only

```bash
npx skills add wafermap/wafermap-cli
```

Installs the `wafermap` skill into Claude Code, Codex, Cursor and the other agents the [skills CLI](https://www.npmjs.com/package/skills) supports. The same file is at https://wafermap.xyz/skill.md for agents that read a URL. The skill tells the agent how to add the two MCP servers (after asking you) and walks you through the wallet setup.

## MCP server

Give Claude Desktop, Cursor or any MCP client the same wallet. First put the wallet password in your operating system's keychain, once, in a terminal:

```bash
wafermap keychain on
```

Then the client config holds no secret:

```json
{
  "mcpServers": {
    "wafermap": {
      "command": "wafermap",
      "args": ["mcp"]
    }
  }
}
```

`wafermap keychain on` stores the password with Windows DPAPI (a file only your Windows user can decrypt), in the macOS Keychain, or in the Secret Service on Linux (GNOME Keyring, KWallet, through `secret-tool`). `wafermap keychain` shows whether it is set and still unlocks the wallet; `wafermap keychain off` removes it. This keeps the password out of config files, backups and screenshots. It does not stop a program already running as you, which could also ask the OS for it. Setting `WAFERMAP_PASSWORD` in the client's `env` still works, but the password then sits in plain text in that config file, and the server says so when it starts.

Tools: `wafermap_wallet`, `wafermap_resources`, `wafermap_call`, `wafermap_discover`, `wafermap_pay`, `wafermap_swap_quote`, `wafermap_swap`, `wafermap_history`. Swaps from MCP are off until you run `wafermap limits --mcp-swaps on`.

To approve every payment yourself, run `wafermap limits --mcp-confirm on` and restart the MCP server. Each payment and swap then waits for you in the client, showing the amount, asset, recipient, network and resource, before the wallet signs. It uses MCP elicitation; a client that cannot show the prompt gets a refusal and nothing is paid. The caps still apply first.

## SDK

```ts
import { Wafermap } from "@wafermapxyz/cli";

const wm = new Wafermap({ privateKey: process.env.AGENT_KEY as `0x${string}`, limits: { perPayment: 0.05, perDay: 2 } });

const { result, receipt } = await wm.call("stock-signal", { symbol: "TSLA" });
const services = await wm.discover("token price");
const paid = await wm.pay(services[0].url, { method: "POST", input: { symbol: "ETH" }, network: "base" });
const quote = await wm.swapQuote("ETH", "USDG", "0.01");
await wm.swap(quote);
```

Pass `approve: (a) => boolean` to confirm each payment or swap yourself. It runs after the caps and before anything is signed, and may be async, so it is also the place for a check of your own or from any provider. For payments `a` has `url`, `payTo`, `caip` (the network as a CAIP-2 id) and `asset` next to `what`, `usd` and `network`:

```ts
const trusted = new Map([["api.example.com", "0x…"]]); // host → the recipient you expect
const wm = new Wafermap({
  privateKey,
  approve: (a) => a.kind !== "service" || trusted.get(new URL(a.url!).host)?.toLowerCase() === a.payTo!.toLowerCase(),
});
```

Return false or throw to stop the payment; nothing is signed. Other payments from the same wallet wait while it runs, so give a remote check a timeout. `url` includes the query string, which holds the input of a GET call: strip it before sending it to anyone.

Pass `ledger` to persist spending for the daily cap. Lower level: `x402fetch(url, init, { signer })` pays any x402 v1 or v2 endpoint.

## Check before a trade

One paid check before your agent buys or sells, with a verdict worked out in code you can read (not by a model). It is the check [Omen](https://omenagent.com) pays for before each BUY or SELL call.

```ts
import { Wafermap, checkBeforeTrade } from "@wafermapxyz/cli";

const wm = new Wafermap({ privateKey: process.env.AGENT_KEY as `0x${string}`, limits: { perPayment: 0.02, perDay: 0.5 } });

const c = await checkBeforeTrade(wm, { symbol: "NVDA" });   // tokenized stock: DEX price vs Chainlink
// or: checkBeforeTrade(wm, { token: "0x…", chain: "robinhood" })  // any token: due diligence, rule dd-1
if (c.verdict === "stop") return;
console.log(c.verdict, c.why, c.receipt?.tx);
```

| Input | Resource paid ($0.02) | Verdict |
| --- | --- | --- |
| `symbol` | `stock-signal` | `go` when the DEX vs Chainlink gap is within `maxPremiumPct` (default 1%), else `caution`; `unknown` with no premium |
| `token` | `token-due-diligence` | dd-1 `looks normal` → `go`, `caution` → `caution`, `high risk` → `stop`, `insufficient data` → `unknown` |

It never throws: a check that could not run (cap reached, no funds, bad input) returns `ok: false`, verdict `unknown` and the reason, and a failed call is not charged. What each verdict means for the trade is your agent's call. The same check is the `wafermap_check_before_trade` tool in the MCP server and in every framework kit.

## Agent framework kits

The same wallet, caps and receipts as the CLI and the MCP server, as tools for the Vercel AI SDK, LangChain and the OpenAI Agents SDK. With no options, a kit opens the CLI's own wallet: the key from `~/.wafermap/keystore.json` (password from `WAFERMAP_PASSWORD` or `wafermap keychain on`), the caps from `wafermap limits`, and every payment written to the log that `wafermap history` reads. Or pass `wallet: new Wafermap({ ... })`.

```ts
// Vercel AI SDK (npm i ai)
import { generateText, stepCountIs } from "ai";
import { wafermapTools } from "@wafermapxyz/cli/ai";
await generateText({ model, tools: wafermapTools(), stopWhen: stepCountIs(5), prompt: "Due diligence on 0x… on Robinhood Chain" });

// LangChain (npm i @langchain/core langchain)
import { createAgent } from "langchain";
import { wafermapTools } from "@wafermapxyz/cli/langchain";
const agent = createAgent({ model, tools: wafermapTools() });

// OpenAI Agents SDK (npm i @openai/agents)
import { Agent, run } from "@openai/agents";
import { wafermapTools } from "@wafermapxyz/cli/openai-agents";
await run(new Agent({ name: "Analyst", instructions: "Use Wafermap for market data.", tools: wafermapTools() }), "What does Polymarket say about the Fed?");
```

Tools: `wafermap_wallet`, `wafermap_resources`, `wafermap_call`, `wafermap_discover`, `wafermap_pay`, `wafermap_swap_quote`, plus `wafermap_history` for the local wallet and `wafermap_swap` only with `allowSwaps: true` (the local wallet follows `wafermap limits --mcp-swaps`).

- Every payment passes the per-payment and daily caps before anything is signed, and is booked before it leaves the machine. `approve: (a) => boolean` confirms each one yourself.
- A refused call (a cap, a declined approval, a failed call) comes back to the model as `{ error: { code, message } }`, so the agent can read it and change course instead of crashing.
- Paid results carry the receipt (`network`, `amountUsd`, `payer`, `tx`). Images and audio are left out of the model's context; `onMedia` receives them.

## $WAFERMAP holder discount

A wallet that holds at least 100,000 $WAFERMAP on Robinhood Chain pays 50% less for Wafermap's own resources when it pays on an EVM network (Robinhood Chain, Base, Arbitrum, Polygon, Arc, Soneium). Nothing to set up: `wafermap call` names the wallet to Wafermap and the quote comes back discounted; the server re-checks the balance of the wallet that signs. Marketplace listings and Solana payments keep the regular price. Check a wallet: https://wafermap.xyz/api/holder?address=0x…, or run `wafermap holder`.

LLM resources can also be **metered**: `wafermap call llama-4-scout prompt="hi" --metered --network base` signs a ceiling (shown before you confirm) and pays only the tokens the model used, at least $0.001, in USDC on Base, Arbitrum or Polygon. No gas needed. Caps count the ceiling. Details: https://wafermap.xyz/docs#metered

LLM resources can **stream**: `wafermap call gemma-4 prompt="hi" --stream` prints the answer as it arrives, and the payment settles only once the model finishes.

Wafermap's own resources can also be **paid in $WAFERMAP at 50% off, and the tokens are burned**: `wafermap approve-wafermap` once (a Permit2 approval, one Robinhood Chain transaction), then `wafermap call <id> --pay wafermap`. Each payment is a Permit2 signature for one exact amount, usable for two minutes only by Wafermap's relayer (fixed in the client), checked against a market price the client reads itself.

With 1,000,000 $WAFERMAP the wallet is **Pro**: 10 free calls a day (UTC) to resources listed at $0.01 or less. `wafermap call` sends a holder pass (a signed message, no transaction, valid 24 hours) to Wafermap only; when a call is free, nothing is signed for payment and it prints `✓ Free call`. Holders of 100,000 also unlock x402 Tracker Pro: `wafermap pass` prints a pass for its API. Details: https://wafermap.xyz/docs#holders

## Where the limits live

The caps sit with the key, on your machine. Before the wallet signs anything it reads the 402 quote and refuses when the price is above the per-payment cap or would take today's spend past the daily cap, so nothing is signed and nothing can be charged. With `--mcp-confirm on`, you also approve each MCP payment yourself before it is signed. A budget written in a prompt is an instruction, not a limit: set it with `wafermap limits`. More: https://wafermap.xyz/docs#limits

**The daily cap counts what the wallet signed, not what a server says it charged.** Every payment is written to `spend.jsonl` at its full signed amount the moment it is signed, before it is sent, and stays counted whatever the server answers: an error, a receipt saying $0, no receipt, or no answer at all. Check, sign and record run one payment at a time within a process, so calls started together cannot share the same remaining budget. Across processes on the same wallet (two MCP clients, or the CLI next to the MCP server), the wallet re-reads the shared log right after recording a signed payment and, if the cap is now passed, drops that payment before it is sent. (Before 0.3.3 the cap trusted the server's receipt; see [CHANGELOG.md](CHANGELOG.md).)

**What the wallet cannot enforce.** An x402 `exact` payment is a signed authorization (EIP-3009 on EVM chains, a partially signed transaction on Solana). Whoever receives it can execute it once until it expires. The wallet signs EVM authorizations for at most 90 seconds, or less when the server asks for less (300 before 0.4.0). "A failed call costs $0" is therefore a promise of the server you pay: Wafermap's server settles only after the resource worked and otherwise lets the authorization expire unused. You do not have to take that on trust: `wafermap history --verify` asks each token contract (`authorizationState`) whether every signed payment was executed, and shows the ones that expired unused (`error` means the RPC did not answer). Because `authorizationState` is also true after `cancelAuthorization`, a payment only shows as `used` once the contract's `AuthorizationUsed` event for that nonce is found (in the settlement transaction, or in the blocks between signing and expiry); a nonce that is spent but never executed shows as `cancelled`. The search needs `eth_getLogs`, which Base's public RPC refuses; set `WAFERMAP_RPC_BASE` to your own RPC if a Base payment without a transaction on record shows `error`. Solana payments are checked too, on the public Solana RPC by default (`WAFERMAP_RPC_SOLANA` to use another), not on Wafermap's: from 0.4.7 the wallet logs its own signature, the memo, the blockhash and its slot for each Solana payment. The check anchors the payment to the block its blockhash names (verified on-chain), and shows `used` when a transaction carrying the wallet's signature landed and succeeded, `unused` when the chain is past the blockhash's last valid height and the wallet's USDC history back to that block has no such transaction, and `pending` otherwise. Anything the RPC cannot establish for sure shows `error`, never `unused`. Solana payments logged before 0.4.7 can only be confirmed through the transaction the server named; otherwise they show `unknown`. The caps bound the worst case either way.

**Time limits.** Requests to paid resources and services, to Wafermap's API, to the swap API and to Solana RPC give up after 60 seconds (`timeoutMs` in the SDK); EVM RPC calls keep viem's own time-outs. `wafermap resources` uses the same limit. Set `WAFERMAP_TIMEOUT_MS` to change it for the CLI and the MCP server. A paid call that times out after the payment was signed says so: the payment stays counted, and for EVM payments the message says until when it can be executed.

**Swaps.** The wallet builds the swap, checks it, and only then approves and sends. The swap must go to KyberSwap's router (`0x6131B5fae19EA4f9D964eAc0408E4408b66337b5` on Robinhood Chain and Base). The calldata itself is decoded and must trade the quoted tokens, spend exactly the quoted amount, send the output to this wallet, take no fee, and carry an on-chain minimum output of the built output less your slippage, where the built output must be within your slippage of the quote. ETH is sent only when selling ETH, and an ERC-20 approval is for exactly the amount, to that router, and only when the allowance is lower. The router and the route it executes are KyberSwap's: the wallet checks what the call asks for, not what the router contract does.

The checks are in [`src/core.ts`](src/core.ts) (`gate`, `paidFetch`, `checkPayment`), the keystore in [`src/store.ts`](src/store.ts), payment signing in [`shared/x402client.ts`](shared/x402client.ts) and [`shared/solana.ts`](shared/solana.ts). The tests in [`test/caps.test.mjs`](test/caps.test.mjs) run the caps against a local server that lies; [`test/hardening.test.mjs`](test/hardening.test.mjs) covers expiry, time limits, swap checks and the keychain (real DPAPI on Windows; on macOS and Linux the `security` and `secret-tool` calls run against a stub, not a real keychain). CI runs them on Linux, Windows and macOS.

## Build from source

```bash
git clone https://github.com/wafermap/wafermap-cli.git && cd wafermap-cli
npm ci
npm run build          # dist/cli.js, dist/index.js and type declarations (strict tsc)
npm test               # the caps against a mock server that misbehaves
node dist/cli.js --help
npm i -g .             # optional: install this build as `wafermap`
```

Layout: `src/` is the CLI, SDK and MCP server; `shared/` is the x402 client, the Solana payment builder, the swap helpers and the resource catalog, the same files the Wafermap site uses.

## Files

`~/.wafermap/keystore.json` (encrypted key), `config.json` (caps, network), `spend.jsonl` (history). Override the folder with `WAFERMAP_HOME`, the RPCs with `WAFERMAP_RPC_ROBINHOOD` / `WAFERMAP_RPC_BASE`.

Docs: https://wafermap.xyz/docs#cli · Security: [SECURITY.md](SECURITY.md) · License: [MIT](LICENSE)
