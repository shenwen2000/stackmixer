# Architecture

A Node process hosts one loopback control server and a gateway for each active mix. The React studio is a static client served by the control server. A service variant runs once, even when many mixes select it.

```mermaid
flowchart LR
  Studio["Browser studio"] <-->|"JSON and events"| Control["Control server"]
  CLI --> Workspace
  SDK --> Workspace
  Control --> Workspace
  Workspace --> Store[("SQLite")]
  Workspace --> Supervisor["Process supervisor"]
  Supervisor --> Children["Managed worktrees"]
  Workspace --> Lab["Scenario and matrix runner"]
  Lab --> A["Preview A"]
  Browser --> A
  Browser --> B["Preview B"]
  A --> Web
  B --> Web
  A --> API1["API main"]
  B --> API2["API candidate"]
  A -.->|trace| Store
  B -.->|trace| Store
```

## Request lifecycle

1. [Gateway](../src/runtime/gateway.ts) resolves the preview's current mix or an in-memory routing pin made by the runner.
2. Longest-prefix matching picks a service, and the mix resolves a variant. The request records the selected target and revision before any injected delay.
3. The gateway streams the request and response. A forced error skips the upstream. WebSocket upgrades keep the selected peer until disconnect.
4. A bounded trace is recorded on response completion. An upgrade records a handshake, with no frame contents. History uses the original revision even after concurrent route changes.

## Workspaces and persistence

[Workspace](../src/runtime/workspace.ts) owns channel lifetimes, revision checks, scenario definitions and cancellation. [Store](../src/runtime/store.ts) records mix history, Studio scenarios, traces, runs and matrices in SQLite. Manifest definitions that are still following the source file refresh on restart. Removed manifest mixes stay inactive. Studio overlays can be reset. Run one writer per state database.

[Supervisor](../src/runtime/supervisor.ts) starts dependency waves, allocates distinct loopback ports, captures bounded logs and probes services. It stops managed processes in reverse wave order. External endpoints remain caller-owned. Startup timeouts and later failed probes leave a visible unhealthy state. A crashed managed command may opt into bounded retries.

[Git discovery](../src/runtime/discover.ts) inspects only explicitly supplied repository directories and their registered worktrees. It suggests commands without executing them. Service metadata reflects the last directory scan, not a content hash of a running process.

## Experiments

[The runner](../src/lab/runner.ts) uses HTTP against a preview, with a temporary key that identifies the exact routing selection. This key is stripped before forwarding. Captures are held in a run-local map and substituted without evaluating arbitrary expressions.

[The matrix planner](../src/lab/matrix.ts) expands bounded axes, holding all other selections fixed. It compares failing route sets against the base, retaining only those without a smaller failing subset. An untested axis in an otherwise passing run blocks a compatibility verdict. This checks whether an upstream responded to a scenario step. It cannot see service-to-service calls behind that upstream or guarantee a particular application code path executed.

[The studio](../studio) uses a snapshot, recent history and a server-sent event feed. State updates are refreshed in batches. Tabs can independently inspect traffic. The OS owns preview ports and a browser may already have cached assets. Use an isolated browser context when testing cookie-sensitive behavior.

## Implementation map

| Change                        | Start here                | Verify with                                           |
| ----------------------------- | ------------------------- | ----------------------------------------------------- |
| Manifest field                | `src/domain/schema.ts`    | `tests/domain.test.mjs` and regenerated `schema.json` |
| Routing or WebSocket behavior | `src/runtime/gateway.ts`  | `tests/gateway.test.mjs`                              |
| Process ownership and state   | `src/runtime`             | `tests/workspace.test.mjs`                            |
| Git scanner                   | `src/runtime/discover.ts` | `tests/git-cli.test.mjs`                              |
| Assertions and combinations   | `src/lab`                 | `tests/regressions.test.mjs`                          |
| Studio                        | `studio/views`            | `tests/studio.spec.ts`                                |
| Distribution                  | `scripts/stage.mjs`       | `npm run test:pack`                                   |
