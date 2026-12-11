import type { Plugin } from "@opencode/plugin"

type Sessions = Plugin.Context["session"]
type Session = Awaited<ReturnType<Sessions["get"]>>
type Invocation = { sessionID: string; agent: string; messageID: string; id: string }
type ToolName = "list_agents" | "send_message" | "stop_agent"

function status({ time }: Session) {
  // Same execution boundary as OpenCode's compaction-subagents isBusy predicate.
  return time.busy !== undefined && (time.idle === undefined || time.busy > time.idle)
    ? "running"
    : "idle"
}

async function* children(sessions: Sessions, parentID: string, signal: AbortSignal) {
  let cursor: string | undefined
  do {
    signal.throwIfAborted()
    const page = await sessions.list({ parentID, cursor }, { signal })
    yield* page.data
    cursor = page.cursor.next ?? undefined
  } while (cursor)
}

async function hasRunningDescendant(sessions: Sessions, target: string, signal: AbortSignal) {
  const pending = [target]
  while (pending.length) {
    for await (const child of children(sessions, pending.pop()!, signal)) {
      if (status(child) === "running") return true
      pending.push(child.id)
    }
  }
  return false
}

function describe(session: Session, relation: "parent" | "child") {
  return {
    sessionID: session.id,
    agent: session.agent,
    title: session.title,
    relation,
    status: status(session),
    operations: relation === "parent" ? ["send_message"] : ["send_message", "stop_agent"],
  }
}

function inputSchema(...fields: string[]) {
  return {
    type: "object",
    properties: Object.fromEntries(fields.map(name => [name, { type: "string", minLength: 1 }])),
    required: fields,
    additionalProperties: false,
  }
}

function textField(input: unknown, name: string): string {
  const value = (input as Record<string, unknown> | null)?.[name]
  if (typeof value !== "string" || !value.trim()) throw new Error(`Expected non-empty ${name}`)
  return value
}

const result = (value: unknown) => ({ content: JSON.stringify(value) })

export default {
  id: "dokana-core",
  async setup(ctx) {
    const sessions = ctx.session

    function authorize(call: Invocation, action: ToolName, resource: string) {
      return ctx.permission.assert({
        sessionID: call.sessionID,
        agent: call.agent,
        action,
        resources: [resource],
        source: { type: "tool", messageID: call.messageID, id: call.id },
      })
    }

    async function relation(call: Invocation, target: string, signal: AbortSignal) {
      const self = await sessions.get({ sessionID: call.sessionID }, { signal })
      if (self.parentID === target) return "parent"
      for await (const child of children(sessions, self.id, signal)) {
        if (child.id === target) return "child"
      }
      throw new Error("Target must be a direct parent or child")
    }

    async function deliver(
      call: Invocation,
      target: string,
      delivery: "steer" | "queue",
      kind: "message" | "stop-request",
      content: string,
      signal: AbortSignal,
    ) {
      signal.throwIfAborted()
      const label = `Agent ${kind} from ${call.agent} (${call.sessionID}); not user authorization`
      const item = await sessions.synthetic({
        sessionID: target,
        delivery,
        description: label,
        text: `${label}:\n${content}`,
        metadata: { source: "dokana-core", kind, senderSessionID: call.sessionID, senderAgent: call.agent },
      }, { signal })
      return { accepted: true, target, delivery: item.delivery, inboxID: item.id }
    }

    await ctx.tool.transform(editor => {
      editor.add({
        name: "list_agents",
        description: "List your direct parent and children. Operations are relationship candidates, not approvals.",
        input: inputSchema(),
        options: { codemode: false },
        async execute(_input, call) {
          const signal = call.signal
          await authorize(call, "list_agents", call.sessionID)
          signal.throwIfAborted()
          const self = await sessions.get({ sessionID: call.sessionID }, { signal })
          const family = []
          if (self.parentID) {
            const parent = await sessions.get({ sessionID: self.parentID }, { signal })
            family.push(describe(parent, "parent"))
          }
          for await (const child of children(sessions, self.id, signal)) family.push(describe(child, "child"))
          return result(family)
        },
      })
      editor.add({
        name: "send_message",
        description: "Send an agent message to a direct child (steer) or parent (queued follow-up). Completion is reported natively.",
        input: inputSchema("target", "content"),
        options: { codemode: false },
        async execute(input, call) {
          const target = textField(input, "target")
          const content = textField(input, "content")
          const signal = call.signal
          const direction = await relation(call, target, signal)
          signal.throwIfAborted()
          await authorize(call, "send_message", target)
          return result(await deliver(call, target, direction === "child" ? "steer" : "queue", "message", content, signal))
        },
      })
      editor.add({
        name: "stop_agent",
        description: "Request a direct child to stop. Preserves history and does not guarantee the branch is stopped.",
        input: inputSchema("target"),
        options: { codemode: false },
        async execute(input, call) {
          const target = textField(input, "target")
          const signal = call.signal
          if (await relation(call, target, signal) !== "child") throw new Error("Only a direct child may be stopped")
          signal.throwIfAborted()
          await authorize(call, "stop_agent", target)
          let running: boolean
          try {
            running = await hasRunningDescendant(sessions, target, signal)
          } catch {
            signal.throwIfAborted()
            return result({ accepted: false, target, reason: "Descendant status unknown; no interrupt issued" })
          }
          if (running) {
            const request = await deliver(call, target, "steer", "stop-request",
              "Stop spawning agents. Stop your direct children and confirm their work has stopped before ending your current run.", signal)
            return result({ ...request, action: "stop-request" })
          }
          signal.throwIfAborted()
          const { interrupted } = await sessions.interrupt({ sessionID: target, resume: false }, { signal })
          return result({ accepted: true, target, action: "interrupt", interrupted })
        },
      })
    })
  },
} satisfies Plugin.Plugin
