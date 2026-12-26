import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { openWorkspace, readConfig } from '../dist/index.js'
import { axes } from '../recipes/badges/setup.mjs'
import { exec, git, root, temp } from './fixtures.mjs'

const start = join(root, 'recipes', 'badges', 'start.mjs')
const python = process.env.STACKMIXER_TEST_PYTHON

async function exercise(t, runtime) {
  const cwd = await temp(t)
  const workspace = join(cwd, 'build badges')
  const args = [start, '--prepare', workspace]
  if (runtime) args.push('--python', runtime)
  const run = () => exec(process.execPath, args, { cwd, windowsHide: true, timeout: 60000 })
  const result = await run()
  assert.match(result.stdout, /three linked worktrees/)
  const file = join(workspace, 'stackmixer.json')
  const config = readConfig(file)
  await assert.rejects(run(), /EEXIST/)
  assert.deepEqual(readConfig(file), config)
  const candidate = join(workspace, 'dashboard-badge')
  const fixed = join(workspace, 'dashboard-fix')
  assert.equal(await git(candidate, 'branch', '--show-current'), 'feat/badge')
  assert.equal(await git(fixed, 'rev-parse', 'HEAD^'), await git(candidate, 'rev-parse', 'HEAD'))
  assert.match(await readFile(join(fixed, 'badge.mjs'), 'utf8'), /check.state/)
  assert.deepEqual(
    config.services[1].variants[1].command,
    runtime ? [runtime, 'checks.py'] : ['node', 'server.mjs']
  )

  const app = await openWorkspace(config, { root: workspace })
  try {
    const snapshot = app.snapshot()
    assert.equal(snapshot.demo, false)
    assert.deepEqual(
      snapshot.instances.map((instance) => instance.phase),
      Array(5).fill('ready')
    )
    for (const instance of snapshot.instances) {
      assert.equal(instance.git?.branch, instance.label)
      assert.equal(instance.git.dirty, false)
    }
    const before = await app.sweep('baseline', 'badge', axes)
    assert.deepEqual(
      before.runs.map((r) => r.passed),
      [true, true, true, false]
    )
    assert.deepEqual(before.minimalFailures, [['dashboard=feat-badge', 'checks=feat-details']])
    assert.equal(before.runs[3].steps[1].response.state, 'passed')
    assert.equal(before.runs[3].sources.dashboard.commit, await git(candidate, 'rev-parse', 'HEAD'))
    const after = await app.sweep('baseline', 'badge', [
      { service: 'dashboard', variants: ['main', 'fix-overall'] },
      axes[1]
    ])
    assert.equal(after.complete, true)
    assert.ok(after.runs.every((r) => r.passed))
    assert.deepEqual(after.minimalFailures, [])
    assert.equal((await fetch(app.mix('combined').url + '/')).status, 200)
  } finally {
    await app.close()
  }
}

test('worktree lab creates five clean checkouts and reproduces a false green badge', async (t) => exercise(t))

test(
  'Python and Node checks services expose the same contract',
  { skip: python ? false : 'Set STACKMIXER_TEST_PYTHON to a Python 3 executable' },
  async (t) => exercise(t, python)
)

test('Enter stops the lab, both previews and all five managed processes', async (t) => {
  const cwd = await temp(t)
  const lab = exec(process.execPath, [start], {
    cwd,
    windowsHide: true,
    env: { ...process.env, TMPDIR: cwd, TMP: cwd, TEMP: cwd },
    timeout: 60000
  })
  const ready = Promise.withResolvers()
  let output = ''
  lab.child.stdout.on('data', (chunk) => {
    output += chunk.toString()
    if (output.includes('Press Enter')) ready.resolve()
  })
  await Promise.race([ready.promise, lab])
  let addresses
  try {
    const url = output.match(/Studio (http:\/\/127\.0\.0\.1:\d+)/)?.[1]
    assert.ok(url, output)
    const headers = { 'x-stackmixer': 'studio' }
    const state = await (await fetch(url + '/api/state', { headers })).json()
    addresses = [url, ...state.mixes.map((mix) => mix.url), ...state.instances.map((service) => service.url)]
    assert.equal(new Set(addresses).size, 8)
  } finally {
    lab.child.stdin.end('\n')
    await lab
  }
  for (const address of addresses) {
    await assert.rejects(fetch(address, { signal: AbortSignal.timeout(2000) }), /fetch failed/)
  }
})
