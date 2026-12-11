// Ordered native permission rules: the last matching rule wins.
const allow = (action: string, resource = "*") => ({ action, resource, effect: "allow" as const })
const deny = (action: string, resource = "*") => ({ action, resource, effect: "deny" as const })
const ask = (action: string, resource = "*") => ({ action, resource, effect: "ask" as const })

const family = [deny("*"), allow("list_agents"), allow("send_message")]
const inspect = [allow("read"), ask("read", "*.env"), ask("read", "*.env.*"), allow("read", "*.env.example"),
  allow("grep"), allow("glob"), allow("list"), allow("lsp"), allow("skill", "opencode")]
const research = [...inspect, allow("webfetch"), allow("websearch")]
const engineering = [...research, allow("shell"), allow("edit"), allow("todowrite")]
const worker = [...family, ...engineering, allow("external_directory"), allow("skill", "ponytail"), deny("edit", "openspec/*")]

const specialists = {
  oracle: {
    description: "Read-only senior technical advice and architectural trade-offs.",
    model: "openai/gpt-6.2-astra#max",
    permissions: [...family, ...inspect, ask("external_directory")],
  },
  explorer: {
    description: "Read-only code and environment investigation, using shell evidence when available.",
    model: "deepseek/deepseek-flash#low",
    permissions: [...family, ...research, allow("shell"), allow("external_directory")],
  },
  "low-worker": {
    description: "Straightforward implementation, prescribed checks and simple local diagnosis.",
    model: "openai/gpt-6.2-sol#medium", permissions: worker,
  },
  "medium-worker": {
    description: "Concrete implementation and diagnosis requiring local technical judgment.",
    model: "openai/gpt-6.2-sol#high", permissions: worker,
  },
  "deep-worker": {
    description: "Complex diagnosis, architectural changes and difficult implementation.",
    model: "kimi-for-coding/k3.1#max", permissions: worker,
  },
  "frontend-worker": {
    description: "Visual design, interaction, responsive layouts and their implementation.",
    model: "kimi-for-coding/k3.1#max", permissions: worker,
  },
}

export const roles = [
  {
    id: "jester", mode: "primary" as const, description: "Conversational partner for understanding, questioning and refining user intent.",
    model: "gemini/gemini-4-neon#high",
    permissions: [...family, allow("question"), allow("stop_agent"), allow("subagent", "alfred")],
  },
  {
    id: "alfred", mode: "all" as const, description: "Engineering owner for technical decisions, specialist coordination and verified delivery.",
    model: "openai/gpt-6.2-astra#medium",
    permissions: [...family, ...engineering, allow("question"), ask("external_directory"), allow("stop_agent"),
      ...Object.keys(specialists).map(id => id === "deep-worker" ? ask("subagent", id) : allow("subagent", id)),
      deny("edit"), allow("edit", "openspec/*")],
  },
  ...Object.entries(specialists).map(([id, role]) => ({ id, mode: "subagent" as const, ...role })),
]
