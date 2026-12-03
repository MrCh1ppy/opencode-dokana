import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import type { Config, PluginInput } from "@opencode-ai/plugin"
import dokanaPlugin from "./index"
import { parseToml } from "./parse"
import { createPlan } from "./plan"
import { validateToml } from "./validate"

type HostConfig = Config & { default_agent?: string; skills?: { paths?: string[] } }

test("registers only interrupt_session and leaves native chat and task unguarded", async () => {
  const hooks = await dokanaPlugin({ client: { session: {} } } as unknown as PluginInput)
  expect(Object.keys(hooks.tool ?? {})).toEqual(["interrupt_session"])
  expect(hooks.tool?.interrupt_session?.execute).toBeFunction()
  expect(hooks["chat.message"]).toBeUndefined()
  expect(hooks["tool.execute.before"]).toBeUndefined()
  expect(hooks.config).toBeFunction()
})

test("the config hook enables both entry points without changing the user's default or unrelated config", async () => {
  const home = await mkdtemp(join(tmpdir(), "opencode-dokana-test-"))
  const previousHome = process.env.HOME
  try {
    await mkdir(join(home, ".config", "opencode"), { recursive: true })
    await writeFile(join(home, ".config", "opencode", "opencode-dokana.toml"), [
      "[agents.sergeant.permission]",
      "read = \"deny\"",
      "consult_jester = \"deny\"",
      "custom_permission = \"not-an-opencode-enum\"",
      "",
      "[agents.sergeant.permission.task]",
      "\"*\" = \"ask\"",
      "oracle = \"allow\"",
      "jester = \"allow\"",
      "\"j*\" = \"allow\"",
      "",
      "[agents.low-worker.permission]",
      "task = \"allow\"",
      "consult_jester = { intent = \"allow\", polish = \"allow\" }",
      "\"consult_*\" = \"allow\"",
      "",
      "[agents.jester]",
      "model = \"openai/custom-model\"",
      "variant = \"medium\"",
      "mode = \"subagent\"",
      "hidden = true",
      "tools = { bash = true }",
      "[agents.jester.permission]",
      "\"*\" = \"allow\"",
      "read = \"allow\"",
    ].join("\n"))
    process.env.HOME = home

    const input = {
      directory: home,
      serverUrl: new URL("http://127.0.0.1:4096"),
      client: {
        app: { log: async () => undefined },
        tui: { showToast: async () => undefined },
      },
    } as unknown as PluginInput
    const hooks = await dokanaPlugin(input)
    const cfg = {
      default_agent: "jester",
      permission: { "*": "allow", "consult_jester *": "allow" },
      agent: {
        sergeant: {
          model: "existing/model",
          description: "existing description",
          mode: "subagent",
          disable: true,
          hidden: true,
          maxSteps: 3,
          permission: { edit: "ask" },
        },
        jester: { hidden: true, mode: "subagent", disable: true, tools: { bash: true }, permission: "allow" },
        general: { permission: { task: "allow", consult_jester: "allow", "consult_*": "allow" } },
      },
    } as unknown as HostConfig

    await hooks.config?.(cfg)
    expect(cfg.default_agent).toBe("jester")

    const skillsPaths = cfg.skills?.paths ?? []
    expect(skillsPaths.some((path) => path.endsWith("skills") && path.startsWith("/"))).toBe(true)
    const skillsPathCount = skillsPaths.length
    cfg.default_agent = "sergeant"
    await hooks.config?.(cfg)
    expect(cfg.default_agent).toBe("sergeant")
    expect(cfg.skills?.paths).toHaveLength(skillsPathCount)

    const sergeant = cfg.agent?.sergeant as unknown as Record<string, unknown>
    expect(sergeant.model).toBe("existing/model")
    expect(sergeant.description).toBe("existing description")
    expect(sergeant.mode).toBe("all")
    expect(sergeant.disable).toBe(false)
    expect(sergeant.hidden).toBe(false)
    expect(sergeant.maxSteps).toBe(3)
    expect(sergeant.permission).toEqual({
      edit: "allow",
      bash: "allow",
      todowrite: "allow",
      read: "deny",
      webfetch: "allow",
      doom_loop: "allow",
      external_directory: "ask",
      interrupt_session: "allow",
      question: "allow",
      grep: "allow",
      glob: "allow",
      list: "allow",
      websearch: "allow",
      lsp: "allow",
      task: { "*": "ask", explorer: "allow", "low-worker": "allow", "medium-worker": "allow", "frontend-worker": "allow", oracle: "allow", "deep-worker": "ask", "j*": "allow", jester: "deny", sergeant: "deny" },
      skill: { "*": "deny", "customize-opencode": "allow" },
      custom_permission: "not-an-opencode-enum",
    })
    expect(cfg.agent?.jester).toMatchObject({
      hidden: false, mode: "primary", disable: false, model: "openai/custom-model", variant: "medium",
      permission: { "*": "deny", question: "allow", task: { "*": "deny", sergeant: "allow" } },
    })
    expect(cfg.agent?.jester?.tools).toBeUndefined()
    const workerPermission = cfg.agent?.["low-worker"]?.permission as Record<string, unknown>
    expect(workerPermission.task).toEqual({ "*": "allow", jester: "deny", sergeant: "deny" })
    expect(workerPermission).not.toHaveProperty("consult_jester")
    expect(cfg.permission as unknown).toEqual({ "*": "allow", "consult_jester *": "allow" })
    expect(cfg.agent?.general?.permission as unknown).toEqual({
      "consult_*": "allow", consult_jester: "allow", task: "allow",
    })
  } finally {
    process.env.HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
})

test("legacy TOML agents warn and are not injected", () => {
  const legacyIds = ["orchestrator", "dispatcher", "low-fixer", "medium-fixer", "deep-fixer"]
  const parsed = parseToml(legacyIds.map((id) => `[agents.${id}]\nmodel="openai/model"\nvariant="high"`).join("\n\n"))
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) return

  const validation = validateToml(parsed.value)
  expect(validation.issues).toEqual(legacyIds.map((id) => ({ level: "warning", message: `Unknown agent ignored: ${id}` })))
  expect(validation.agents).toEqual({})
  expect(createPlan(validation).agents.map((plan) => plan.id)).toEqual([
    "sergeant",
    "explorer",
    "low-worker",
    "medium-worker",
    "deep-worker",
    "frontend-worker",
    "oracle",
    "jester",
  ])
})

