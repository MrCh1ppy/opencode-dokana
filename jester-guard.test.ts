import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import type { PluginInput } from "@opencode-ai/plugin"
import type { Part, UserMessage } from "@opencode-ai/sdk"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createJesterGuards } from "./jester-guard"

test("Jester entry and legacy session reuse are blocked without changing bindings", async () => {
  const state = mkdtempSync(join(tmpdir(), "jester-guard-"))
  const previous = process.env.XDG_STATE_HOME
  process.env.XDG_STATE_HOME = state
  try {
    const root = join(state, "opencode-dokana", "jester")
    mkdirSync(root, { recursive: true })
    const path = join(root, createHash("sha256").update("parent").digest("hex") + ".sqlite")
    {
      using db = new Database(path)
      db.run("CREATE TABLE binding(slot INTEGER PRIMARY KEY, token TEXT NOT NULL, child TEXT)")
      db.run("INSERT INTO binding VALUES(1, 'old-token', 'bound')")
    }
    const before = readFileSync(path)
    const sessions = new Map([
      ["parent", { id: "parent" }],
      ["marked", { id: "marked", parentID: "parent", metadata: { "opencode-dokana.consult_jester": "old-token" } }],
      ["bound", { id: "bound", parentID: "parent", agent: "oracle" }],
      ["ordinary", { id: "ordinary", parentID: "parent" }],
    ])
    const hooks = createJesterGuards({ client: { session: {
      get: async ({ path: { id } }: { path: { id: string } }) =>
        sessions.has(id) ? { data: sessions.get(id) } : { response: { status: 404 } },
    } } } as unknown as PluginInput)
    const chat = (sessionID: string, agent = "sergeant", parts: Part[] = [], messageAgent = agent) =>
      hooks["chat.message"]({ sessionID, agent }, { message: { agent: messageAgent } as UserMessage, parts })
    const task = (subagent_type: string, task_id?: string) =>
      hooks["tool.execute.before"]({ tool: "task", sessionID: "parent", callID: "call" }, { args: { subagent_type, task_id } })

    await expect(chat("parent", "jester")).rejects.toThrow("Jester is disabled")
    await expect(chat("parent", "sergeant", [], "jester")).rejects.toThrow("Jester is disabled")
    for (const part of [{ type: "agent", name: "jester" }, { type: "subtask", agent: "jester" }]) {
      await expect(chat("parent", "sergeant", [part as Part])).rejects.toThrow("Jester is disabled")
    }
    await expect(task("jester")).rejects.toThrow("Jester is disabled")
    for (const id of ["marked", "bound"]) {
      await expect(chat(id)).rejects.toThrow("Jester is disabled")
      await expect(task("oracle", id)).rejects.toThrow("Jester is disabled")
    }
    sessions.delete("bound")
    await expect(task("oracle", "bound")).rejects.toThrow("Jester is disabled")
    await expect(chat("ordinary")).resolves.toBeUndefined()
    await expect(task("oracle", "ordinary")).resolves.toBeUndefined()
    await expect(task("oracle", "missing")).resolves.toBeUndefined()
    expect(readFileSync(path)).toEqual(before)
  } finally {
    if (previous === undefined) delete process.env.XDG_STATE_HOME
    else process.env.XDG_STATE_HOME = previous
    rmSync(state, { recursive: true, force: true })
  }
})
