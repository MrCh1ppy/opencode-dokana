# Dokana Profiles

Profiles registers seven agents (Jester, Alfred, Oracle and four Workers) and the Ponytail skill. Alfred can also delegate directly to OpenCode's built-in `explore` subagent. Core supplies the family tools. OpenCode owns delegation, approval, session history and completion reports.

## Role responsibilities

| Role | Responsibility |
|---|---|
| Jester | Discuss, clarify, challenge assumptions and answer the user. Resolve or aggregate questions from Alfred using established context; ask the user when their information, judgment or authorization is needed. |
| Alfred | Own technical decisions, specialist selection, execution dependencies, evidence review and engineering delivery. |
| Built-in Explore (`explore`) | Alfred can delegate code and environment searches to this OpenCode agent. |
| Low Worker | Perform straightforward implementation, prescribed checks and simple local diagnosis. Escalate when the work needs substantial reasoning. |

Calling Alfred does not make Jester the engineering coordinator. Jester carries the user's intent and relevant corrections; Alfred organizes the work. Built-in `explore` and Workers can share shell access while serving different purposes. Role prompts describe work and evidence without requiring agents to manage engine lifecycle states.

## Install and select an entry

For a checkout of this branch, run `bun install --frozen-lockfile` at its root. In the consuming project's `opencode.jsonc`, use the two package **directories**:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/packages/core", "/absolute/path/to/packages/profiles"],
  "experimental": { "subagent_depth": 2 }
}
```

The peer dependency describes compatibility; it does not activate Core. Profiles alone registers the roles but does not supply the three collaboration tools. OpenCode 2.5.1 defaults to depth 1: direct Alfred works at that depth, but Jester's Alfred needs depth 2 to delegate. Depth is a host setting affecting other agents too. Select Jester for conversation or Alfred for engineering. Installing the plugin leaves the default entry unchanged.

## Built-in Explore and optional global overrides

Profiles registers its seven agents through `ctx.agent.transform`. Users can deliberately widen or narrow these defaults, change `system`, or remove a role with `disabled`. There is no independent topology enforcer.

Profiles grants Alfred `subagent` access to `explore` without registering or modifying it. OpenCode supplies its prompt and permissions. With no model override, it inherits the parent session's model. OpenCode 2.5.1 allows `read` (with sensitive environment-file checks), `glob`, `grep`, `webfetch`, `websearch`, `shell` and `external_directory`. It does not grant `edit`, `subagent`, skills or Core family tools. The built-in search role is not a read-only sandbox: shell commands can modify files.

To select a model, disable shell and enable Core's relationship lookup and messaging across projects, merge this optional example into `~/.config/opencode/opencode.jsonc`. The two family tools require Core; this does not grant `stop_agent`.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "agents": {
    "explore": {
      "model": "deepseek/deepseek-flash#low",
      "permissions": [
        { "action": "shell", "resource": "*", "effect": "deny" },
        { "action": "list_agents", "resource": "*", "effect": "allow" },
        { "action": "send_message", "resource": "*", "effect": "allow" }
      ]
    }
  }
}
```

OpenCode applies global then project configuration after plugin defaults. Later scalar values replace earlier ones; permission lists append and the last matching rule wins. `#variant` selects the provider's configured thinking variant. The named providers, models and variants must be available in your OpenCode installation. Agent preferences do not forcibly change the model stored in an existing session.

To select only the model and keep the built-in permissions, omit the `permissions` array. Remove any existing `shell` denial at its configuration source to restore the default; updating the plugin or its prompts does not remove user overrides. Overrides of `system` also replace the role prompt.

## Default permission matrix

This matrix covers only the seven Profiles agents. All seven can use `list_agents` and `send_message`; only Jester and Alfred can use `stop_agent`. Core enforces the target relationship at execution. Native `subagent` handles both new work and reuse. Profiles starts each agent with a blanket deny and the exceptions below; unspecified tools, including `execute`, automation, native recursive interrupt and third-party tools, are not granted.

