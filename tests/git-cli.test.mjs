import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import { inspectGit, openWorkspace, readConfig } from '../dist/index.js'
import { temp, createRepo, exec, cli, git } from './fixtures.mjs'

const script = (value) => `
import { createServer } from 'node:http'
createServer((req,res) => {
  res.writeHead(200, { 'content-type':'application/json' })
  res.end(JSON.stringify({ variant: ${JSON.stringify(value)}, service: process.env.STACKMIXER_SERVICE }))
}).listen(Number(process.env.PORT),'127.0.0.1')
`

async function tool(cwd, ...args) {
  return exec(process.execPath, [cli, ...args], { cwd, timeout: 60000, windowsHide: true })
}

async function branch(repo, dir, name, response) {
  await git(repo, 'worktree', 'add', '-b', name, dir, 'HEAD')
  await writeFile(join(dir, 'server.mjs'), script(response))
  await git(dir, 'add', 'server.mjs')
  await git(dir, 'commit', '-m', 'Change response')
}

test('scan two independent repos, preview both agents’ changes, then swap only one branch', async (t) => {
  const cwd = await temp(t)
  const web = join(cwd, 'my web')
  const api = join(cwd, 'my API')
  const webTree = join(cwd, 'first agent')
  const apiTree = join(cwd, 'second agent')
  await createRepo(web, script('homepage'))
  await createRepo(api, script('v1'))
  await branch(web, webTree, 'ui/cart', 'cart')
  await branch(api, apiTree, 'api/coupons', 'v2')
  const preview = await tool(cwd, 'scan', 'web=my web', 'api=my API')
  const suggested = JSON.parse(preview.stdout)
  assert.deepEqual(suggested.mixes[1].routes, { web: 'ui-cart', api: 'api-coupons' })
  await assert.rejects(access(join(cwd, 'stackmixer.json')))
  await tool(cwd, 'scan', 'web=my web', 'api=my API', '--save')
  await assert.rejects(tool(cwd, 'scan', 'web=my web', '--save'), /EEXIST/)
  const config = readConfig(join(cwd, 'stackmixer.json'))
  const app = await openWorkspace(config, { root: cwd })
  try {
    const json = async (mix, path) => (await fetch(app.mix(mix).url + path)).json()
    assert.equal((await json('baseline', '/')).variant, 'homepage')
    assert.equal((await json('baseline', '/api/x')).variant, 'v1')
    assert.equal((await json('combined', '/')).variant, 'cart')
    assert.equal((await json('combined', '/api/x')).variant, 'v2')
    const current = app.processes.get('api', 'api-coupons')
    assert.equal(current.git.branch, 'api/coupons')
    assert.equal(current.git.commit, await git(apiTree, 'rev-parse', 'HEAD'))
    assert.equal(app.feed().traces[0].commit, current.git.commit)
    app.update({ ...config.mixes[1], routes: { web: 'ui-cart', api: 'main' } }, 1)
    assert.equal((await json('combined', '/')).variant, 'cart')
    assert.equal((await json('combined', '/api/x')).variant, 'v1')
    assert.equal(app.feed().traces[0].revision, 2)
    assert.equal(app.feed().traces[2].revision, 1)
    await writeFile(join(webTree, 'pending.txt'), 'edits')
    await app.processes.refreshGit()
    assert.equal(app.processes.get('web', 'ui-cart').git.dirty, true)
  } finally {
    await app.close()
  }
  assert.equal(await git(api, 'branch', '--show-current'), 'main')
  assert.equal(await git(web, 'status', '--porcelain'), '')
})

test('attach reuses a trusted command and checkout materializes exactly the requested commit', async (t) => {
  const cwd = await temp(t)
  const repo = join(cwd, 'repo')
  await createRepo(repo, script('a'))
  const config = JSON.parse((await tool(cwd, 'scan', 'app=repo')).stdout)
  config.services[0].variants[0].port = 33331
  const file = join(cwd, 'stackmixer.json')
  await writeFile(file, JSON.stringify(config))
  const next = join(cwd, 'new version')
  await branch(repo, next, 'next', 'b')
  await tool(cwd, 'attach', 'app', 'next', 'new version')
  await tool(cwd, 'checkout', 'app', 'copy', 'next')
  const saved = readConfig(file)
  const [initial, attached, copy] = saved.services[0].variants
  assert.equal(initial.port, 33331)
  assert.equal(attached.port, undefined)
  assert.equal(copy.port, undefined)
  assert.deepEqual(copy.command, initial.command)
  const checkout = await inspectGit(join(cwd, copy.cwd))
  assert.equal(checkout.branch, null)
  assert.equal(checkout.commit, await git(next, 'rev-parse', 'HEAD'))
  assert.equal((await inspectGit(repo)).worktrees.length, 3)
  await assert.rejects(tool(cwd, 'checkout', 'app', 'copy', 'main'), /already exists/)
})

