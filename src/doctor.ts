// `wafermap doctor`: is this install current, and is the wallet ready to pay? It signs nothing, pays nothing and never
// prints the password. From MCP client configs it reads only which @wafermapxyz/cli version they start.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Level = "ok" | "warn" | "fail";
export type Check = { id: string; level: Level; detail: string; fix?: string };

/** -1, 0 or 1 for x.y.z versions; null when either is not one. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string) => v.match(/^(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number);
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** The @wafermapxyz/cli version specs named in a config file, e.g. ["0.4"]. "latest" when none is given. */
export function pinsIn(text: string): string[] {
  return [...new Set([...text.matchAll(/@wafermapxyz\/cli(?:@([\w.^~-]+))?/g)].map((m) => m[1] ?? "latest"))];
}

/** Whether a spec can never reach `current`: "0.4" and "0.5.1" are behind 0.5.5, "0.5" and "latest" are not. */
export function pinIsBehind(spec: string, current: string): boolean {
  const m = spec.match(/^[~^]?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!m) return false;
  const now = current.split(".").map(Number);
  const pin = m.slice(1).map((v) => (v === undefined ? null : Number(v)));
  const ranged = /^[~^]/.test(spec);
  for (let i = 0; i < 3; i++) {
    if (pin[i] === null) return false;
    if (pin[i]! !== now[i]) return pin[i]! < now[i] && !(ranged && i === 2);
  }
  return false;
}

const CLIENTS = (): [string, string][] => {
  const h = homedir();
  const desktop =
    process.platform === "darwin"
      ? join(h, "Library", "Application Support", "Claude", "claude_desktop_config.json")
      : process.platform === "win32"
        ? join(process.env.APPDATA ?? join(h, "AppData", "Roaming"), "Claude", "claude_desktop_config.json")
        : join(h, ".config", "Claude", "claude_desktop_config.json");
  return [
    ["Claude Code", join(h, ".claude.json")],
    ["Claude Desktop", desktop],
    ["Cursor", join(h, ".cursor", "mcp.json")],
    ["Codex", join(process.env.CODEX_HOME ?? join(h, ".codex"), "config.toml")],
  ];
};

export function checkClients(current: string, clients = CLIENTS()): Check[] {
  const out: Check[] = [];
  for (const [name, path] of clients) {
    let pins: string[] = [];
    try {
      if (existsSync(path)) pins = pinsIn(readFileSync(path, "utf8"));
    } catch {
      continue; // unreadable: nothing to say about it
    }
    const old = pins.filter((p) => pinIsBehind(p, current));
    if (old.length) out.push({ id: "client", level: "warn", detail: `${name} starts @wafermapxyz/cli@${old.join(", @")}, which never updates to ${current}`, fix: `change it to @wafermapxyz/cli@${current.split(".").slice(0, 2).join(".")} in ${path}, then restart ${name}` });
    else if (pins.length) out.push({ id: "client", level: "ok", detail: `${name} starts @wafermapxyz/cli@${pins.join(", @")}` });
  }
  return out;
}

export function checkVersion(current: string, latest: string | null): Check {
  if (!latest) return { id: "version", level: "warn", detail: `CLI ${current}; could not ask npm for the latest version` };
  return compareVersions(current, latest) === -1
    ? { id: "version", level: "warn", detail: `CLI ${current}, and ${latest} is out`, fix: "npm i -g @wafermapxyz/cli@latest" }
    : { id: "version", level: "ok", detail: `CLI ${current} is the latest` };
}

export async function latestVersion(fetchFn: typeof fetch = fetch, timeoutMs = 6000): Promise<string | null> {
  try {
    const r = await fetchFn("https://registry.npmjs.org/@wafermapxyz/cli/latest", { signal: AbortSignal.timeout(timeoutMs) });
    const v = r.ok ? ((await r.json()) as any)?.version : null;
    return typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export function checkFile(path: string): Check {
  if (process.platform === "win32") return { id: "keystore", level: "ok", detail: "keystore found" };
  const mode = statSync(path).mode & 0o777;
  return mode & 0o077
    ? { id: "keystore", level: "warn", detail: `keystore can be read by other users (mode ${mode.toString(8)})`, fix: `chmod 600 "${path}"` }
    : { id: "keystore", level: "ok", detail: "keystore is encrypted and readable only by you" };
}

export function checkLimits(c: { limits: { perPayment: number; perDay: number }; mcpSwaps?: boolean; mcpConfirm?: boolean }, spent: number): Check {
  const { perPayment, perDay } = c.limits;
  const line = `caps: $${perPayment} per payment, $${perDay} per day, $${spent.toFixed(4)} used today; MCP swaps ${c.mcpSwaps ? "on" : "off"}, confirm each MCP payment ${c.mcpConfirm ? "on" : "off"}`;
  if (spent >= perDay) return { id: "caps", level: "warn", detail: `${line}. The daily cap is used up`, fix: "wait for local midnight, or raise it with `wafermap limits --per-day <usd>`" };
  return { id: "caps", level: "ok", detail: line };
}

export function checkBalances(b: Record<string, { stable: string; symbol: string } | null>): Check {
  const rows = Object.entries(b);
  const funded = rows.filter(([, v]) => v && Number(v.stable) > 0).map(([n, v]) => `${Number(v!.stable).toFixed(2)} ${v!.symbol} on ${n}`);
  const unread = rows.filter(([, v]) => !v).map(([n]) => n);
  if (funded.length) return { id: "funds", level: "ok", detail: `${funded.join(", ")}${unread.length ? ` (could not read ${unread.join(", ")})` : ""}` };
  if (unread.length === rows.length) return { id: "funds", level: "warn", detail: "no network answered, so balances are unknown" };
  return { id: "funds", level: "warn", detail: `nothing to pay with${unread.length ? ` (could not read ${unread.join(", ")})` : ""}`, fix: "send a little USDG (Robinhood Chain) or USDC to the address from `wafermap address`" };
}

export async function checkService(baseUrl: string, fetchFn: typeof fetch = fetch, timeoutMs = 12_000): Promise<Check> {
  try {
    const r = await fetchFn(`${baseUrl}/api/status`, { signal: AbortSignal.timeout(timeoutMs) });
    const j: any = r.ok ? await r.json() : null;
    if (!Array.isArray(j?.components)) return { id: "service", level: "warn", detail: `${baseUrl} answered ${r.status} without a status` };
    const bad = j.components.filter((c: any) => c?.status !== "operational").map((c: any) => `${String(c?.name).slice(0, 60)}: ${String(c?.status).slice(0, 20)}`);
    return bad.length ? { id: "service", level: "warn", detail: `Wafermap answers; ${bad.join("; ")}` } : { id: "service", level: "ok", detail: "Wafermap answers, every component operational" };
  } catch {
    return { id: "service", level: "fail", detail: `${baseUrl} could not be reached`, fix: "check the connection, then https://wafermap.xyz/status" };
  }
}
