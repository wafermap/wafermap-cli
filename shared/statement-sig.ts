// Signed statements: Wafermap signs each JSON statement it issues, so an edited file is caught, including what the
// chain cannot show (which resource each payment bought). Used by the server to sign and by the CLI to check.
// The signature is an EIP-191 text message over the SHA-256 of the statement's canonical JSON, so it can never be
// taken for a transaction or a token permit.
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

export type StatementSignature = { scheme: "eip191-sha256-v1"; signer: string; sha256: string; signature: string };

/** JSON with object keys sorted at every level, so re-indenting or reordering a saved file does not matter. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x === undefined ? null : x)).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

/** SHA-256 (hex) of a statement without its `signature` field. */
export function statementDigest(s: object): string {
  const { signature: _, ...rest } = s as Record<string, unknown>;
  return bytesToHex(sha256(utf8ToBytes(canonical(rest))));
}

/** The exact text that is signed. */
export const statementMessage = (digest: string) => `Wafermap statement v1\nsha256: ${digest}`;
