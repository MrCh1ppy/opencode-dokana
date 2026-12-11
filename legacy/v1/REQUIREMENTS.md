# OpenCode Dokana Requirements

## Purpose and Scope

OpenCode Dokana configures eight active agents: `jester`, `alfred`, `explorer`, `low-worker`, `medium-worker`, `deep-worker`, `frontend-worker`, and `oracle`. The plugin reads model, variant, prompt, and supported permission overrides from `~/.config/opencode/opencode-dokana.toml`.

## Behavior

The plugin registers one `config` hook and the `interrupt_session` custom tool. At startup, the config hook loads the configuration through this pipeline: read TOML, parse, validate, plan, resolve and read prompts, apply, then notify. Each Dokana agent receives a new permission object from the default matrix and any supported TOML permission fragment. It replaces existing agent-level permissions, including those from frontmatter and `opencode.json`. The plugin sets the entry roles and defaults specialists to `subagent` when no mode is configured. It preserves unrelated fields, top-level permissions, other agents, and `default_agent`.

Jester is visible and enabled with `mode: primary`. It handles user interaction, uses native `task` only for Alfred, and can use `question` and `interrupt_session`; all other tools are denied. The bundled prompt instructs Jester to call Alfred in the foreground and wait for its response. Jester cannot call `interrupt_session` while that call is pending, even with a known `task_id`. Its TOML entry accepts `model`, `variant`, and `prompt`, but not permissions or role settings. Alfred is visible and enabled with `mode: all`, so it serves both as a direct entry and as Jester's task target. No Dokana agent other than Jester may target either entry point in the resulting task permissions. The plugin does not register chat or task guards, expose a consultation tool, or read or modify legacy Jester bindings. Nested task depth is configured by the host, not the plugin.

Alfred can directly call `explorer`, `oracle`, `low-worker`, `medium-worker`, and `frontend-worker` by default; calls to `deep-worker` are gated by `ask`. `low-worker` handles simple, low-risk implementation, `medium-worker` handles non-architectural technical problems, and `deep-worker` handles complex work. `frontend-worker` owns UI visual design, interaction design, responsive design, and related frontend implementation, not general technical work that merely happens in frontend code. Like the general workers, it defaults to `allow` for `edit`, `bash`, and `external_directory`, `deny` for `task` and `interrupt_session`, and allows only the `customize-opencode` and `ponytail` skills.

## Priority

For `model` and `variant`, the priority is session-level `ctrl+t` selection, then TOML, then the `.md` agent frontmatter fallback. For `prompt`, a TOML prompt path takes priority over the bundled plugin default at `prompts/<id>.md`. For `permission`, TOML overrides plugin defaults, and the effective object replaces all agent-level sources.

## TOML Schema

The root configuration uses an `agents` table. `model` and `variant` are validated as an atomic pair only when either field is present. `model` must be non-empty, contain `/`, and have non-empty text on both sides; `variant` must be non-empty and has no enum restriction. `prompt` is optional, must be a `.md` path, is resolved relative to the TOML directory, and supports `~/`; inline prompt content is not supported. Permission fields use the native OpenCode object shape under `[agents.<id>.permission]`. `task` may be a scalar (`task = "deny"`) or a table (`[agents.<id>.permission.task]`), with table keys merged individually. Task grants that would route back to either entry point are overridden, and obsolete `consult_jester` permission entries are dropped from Dokana agent permissions. Other permission keys and values are passed through without enum validation by the plugin. Unknown agent IDs and unknown top-level keys retain the existing ignored-with-warning behavior.

`interrupt_session` is a Dokana custom permission key. Its default is `allow` for `jester` and `alfred` and `deny` for every other active agent; except for Jester, TOML may override it with `allow`, `ask`, or `deny`. The tool requires `task_id`, permits only a target whose `parentID` chain reaches the current session, and rejects the current session itself. It validates the chain with v1 `client.session.get({ path: { id } })`, then calls `client.session.abort({ path: { id: task_id } })`; it does not enumerate sessions or use the v2 interrupt API. Abort applies to the target BackgroundJob and recursive cancellation semantics, is asynchronous, and a successful response only means cancellation was requested, not that stopping was confirmed. The independent TUI Esc path is not changed. The v1 client uses the plugin server URL and directory. When `OPENCODE_SERVER_PASSWORD` is present, it sends HTTP Basic authentication with `OPENCODE_SERVER_USERNAME` or the default username `opencode`.

## Error Handling

File-level errors, including a missing TOML file, TOML syntax error, or missing `agents` table, prevent TOML overrides from applying for that startup while plugin default permissions and bundled default prompts still load. Unknown agent entries are ignored. Invalid `model` or `variant` causes those two fields to atomically fall back to `.md` defaults; permission-only TOML does not produce model/variant warnings. Permission values are never enum-validated by the plugin. An invalid or unreadable `prompt` falls back to the bundled default prompt. A missing bundled default prompt does not crash startup. Detailed events are recorded through `appLog` and summarized in a toast. Startup reports an override inventory with `default`, `toml-override`, or `not-applied` sources and issue summaries.

## Acceptance Highlights

Regression coverage verifies that both entry agents are selectable, model and variant settings still load from TOML, native task permissions allow the forward route but deny reverse grants even after wildcard overrides, and the old chat and task guards are not registered. It also covers the default permission matrix, task merge order, permission passthrough, and preservation of unrelated configuration.

## Constraints

Source uses strict TypeScript, has no `any`, no silent catches, and no unused exports. Runtime dependencies are `toml`, `@opencode-ai/sdk`, and `zod`; `@opencode-ai/plugin` remains a development dependency for plugin types. Source code is English; user-visible wording may be Chinese. The target OpenCode version is `1.18.18`.
