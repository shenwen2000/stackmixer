# Can a failed build get a green badge?

Two repositories. Five real Git checkouts. One misleading badge.

Build #814 compiles successfully, then its tests fail. The dashboard normally shows **failed**. Two compatible-looking changes make it show **passed**, even though the underlying build is still red.

![The baseline shows a failed badge. The candidate shows a passing badge even though its tests failed.](../../docs/images/badges.png)

| Checks API     | Dashboard     | Displayed badge | Scenario |
| -------------- | ------------- | --------------- | -------- |
| `main`         | `main`        | failed          | Pass     |
| `feat/details` | `main`        | failed          | Pass     |
| `main`         | `feat/badge`  | failed          | Pass     |
| `feat/details` | `feat/badge`  | **passed**      | **Fail** |
| `feat/details` | `fix/overall` | failed          | Pass     |

## Start the lab

Use Git and Node.js 24+. From the [source checkout](../../README.md) on `main`, run the following commands. You can skip the first two if you already built the project.

```sh
npm ci
npm run build
npm run lab
```

The lab creates two local repositories under a new temporary directory, makes three linked worktrees and runs each checkout on its own port. No GitHub account, remote or existing project is needed. The lab does not contact a CI provider. The build data is a local fixture.

1. Open the printed **Studio** URL. Open **Matrix** and inspect the single failing cell. The HTTP status is 200. The assertion on `$.state` caught the error.
2. In **Mix board** choose **Load** on both cards. Candidate displays a passing badge above the words **Overall failed**. Custom projects wait for you to load previews.
3. On the **Candidate** card, change **Dashboard** from `feat/badge` to `fix/overall`. Keep **Checks API** on `feat/details`. The badge now shows **failed**, which is correct. Click **Run check** to verify it.
4. Open **Worktrees** to inspect branch names and commit IDs. Press Enter or Ctrl+C in the terminal to stop the lab. Preserve any work before removing the generated folder. The launcher leaves it in place for inspection.

### Try the same test across languages

Use the optional Python 3.8+ implementation of the Checks API. Supply your Python executable name or absolute path. It uses only the standard library. Dashboard still runs in Node.

```sh
npm run lab -- --python python3
```

On Windows, substitute `python` for `python3` when appropriate. To inspect both implementations see [checks.py](checks.py) and [checks.mjs](checks.mjs).

## Reproduce from the CLI

Generate a separate workspace in a **new directory** without starting any services. The command refuses to reuse an existing directory. From the project root, run the following example.

```sh
npm run lab -- --prepare .stackmixer-badges
git -C .stackmixer-badges/checks worktree list
git -C .stackmixer-badges/dashboard diff main..feat/badge
git -C .stackmixer-badges/dashboard diff feat/badge..fix/overall
node dist/cli.js matrix -c .stackmixer-badges/stackmixer.json --scenario badge --axis dashboard=main,feat-badge --axis checks=main,feat-details --html .stackmixer-badges/report.html
```

The last command deliberately exits **1**. Open `report.html` in the generated folder to inspect the four observations. Replace the dashboard axis and rerun. The next command should exit **0**.

```sh
node dist/cli.js matrix -c .stackmixer-badges/stackmixer.json --scenario badge --axis dashboard=main,fix-overall --axis checks=main,feat-details
```

The API branch returns individual checks alongside the overall state. The dashboard branch reads only the first check if it exists. An older API returns no list, so this branch looks correct against main. The fix checks the overall state and every individual result.

## Adapt this example

[setup.mjs](setup.mjs) creates the commits and asks the SDK to discover their worktrees. Compare the following read-only scan with the generated manifest.

```sh
node dist/cli.js scan dashboard=.stackmixer-badges/dashboard checks=.stackmixer-badges/checks
```

The scanner can suggest startup commands. It cannot know what your badge means. The example replaces the default smoke check with two requests. `GET /checks/latest` captures the entire response as `build`. `POST /badge` sends that object as `{{build}}` and asserts on the result. Both the browser and the scenario make these calls through the same gateway.

For an existing project, choose a small invariant that crosses your own service boundary. Start with one passing control and add each change independently. Point `scan` at your repositories, review the suggested routes and commands, then add a [scenario](../../docs/workspace.md#scenarios) to the manifest. For non-Node servers, specify the command, honor the assigned `PORT` and bind to `HOST`. Use isolated test data.
