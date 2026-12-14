import type { Plugin } from "@opencode/plugin"
import { createTools } from "./tools"

export default {
  id: "dokana-core",
  async setup(ctx) {
    await ctx.tool.transform(editor => {
      const { listAgents, stopAgent } = createTools(ctx)
      editor.add(listAgents)
      editor.add(stopAgent)
    })
  },
} satisfies Plugin.Plugin
