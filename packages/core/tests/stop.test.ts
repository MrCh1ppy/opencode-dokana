import { expect, mock, test } from "bun:test"
import plugin from "../src/index"
import { createTools } from "../src/tools"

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
      get: async () => ({ id: "self", parentID: "parent" }),
      list,
      synthetic: mock(async ({ delivery }: { delivery: string }) => {
        writes.push(delivery)
        return { id: "item", delivery }
      }),
      interrupt: async () => {
        writes.push("interrupt")
        return { interrupted: true }
      },
    },
    permission: { assert: mock(approve) },
    tool: { transform: async (register: Function) => register({ add: (tool: { name: string }) => tools.set(tool.name, tool) }) },
  }
  const call = { sessionID: "self", agent: "test", messageID: "msg", id: "call", signal: controller.signal }
  return {
    controller, writes, synthetic: ctx.session.synthetic, authorize: ctx.permission.assert,
    async registered() {
      await plugin.setup(ctx as never)
      return [...tools.keys()]
    },
    async stop() {
      await plugin.setup(ctx as never)
      const out = await tools.get("stop_agent").execute({ target: "target" }, call)
      return JSON.parse(out.content)
    },
    async send(target: string) {
      const { sendMessage } = createTools(ctx as never)
      const out = await sendMessage.execute({ target, content: "update" }, call)
      return JSON.parse(out.content)
    },
  }
}

const page = (ids: string[], next?: string, running = false) => ({
  data: ids.map(id => ({ id, time: running ? { busy: 5 } : {} })),
  cursor: { next },
})

test("Core registers only discovery and stop without relying on permission rules", async () => {
  const probe = fixture(async () => page([]))
  expect(await probe.registered()).toEqual(["list_agents", "stop_agent"])
  expect(probe.authorize).not.toHaveBeenCalled()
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

test("the unregistered message implementation steers children and queues parent updates", async () => {
  const probe = fixture(async () => page(["target"]))
  for (const [target, delivery] of [["target", "steer"], ["parent", "queue"]]) {
    expect(await probe.send(target)).toEqual({ accepted: true, target, delivery, inboxID: "item" })
    expect(probe.authorize).toHaveBeenLastCalledWith({
      action: "send_message", resources: [target], sessionID: "self", agent: "test",
      source: { type: "tool", messageID: "msg", id: "call" },
    })
    expect(probe.synthetic).toHaveBeenLastCalledWith(expect.objectContaining({
      sessionID: target, delivery, text: expect.stringContaining("not user authorization:\nupdate"),
      metadata: { source: "dokana-core", kind: "message", senderSessionID: "self", senderAgent: "test" },
    }), { signal: probe.controller.signal })
  }
})

test("unrelated targets and denied messages never reach the inbox", async () => {
  const probe = fixture(async () => page(["target"]), async () => { throw new Error("denied") })
  await expect(probe.send("other")).rejects.toThrow("direct parent or child")
  expect(probe.authorize).not.toHaveBeenCalled()
  await expect(probe.send("target")).rejects.toThrow("denied")
  expect(probe.writes).toEqual([])
})

test("cancellation during approval does not deliver the message", async () => {
  const probe = fixture(async () => page(["target"]), async () => probe.controller.abort())
  await expect(probe.send("target")).rejects.toThrow("abort")
  expect(probe.writes).toEqual([])
})
