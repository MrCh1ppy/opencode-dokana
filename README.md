# opencode-dokana

opencode-dokana is an OpenCode plugin that configures eight agents from TOML. Choose Jester for user interaction with delegated coordination, or talk directly to Alfred. It requires OpenCode `>= 1.18.18`.

Migration: the direct coordinator previously named Sergeant is now Alfred; update agent selections, TOML tables, and task permission targets accordingly.

## Architecture

```text
User <-> Jester / gemini-4-neon (high)
         |-- native task --> Alfred / gpt-6.2-astra (medium)
User <--------------------> Alfred / gpt-6.2-astra (medium)  (direct entry)
                            |-- Oracle / gpt-6.2-astra (max)
                            |-- Explorer / deepseek-flash (medium)
                            |-- Low Worker / gpt-6.2-sol (medium)
                            |-- Medium Worker / gpt-6.2-sol (high)
                            |-- Frontend Worker / k3.1 (max)
                            `-- Deep Worker / k3.1 (max, ask)
```

- **Jester** clarifies intent and authorization with the user, hands work to Alfred, and reports the verified result. Its only tools are `question`, native `task` targeting Alfred, and `interrupt_session` for descendant tasks.
- **Alfred** coordinates work and routes directly to specialists. When selected directly, it also handles user interaction; when delegated to by Jester, it returns results and clarification needs to Jester.
- **Oracle** is a read-only advisor for difficult technical judgment.
- **Explorer** is a read-only evidence retriever.
- **General workers** implement authorized changes. `low-worker` handles simple, low-risk work, `medium-worker` handles non-trivial, non-architectural work, and `deep-worker` handles approved complex work.
- **Frontend Worker** owns user-facing visual, interaction, and responsive design and the frontend implementation that delivers it. Non-visual technical work in frontend code still goes to a general worker.

Alfred selects the shortest reliable route rather than following a fixed pipeline. By default it may call `explorer`, `low-worker`, `medium-worker`, `frontend-worker`, and `oracle` directly; `deep-worker` requires approval through OpenCode's `ask` permission. Specialists cannot invoke other agents by default.

Within Dokana, native `task` permissions prevent calling back into either entry point, except for Jester → Alfred. The old `consult_jester` tool and its legacy session guards are not used; existing session data is not migrated or deleted.

Select `jester` or `alfred` in OpenCode, or set `"default_agent": "jester"` in `opencode.json` to start with Jester. Set `"default_agent": "alfred"` for the direct workflow. The plugin does not change this setting. The Jester workflow needs the host to allow two levels of native tasks (`subagent_depth` of at least `2`); direct Alfred only needs one. Dokana does not set the host's depth limit.

## Default agents

| Agent | Mode | Default model | Variant | Responsibility |
| --- | --- | --- | --- | --- |
| `jester` | primary | `gemini-4-neon` | high | Optional user-facing entry; delegates to Alfred. |
| `alfred` | all | `gpt-6.2-astra` | medium | Direct entry or task target; routes to specialists in either role. |
| `oracle` | subagent | `gpt-6.2-astra` | max | Read-only technical advisor. |
| `explorer` | subagent | `deepseek-flash` | medium | Read-only codebase reconnaissance. |
| `low-worker` | subagent | `gpt-6.2-sol` | medium | Simple, low-risk implementation. |
| `medium-worker` | subagent | `gpt-6.2-sol` | high | Non-architectural implementation and diagnosis. |
| `deep-worker` | subagent | `k3.1` | max | Explicitly approved complex implementation. |
| `frontend-worker` | subagent | `k3.1` | max | UI visual, interaction, and responsive design and implementation. |

The actual `model` and `variant` are chosen by `opencode-dokana.toml`; session-level `ctrl+t` can temporarily override them.

## Permissions

| Agent | Default permission summary |
| --- | --- |
| `jester` | `question: allow`, `task.alfred: allow`, `interrupt_session: allow`, all other tools and task targets denied |
| `alfred` | `edit: allow`, `bash: allow`, `external_directory: ask`, `interrupt_session: allow`, repository tools allowed, `task.*: deny`, `task.explorer/low-worker/medium-worker/frontend-worker/oracle: allow`, `task.deep-worker: ask` |
| `oracle` | Read-only tools allowed; `edit`, `bash`, `task`, and `interrupt_session`: deny |
| `explorer` | Read-only tools and `bash`: allow; `task` and `interrupt_session`: deny |
| `low-worker`, `medium-worker`, `deep-worker`, `frontend-worker` | `edit`, `bash`, and `external_directory`: allow; `task` and `interrupt_session`: deny; only `customize-opencode` and `ponytail` skills allowed |

Workers execute source-file edits under the orchestration responsibility rules. Alfred holds the `edit` permission but should still delegate source changes to workers. This is not a hard read-only boundary for Alfred or Explorer: both have `bash: allow`, so their prompts must not use Bash to mutate files. The default `ask` gate for Alfred calling `deep-worker` is enforced by OpenCode's task permission, not merely by prompt text.

## Interrupting descendant tasks

`interrupt_session({ task_id: string, reason?: string })` requests asynchronous cancellation of a descendant task. `task_id` is required. The target must not be the current session and its `parentID` chain must reach the caller. The tool verifies that chain with v1 `client.session.get`, then calls v1 `client.session.abort`. Success means the cancellation request was accepted; it does not confirm the task has stopped. By default, Jester and Alfred have `interrupt_session: allow`; every other supported agent is denied.

Jester still calls Alfred in the foreground and waits for the result. While waiting, Jester cannot call `interrupt_session`, even if it already knows the `task_id`.

The SDK client uses the plugin server URL and its configured authentication. When `OPENCODE_SERVER_PASSWORD` is set, OpenCode supplies HTTP Basic authentication with `OPENCODE_SERVER_USERNAME` (default `opencode`).

## Installation

Add the package or local path to the `plugin` array in `opencode.json`:

```json
{
  "plugin": ["@mrch1ppy/opencode-dokana"]
}
```

For a local clone, run `bun install` once to install runtime dependencies before OpenCode loads the plugin.

## Configuration

At startup the plugin reads `~/.config/opencode/opencode-dokana.toml`; if that file is absent, it uses the repository `opencode-dokana.default.toml`. These files are not deep-merged.

```toml
[agents.alfred]
model="openai/gpt-6.2-astra"
variant="medium"

