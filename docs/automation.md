# CLI, CI and SDK

All entry points use the same workspace engine. Use Node.js 24 or later. Some Node builds print an experimental warning for `node:sqlite` on stderr. Machine-readable JSON is written to stdout with `--json -`.

## CLI

Install the GitHub tarball locally or use `node dist/cli.js` after building from source.

```sh
npm install --save-dev https://github.com/shenwen2000/stackmixer/releases/download/v0.1.0/stackmixer-0.1.0.tgz
npx stackmixer --help
```

| Command                                                                            | Result                                                                                      |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `demo`                                                                             | Start Orbit Supply and populate the matrix using real requests                              |
| `quick web:5173 api@main:3100 api@next:3101`                                       | Route to existing loopback servers in memory                                                |
| `init web:5173 api@main:3100 api@next:3101`                                        | Write a new manifest without overwriting an existing one                                    |
| `scan web=../web api=../orders`                                                    | Read Git worktrees and print a proposed manifest. Add `--save` to create a file             |
| `doctor`                                                                           | Validate a manifest, list planned commands and probe external origins                       |
| `up`                                                                               | Start the local studio and preview gateways with a persistent database                      |
| `attach api new ../orders-new`                                                     | Add an existing worktree to a managed service                                               |
| `checkout api next feature/discount`                                               | Create a detached worktree and register the selected commit                                 |
| `check`                                                                            | Run each configured scenario against each configured mix                                    |
| `matrix --scenario checkout --axis catalog=main,money --axis checkout=main,coupon` | Test combinations using the first mix as baseline and report the minimal observed conflicts |

### Options

- `-c` or `--config` changes the default `stackmixer.json` path. Paths in a manifest resolve relative to the file.
- `-p` or `--port` controls the studio port, independent of preview ports. Default is OS-assigned.
- `--no-git` skips directory metadata collection when running the workspace.
- `--ephemeral` prevents `up` persisting a session. Tests always ignore Studio overlays.
- `--mix` and `--scenario` select a mix and a scenario. Use a scenario explicitly for `matrix` if more than one is defined.
- `--example` selects the built-in workspace for `check`, `matrix` or `doctor`.
- `--json <path>`, `--html <path>` and `--junit <path>` can be combined on `check` and `matrix`. Choose distinct output paths. Existing reports at those paths are replaced.

Exit code `0` indicates success, `1` a failed or unverified check, and `2` a command, workspace or startup error. An unhealthy optional service does not by itself fail an unrelated scenario.

### Existing processes

Each `quick` or `init` argument is `service[@variant]:port[:/prefix]`. The first service gets `/`, others default to `/<service>`. Multiple variants share a prefix. The first variant of each service becomes the baseline, and the last the candidate. Pass `orders@next:3001:/api/orders` to set the prefix explicitly. Use the workspace file for prefix stripping.

### Multiple worktrees

`scan` uses the supplied directory as the baseline for that repository and includes its Git worktrees. It looks for the corresponding subdirectory of every checkout, so `web=../repo/apps/ui` works for a monorepo. The second detected variant becomes the candidate. Edit the generated manifest before launch. Check ports, path prefixes, build steps and environment settings. A generated smoke request to `/` may be insufficient to exercise API variants.

`attach` and `checkout` reuse the first managed variant's command, environment and health settings with a new working directory. A fixed port is removed. Neither command installs dependencies. `checkout` resolves a local ref and puts the detached checkout under `.stackmixer/trees/<service>/<variant>`. No remote fetch, branch switch or merge occurs. Inspect and preserve any changes in those directories. Stop services and use normal Git worktree management when you no longer need them.

## CI

Run the same manifest locally and on a clean CI runner. Use trusted source, install dependencies for each worktree first and supply isolated test data. Never run unreviewed workspace commands on a machine holding production credentials.

```yaml
permissions:
  contents: read
steps:
  - uses: actions/checkout@v7
    with:
      persist-credentials: false
  - uses: actions/setup-node@v7
    with:
      node-version: 24
  - run: npm ci
  - run: npx --no-install stackmixer matrix --scenario checkout --axis catalog=main,money --axis checkout=main,coupon --junit results.xml --html report.html
```

This job fragment assumes the release package is in devDependencies and the referenced services are available in the checkout. Use `--example` to exercise the bundled demo. The `coupon` variant deliberately fails. Replacing it with `compat` should turn that matrix green.

The HTML report has no scripts or remote assets. It includes route IDs, observed commits, status codes and assertion outputs. JSON also includes response excerpts. Review both before uploading to CI artifacts.

## SDK

The tarball exports ESM and TypeScript declarations. TypeScript consumers should provide Node's type definitions. This snippet uses a real workspace in the current directory.

```ts
import { openWorkspace, readConfig, htmlReport } from 'stackmixer'
import { writeFile } from 'node:fs/promises'

const workspace = await openWorkspace(readConfig('./stackmixer.json'), {
  root: process.cwd()
})
try {
  const preview = workspace.mix('baseline')
  console.log(preview.url)
  const run = await workspace.run(preview.id, 'checkout')
  if (!run.passed) process.exitCode = 1
  await writeFile('report.html', htmlReport([run]))
} finally {
  await workspace.close()
}
```

`openWorkspace(config, options)` starts the configured gateways and processes. SDK sessions are in-memory unless `database` is set. `serveStudio(workspace)` is optional. Close the studio first, then the workspace. For an external test runner, use `workspace.mix(id).url` as the base URL.

```ts
const before = workspace.mix('candidate')
const after = workspace.update(
  {
    id: before.id,
    name: before.name,
    routes: { ...before.routes, api: 'next' },
    faults: before.faults
  },
  before.revision
)

console.log(after.url === before.url) // true
workspace.restore(after.id, after.revision, before.revision)
```

Mutations require the revision that the caller observed. Stale edits fail. A restore appends a new revision. `workspace.subscribe(listener)` returns an unsubscribe function. Events include `state`, `trace`, `run`, `sweep`, `log` and `clear`. See [public exports](../src/index.ts) and [executable examples](../tests/workspace.test.mjs).
