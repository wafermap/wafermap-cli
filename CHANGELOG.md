# Changelog

## 0.5.7 (19 Dec 2026)

**`approve` sees the URL and the recipient, so you can plug in your own endpoint check.**

- SDK: for payments, `approve` now also gets `url`, `payTo`, `caip` (the network as a CAIP-2 id) and `asset` as separate fields. Before, the recipient was only inside the `detail` text. It runs after the caps and before anything is signed, so an allowlist or a check from any provider fits there without a change to the wallet. Nothing is sent anywhere by default.
- An `approve` that throws stops the payment with code `declined` and its message. It used to surface as a `network_error` of the service.

## 0.5.6 (19 Dec 2026)

**Signed statements: `--verify` now covers what each payment bought.**

- Wafermap signs every JSON statement it issues. `wafermap statement --verify <file>` checks that signature as well as each transfer on-chain, so an edited resource name, date or total is caught. The chain alone could only confirm the transfers. Exit code 2 when the signature does not match.
- The signature is an EIP-191 message over the SHA-256 of the statement's canonical JSON, so re-indenting a file does not break it. The signer must be an address fixed in this client. Statements downloaded before today have no signature and say so; download them again for a signed copy. CSV files are not signed.
- Robinhood Chain reads fall back to a second public RPC (`robinhood.drpc.org`) when the default one cannot be reached; some networks block its domain. `balance`, `statement --verify`, `history --verify` and swaps work there now. Your own `WAFERMAP_RPC_ROBINHOOD` is never replaced.
- SDK: `verifySignature(statement)` returns `valid`, `unsigned` or `invalid`. Suggested in [#4](https://github.com/wafermap/wafermap-cli/issues/4).

## 0.5.5 (19 Dec 2026)

**`wafermap doctor`, and plugins that start a current CLI.**

- `wafermap doctor` checks the CLI version against npm, which version your MCP clients start, the keystore's file permissions, whether the stored password unlocks the wallet, the caps and today's spend, balances, and Wafermap's status. Each problem comes with a fix. It signs nothing, pays nothing and never prints the password. `--json` for scripts; exit code 1 when something blocks payments.
- Plugin 0.1.3 (Claude Code, Codex, Cursor) and the skill start `@wafermapxyz/cli@0.5`. Plugin 0.1.2 was pinned to `@0.4`, so it kept running 0.4.12, without the 0.5.1, 0.5.3 and 0.5.4 security fixes. **If you installed the plugin or copied `@wafermapxyz/cli@0.4` into a config, update it.**

## 0.5.4 (13 Dec 2026)

**Three gaps found by running Acorn's own 168 evidence tests against 0.5.3.**

- $WAFERMAP quotes: `usd` must be a number or a plain decimal string. A boolean, an array, hex or padded text drops the option (F1).
- `signUptoPayment` called directly now echoes the server's declared `eip2612GasSponsoring` info too, not only through `x402fetch` (F26). It is now exported from the package.
- `pay()`: a 402 reached through a redirect to another origin is refused before anything is signed, and the paid request is never redirected to another origin. Redirects within the same origin are still followed, and `x402fetch` sends the payment to the URL that quoted (N2).

## 0.5.3 (13 Dec 2026)

**Fixes from the Acorn Audits (Oak Agent Kit) Sapling Review of the payment client at v0.5.1.** The review covered `shared/x402client.ts` and the files it leads into: 1 high, 3 medium, 32 low, 10 notes. Every fix below has a test in `test/acorn.test.mjs`, named by the review's finding id.

- **High (O1):** a Solana payment now refuses any blockhash from the RPC that is not exactly 32 bytes, before signing. A longer answer could change what the wallet signs.
- **Medium (F1, F2):** a $WAFERMAP payment needs a positive, finite price and USD figure, and one payment may take at most 100,000 $WAFERMAP whatever the price says (lower it with the `x402fetch` option `maxTokenAmount`). `approve` now sees the token amount and the relayer that spends it.
- **Medium (F3, F20):** for a gasless metered payment, the Permit2 allowance and the permit nonce are read before `approve` and before anything is signed. A failed read stops the payment with `rpc_error` instead of counting as zero. `approve` is told when a permit will be signed (`req.permit`).
- Quotes are checked fully before `approve`: payTo must be an address, the token's EIP-712 name and version must match the client's own, `maxTimeoutSeconds` must be a whole number of at least 10, unknown `x402Version`s are refused, an unreadable `PAYMENT-REQUIRED` header fails closed, bodies are read up to 1 MiB, `null` entries are skipped, and options that ask for another transfer method, flow, Solana splits or transaction version are not paid.
- Metered quotes on Soneium are dropped (the upto proxy has no code there). Soneium's token is labelled USDC.e, as on chain.
- Solana: amounts above 2^64 - 1 are not offered; an empty memo keeps the client's own nonce memo; a memo that is not printable text is not paid; the blockhash slot is kept only when it is a positive whole number.
- `x402fetch` never follows a redirect with the payment header, refuses a quote reached through a redirect to another origin, refuses a request that already carries a payment header or a streaming body, awaits `onSigned`, and reads the $WAFERMAP price through the caller's fetch.
- A server's `inputError` comes back as `server_input_error` with the server's code in the message, so a server cannot choose the code the caller branches on. The settlement header keeps only string and boolean fields.
- The gasless extension echo now keeps the server's declared `info` fields.
- SDK: a failed Permit2-approval read before a $WAFERMAP payment stops with `rpc_error`; the caps refuse an amount that is not a number; the CLI's confirmation prompt shows what is signed.

## 0.5.2 (11 Dec 2026)

**`checkBeforeTrade()`: one paid check before an agent trades.**

- `checkBeforeTrade(wallet, { symbol })` pays for `stock-signal` (DEX price vs Chainlink) and `checkBeforeTrade(wallet, { token, chain })` pays for `token-due-diligence` (rule dd-1). Both return `go`, `caution`, `stop` or `unknown`, worked out in code from the answer, with the reason and the receipt.
- Never throws: a check that cannot run returns `ok: false` and verdict `unknown` with the reason. Payments go through the same caps and spend log as every other call.
- New tool `wafermap_check_before_trade` in the MCP server and in the Vercel AI SDK, LangChain and OpenAI Agents SDK kits.

## 0.5.1 (6 Dec 2026)

**Tool-boundary fixes from a security report.** Thanks to the reviewer who sent it to security@wafermap.xyz.

- `Wafermap.call()` accepts only plain resource ids (letters, digits, `-`, `_`, with `/` between parts). Ids such as `x/../m/seller` or `./m/seller` used to be normalised by `fetch()` after the marketplace checks ran; they are now refused with `bad_resource` before any request.
- `Wafermap.pay()`, and so `wafermap_pay` in the MCP server and the framework kits, only reaches public https hosts. Loopback, private and link-local addresses (including the cloud metadata address 169.254.169.254), `.localhost` / `.local` / `.internal` names, names that resolve to such addresses, and URLs with credentials are refused with `blocked_url`. Redirects are followed one hop at a time and each hop is checked again; payment headers are not carried to another origin.
- New `allowPrivateHosts` option on `Wafermap` for testing your own x402 server on localhost. Off by default.

## 0.5.0 (5 Dec 2026)

**Agent framework kits: `@wafermapxyz/cli/ai`, `@wafermapxyz/cli/langchain`, `@wafermapxyz/cli/openai-agents`.**

- `wafermapTools()` returns Wafermap's tools in the shape each framework expects: Vercel AI SDK tool objects, LangChain `tool()`s, OpenAI Agents SDK `tool()`s. One shared set of specs, so all three behave the same.
- With no options they open the CLI's own wallet (keystore, caps from `wafermap limits`, spend log read by `wafermap history`). Pass `wallet` for your own `Wafermap` instance, `approve` to confirm each payment, `allowSwaps` to let the agent swap within the per-swap cap, `onMedia` to receive images and audio kept out of the model's context.
- Refusals come back to the model as `{ error: { code, message } }` instead of throwing. Input is validated against the same zod schema in every kit.
- `ai`, `@langchain/core` and `@openai/agents` are optional peer dependencies: install only the one you use. The CLI, SDK and MCP server are unchanged.

## Skill (25 Nov 2026)

- `npx skills add wafermap/wafermap-cli` installs the `wafermap` skill on its own; the same file is served at https://wafermap.xyz/skill.md. The skill now says how to add the two MCP servers in Claude Code, Codex and Cursor when they are missing, and that `wafermap resources` reads the catalog without a wallet.

## Cursor plugin (25 Nov 2026)

- The plugin also has a Cursor manifest (`plugin/.cursor-plugin/plugin.json`, marketplace `.cursor-plugin/marketplace.json`). Cursor's MCP config is `plugin/cursor/mcp.json`, with the same catalog and wallet server. `/wafermap:setup` now has a `name` in its frontmatter. Plugin 0.1.2; the CLI is unchanged.

## Codex plugin (24 Nov 2026)

- The plugin also installs in Codex: `codex plugin marketplace add wafermap/wafermap-cli`, then `codex plugin add wafermap@wafermap`. It adds the same catalog, wallet server and skill. Plugin 0.1.1; the CLI is unchanged.

## Claude Code plugin (24 Nov 2026)

- This repository is now a Claude Code plugin marketplace: `/plugin marketplace add wafermap/wafermap-cli`, then `/plugin install wafermap@wafermap`.
- The plugin bundles the remote catalog (`https://wafermap.xyz/mcp`, no setup) and the local wallet server (`npx -y @wafermapxyz/cli@0.4 mcp`), plus a skill and `/wafermap:setup`. The CLI itself is unchanged (still 0.4.12).

## 0.4.12 (16 Nov 2026)

**`wafermap call <llm> --metered`: pay only the tokens the model used.**

- Signs one ceiling (x402 scheme `upto`, a Permit2 transfer of at most that much) instead of the flat price. After the model finishes, Wafermap settles only the input and output tokens it reported, never more than the ceiling and never less than $0.001. The confirmation shows the ceiling; the receipt line shows the token counts, what was charged and what was signed.
- USDC on `base`, `arbitrum` or `polygon` (pick one with `--network`). A wallet that never approved Permit2 for USDC signs an EIP-2612 permit with the payment, so no gas and no extra transaction is needed.
- The signature can only be spent by the x402 upto proxy (its address is fixed in the client), only to the quote's recipient and only through the facilitator named in the quote, and it expires after at most 5 minutes. Spending caps count the full ceiling, because that is what was signed.
- Works with `--stream`. Cannot be combined with `--pay wafermap`.
- SDK: `call(id, input, { metered: true })`; the receipt carries `metered` (`inputTokens`, `outputTokens`, `estimated`, `ceilingUsd`, `chargedUsd`). MCP: `wafermap_call` takes `metered`.

## 0.4.11 (15 Nov 2026)

**`wafermap statement`: a monthly statement you can check against the chains.**

- `wafermap statement --month 2026-11 --out statement.json` downloads one month of this wallet's payments to Wafermap and to marketplace sellers (EVM and Solana sides together), from https://wafermap.xyz/api/statement. `--csv` gives the accounting version; without `--out` it prints the lines and the total.
- `wafermap statement --verify statement.json` reads every transaction from its own chain, not from Wafermap: an EVM line passes only if the receipt holds a Transfer of exactly that amount of that token from the payer to the recipient; a Solana line only if the transaction succeeded and moved exactly that amount between those two owners. It also checks that the totals add up to the lines, and exits with code 2 on any mismatch, failed or missing transaction. Public RPCs by default; set `WAFERMAP_RPC_<NETWORK>` to use your own.
- Works on statements downloaded anywhere: the Wallet page, a team owner's statement from /teams, or the API.
- SDK: `fetchStatement`, `parseStatement`, `verifyStatement`, `verifyLine`.

## 0.4.10 (12 Nov 2026)

**`wafermap discover` shows the price on every network a service accepts.**

- Under each result, a `pays on:` line lists each network the service takes and its price there, for example `Base $0.002 · Polygon $0.002 · Solana $0.002`. Networks this wallet cannot pay on are marked `(not supported)`. Use the network you hold funds on with `wafermap pay <url> --network <net>`.
- SDK: `discover()` results carry `prices` (`network`, `chain`, `name`, `priceUsd`); `chain` is `null` for a network the wallet does not support. The MCP tool `wafermap_discover` returns the same field.
- `wafermap init` ends with a link to https://wafermap.xyz/start, the first paid call step by step.

## 0.4.9 (7 Nov 2026)

**`wafermap call <llm> --stream`: watch the answer arrive.**

- With `--stream`, an LLM resource answers as server-sent events and the CLI prints each piece as it comes. The payment is the same signature as before; Wafermap settles it only after the last piece, so a model that stops halfway charges nothing (the CLI then exits with `stream_broken`).
- Free calls ($WAFERMAP Pro) and `--pay wafermap` still answer in one JSON body; `--stream` prints that the usual way.
- `Wafermap.call()` takes `onDelta(text)` for the same thing from code.

## 0.4.8 (5 Nov 2026)

**Two more payment networks: Arc and Soneium.**

- `--network arc` pays in USDC on Arc (eip155:5042, the ERC-20 face of Arc's native USDC at `0x3600…0000`, 6 decimals) and `--network soneium` in bridged USDC.e on Soneium (eip155:1868). Both are EIP-3009 transfers, gasless for you; Wafermap settles them through the Elsa facilitator. The EIP-712 domains (`"USDC", "2"` and `"Bridged USDC (Soneium)", "2"`) were checked against each token's `DOMAIN_SEPARATOR()`.
- `balance`, `withdraw` and `history --verify` cover both. RPCs: `WAFERMAP_RPC_ARC`, `WAFERMAP_RPC_SONEIUM` (public ones by default). On Arc the gas token is USDC itself; on Soneium it is ETH.
- The MCP server's `network` option takes `arc` and `soneium`.
- LLM resources can stream: pass `accept: text/event-stream` to `x402fetch` and read `delta`, `receipt` and `done` events (https://wafermap.xyz/docs#streaming). Payment works as before and settles once the model finished.

## 0.4.7 (4 Nov 2026)

**`history --verify` checks Solana payments.** Until now they showed `unknown`.

- Each Solana payment now logs what it can be found by later: the wallet's own signature (the second one in the transaction; the first, which names it on explorers, is the facilitator's), the memo, the blockhash and the slot it was read at.
- `wafermap history --verify` reads a Solana RPC, the public one by default (`WAFERMAP_RPC_SOLANA` for another), never Wafermap's, and takes no number from the server that was paid:
  - The payment is anchored to the block its blockhash names: the block at the logged slot must carry exactly that hash, or the check stops with `error`. The payment can land only after that block, and only until the chain is 150 blocks past it.
  - `used`: a transaction carrying our signature landed and succeeded (the one the server named, or one found in the wallet's USDC account history).
  - `unused`: the finalized chain is past the blockhash's last valid height (read first), and the history, read from a node at least that far along and back to the blockhash's block, has no transaction with our signature. Such a payment can never execute. A transaction that landed with our signature and failed moved nothing: also `unused`.
  - `pending`: not found, and still able to land.
  - `error`: anything the RPC could not establish for sure (a block or history it cannot return, a time-out). Never `unused` on a doubtful read.
  - Solana lines logged before 0.4.7 have no signature: they are `used` when the server's transaction shows this wallet signing and its USDC going down by exactly the signed amount (and no other line was given the same transaction), otherwise `unknown`.
- Reviewed adversarially twice before release. The fixes that came out of it: the expiry is read before the search; the cut-off is a block checked on-chain, not the local clock or a slot from Wafermap's RPC; a fresh blockhash the finalized chain has not reached yet reads `pending`, not `unused`.
- Solana RPC reads have a 15-second limit and back off on rate limits.
- SDK: `checkSolanaPayment()` and `SOLANA_PUBLIC_RPC` are exported; `checkPayment()` routes Solana lines to it. `SolanaPayer` gains an optional `blockhashInfo()`; `blockhash()` still returns a string.

## 0.4.6 (3 Nov 2026)

**`history --verify` tells an executed payment from a cancelled one.** Thank you @GBLIN_Protocol for the catch.

- EIP-3009 `authorizationState` is true both after a payment is executed and after its nonce is cancelled (`cancelAuthorization`), so a cancelled nonce used to read as `used`. The wallet never cancels on its own, but a nonce cancelled by hand would have been shown as paid.
- A `true` is now confirmed by the token contract's `AuthorizationUsed` event for that payer and nonce: first in the receipt of the settlement transaction the server named, otherwise in the blocks between signing and expiry, the only time the payment could have executed. Found: `used`. Not found: `cancelled` (spent nonce, no transfer). If the RPC cannot answer, the result is `error`, never a guess. Base's public RPC refuses log searches, so a Base payment with no settlement transaction on record needs `WAFERMAP_RPC_BASE` set to another RPC.
- `history --verify` checks four payments at a time instead of all at once, so public RPCs stop refusing long histories.
- SDK: `checkPayment()` returns the new `"cancelled"` state and takes the entry's `at` and `tx` when given.

## 0.4.5 (2 Nov 2026)

**Pay Wafermap in $WAFERMAP, at 50% off. The tokens are burned.**

- `wafermap call <id> --pay wafermap` (MCP `wafermap_call` with `payIn: "wafermap"`, SDK `call(id, input, { payIn: "wafermap" })`) pays one of Wafermap's own resources in $WAFERMAP instead of USDG/USDC. $WAFERMAP has no EIP-3009, so the payment is a Uniswap Permit2 signature for one exact amount, spendable for two minutes only by Wafermap's relayer, which sends it to the dead address once the call succeeded. A failed call moves nothing.
- `wafermap approve-wafermap`: the one-time Permit2 approval (one Robinhood Chain transaction, paid in ETH).
- What the client checks before it signs, trusting the server for none of it: the spender is Wafermap's relayer as fixed in this release (`WAFERMAP_RELAYERS`); the option names the canonical Permit2, the $WAFERMAP token and the dead address; the amount is valued at a price this client reads itself (GeckoTerminal) and refused when it is worth more than the quote states. The caps count the higher of the two values.
- Only `call()` to Wafermap ever signs a $WAFERMAP permit. `pay()` to third-party services never does, whatever they offer, because a Permit2 spender chooses where the tokens go.

## 0.4.4 (2 Nov 2026)

**$WAFERMAP holder tiers.**

- **Pro free calls.** A wallet holding 1,000,000 $WAFERMAP on Robinhood Chain gets 10 free calls a day (UTC) to Wafermap resources listed at $0.01 or less. `call()` (CLI `wafermap call`, MCP `wafermap_call`) sends a **holder pass** to Wafermap with each call; when the call is free, the result comes back with `receipt: null` and `free: {left, perDay}`, no payment is signed and nothing is recorded as spending. Otherwise the call is quoted and paid as before.
- **Holder pass.** A message the wallet signs (`personal_sign`: no transaction, no cost) that proves it holds the wallet, valid for 24 hours and reused until its last 10 minutes (`Wafermap.holderPass()`). It goes to Wafermap only: never with `pay()` to third-party services, and never to marketplace listings (`m/...`). The SDK exports `PASS_HEADER`, `passMessage`, `encodePass`, `decodePass`, `makePass`.
- **`wafermap holder`** shows what the wallet's $WAFERMAP unlocks: holder price, tier, free calls left today, x402 Tracker Pro. Needs no password (`holderInfo()` in the SDK).
- **`wafermap pass`** prints a pass for scripts, e.g. the x402 Tracker Pro API (`/api/x402/pro/movers`, `/api/x402/pro/export`, for wallets holding 100,000 $WAFERMAP).

## 0.4.3 (2 Nov 2026)

The two open points from the third public review by @whoiskn0why (8/10), thank you.

- **`wafermap resources` has a time limit.** It was the one command that still used a bare `fetch` and could wait forever on a server that never answered. It now gives up after 60 seconds with `timeout`, like every other request, and reports `network_error` instead of printing nothing when the catalog cannot be read. The SDK exports the same function as `listResources(baseUrl?, timeoutMs?)`; `Wafermap.resources()` uses it. `WAFERMAP_TIMEOUT_MS` sets the limit for the CLI and the MCP server.
- **npm provenance.** From this version the package is published by GitHub Actions (`.github/workflows/publish.yml`) through npm trusted publishing, with a signed provenance statement that ties the tarball on npm to the commit and workflow run that built it. Check it on the npm page ("Provenance") or with `npm audit signatures`. CI holds no npm token: npm trusts this one workflow file in this repo, and nothing else.

## 0.4.2 (2 Nov 2026)

**$WAFERMAP holder discount.** `call()` (CLI `wafermap call`, MCP `wafermap_call`) now names the paying wallet to Wafermap in an `X-Wafermap-Payer` header, so a wallet holding at least 100,000 $WAFERMAP on Robinhood Chain is quoted 50% less for Wafermap's own resources, on EVM networks. Wafermap checks the balance again against the signer of the payment, so the header only ever lowers the price for the wallet that actually holds. The header goes to Wafermap only: `pay()` sends nothing extra to third-party services. Marketplace listings keep their seller's price.

## 0.4.1 (2 Nov 2026)

On npm as **`@wafermapxyz/cli`**: `npm i -g @wafermapxyz/cli` (SDK: `import { Wafermap } from "@wafermapxyz/cli"`). The command stays `wafermap`, the wallet stays in `~/.wafermap`. The registry refuses the bare name `wafermap` for everyone, so the package lives under our own scope. If you installed from the tarball, run `npm rm -g wafermap` before installing the scoped package. No code changes since 0.4.0.

## 0.4.0 (2 Nov 2026)

From the second public review by @whoiskn0why, thank you.

- **Shorter payment authorizations.** EVM payments are signed for at most 90 seconds (was up to 300), or less when the server asks for less. That is the window in which "a failed call costs $0" rests on the server's word; `wafermap history --verify` still checks every one on-chain afterwards.
- **Time limits.** Requests to paid resources and services, Wafermap's API, the swap API and Solana RPC give up after 60 seconds (`timeoutMs` in the SDK, `DEFAULT_TIMEOUT_MS`); EVM RPC keeps viem's time-outs. Before, a server that never answered held a call forever. A paid call that times out after signing says the payment stays counted (and, for EVM payments, until when it can be executed); one that times out before signing says nothing was paid.
- **Swaps are checked before anything is signed.** The build now comes first and the approval after it. The quote and the build must name KyberSwap's router (`KYBER_ROUTER`, `0x6131B5fae19EA4f9D964eAc0408E4408b66337b5`). The swap calldata is decoded (`decodeSwap`) and must trade the quoted tokens, spend exactly the quoted amount, pay the output to this wallet, take no fee, and set an on-chain minimum output no lower than the built output less your slippage; the built output must be within your slippage of the quote, and ETH is sent only when selling ETH. Otherwise nothing is approved or sent (`unexpected_router`, `unexpected_calldata`, `build_mismatch`, `price_moved`). `amountOutMin` is now the minimum encoded in the transaction.
- **The MCP password can leave the config file.** `wafermap keychain on` stores it with Windows DPAPI, the macOS Keychain or the Linux Secret Service; `wafermap mcp` reads it from there, and warns when `WAFERMAP_PASSWORD` is still set in plain text.
- An empty `WAFERMAP_PASSWORD` counts as not set. `wafermap keychain off` checks that the password is really gone.
- Tests for all of the above (`test/hardening.test.mjs`: real DPAPI on Windows; the macOS and Linux stores are exercised against a stub). CI also runs on Windows and macOS.
- The SDK exports `quoteSwap`, `executeSwap`, `decodeSwap`, `KYBER_ROUTER`, `MAX_VALIDITY_SECONDS` and `DEFAULT_TIMEOUT_MS`.

npm: the name `wafermap` is refused by the registry for everyone (too similar to an existing package). From 0.4.1 the package is `@wafermapxyz/cli`.

## 0.3.3 (1 Nov 2026)

**Fix: the daily cap no longer trusts the server.** Reported publicly in a code review by @whoiskn0why, thank you.

Before: the spend record was written after the call, from the server's receipt (`call()`), or as $0 when the server answered with an error (`pay()`). A server that reported $0, sent no receipt, answered with an error or dropped the connection could take signed payments that never counted towards the daily cap. With a $0.10 cap, $0.15 in signed payments could go through.

Now:
- Every payment is recorded at its full signed amount the moment it is signed, before it is sent, and stays counted whatever the server answers. The outcome (ok / failed / refused) is written as a second line that adds nothing to the total.
- Check, sign and record run one payment at a time within a process, so concurrent calls cannot both pass the cap on the same remaining budget (found while writing the tests). Across processes sharing one wallet (two MCP clients, CLI + MCP), each signed payment is checked again against the shared log before it is sent and dropped, never sent, if another process used the budget meanwhile (found in our own adversarial review).
- `wafermap history --verify` (SDK: `checkPayment`) reads `authorizationState` on the token contract to show which signed EVM payments were executed and which expired unused, without trusting any server.
- `wafermap history` shows each payment's status and notes that log lines from before 0.3.3 hold what the server reported.
- Tests (`npm test`): the caps against a local mock server that lies, errors, refuses or hangs up; CI on Node 20 and 22.

Older `spend.jsonl` lines are still read; `mergeLog` joins the new two-line records.

## 0.3.2

Opt-in per-payment confirmation for the MCP server (`wafermap limits --mcp-confirm on`).

## 0.3.1

First public source release: CLI, SDK and MCP server.
