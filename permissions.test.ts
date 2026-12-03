import { expect, test } from "bun:test"
import type { Config } from "@opencode-ai/plugin"
import { applyPlan } from "./apply"
import { agentIds, invalidFile, validateToml } from "./validate"
import { createPlan } from "./plan"
import { defaultPermissions, effectivePermission, type DefaultPermission } from "./permissions"
import { parseToml } from "./parse"

// @ts-expect-error Default permission keys must be known tool or permission keys.
void ({ unknown_permission: "allow" } satisfies DefaultPermission)

// @ts-expect-error Default task keys must be the wildcard or a supported agent ID.
void ({ task: { "unknown-agent": "allow" } } satisfies DefaultPermission)

// @ts-expect-error Default permission actions must be valid actions.
void ({ edit: "unexpected-action" } satisfies DefaultPermission)

// @ts-expect-error Default skill actions must be valid actions.
void ({ skill: { "example-skill": "unexpected-action" } } satisfies DefaultPermission)

test("the eight default permission matrices match the approved snapshot", () => {
  expect(defaultPermissions).toEqual({
    sergeant: { edit: "allow", bash: "allow", external_directory: "ask", read: "allow", question: "allow", todowrite: "allow", grep: "allow", glob: "allow", list: "allow", webfetch: "allow", websearch: "allow", lsp: "allow", doom_loop: "allow", interrupt_session: "allow", task: { "*": "deny", explorer: "allow", "low-worker": "allow", "medium-worker": "allow", "frontend-worker": "allow", oracle: "allow", "deep-worker": "ask", jester: "deny", sergeant: "deny" }, skill: { "*": "deny", "customize-opencode": "allow" } },
    explorer: { edit: "deny", bash: "allow", external_directory: "allow", task: "deny", glob: "allow", grep: "allow", list: "allow", webfetch: "allow", websearch: "allow", read: "allow", interrupt_session: "deny", skill: { "*": "deny", "customize-opencode": "allow" } },
    "low-worker": { edit: "allow", bash: "allow", external_directory: "allow", task: "deny", interrupt_session: "deny", skill: { "*": "deny", "customize-opencode": "allow", ponytail: "allow" } },
    "medium-worker": { edit: "allow", bash: "allow", external_directory: "allow", task: "deny", interrupt_session: "deny", skill: { "*": "deny", "customize-opencode": "allow", ponytail: "allow" } },
    "deep-worker": { edit: "allow", bash: "allow", external_directory: "allow", task: "deny", interrupt_session: "deny", skill: { "*": "deny", "customize-opencode": "allow", ponytail: "allow" } },
    "frontend-worker": { edit: "allow", bash: "allow", external_directory: "allow", task: "deny", interrupt_session: "deny", skill: { "*": "deny", "customize-opencode": "allow", ponytail: "allow" } },
    oracle: { edit: "deny", bash: "deny", read: "allow", grep: "allow", glob: "allow", list: "allow", lsp: "allow", external_directory: "ask", task: "deny", interrupt_session: "deny", skill: { "*": "deny", "customize-opencode": "allow" } },
    jester: { "*": "deny", question: "allow", task: { "*": "deny", sergeant: "allow" } },
  })
})

test("no TOML and invalid TOML plans still apply default permissions", () => {
  const cfg = { agent: {} } as unknown as Config
  applyPlan(cfg, createPlan(invalidFile("TOML unavailable")).agents, [])
  expect((cfg.agent?.sergeant as { permission: unknown }).permission).toEqual(defaultPermissions.sergeant)

  const parsed = parseToml("[agents\n")
  expect(parsed.ok).toBe(false)
  const invalid = parsed.ok ? validateToml(parsed.value) : invalidFile(parsed.message)
  applyPlan(cfg, createPlan(invalid).agents, [])
  expect((cfg.agent?.oracle as { permission: unknown }).permission).toEqual(defaultPermissions.oracle)
})

test("permission overrides retain defaults and pass unknown keys and values through", () => {
  const validation = validateToml({
    agents: {
      explorer: { permission: { read: "deny", future_permission: "unexpected-value" } },
    },
  })
  expect(validation.issues).toEqual([])
  const permission = effectivePermission("explorer", validation.agents.explorer?.permission)
  const expected = { ...defaultPermissions.explorer, read: "deny", future_permission: "unexpected-value" }
  expect(permission).toEqual(expected)
})

test("interrupt_session overrides support allow, ask, and deny", () => {
  for (const action of ["allow", "ask", "deny"] as const) {
    const validation = validateToml({
      agents: { sergeant: { permission: { interrupt_session: action } } },
    })
    expect(validation.issues).toEqual([])
    expect(effectivePermission("sergeant", validation.agents.sergeant?.permission).interrupt_session).toBe(action)
  }
})

test("invalid interrupt_session values pass through without plugin issues", () => {
  const validation = validateToml({
    agents: { sergeant: { permission: { interrupt_session: "bad-value" } } },
  })
  expect(validation.issues).toEqual([])
  expect(effectivePermission("sergeant", validation.agents.sergeant?.permission).interrupt_session).toBe("bad-value")
})

test("interrupt_session merges independently except for jester's fixed permissions", () => {
  for (const id of agentIds) {
    expect(effectivePermission(id, { interrupt_session: "ask" }).interrupt_session).toBe(id === "jester" ? undefined : "ask")
  }
})

test("task tables merge by key with wildcard first", () => {
  const permission = effectivePermission("sergeant", {
    task: { "medium-worker": "deny", "*": "ask", oracle: "allow" },
  })
  expect(permission.task).toEqual({
    "*": "ask",
    explorer: "allow",
    "low-worker": "allow",
    "medium-worker": "deny",
    "frontend-worker": "allow",
    "deep-worker": "ask",
    oracle: "allow",
    jester: "deny",
    sergeant: "deny",
  })
  expect(Object.keys(permission.task as object).at(0)).toBe("*")
})

