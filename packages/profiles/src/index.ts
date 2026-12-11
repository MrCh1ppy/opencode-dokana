import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Model, Plugin, Skill } from "@opencode/plugin"
import { roles } from "./roles"

export default Plugin.define({
  id: "dokana-profiles",
  async setup(ctx) {
    const definitions = await Promise.all(roles.map(async role => ({
      ...role,
      system: await readFile(new URL(`../prompts/${role.id}.md`, import.meta.url), "utf8"),
    })))
    await ctx.agent.transform(editor => {
      for (const role of definitions) {
        editor.update(role.id, agent => {
          agent.mode = role.mode
          agent.description = role.description
          agent.model = Model.Ref.parse(role.model)
          agent.system = role.system
          agent.permissions.push(...role.permissions)
        })
      }
    })

    const path = fileURLToPath(new URL("../skills/ponytail/SKILL.md", import.meta.url))
    const content = await readFile(path, "utf8")
    await ctx.skill.transform(editor => editor.add(Skill.Info.make({
      id: Skill.ID.make("ponytail"), name: Skill.Name.make("ponytail"),
      description: "Prefer the smallest working solution for implementation, review and refactoring.",
      path: Skill.Info.fields.path.make(path), content,
    })))
  },
})
