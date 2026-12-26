# Workspace reference

A workspace is a trusted `stackmixer.json` file. A **service** owns a path prefix. A **variant** is one running version of that service. A **mix** assigns one variant per service to a preview origin. A **scenario** sends requests to a mix and makes assertions.

[Full working example](../examples/orbit/stackmixer.json) · [Generated JSON Schema](../schema.json) · [CLI](automation.md)

## Start with two APIs

This example expects already-running servers. The frontend at port 5173 should request `/api/health` on its own origin. Both APIs expose `/health`. The gateway strips `/api` before forwarding.

```json
{
  "$schema": "https://raw.githubusercontent.com/shenwen2000/stackmixer/main/schema.json",
  "version": 1,
  "name": "Storefront",
  "services": [
    {
      "id": "web",
      "name": "Web",
      "path": "/",
      "variants": [{ "id": "main", "url": "http://127.0.0.1:5173" }]
    },
    {
      "id": "api",
      "name": "Orders",
      "path": "/api",
      "stripPrefix": true,
      "variants": [
        { "id": "main", "url": "http://127.0.0.1:3100", "health": "/health" },
        { "id": "next", "url": "http://127.0.0.1:3101", "health": "/health" }
      ]
    }
  ],
  "mixes": [
    { "id": "baseline", "name": "Baseline", "routes": { "web": "main", "api": "main" } },
    { "id": "combined", "name": "Candidate", "routes": { "web": "main", "api": "next" } }
  ],
  "scenarios": [
    {
      "id": "ready",
      "name": "API responds",
      "steps": [
        {
          "name": "Health",
          "method": "GET",
          "path": "/api/health",
          "expect": [{ "op": "status", "value": 200 }]
        }
      ]
    }
  ]
}
```

Run `stackmixer up` and open the Studio URL. Use `stackmixer matrix --scenario ready --axis api=main,next` to check these servers without the UI.

## Manage a process

Replace an external variant with a managed definition like this.

```json
{
  "id": "next",
  "label": "feat/shipping",
  "cwd": "../orders-shipping",
  "command": ["node", "server.mjs"],
  "env": { "APP_MODE": "test" },
  "health": "/health",
  "startupMs": 20000,
  "restart": "on-failure"
}
```

- Set exactly one of `url` and `command`. An external URL must be a plain HTTP origin on `127.0.0.1` or `localhost` with an explicit port. External servers are probed and never terminated by StackMixer.
- Managed processes start in `cwd` relative to the manifest, or its directory by default. Arguments are passed separately with no implicit shell. Use an executable directly. On Windows the launcher recognizes `npm` and `npm.cmd` via the installed npm CLI.
- Each process receives its inherited environment plus `env`, then `HOST`, `PORT`, `STACKMIXER_SERVICE` and `STACKMIXER_VARIANT`. Read the assigned port, or insert `{port}` and `{host}` in the argument list. Fixed `port` values are optional. Bind explicitly to loopback.
- Without `health`, any HTTP response to a HEAD request at `/` establishes reachability. With `health`, a GET to the specified upstream path must return 200–399. Probes repeat every five seconds. The default startup wait is 12 seconds. An unhealthy service can recover on the next successful probe.
- `restart` defaults to `never`. With `on-failure` a nonzero exit triggers up to three retries. An explicit start or restart resets the budget. Avoid daemons that detach themselves from their launch process.
- A service may declare `dependsOn` with other service IDs. All variants of the earlier services attempt startup before later waves. A failed dependency remains visible and does not block unrelated debugging. Check readiness in the UI or via the SDK for strict gating.

### Routing

The longest matching prefix wins at a segment boundary. `/api` matches `/api` and `/api/orders`, and skips `/apiary`. Use `/` as an optional fallback. A stripped prefix leaves `/` for an exact match. Trailing slashes on prefixes other than `/` are invalid.

Each mix listens at a different local origin. `port` on a manifest mix reserves a stable preview address. Without it, ports may change on restart. Existing WebSocket connections stay with their original target until reconnected. HTTP requests in flight keep their original route and revision. Clients can inspect the `x-stackmixer-service`, `x-stackmixer-variant`, `x-stackmixer-mix`, `x-stackmixer-revision` and `x-stackmixer-trace` response headers.