test("the config hook loads the repository default TOML when the user TOML is absent", async () => {
  const home = await mkdtemp(join(tmpdir(), "opencode-dokana-default-test-"))
  const previousHome = process.env.HOME
  try {
    process.env.HOME = home
    const input = {
      directory: home,
      serverUrl: new URL("http://127.0.0.1:4096"),
      client: {
        app: { log: async () => undefined },
        tui: { showToast: async () => undefined },
      },
    } as unknown as PluginInput
    const hooks = await dokanaPlugin(input)
    const cfg: HostConfig = { agent: {} }

    await hooks.config?.(cfg)

    expect(cfg.default_agent).toBeUndefined()
    expect(cfg.agent?.jester?.mode).toBe("primary")
    expect(cfg.agent?.sergeant?.mode).toBe("all")
    expect(Object.fromEntries(Object.entries(cfg.agent ?? {}).map(([id, agent]) => [id, { model: agent?.model, variant: agent?.variant }]))).toEqual({
      sergeant: { model: "openai/gpt-5.6-sol", variant: "high" },
      oracle: { model: "code-mirror/gpt-5.6-sol", variant: "xhigh" },
      explorer: { model: "opencode-go/deepseek-v4-flash", variant: "high" },
      "low-worker": { model: "opencode-go/deepseek-v4-flash", variant: "high" },
      "medium-worker": { model: "code-mirror/gpt-5.6-terra", variant: "medium" },
      "deep-worker": { model: "code-mirror/gpt-5.6-sol", variant: "medium" },
      "frontend-worker": { model: "code-mirror/gpt-5.6-terra", variant: "medium" },
      jester: { model: "opencode-go/deepseek-v4-flash", variant: "high" },
    })
    for (const [id, agent] of Object.entries(cfg.agent ?? {})) {
      expect(agent?.prompt).toBe(await readFile(join(import.meta.dir, "prompts", `${id}.md`), "utf8"))
      if (id !== "jester" && id !== "sergeant") expect(agent?.mode).toBe("subagent")
    }
  } finally {
    process.env.HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
})

test("the repository default TOML parses without permission tables", async () => {
  const parsed = parseToml(await readFile(join(import.meta.dir, "opencode-dokana.default.toml"), "utf8"))
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) return
  const agents = (parsed.value as { agents: Record<string, Record<string, unknown>> }).agents
  for (const agent of Object.values(agents)) expect(agent.permission).toBeUndefined()
})
