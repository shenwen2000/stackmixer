# Roadmap

These are proposals for discussion. The current behavior is documented in the [workspace reference](workspace.md).

## Make the first real project easier to connect

- Let developers map an existing Compose project to services without managing container lifetimes by default.
- Provide tested recipes for frontend dev servers with origin-sensitive hot reload and for non-Node APIs.
- Highlight traffic that bypasses the gateway when the developer can provide a browser trace.

## Improve evidence for branch interactions

- Give each cell optional, explicit setup and teardown steps. Show cleanup failures next to the original result.
- Add controlled repeated trials and reversed execution order to distinguish data contamination from a stable interaction.
- Compare a run's runtime-reported build identity with the Git checkout metadata.

## Make results easier to reproduce

- Map shared logical route names to local variants during recipe import, with a review screen before any request runs.
- Export a minimized manifest with command and environment values excluded by default.
- Add an adapter for browser tests that keeps a page open across a route switch.

An integration proposal is strongest with two passing controls and one small failing combination. See [Contributing](../CONTRIBUTING.md).
