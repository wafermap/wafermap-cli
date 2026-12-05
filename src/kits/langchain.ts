// LangChain kit: `import { wafermapTools } from "@wafermapxyz/cli/langchain"` (needs @langchain/core).
//   const tools = wafermapTools();
//   const agent = createAgent({ model, tools });          // or model.bindTools(tools)
// Each tool returns its JSON result as a string, the way LangChain tools hand results to the model.
import { tool } from "@langchain/core/tools";
import { resolveKit, type KitInput } from "./tools.js";

export type { KitInput, KitOptions, ToolSpec } from "./tools.js";
export { wafermapToolSpecs, localWallet } from "./tools.js";

export function wafermapTools(i: KitInput = {}) {
  return resolveKit(i).map((s) => tool(async (input: any) => JSON.stringify(await s.execute(input)), { name: s.name, description: s.description, schema: s.schema as any }));
}
