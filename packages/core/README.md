# Dokana Core

Direct-family collaboration tools for OpenCode **2.5.1**. Core registers tools for the host's existing agents. It does not register agents, replace `subagent`, or change any agent's permission rules.

## Load and use

Add the absolute path to **this package directory** to the project's `opencode.json`:

```json
{
  "plugins": ["/absolute/path/to/opencode-dokana/packages/core"]
}
```

The local package loads without a build step or runtime npm dependencies. For an existing config, append the entry to `plugins`. Start a Build session and ask: “Use `subagent` to start a `general` child. List your direct agents and summarize the child's completion report when it arrives.” A role whose host permissions hide the tools will not see them. In particular, the stock Explore role has a restricted tool allowlist; Core does not widen it.

## Tool contract

| Tool | Input | Result |
| --- | --- | --- |
| `list_agents` | `{}` | Direct relatives with `sessionID`, optional `agent` and `title`, `relation`, `status` and `operations`. For a root with no children: `[]`. |
| `stop_agent` | `{target}` | Either an `interrupt` receipt with the host's `interrupted` flag, a `stop-request` admission receipt, or `accepted:false` with a reason if the branch could not be checked. |

`target` is the native session ID of a direct child. `list_agents` lists no operations for a parent and only `stop_agent` for a child.

Core retains the `send_message` implementation but does not register it. A permission grant cannot enable it. Use native `subagent` for delegation and session reuse. OpenCode automatically reports the child's final response to its parent.

## Permissions

| Relative | Discover | Stop |
| --- | --- | --- |
| Direct parent | Yes | No |
| Direct child | Yes | Yes |
| Other | No | No |

This table describes candidate operations, not pre-approval. Host permissions still apply. Core calls `permission.assert` under the tool's own name and the **calling agent's** identity. The resource for `list_agents` is the caller's session ID; for `stop_agent` it is the target's session ID. `list_agents` does not ask for permission to perform the operations it lists. Denial or rejection of an operation prevents its cross-session write. Cooperative stop messages are authorized as `stop_agent`.

## Stop semantics

Only a direct child can be stopped. Core walks that child's native child lists, including all pages and descendants of idle sessions. Status uses the same execution timestamps as OpenCode 2.5.1: running means `time.busy` exists and is newer than `time.idle` (or there is no idle timestamp). A never-started session is idle.

- No running descendant: call `interrupt({resume:false})` **only on the target**. `interrupted:false` is an idle/no-op result.
- Running descendant: steer the target to stop spawning, stop its direct children itself, confirm their work has stopped, and end its run. This can wake an idle target.
- Incomplete descendant query: do not interrupt. Report the uncertainty.

The scan and interrupt are separate host operations. A child can start, move between list pages, or wake during the scan. There is no lock, recursive kill, or guarantee that the branch has stopped. Execution state concerns agent sessions, not external processes. A stop does not delete history, prevent future messages, or undo an already admitted operation. If host permissions prevent the target from stopping its own children, the request cannot guarantee cooperation.

## Verification

See the [workspace instructions](../../README.md) to run the tests. The runtime fixture uses Build and its native General child, records real tool and inbox events, compares session status with the host's active-session API, and exercises a target-specific permission denial. Separate fault-injection tests cover pagination, abort and failed enumeration. A fresh three-level tree receives only one bottom-level prompt: in 2.5.1 the bottom completion wakes the middle, whose completion in turn wakes the root.
