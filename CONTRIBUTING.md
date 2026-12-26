# Contributing

StackMixer helps a developer answer which local service revisions can run together. Small, reproducible examples are particularly valuable. Start by trying the built-in checkout demonstration and opening a failing cell.

## Development

Use Node.js 24+, npm and Git.

```sh
npm ci
npm run build
npm run demo
```

`npm run dev` launches Vite on `127.0.0.1:5173` with a real sample workspace behind it. Restart after changing server modules. The production Studio uses the same HTTP API. Use a temporary directory for any extra repositories or databases.

## Test your change

```sh
npm run build
npm run typecheck
npm run test:unit
npx playwright install chromium
npm run test:e2e
npm run test:pack
npm run format:check
```

- Set `CHROME_PATH` to a local Chrome executable to reuse an existing browser. Set `ALL_BROWSERS=1` after installing Firefox and WebKit for the full UI suite.
- The tests use loopback ports and temporary Git repositories. The demo includes deliberate application failures. The test suite should still be green.
- `npm run build:node` regenerates `schema.json`. Commit the result with any changes to the manifest schema.
- For an interaction, add a Playwright check with a concrete observable result. For a routing change, use a real HTTP server. Include an unchanged control when showing a branch conflict.
- `npm run format` formats sources. `node scripts/notices.mjs` refreshes third-party notices after dependency changes.
- `npm run showcase` captures the UI under `.tmp/screens`. `node scripts/record.mjs` regenerates the README demo with a local Chromium and ffmpeg.
- `npm run bundle` builds and verifies the installable CLI and SDK under `release/`. No package publishing credentials are required.

## Ideas for a first contribution

1. Add a small integration recipe using an existing app framework. Show how it chooses a port and makes a relative request to a second service.
2. Add a test for preserving an upstream protocol behavior through the gateway. Include the expected trace.
3. Improve the Chinese or English interface. Check narrow screens and keyboard interaction.

Read the [architecture map](docs/architecture.md) for the source layout. Keep examples runnable on a laptop without an account. Describe your environment and the commands you ran in your pull request. Please leave credentials, private source, workstation paths and real user data out of fixtures, logs and screenshots.

For security reports, follow [SECURITY.md](SECURITY.md).
