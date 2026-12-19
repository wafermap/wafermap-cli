// The RPC a chain is read through: the user's own when set, otherwise the chain's public one. Robinhood Chain's public
// RPC sits on a robinhood.com host that some networks block, so a second public RPC answers when it cannot be reached.
// The user's own RPC is never replaced by another.
import { fallback, http, type Transport } from "viem";
import { robinhood } from "viem/chains";

export const ROBINHOOD_BACKUP_RPC = "https://robinhood.drpc.org";

export function transportFor(chainId: number, own?: string, timeout = 10_000): Transport {
  if (own || chainId !== robinhood.id) return http(own || undefined, { timeout });
  return fallback([http(undefined, { timeout: Math.min(timeout, 6_000), retryCount: 1 }), http(ROBINHOOD_BACKUP_RPC, { timeout })]);
}