A mix can inject faults on individual services. For example, add `"faults": { "api": { "delayMs": 350, "status": 503 } }` to a mix. Delays range from 0 to 15,000 ms. An optional forced status from 400 to 599 short-circuits the request after the delay. Upstream processes are unaffected.

## Scenarios

Each scenario has an ID, display name and 1–32 ordered steps. The first failed step stops the run. The runner pins the combination before it starts. A developer changing a selection in the UI cannot reroute a later step of the same run.

```json
{
  "id": "order",
  "name": "Quote a product",
  "steps": [
    {
      "name": "Find the item",
      "method": "GET",
      "path": "/api/items/1",
      "capture": { "product": "$.items[0]", "sku": "$.items[0].sku" },
      "expect": [
        { "op": "status", "value": 200 },
        { "op": "exists", "path": "$.items[0].sku" }
      ]
    },
    {
      "name": "Create a test quote",
      "method": "POST",
      "path": "/api/quotes/{{sku}}",
      "json": { "item": "{{product}}", "clientKey": "test-{{runId}}" },
      "timeoutMs": 5000,
      "expect": [
        { "op": "status", "value": 201 },
        { "op": "equals", "path": "$.totalCents", "value": 10320 },
        { "op": "contains", "path": "$.reference", "value": "test-" },
        { "op": "underMs", "value": 1500 }
      ]
    }
  ]
}
```

| Field       | Behavior                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `method`    | GET, HEAD, POST, PUT, PATCH or DELETE                                                                                                                                     |
| `path`      | Absolute local path. Captures inserted here are URI component encoded. Redirects are returned directly.                                                                   |
| `json`      | Optional JSON body for POST, PUT, PATCH and DELETE. A whole placeholder preserves objects, arrays, numbers and booleans. Mixed text interpolates scalar values.           |
| `capture`   | Maps names to selectors. Use `$` for the root, `.name` for object keys and `[0]` for array indexes. Missing values fail the step.                                         |
| `{{runId}}` | Reserved unique ID generated once per run. Useful for test namespaces.                                                                                                    |
| `expect`    | 1–32 checks. `status` compares the HTTP code. `equals` uses deep equality. `exists` accepts null. `contains` checks text. `underMs` requires a strictly shorter duration. |
| `timeoutMs` | 50 to 60,000 ms. Defaults to 8,000 per step.                                                                                                                              |

JSON parsing follows the response Content-Type. Each step accepts at most 1 MiB of response data. The runner sends no automatic cookies or login credentials. Browser-level workflows can use the [SDK](automation.md#sdk) and their own client.

### What a matrix proves

An axis must include the base mix's variant. Select 1–4 distinct services with at least two variants each, for up to 24 cells. All other routes and configured faults remain fixed. Cells execute in order and share processes. If a passing scenario never received an upstream response from a varied service, the result is **unverified** and the command exits 1. A forced response from the gateway cannot establish axis coverage.

Minimal failing sets are computed by removing supersets of another failing set. If the baseline fails, first fix it. Incomplete or unverified matrices do not produce a minimal set. A result is a reproducible observation under these inputs, not proof of causation. Repeat using fresh data before drawing a conclusion.

### Local state

`up` persists local edits to `.stackmixer/<manifest-name>.sqlite`. Add `.stackmixer/` to your project's `.gitignore`. Use `--ephemeral` to skip that file. Demo, quick and CI commands use memory.

A local overlay can override a manifest mix until reset. File-backed mixes and scenarios cannot be deleted in Studio. A custom mix is local to the workspace. **Services → Export recipes** downloads mix selections and scenarios without process commands, environment definitions or ports. Review the exported scenarios before sharing. Copy selected entries into your manifest to reproduce them in CI.

Limits include 32 services, 96 variants total, 24 simultaneous mixes and 4 active jobs. History retains the latest 40 routing revisions per mix, 150 runs, 12 matrices and around 2,000 requests. The visible activity feed shows a recent subset. Process output is memory-only.
