import type { Config } from "@opencode-ai/plugin"
import type { AgentPlan } from "./plan"
import type { ResolvedPrompt } from "./prompts"
import { effectivePermission, restrictJesterAccess, type PermissionObject } from "./permissions"

export type AppliedAgent = {
  id: AgentPlan["id"]
  model: { source: "default" | "toml-override"; value: string }
  variant: { source: "default" | "toml-override"; value: string }
  prompt: { source: ResolvedPrompt["source"]; value: string }
  permission: { source: "default" | "toml-override"; value: PermissionObject }
}

function existingString(value: unknown): string {
  return typeof value === "string" ? value : "(not set)"
}

function permissionTable(permission: Config["permission"]): PermissionObject {
  return typeof permission === "string" ? { "*": permission } : permission ?? {}
}

export function applyPlan(cfg: Config, plans: AgentPlan[], prompts: ResolvedPrompt[]): AppliedAgent[] {
  const promptById = new Map(prompts.map((prompt) => [prompt.id, prompt]))
  const agent = { ...cfg.agent }
  // Built-in agents without an agent-level override inherit these restrictions.
  cfg.permission = restrictJesterAccess(permissionTable(cfg.permission)) as Config["permission"]
  const planned = new Set<string>(plans.map((plan) => plan.id))
  for (const [id, current] of Object.entries(agent)) {
    if (planned.has(id) || current?.permission === undefined) continue
    agent[id] = { ...current, permission: restrictJesterAccess(permissionTable(current.permission), id) as Config["permission"] }
  }
  const applied: AppliedAgent[] = []
  for (const plan of plans) {
    const current = agent[plan.id] ?? {}
    const prompt = promptById.get(plan.id)
    const update: { model?: string; variant?: string; prompt?: string } = {}
    if (plan.model !== undefined && plan.variant !== undefined) {
      update.model = plan.model
      update.variant = plan.variant
    }
    if (prompt?.content !== undefined) update.prompt = prompt.content
    const permission = effectivePermission(plan.id, plan.permission)
    const fixed = plan.id === "jester" ? { name: "jester", hidden: true, mode: "subagent", disable: true, tools: undefined } : {}
    const updated = { ...current, ...update, ...fixed, permission }
    agent[plan.id] = updated as unknown as typeof agent[typeof plan.id]
    applied.push({
      id: plan.id,
      model: { source: update.model === undefined ? "default" : "toml-override", value: update.model ?? existingString(current.model) },
      variant: { source: update.variant === undefined ? "default" : "toml-override", value: update.variant ?? existingString(current.variant) },
      prompt: { source: prompt?.source ?? "not-applied", value: prompt?.content === undefined ? "(not applied)" : prompt.path },
      permission: { source: plan.id === "jester" || plan.permission === undefined ? "default" : "toml-override", value: permission },
    })
  }
  cfg.agent = agent
  return applied
}