test("scalar task overrides replace the defaults without allowing calls to either entry point", () => {
  expect(effectivePermission("sergeant", { task: "deny" }).task).toBe("deny")
  for (const action of ["allow", "ask"] as const) {
    expect(effectivePermission("sergeant", { task: action }).task).toEqual({ "*": action, jester: "deny", sergeant: "deny" })
  }
})

test("ignored reverse grants do not widen a worker's default task denial", () => {
  const reverse = { jester: "allow", sergeant: "allow" }
  expect(effectivePermission("low-worker", { task: reverse }).task).toBe("deny")
  expect(effectivePermission("low-worker", { task: { oracle: "allow", ...reverse } }).task).toEqual({
    "*": "deny", oracle: "allow", jester: "deny", sergeant: "deny",
  })
})

test("route restrictions outrank exact and wildcard permission overrides", () => {
  const override = { task: { jester: "allow", sergeant: "allow", "j*": "allow", "s*": "allow", "*": "allow" }, "*": "allow", "t*": "allow" }
  for (const id of agentIds) {
    const permission = effectivePermission(id, override)
    if (id === "jester") {
      expect(permission).toEqual(defaultPermissions.jester)
      expect(Object.keys(permission)).toEqual(["*", "question", "task"])
      expect(Object.keys(permission.task as object)).toEqual(["*", "sergeant"])
      continue
    }
    expect(Object.keys(permission).at(-1)).toBe("task")
    expect(Object.entries(permission.task as object).slice(-2)).toEqual([["jester", "deny"], ["sergeant", "deny"]])
  }
})

test("later tool wildcard denials still deny unrelated tasks", () => {
  expect(effectivePermission("sergeant", { "t?sk": "deny" }).task).toBe("deny")
  expect(effectivePermission("sergeant", { "task *": "deny" }).task).toBe("deny")
  expect(effectivePermission("sergeant", { "*": "deny" }).task).toBe("deny")
})

test("skill tables use ordered defaults and TOML overrides replace them completely", () => {
  for (const id of agentIds) {
    if (id === "jester") continue
    const skill = defaultPermissions[id].skill
    expect(Object.keys(skill)).toEqual(id.endsWith("-worker")
      ? ["*", "customize-opencode", "ponytail"]
      : ["*", "customize-opencode"])
    expect(effectivePermission(id).skill).toEqual(skill)
  }

  const skill = { "*": "deny", "custom-skill": "allow" } as const
  expect(effectivePermission("low-worker", { skill }).skill).toEqual(skill)
  expect(Object.keys(effectivePermission("low-worker", { skill }).skill as object)).toEqual(["*", "custom-skill"])
})

test("sergeant routes directly to specialists with deep-worker gated to ask", () => {
  const permission = effectivePermission("sergeant")
  expect(permission.edit).toBe("allow")
  expect(permission.bash).toBe("allow")
  expect(permission.external_directory).toBe("ask")
  expect(permission.read).toBe("allow")
  expect(permission.question).toBe("allow")
  expect(permission.todowrite).toBe("allow")
  expect(permission.webfetch).toBe("allow")
  expect(permission.doom_loop).toBe("allow")
  expect(permission.interrupt_session).toBe("allow")
  // Native tasks reach the specialists, but neither entry point; deep-worker requires approval.
  expect(permission.task).toEqual({
    "*": "deny",
    explorer: "allow",
    "low-worker": "allow",
    "medium-worker": "allow",
    "frontend-worker": "allow",
    oracle: "allow",
    "deep-worker": "ask",
    jester: "deny",
    sergeant: "deny",
  })
  expect(Object.keys(permission.task as object)).toEqual(["*", "explorer", "low-worker", "medium-worker", "frontend-worker", "oracle", "deep-worker", "jester", "sergeant"])
})

test("effective permission creation never mutates default constants", () => {
  const before = structuredClone(defaultPermissions)
  const permission = effectivePermission("sergeant", { task: { "*": "allow" }, edit: "allow" })
  expect(permission).not.toBe(defaultPermissions.sergeant)
  expect(defaultPermissions).toEqual(before)
})

test("model, variant, prompt, and permission validation remain isolated", () => {
  const permissionOnly = validateToml({ agents: { oracle: { permission: { read: "bad-value" } } } })
  expect(permissionOnly.issues).toEqual([])
  expect(permissionOnly.agents.oracle?.permission).toEqual({ read: "bad-value" })

  const mixed = validateToml({
    agents: {
      oracle: { model: "openai/model", prompt: "custom.md", permission: { read: "bad-value" } },
    },
  })
  expect(mixed.agents.oracle).toEqual({ prompt: "custom.md", permission: { read: "bad-value" } })
  expect(mixed.issues).toEqual([{ level: "warning", message: "Invalid model/variant for oracle; both fields fall back to agent defaults" }])
})

test("jester accepts model and prompt overrides but warns on fixed settings", () => {
  const validation = validateToml({
    agents: { jester: { model: "openai/custom-model", variant: "high", prompt: "custom.md", mode: "primary", hidden: false, disable: false, tools: { read: true }, permission: { "*": "allow" } } },
  })
  expect(validation.agents.jester).toEqual({ model: "openai/custom-model", variant: "high", prompt: "custom.md" })
  expect(validation.issues.map((issue) => issue.message)).toEqual(
    ["mode", "hidden", "disable", "tools", "permission"].map((key) => `Fixed setting ignored: jester.${key}`),
  )
})
