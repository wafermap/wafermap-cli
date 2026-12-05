// Vercel AI SDK kit: `import { wafermapTools } from "@wafermapxyz/cli/ai"`.
//   const tools = wafermapTools();                         // the local CLI wallet and its caps
//   const tools = wafermapTools({ wallet: new Wafermap({ privateKey, limits }) });
//   await generateText({ model, tools, stopWhen: stepCountIs(5), prompt });
// Tools are plain { description, inputSchema, execute } objects, the shape `tool()` from "ai" returns.
import { resolveKit, type KitInput } from "./tools.js";

export type { KitInput, KitOptions, ToolSpec } from "./tools.js";
export { wafermapToolSpecs, localWallet } from "./tools.js";

export function wafermapTools(i: KitInput = {}) {
  return Object.fromEntries(resolveKit(i).map((s) => [s.name, { description: s.description, inputSchema: s.schema, execute: (input: any) => s.execute(input) }]));
}