[agents.oracle]
model="openai/gpt-6.2-astra"
variant="max"

[agents.explorer]
model="deepseek/deepseek-flash"
variant="medium"

[agents.low-worker]
model="openai/gpt-6.2-sol"
variant="medium"

[agents.medium-worker]
model="openai/gpt-6.2-sol"
variant="high"

[agents.deep-worker]
model="kimi-for-coding/k3.1"
variant="max"

[agents.frontend-worker]
model="kimi-for-coding/k3.1"
variant="max"

[agents.jester]
model="gemini/gemini-4-neon"
variant="high"

[agents.alfred.permission.task]
"*"="deny"
explorer="allow"
"low-worker"="allow"
"medium-worker"="allow"
"frontend-worker"="allow"
oracle="allow"
"deep-worker"="ask"
```

For `model` and `variant`, session-level `ctrl+t` takes precedence over TOML, which takes precedence over agent frontmatter. For prompts, a valid TOML path takes precedence over the bundled `prompts/<id>.md`.

Dokana replaces the agent-level permissions of its eight agents, even when the TOML defines no permission overrides. It leaves top-level permissions and agents outside Dokana unchanged. Except for Jester, use TOML to override individual defaults: a `task` table merges by target, a scalar `task` replaces the default target rules, and a `skill` table replaces the default skill rules. Neither form of `task` override permits routing back to an entry agent.

`prompt` must name a `.md` file. Relative paths resolve from the TOML directory and `~/` is expanded. An unreadable or invalid prompt path falls back to the bundled prompt. Missing, invalid, or unparsable TOML falls back to bundled prompts and the default permission matrix; invalid `model`/`variant` pairs fall back to agent frontmatter.

`[agents.jester]` accepts `model`, `variant`, and `prompt`; its mode, visibility, enabled status, and permissions are fixed. The other Dokana agents' TOML task overrides cannot grant calls to `jester` or `alfred`. Former `orchestrator` and `dispatcher` TOML entries are ignored with an unknown-agent warning; migrate their settings to `alfred` and remove the old tables. Likewise, rename `low-fixer`, `medium-fixer`, and `deep-fixer` to `low-worker`, `medium-worker`, and `deep-worker` in TOML agent tables, task permission keys, and any separate OpenCode agent definitions. Obsolete `consult_jester` permission entries can be removed. Restart OpenCode after updating the plugin or configuration.

## Validation

```bash
bun test
bunx tsc --noEmit
```

## License

MIT
