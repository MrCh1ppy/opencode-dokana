import type { Hooks, PluginInput } from "@opencode-ai/plugin"
import type { Session } from "@opencode-ai/sdk"
import type { Session as CurrentSession } from "@opencode-ai/sdk/v2"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const legacyMarker = "opencode-dokana.consult_jester"
const disabledMessage = "Jester is disabled."

export function createJesterGuards(input: PluginInput): Required<Pick<Hooks, "chat.message" | "tool.execute.before">> {
  const root = join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "opencode-dokana", "jester")

  function wasBound(parent: string, id: string) {
    const file = join(root, createHash("sha256").update(parent).digest("hex") + ".sqlite")
    if (!statSync(file, { throwIfNoEntry: false })) return false
    using db = new Database(file, { readonly: true })
    return db.query<{ child: string | null }, []>("SELECT child FROM binding WHERE slot=1").get()?.child === id
  }

  async function guardSession(id: string, taskParent?: string) {
    const result = await input.client.session.get({ path: { id } })
    // Native task falls back to creating a session after a 404. Don't replace a bound child.
    if (taskParent && result.response?.status === 404) {
      if (wasBound(taskParent, id)) throw new Error(disabledMessage)
      return
    }
    // The v1 client preserves metadata on the wire, but its generated Session type omits it.
    const session: (Session & Pick<CurrentSession, "metadata">) | undefined = result.data
    if (result.error || session?.id !== id) throw new Error("Cannot verify target session.")
    // The session's current agent can change before this hook fires; check the old binding too.
    if (session.metadata?.[legacyMarker] !== undefined || (session.parentID && wasBound(session.parentID, id))) {
      throw new Error(disabledMessage)
    }
  }

  return {
    "chat.message": async ({ agent, sessionID }, { message, parts }) => {
      if (agent === "jester" || message.agent === "jester" ||
          parts.some(p => p.type === "agent" && p.name === "jester" || p.type === "subtask" && p.agent === "jester")) {
        throw new Error(disabledMessage)
      }
      await guardSession(sessionID)
    },
    "tool.execute.before": async ({ tool, sessionID }, { args }) => {
      if (tool !== "task") return
      if (args?.subagent_type === "jester") throw new Error(disabledMessage)
      if (typeof args?.task_id === "string" && args.task_id) await guardSession(args.task_id, sessionID)
    },
  }
}