| Agent | Mode | Model and variant | Delegation | Other allowed actions | External directory | Skills |
|---|---|---|---|---|---|---|
| Jester | primary | `gemini/gemini-4-neon#high` | Alfred only | question | deny | none |
| Alfred | all | `openai/gpt-6.2-astra#medium` | five Profiles specialists and built-in `explore`; Deep requires ask | engineering, question | ask | opencode |
| Oracle | subagent | `openai/gpt-6.2-astra#max` | deny | inspection | ask | opencode |
| Low Worker | subagent | `openai/gpt-6.2-sol#medium` | deny | engineering | allow | opencode, ponytail |
| Medium Worker | subagent | `openai/gpt-6.2-sol#high` | deny | engineering | allow | opencode, ponytail |
| Deep Worker | subagent | `kimi-for-coding/k3.1#max` | deny | engineering | allow | opencode, ponytail |
| Frontend Worker | subagent | `kimi-for-coding/k3.1#max` | deny | engineering | allow | opencode, ponytail |

- **Inspection**: `read`, `glob`, `grep`, and `list`/`lsp` where provided. Reading `*.env` or `*.env.*` asks, except `*.env.example`. **Research** adds `webfetch` and `websearch`. **Engineering** adds `shell`, `edit` and `todowrite`. An allowed action does not install a tool.
- **Engineering edit limits**: Alfred can edit only `openspec/*`; Workers can edit elsewhere but must report OpenSpec issues to Alfred rather than modify those files. Prompts forbid using shell or other tools to bypass these limits; shell permissions are unchanged.
- `edit` covers `write`, `patch` and the native worktree removal tool. Disabling Code Mode exposes otherwise eligible tools directly; it does not split shared permission keys. An approved shell runs with the user's OS privileges.
- Workers raise questions to Alfred via Core. Only Alfred and Jester have the user-facing `question` tool. Alfred's permissions are identical in direct and delegated sessions; the prompt distinguishes the intended recipient.
- The archived `customize-opencode` intent maps to the native `opencode` skill. Ponytail uses native skill registration and `skill` approval. The skill itself is available in the host registry; other host roles with skill access may also load it.
- Completion notices may wake ancestors. A final response supplies the report; `send_message` is for actionable progress, corrections or blockers. Prompts cannot suppress native wakeups.

## Verification

Run `bun run typecheck`, `bun run test` and `bun run test:integration` from the workspace root. Integration tests use private OpenCode 2.5.1 servers, Python with `requests` and Core's deterministic model fixture. The registry checks cover Profiles defaults without Core. Collaboration checks load both plugins and exercise delegation, approval and tool permissions through native APIs.

The tests check seven Profiles roles and variants, prompt contents, the default entry, project-over-global overrides, native `explore` delegation from direct and nested Alfred sessions, denied delegation, Deep Worker pending approval with **no child created**, rejection and one-time approval through the native reply API, family message receipts, native completion, Code Mode denial, skill allow/deny, and the edit-permitted worktree tool appearing in the catalog. Core's existing unit and runtime suites remain independent.

Treat `explore` as a host agent, not an eighth Profiles prompt, model or family-tool contract. Fixture settings are isolated from your global configuration. These checks do not evaluate commercial model output, reasoning effort, TUI interactions or OS isolation, and do not execute worktree removal.

### M2 baseline size and dependencies

These are the original M2 measurements, retained as a historical baseline. Later role description and prompt revisions, including the migration from Explorer to built-in `explore`, are not included in the counts below.

Profiles: 33 lines of registration and 55 lines of static role definitions; Core: 173 production lines. The new runtime test is 204 lines, in addition to Core's 353 test lines. Both suites passed against the source packages. The Profiles suite also passed against an extracted `npm pack` artifact with the workspace SDK dependency available. Runtime dependency: `@opencode/plugin@2.5.1`; peer: `@mrch1ppy/dokana-core@^0.1.0`; development: `@types/node@26.6.12` and workspace `typescript@7.0.2`. Tests use Bun and Python with `requests`, reusing Core's model fixture.

| Prompt | Lines V1 → V2 | Tokens V1 → V2 |
|---|---:|---:|
| Alfred | 95 → 85 | 1589 → 1404 |
| Jester | 169 → 160 | 1100 → 1017 |
| Oracle | 45 → 45 | 313 → 330 |
| Explorer | 42 → 42 | 473 → 501 |
| Low Worker | 78 → 76 | 509 → 519 |
| Medium Worker | 87 → 85 | 587 → 601 |
| Deep Worker | 93 → 91 | 687 → 694 |
| Frontend Worker | 9 → 11 | 200 → 229 |
| Total | 618 → 595 | 5458 → 5295 |

Counts cover only the eight Markdown files, independently encoded with `o200k_base` (`ai-tokenizer@1.0.7`, measurement only). Provider-specific usage and injected host instructions are not included.
