// `wafermap doctor`. Run: npm test (after npm run build).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

const out = join(mkdtempSync(join(tmpdir(), "wm-doc-")), "doctor.mjs");
await build({ entryPoints: ["src/doctor.ts"], outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "error" });
const d = await import(`file://${out.replace(/\\/g, "/")}`);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

test("a pin that can never reach this version is behind", () => {
  for (const p of ["0.4", "0.4.12", "0.5.1", "^0.4.2", "~0.4.2"]) assert.equal(d.pinIsBehind(p, "0.5.5"), true, p);
  for (const p of ["0.5", "0", "latest", "0.5.5", "^0.5.1", "~0.5.1", "0.6"]) assert.equal(d.pinIsBehind(p, "0.5.5"), false, p);
});

test("client configs: only the version spec is read out", () => {
  const dir = mkdtempSync(join(tmpdir(), "wm-cl-"));
  const f = join(dir, "mcp.json");
  writeFileSync(f, JSON.stringify({ env: { WAFERMAP_PASSWORD: "hunter22" }, args: ["-y", "@wafermapxyz/cli@0.4", "mcp"] }));
  const [c] = d.checkClients("0.5.5", [["Cursor", f]]);
  assert.equal(c.level, "warn");
  assert.match(c.fix, /cli@0\.5 in /);
  assert.ok(!JSON.stringify(c).includes("hunter22"));
  assert.deepEqual(d.checkClients("0.5.5", [["Cursor", join(dir, "none.json")]]), []);
});

test("version, caps and funds", () => {
  assert.equal(d.checkVersion("0.5.5", "0.5.10").level, "warn");
  assert.equal(d.checkVersion("0.5.10", "0.5.5").level, "ok");
  assert.equal(d.checkVersion("0.5.5", null).level, "warn");
  assert.equal(d.checkLimits({ limits: { perPayment: 0.1, perDay: 1 } }, 1).level, "warn");
  assert.equal(d.checkLimits({ limits: { perPayment: 0.1, perDay: 1 } }, 0.2).level, "ok");
  assert.equal(d.checkBalances({ base: { stable: "0", symbol: "USDC" }, arc: null }).level, "warn");
  assert.match(d.checkBalances({ base: null, arc: null }).detail, /unknown/);
  assert.equal(d.checkBalances({ base: { stable: "1.5", symbol: "USDC" }, arc: null }).level, "ok");
});

test("a degraded service is a warning, an unreachable one fails", async () => {
  const ok = async () => new Response(JSON.stringify({ components: [{ name: "Relayer", status: "degraded" }] }));
  assert.equal((await d.checkService("https://x", ok)).level, "warn");
  assert.equal((await d.checkService("https://x", async () => { throw new Error("down"); })).level, "fail");
});

test("the plugins and the skill start this minor version", () => {
  const want = `@wafermapxyz/cli@${version.split(".").slice(0, 2).join(".")}`;
  for (const f of ["plugin/mcp.json", "plugin/.mcp.json", "plugin/cursor/mcp.json", "plugin/commands/setup.md", "plugin/skills/wafermap/SKILL.md", "README.md"]) {
    const specs = [...readFileSync(f, "utf8").matchAll(/@wafermapxyz\/cli@[\d.]+\d/g)].map((m) => m[0]);
    assert.ok(specs.length, f);
    for (const s of specs) assert.equal(s, want, f);
  }
});

test("without a wallet, doctor --json says so and exits 1", async () => {
  const s = createServer((_q, r) => r.end(JSON.stringify({ components: [] })));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const home = mkdtempSync(join(tmpdir(), "wm-home-"));
  mkdirSync(join(home, "h"));
  try {
    const p = spawn(process.execPath, ["dist/cli.js", "doctor", "--json"], { env: { ...process.env, HOME: join(home, "h"), USERPROFILE: join(home, "h"), WAFERMAP_HOME: home, WAFERMAP_URL: `http://127.0.0.1:${s.address().port}` } });
    let text = "";
    p.stdout.on("data", (b) => (text += b));
    const code = await new Promise((r) => p.on("close", r));
    const j = JSON.parse(text);
    assert.equal(code, 1);
    assert.equal(j.ok, false);
    assert.equal(j.checks.find((c) => c.id === "wallet").level, "fail");
  } finally {
    await new Promise((r) => (s.closeAllConnections(), s.close(r)));
  }
});

test("Robinhood Chain reads have a backup RPC, and the user's own RPC is never replaced", async () => {
  const rpcOut = join(mkdtempSync(join(process.cwd(), "node_modules", ".wm-rpc-")), "rpc.mjs");
  await build({ entryPoints: ["src/rpc.ts"], outfile: rpcOut, bundle: true, packages: "external", platform: "node", format: "esm", logLevel: "error" });
  const { transportFor, ROBINHOOD_BACKUP_RPC } = await import(`file://${rpcOut.replace(/\\/g, "/")}`);
  const { robinhood } = await import("viem/chains");
  const t = transportFor(4663)({ chain: robinhood, retryCount: 0 });
  assert.equal(t.config.type, "fallback");
  assert.equal(t.value.transports[1].value.url, ROBINHOOD_BACKUP_RPC);
  const own = transportFor(4663, "https://rpc.example")({ chain: robinhood, retryCount: 0 });
  assert.equal(own.config.type, "http");
  assert.equal(own.value.url, "https://rpc.example");
});
