<p align="center"><img src="studio/public/mark.svg" width="60" alt=""></p>
<h1 align="center">StackMixer</h1>
<p align="center"><strong>Catch bugs that only happen when branches run together.</strong></p>
<p align="center">Mix Git worktrees across local services, open side-by-side previews and check branch combinations before you merge.</p>
<p align="center">
  <a href="https://github.com/shenwen2000/stackmixer/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/shenwen2000/stackmixer/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-6749dd"></a>
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="docs/workspace.md">Configuration</a> ·
  <a href="docs/automation.md">CLI &amp; SDK</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

**Two PRs pass alone. Together they turn a $103.20 order into $1.03.** Both checkout requests return HTTP 200.

![Two real previews, four combinations and a live switch that restores the correct price](docs/images/checkout.gif)

## Try it in a terminal

Use **Node.js 24+**. No Docker, cloud account, AI subscription or global install required.

```sh
npx --yes https://github.com/shenwen2000/stackmixer/releases/download/v0.1.0/stackmixer-0.1.0.tgz demo
```

Open the **Studio** URL printed in your terminal. On Windows, use `npx.cmd` if PowerShell blocks `npx.ps1`. Stop with Ctrl+C.

1. Open **Matrix**. Three combinations pass. Only `feat/money` plus `feat/coupon` fails.
2. Click the red cell. The catalog adds a **dollar** amount. The new checkout code reads it as **cents**. The expected total is `10320` cents. The actual total is `103`.
3. Return to **Mix board** and click **Try fix/units**. Only Checkout changes. The same check now passes and both previews show **$103.20**.

The demo launches seven Node processes for four services on your computer. The labels select [deliberately different implementations](examples/orbit/service.mjs), including a prewritten fix. The [two-repository integration test](tests/git-cli.test.mjs) exercises actual Git worktrees.

<details>
<summary>Run from source or install the CLI once</summary>

```sh
git clone https://github.com/shenwen2000/stackmixer.git
cd stackmixer
npm ci
npm run build
npm run demo
```

Replace `stackmixer` below with `node dist/cli.js` when running from a checkout. For a global command, install the release tarball directly from GitHub.

```sh
npm install -g https://github.com/shenwen2000/stackmixer/releases/download/v0.1.0/stackmixer-0.1.0.tgz
```

Releases are distributed on GitHub. This project has not published the unscoped name on the npm registry.

</details>

## Try two real Git repositories

How can a failed build get a green badge? One API branch adds individual checks. A dashboard branch reads only the first result. Each works against main.

After building from the `main` source checkout, run **`npm run lab`**. The [build badge lab](recipes/badges/README.md) creates two local repositories and three linked worktrees with real commits. Open **Matrix** to inspect the failure, then switch the Dashboard to `fix/overall`. Run `npm run lab -- --python python3` to serve the API with Python alongside the Node dashboard.

## Use your own app

### Three local servers, one command

Your UI runs on port 5173. Two API versions run on 3100 and 3101. The UI calls `/api` on its own origin.

```sh
stackmixer quick web:5173 api@main:3100 api@next:3101
```

StackMixer starts **two preview URLs**. Both use the same frontend. One sends `/api/*` to port 3100, the other to 3101. Change a selection while both previews stay live. **Traffic** records which service, variant and routing revision handled each request. Exiting leaves all three external servers running.

### Two agents, two repositories

When an agent changes the frontend in one worktree and another changes the API in a second repository, generate a draft manifest from the local checkouts.

```sh
stackmixer scan web=../storefront api=../orders --save
```

Review the generated `stackmixer.json`, install each worktree's dependencies and confirm the commands accept the assigned `PORT`. The scanner recognizes npm `dev` and `start` scripts and common Node server entry points. It only reads local metadata. Supply a [custom command](docs/workspace.md#manage-a-process) for other stacks.

```sh
stackmixer doctor
stackmixer up
```

Add another variant with `stackmixer attach api agent-b ../orders-agent-b` or `stackmixer checkout api candidate feature/discount`. Restart after manifest changes. Your source branches stay separate.

## Check the business outcome

Create a [scenario](docs/workspace.md#scenarios) with chained requests, capture fields and assert on the result. Then choose which dimensions to vary.

```sh
stackmixer matrix --example --scenario checkout --axis catalog=main,money --axis checkout=main,coupon --html report.html
```

This example **intentionally exits 1**. Swap `coupon` for `compat` to verify the fix. The report opens offline. For CI, add `--junit results.xml` or `--json runs.json`.

![A two-by-two matrix showing three correct quotes and one undercharge](docs/images/matrix.png)

- **Matrix** tests up to 24 combinations over one to four services. It flags axes a passing scenario never reached. The minimal failing sets point to the next interaction to investigate.
- **Mix board and Previews** switch live routes, duplicate a combination, restore a routing revision or open a selection from a failed cell.
- **Services and Worktrees** start, stop or restart configured processes and show the last observed Git commit and working tree state.
- **Traffic and Logs** stream HTTP requests, WebSocket upgrades and process output. Delay a service or force an HTTP error in just one mix.
- **Scenarios and Run history** let you author checks, inspect response excerpts and download results. Use the [TypeScript SDK](docs/automation.md#sdk) in a custom test runner.

## Where the boundary is

StackMixer is a local development tool for trusted projects. **Only requests that go through the preview origin are routed.** A hard-coded API host, an internal service call or a browser cache hit can bypass the gateway.

- Previews use different ports on loopback. Databases, files, queues and cookies may be shared. Use disposable data for writes.
- Each run pins its routing selection. Git metadata is a snapshot of a directory and cannot confirm which source a process loaded.
- Commands run with your user permissions. Review manifests and branches before launching them. Read the [data and trust guide](SECURITY.md) before sharing diagnostics.

## Project

[Architecture](docs/architecture.md) · [Configuration](docs/workspace.md) · [CLI, CI and SDK](docs/automation.md) · [Roadmap](docs/roadmap.md) · [Chinese guide](README.zh-CN.md)

Contributions are welcome. A great first contribution is a small, reproducible [integration recipe](CONTRIBUTING.md) for your stack.

[MIT](LICENSE) · [Third-party licenses](THIRD_PARTY.md)
