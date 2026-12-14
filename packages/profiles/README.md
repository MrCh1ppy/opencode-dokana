# Dokana Profiles

Profiles registers seven agents (Jester, Alfred, Oracle and four Workers) and the Ponytail skill. Alfred can also delegate directly to OpenCode's built-in `explore` subagent. Core supplies the family tools. OpenCode owns delegation, approval, session history and completion reports.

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

Treat `explore` as a host agent, not an eighth Profiles prompt, model or family-tool contract. Fixture settings are isolated from your global configuration. These checks do not evaluate commercial model output, reasoning effort, TUI interactions or OS isolation, and do not execute worktree removal.