test('a scan prints suggestions without executing package scripts', async (t) => {
  const cwd = await temp(t)
  const repo = join(cwd, 'front')
  await createRepo(repo, JSON.stringify({ scripts: { dev: 'vite' } }), 'package.json')
  const out = await tool(cwd, 'scan', 'front=front')
  const entry = JSON.parse(out.stdout).services[0].variants[0]
  assert.deepEqual(entry.command, [
    'npm',
    'run',
    'dev',
    '--',
    '--host',
    '{host}',
    '--port',
    '{port}',
    '--strictPort'
  ])
  const unknown = join(cwd, 'other')
  await createRepo(unknown, 'sample', 'README.md')
  await assert.rejects(tool(cwd, 'scan', 'unknown=other'), /No npm/)
})

test('nested packages map to the corresponding subdirectory in each worktree', async (t) => {
  const cwd = await temp(t)
  const repo = join(cwd, 'project')
  await createRepo(repo, 'monorepo', 'README.md')
  await mkdir(join(repo, 'cart'))
  await writeFile(join(repo, 'cart', 'server.mjs'), script('nested'))
  await git(repo, 'add', 'cart')
  await git(repo, 'commit', '-m', 'Add cart app')
  await git(repo, 'worktree', 'add', '--detach', join(cwd, 'copy'), 'HEAD')
  const scan = JSON.parse((await tool(cwd, 'scan', 'cart=project/cart')).stdout)
  assert.deepEqual(
    scan.services[0].variants.map((v) => v.cwd),
    ['project/cart', 'copy/cart']
  )
})

test('CLI init preserves existing files, returns parse errors and gives usable help', async (t) => {
  const cwd = await temp(t)
  assert.match((await tool(cwd, '--help')).stdout, /stackmixer scan/)
  assert.equal((await tool(cwd, '--version')).stdout.trim(), '0.1.0')
  await tool(cwd, 'init', 'web:5173', 'api@main:3010', 'api@next:3011')
  const file = join(cwd, 'stackmixer.json')
  const config = readConfig(file)
  await assert.rejects(tool(cwd, 'init'), /EEXIST/)
  assert.deepEqual(readConfig(file), config)
  await assert.rejects(tool(cwd, 'does-not-exist'), (e) => e.code === 2)
  assert.match((await tool(cwd, 'doctor', '--example')).stdout, /4 services/)
})

test('CI command returns 0 for a good mix, 1 for a conflict and outputs JSON + JUnit', async (t) => {
  const cwd = await temp(t)
  const good = await tool(cwd, 'check', '--example', '--mix', 'baseline', '--json', '-')
  assert.equal(JSON.parse(good.stdout).runs.length, 3)
  await assert.rejects(
    tool(cwd, 'matrix', '--example', '--axis', 'catalog=main,money'),
    /Choose one --scenario/
  )
  const bad = await tool(
    cwd,
    'matrix',
    '--example',
    '--scenario',
    'checkout',
    '--axis',
    'catalog=main,money',
    '--axis',
    'checkout=main,coupon',
    '--json',
    'report.json',
    '--junit',
    'report.xml',
    '--html',
    'report.html'
  ).then(
    () => assert.fail('Expected the deliberately failing scenario'),
    (e) => e
  )
  assert.equal(bad.code, 1)
  assert.match(bad.stdout, /expected 10320, got 103/)
  assert.match(await readFile(join(cwd, 'report.xml'), 'utf8'), /failures="1"/)
  const report = JSON.parse(await readFile(join(cwd, 'report.json'), 'utf8'))
  assert.deepEqual(report.minimalFailures, [['catalog=money', 'checkout=coupon']])
  assert.match(await readFile(join(cwd, 'report.html'), 'utf8'), /expected 10320, got 103/)
})
