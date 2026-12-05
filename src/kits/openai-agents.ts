// OpenAI Agents SDK kit: `import { wafermapTools } from "@wafermapxyz/cli/openai-agents"` (needs @openai/agents).
//   const agent = new Agent({ name: "Analyst", instructions, tools: wafermapTools() });
//   await run(agent, "What does Polymarket say about the Fed?");
// Tools are not strict (resource inputs are free-form objects), so they carry a plain JSON schema; the input is
// validated against the same zod schema before anything runs, and the caps still apply to every payment.
import { tool } from "@openai/agents";
import { z } from "zod";
import { resolveKit, type KitInput } from "./tools.js";

export type { KitInput, KitOptions, ToolSpec } from "./tools.js";
export { wafermapToolSpecs, localWallet } from "./tools.js";

/** Plain JSON: zod attaches a hidden Standard Schema marker to its output, which the Agents SDK treats as a schema
 *  object that must be strict. */
function jsonSchema(s: z.ZodObject<any>): any {
  const { $schema, ...rest } = JSON.parse(JSON.stringify(z.toJSONSchema(s, { target: "draft-7" })));
  return rest;
}

export function wafermapTools(i: KitInput = {}) {
  return resolveKit(i).map((s) => tool({ name: s.name, description: s.description, parameters: jsonSchema(s.schema), strict: false, execute: async (input: any) => JSON.stringify(await s.execute(input)) }));
}
