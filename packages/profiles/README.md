# Dokana Profiles

Eight native OpenCode agents for conversation, engineering coordination and specialist work. Profiles registers agent defaults and the Ponytail skill. Core supplies the family tools. OpenCode owns delegation, approval, session history and completion reports.

## Role responsibilities

| Role | Responsibility |
|---|---|
| Jester | Discuss, clarify, challenge assumptions and answer the user. Resolve or aggregate questions from Alfred using established context; ask the user when their information, judgment or authorization is needed. |
| Alfred | Own technical decisions, specialist selection, execution dependencies, evidence review and engineering delivery. |
| Explorer | Investigate code and the environment, including read-only shell inspection, and return facts with their sources and limits. |
| Low Worker | Perform straightforward implementation, prescribed checks and simple local diagnosis. Escalate when the work needs substantial reasoning. |

Calling Alfred does not make Jester the engineering coordinator. Jester carries the user's intent and relevant corrections; Alfred organizes the work. Explorer and Workers can share shell access while serving different purposes. Role prompts describe work and evidence without requiring agents to manage engine lifecycle states.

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

## Native overrides

Profiles registers through `ctx.agent.transform`. OpenCode applies global then project configuration after plugin defaults. Later scalar values replace earlier ones; permission lists append and the last matching rule wins. Users can deliberately widen or narrow these defaults, change `system`, or remove a role with `disabled`. There is no independent topology enforcer. Example: select Explorer's model while retaining its default tool permissions (project `opencode.jsonc`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "agents": {
    "explorer": {
      "model": "deepseek/deepseek-flash#low"
    }
  }
}
```

`#variant` selects the provider's configured thinking variant. The named providers, models and variants must be available in your OpenCode installation. Agent preferences do not forcibly change the model stored in an existing session.

Explorer already allows `shell` in the plugin defaults. A global or project override such as `{"action":"shell","resource":"*","effect":"deny"}` still disables it. Remove that rule at its configuration source to restore the default; updating the plugin or its prompts does not remove user overrides. Overrides of `system` also replace the role prompt.

## Default permission matrix

Every role can use `list_agents` and `send_message`. Only Jester and Alfred can use `stop_agent`. Core enforces the target relationship at execution. Native `subagent` handles both new work and reuse. Everyone starts with a blanket deny and the exceptions below; unspecified tools, including `execute`, automation, native recursive interrupt and third-party tools, are not granted.

| Agent | Mode | Model and variant | Delegation | Other allowed actions | External directory | Skills |
|---|---|---|---|---|---|---|
| Jester | primary | `gemini/gemini-4-neon#high` | Alfred only | question | deny | none |
| Alfred | all | `openai/gpt-6.2-astra#medium` | six specialists; Deep requires ask | engineering, question | ask | opencode |
| Oracle | subagent | `openai/gpt-6.2-astra#max` | deny | inspection | ask | opencode |
| Explorer | subagent | `deepseek/deepseek-flash#low` | deny | research, shell | allow | opencode |
| Low Worker | subagent | `openai/gpt-6.2-sol#medium` | deny | engineering | allow | opencode, ponytail |
| Medium Worker | subagent | `openai/gpt-6.2-sol#high` | deny | engineering | allow | opencode, ponytail |
| Deep Worker | subagent | `kimi-for-coding/k3.1#max` | deny | engineering | allow | opencode, ponytail |
| Frontend Worker | subagent | `kimi-for-coding/k3.1#max` | deny | engineering | allow | opencode, ponytail |

- **Inspection**: `read`, `glob`, `grep`, and `list`/`lsp` where provided. Reading `*.env` or `*.env.*` asks, except `*.env.example`. **Research** adds `webfetch` and `websearch`. **Engineering** adds `shell`, `edit` and `todowrite`. An allowed action does not install a tool.
- **Engineering edit limits**: Alfred can edit only `openspec/*`; Workers can edit elsewhere but must report OpenSpec issues to Alfred rather than modify those files. Prompts forbid using shell or other tools to bypass these limits; shell permissions are unchanged.
- `edit` covers `write`, `patch` and the native worktree removal tool. Disabling Code Mode exposes otherwise eligible tools directly; it does not split shared permission keys. Explorer's unrestricted shell preserves V1 behavior: read-only use is a prompt instruction, not an OS sandbox. An approved shell runs with the user's OS privileges.
- Workers raise questions to Alfred via Core. Only Alfred and Jester have the user-facing `question` tool. Alfred's permissions are identical in direct and delegated sessions; the prompt distinguishes the intended recipient.
- The archived `customize-opencode` intent maps to the native `opencode` skill. Ponytail uses native skill registration and `skill` approval. The skill itself is available in the host registry; other host roles with skill access may also load it.
- Completion notices may wake ancestors. A final response supplies the report; `send_message` is for actionable progress, corrections or blockers. Prompts cannot suppress native wakeups.

## M2 verification

`bun run typecheck`, `bun run test` and `bun run test:integration` from the workspace root. The Profiles suite uses two private OpenCode 2.5.1 servers: one checks production defaults without Core; the second loads both plugins and overrides only fixture settings using native configuration. Its local deterministic model requests the actual tools.

Verified: eight native roles and variants, prompt contents, default entry, project-over-global overrides, Jester and direct Alfred entry, six native specialist launches, denied delegation, Deep Worker pending approval with **no child created**, rejection and one-time approval through the native reply API, family message receipts, native completion, Code Mode denial, skill allow/deny, and the edit-permitted worktree tool appearing in the catalog. The test does not execute worktree removal. Core's existing unit and runtime suites remain independent.

Independent review identified the depth prerequisite, user-facing Worker questions, Explorer shell access, shared `edit` scope and native override precedence. Installation documents the prerequisite; worker questions now go to Alfred; runtime tests and the matrix cover the remaining boundaries. Real commercial model output, actual reasoning effort, TUI approval clicks and OS isolation were not verified.

### M2 baseline size and dependencies

These are the original M2 measurements, retained as a historical baseline. Later role description and prompt revisions are not included in the counts below.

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
