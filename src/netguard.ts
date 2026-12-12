// Where wafermap_pay / Wafermap.pay() may send a request. The URL usually comes from a model, so a
// prompt-injected page could point it at this machine or its network (a local admin port, the cloud
// metadata service at 169.254.169.254). Only public https hosts are allowed, redirects included.

const BLOCKED_NAMES = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/i;

function v4Private(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function v6Private(ip: string): boolean {
  const s = ip.toLowerCase();
  if (s === "::" || s === "::1") return true;
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]);
  // ::ffff:7f00:1 style (hex v4-mapped) and other embedded forms: refuse rather than decode.
  if (s.startsWith("::ffff:") || s.startsWith("64:ff9b:")) return true;
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
}

/** True for an IP literal that is not on the public internet. */
export function isPrivateIp(ip: string): boolean {
  const s = ip.replace(/^\[|\]$/g, "");
  return s.includes(":") ? v6Private(s) : v4Private(s);
}

const isIpLiteral = (h: string) => /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":");

/** Throws unless `url` is https to a public host. Resolves the name too where DNS is available. */
export async function assertPublicHttps(url: string | URL, fail: (msg: string) => Error): Promise<URL> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw fail(`Not a valid URL: ${String(url).slice(0, 200)}`);
  }
  if (u.protocol !== "https:") throw fail(`Only https URLs are paid, not ${u.protocol}//${u.host}.`);
  if (u.username || u.password) throw fail("URLs with a username or password are not paid.");
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || BLOCKED_NAMES.test(host) || !host.includes(".") && !host.includes(":")) throw fail(`${host || "(empty host)"} is not a public host.`);
  if (isIpLiteral(host)) {
    if (isPrivateIp(host)) throw fail(`${host} is a private or local address; only public hosts are paid.`);
    return u;
  }
  // A public-looking name can still resolve to 127.0.0.1. Check where it points when Node's resolver is
  // available (edge runtimes without it fall back to the name checks above).
  let lookup: ((h: string, o: { all: true }) => Promise<{ address: string }[]>) | null = null;
  try {
    lookup = (await import("node:dns/promises")).lookup as any;
  } catch {}
  if (lookup) {
    const addrs = await lookup(host, { all: true }).catch(() => null);
    if (addrs && addrs.some((a) => isPrivateIp(a.address))) throw fail(`${host} resolves to a private or local address; only public hosts are paid.`);
  }
  return u;
}

/** A fetch that re-checks every redirect hop with `assertPublicHttps` (at most 5 hops). */
export function publicOnlyFetch(base: typeof fetch, fail: (msg: string) => Error): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    let url = String(input instanceof Request ? input.url : input);
    const first = new URL(url).origin;
    // A caller asking for "manual" (x402fetch does for the paid request) gets a redirect to another origin back
    // instead of following it; redirects within the origin are still followed, header and all.
    const manual = init?.redirect === "manual";
    let opts: RequestInit = { ...init, redirect: "manual" };
    for (let hop = 0; hop <= 5; hop++) {
      await assertPublicHttps(url, fail);
      const res = await base(url, opts);
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      const next = loc ? new URL(loc, url) : null;
      if (!next || (manual && next.origin !== new URL(url).origin)) {
        // A price asked for by another origin than the one called is not paid (Acorn N2).
        if (res.status === 402 && new URL(url).origin !== first) throw fail(`${new URL(first).host} redirected to ${new URL(url).host} before asking for payment. Nothing was signed.`);
        return res;
      }
      // A signed payment header belongs to the host that quoted it; never carry it to another origin.
      if (next.origin !== new URL(url).origin && opts.headers) {
        const h = new Headers(opts.headers);
        for (const k of ["payment-signature", "x-payment"]) h.delete(k);
        opts = { ...opts, headers: h };
      }
      url = next.toString();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && opts.method && opts.method !== "GET" && opts.method !== "HEAD")) {
        const { body: _b, ...rest } = opts;
        opts = { ...rest, method: "GET" };
      }
    }
    throw fail("Too many redirects.");
  }) as typeof fetch;
}
