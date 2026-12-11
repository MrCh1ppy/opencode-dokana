import { expect, test } from "bun:test"
import plugin from "../src/index"

// Faults, cancellation and a multi-page snapshot cannot be forced reliably in a live Session.
function fixture(
  list: (input: { parentID: string; cursor?: string }) => Promise<unknown>,
  approve: () => Promise<void> = async () => {},
) {
  const controller = new AbortController()
  const writes: string[] = []
  const tools = new Map()
  const ctx = {
    session: {
      get: async () => ({ id: "self" }),
      list,
      synthetic: async ({ delivery }: { delivery: string }) => {
        writes.push(delivery)
        return { id: "item", delivery }
      },
      interrupt: async () => {
        writes.push("interrupt")
        return { interrupted: true }
      },
    },
    permission: { assert: approve },
    tool: { transform: async (register: Function) => register({ add: (tool: { name: string }) => tools.set(tool.name, tool) }) },
  }
  const call = { sessionID: "self", agent: "test", messageID: "msg", id: "call", signal: controller.signal }
  return {
    controller, writes,
    async stop() {
      await plugin.setup(ctx as never)
      const out = await tools.get("stop_agent").execute({ target: "target" }, call)
      return JSON.parse(out.content)
    },
    async send(target: string) {
      await plugin.setup(ctx as never)
      return tools.get("send_message").execute({ target, content: "update" }, call)
    },
  }
}

const page = (ids: string[], next?: string, running = false) => ({
  data: ids.map(id => ({ id, time: running ? { busy: 5 } : {} })),
  cursor: { next },
})

test("a running indirect descendant past an idle page receives no recursive interrupt", async () => {
  const probe = fixture(async ({ parentID, cursor }) => {
    if (parentID === "self") return page(["target"])
    if (parentID === "target") return page(["middle"])
    return cursor ? page(["worker"], undefined, true) : page(["older"], "page2")
  })
  expect(await probe.stop()).toMatchObject({ action: "stop-request", accepted: true })
  expect(probe.writes).toEqual(["steer"])
})

test("incomplete enumeration does not fall through to interrupt", async () => {
  const probe = fixture(async ({ parentID }) => {
    if (parentID === "self") return page(["target"])
    throw new Error("session list unavailable")
  })
  expect(await probe.stop()).toMatchObject({ accepted: false })
  expect(probe.writes).toEqual([])
})

test("cancellation during enumeration prevents the cross-session write", async () => {
  const probe = fixture(async ({ parentID }) => {
    if (parentID === "self") return page(["target"])
    probe.controller.abort()
    return page([])
  })
  await expect(probe.stop()).rejects.toThrow()
  expect(probe.writes).toEqual([])
})

test("cancellation during approval does not deliver the message", async () => {
  const probe = fixture(async () => page(["target"]), async () => probe.controller.abort())
  await expect(probe.send("target")).rejects.toThrow()
  expect(probe.writes).toEqual([])
})
