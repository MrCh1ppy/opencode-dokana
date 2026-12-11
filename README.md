# Dokana for OpenCode V2

[Dokana Core](packages/core/README.md) adds three collaboration tools to OpenCode 2.5.1: `list_agents`, `send_message` and `stop_agent`. Use the built-in `subagent` tool to create or resume a child. OpenCode owns the sessions, messages, execution and completion reports.

The independently loadable package is `packages/core`, not the workspace root. This branch does not include a V2 profiles plugin. The previous V1 implementation is preserved in `legacy/v1` outside the workspace package set.

## Development

From the workspace root:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run test:integration
```

The integration test needs `opencode` 2.5.1 on `PATH`, Python 3 and `requests`. It runs a loopback model fixture and the real OpenCode server under a temporary HOME, creates its own sessions, and discards its configuration and data on exit. No model credentials are required.

## M1 verification record

- OpenCode 2.5.1, Bun 1.3.6: typecheck and all four unit tests passed. The integration suite passed against the package directory and against the extracted `npm pack` artifact. Only `LICENSE`, `README.md`, `package.json` and the TypeScript entry point ship.
- An independent review found that cancelled tool invocations could continue after awaiting a permission or a scan, and that checking arbitrary target IDs distinguished nonexistent sessions from unrelated sessions. Core now observes cancellation before cross-session writes and checks membership using the caller's own family. Regression tests cover both cases. The non-atomic scan/interrupt window is accepted and documented.
- Scope of evidence: real host APIs, tool invocations and permissions with a deterministic model. Commercial-model behavior, interactive `ask` approval and crash recovery were not tested.
