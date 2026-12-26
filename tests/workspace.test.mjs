import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { openWorkspace, readConfig } from '../dist/index.js'
import { quickConfig } from '../dist/domain/quick.js'
import { probe } from '../dist/runtime/network.js'
import { serveStudio } from '../dist/server/studio.js'
import { temp, server, orbit } from './fixtures.mjs'

async function local(t, options = {}) {
  const { origin, app: target } = await server(t, (req, res) => {
    const send = (data) =>
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data))
    if (req.url === '/bad') return res.writeHead(200, { 'content-type': 'application/json' }).end('oops')
    if (req.url === '/large') return res.end('a'.repeat(1100000))
    if (req.url === '/slow') return
    if (req.url === '/text') return res.end('plain text')
    if (req.url === '/redirect') return res.writeHead(302, { location: '/data' }).end()
    if (req.url.startsWith('/echo')) return send({ path: req.url })
    if (req.url === '/create') {
      let body = ''
      req.on('data', (data) => {
        body += data
      })
      req.on('end', () => send(JSON.parse(body)))
      return
    }
    return send({ sku: 'a/b', value: 0, label: 'item number 1', token: 'private', personal: 'hide me' })
  })
  const config = quickConfig(['web:' + new URL(origin).port])
  config.redact = ['personal']
  const app = await openWorkspace(config, options)
  t.after(() => app.close())
  return { app, target, config, origin }
}

const scenario = (id, steps) => ({ id, name: id, steps })
const step = (path, extra = {}) => ({
  name: 'test ' + path,
  path,
  method: 'GET',
  expect: [{ op: 'status', value: 200 }],
  ...extra
})

test('external servers remain owned by their caller across workspace shutdown', async (t) => {
  const { app, origin } = await local(t)
  const preview = app.mix('baseline').url
  assert.equal((await fetch(preview)).status, 200)
  await assert.rejects(app.processes.run('web', 'main', 'stop'), /outside StackMixer/)
  await app.close()
  await app.close()
  assert.equal((await probe(origin)).ok, true)
  assert.equal((await probe(preview)).ok, false)
})

test('a mix supports compare-and-swap revisions, rollback and deletion', async (t) => {
  const { app } = await local(t)
  const initial = { id: 'trial', name: 'Trial', routes: { web: 'main' } }
  const trial = await app.create(initial)
  await assert.rejects(app.create(initial), /exists/)
  const update = app.update({ ...initial, faults: { web: { status: 502 } } }, 1)
  assert.equal(update.url, trial.url)
  assert.equal((await fetch(trial.url)).status, 502)
  assert.throws(() => app.update(initial, 1), /changed/)
  assert.equal((await fetch(app.mix('baseline').url)).status, 200)
  const restored = app.restore('trial', 2, 1)
  assert.equal(restored.revision, 3)
  assert.equal((await fetch(trial.url)).status, 200)
  assert.equal(app.history('trial').length, 3)
  await assert.rejects(app.remove('baseline', 1), /manifest/)
  await app.remove('trial', 3)
  assert.equal((await probe(trial.url)).ok, false)
})

test('SQLite survives restart and clear removes results without destroying definitions', async (t) => {
  const folder = await temp(t)
  const options = { database: join(folder, 'nested', 'state.sqlite') }
  const { app, config } = await local(t, options)
  await app.create({ id: 'trial', name: 'Trial', routes: { web: 'main' } })
  app.saveRecipe(scenario('custom', [step('/')]))
  await app.run('trial', 'custom')
  app.update({ id: 'trial', name: 'Renamed', routes: { web: 'main' } }, 1)
  await app.close()
  const again = await openWorkspace(config, options)
  try {
    assert.equal(again.mix('trial').name, 'Renamed')
    assert.equal(again.mix('trial').revision, 2)
    assert.equal(again.recipe('custom').id, 'custom')
    assert.equal(again.feed().runs.length, 1)
    assert.ok(again.feed().traces.length)
    again.clear()
    assert.deepEqual(again.feed(), { traces: [], runs: [], logs: [] })
    assert.equal(again.history('trial').length, 2)
    assert.equal(again.recipe('custom').steps.length, 1)
    again.removeRecipe('custom')
    assert.throws(() => again.recipe('custom'), /Unknown/)
  } finally {
    await again.close()
  }
})

test('scenario performs typed captures, query encoding, checks, scrubbing and trace correlation', async (t) => {
  const { app } = await local(t)
  app.saveRecipe(
    scenario('purchase', [
      step('/data', {
        capture: { item: '$.sku', count: '$.value' },
        expect: [
          { op: 'contains', path: '$.label', value: 'number' },
          { op: 'equals', path: '$.value', value: 0 },
          { op: 'exists', path: '$.token' },
          { op: 'exists', path: '$.personal' },
          { op: 'underMs', value: 10000 }
        ]
      }),
      step('/echo/{{item}}?key=hidden', { expect: [{ op: 'exists', path: '$.path' }] }),
      step('/create', {
        method: 'POST',
        json: { count: '{{count}}', sku: 'SKU-{{item}}' },
        expect: [
          { op: 'equals', path: '$.count', value: 0 },
          { op: 'equals', path: '$.sku', value: 'SKU-a/b' }
        ]
      })
    ])
  )
  const result = await app.run('baseline', 'purchase')
  assert.equal(result.passed, true, JSON.stringify(result))
  assert.equal(result.steps[1].response.path, '/echo/a%2Fb?key=hidden')
  assert.equal(result.steps[1].path, '/echo/{{item}}')
  assert.doesNotMatch(JSON.stringify(result), /private|hide me/)
  assert.ok(app.feed().traces.every((event) => event.runId === result.id))
  assert.ok(app.feed().traces.some((event) => event.id === result.steps[2].traceId))
  assert.doesNotMatch(JSON.stringify(app.feed().traces), /hidden/)
})

test('failed checks stop downstream writes and untrusted redirects are not followed', async (t) => {
  const { app } = await local(t)
  app.saveRecipe(scenario('redirect', [step('/redirect'), step('/create', { method: 'POST', json: {} })]))
  const run = await app.run('combined', 'redirect')
  assert.equal(run.passed, false)
  assert.equal(run.steps.length, 1)
  assert.equal(run.steps[0].status, 302)
  assert.equal(app.feed().traces.length, 1)
})

test('malformed, oversized, timed out and missing inputs have different diagnostics', async (t) => {
  const { app } = await local(t)
  for (const [request, message] of [
    [step('/bad'), /invalid JSON/],
    [step('/large'), /1 MiB/],
    [step('/slow', { timeoutMs: 90 }), /timed out/],
    [step('/', { capture: { test: '$.unknown' } }), /Missing/],
    [step('/echo/{{missing}}'), /Missing/]
  ]) {
    app.saveRecipe(scenario('bad', [request]))
    const run = await app.run('baseline', 'bad')
    assert.match(run.steps[0].error, message)
  }
})

test('run cancellation releases a busy mix and leaves diagnostics', async (t) => {
  const { app } = await local(t)
  await app.create({ id: 'trial', name: 'Trial', routes: { web: 'main' } })
  app.saveRecipe(scenario('wait', [step('/slow')]))
  const result = app.run('trial', 'wait')
  assert.equal(app.snapshot().running, 1)
  await assert.rejects(app.remove('trial', 1), /in use/)
  app.cancel()
  assert.equal((await result).steps[0].error, 'Run cancelled')
  await app.remove('trial', 1)
})

test('the Studio rejects cross-origin mutations, unsupported commands and missing client headers', async (t) => {
  const { app } = await local(t)
  const studio = await serveStudio(app)
  t.after(() => studio.close())
  const headers = { 'x-stackmixer': 'studio', 'content-type': 'application/json' }
  const command = (op, add = {}) =>
    fetch(studio.url + '/api/command', {
      method: 'POST',
      headers: { ...headers, ...add },
      body: JSON.stringify(op)
    })
  assert.equal((await fetch(studio.url + '/api/state')).status, 403)
  assert.equal((await command({ action: 'clear' }, { origin: 'https://example.invalid' })).status, 403)
  assert.equal((await command({ action: 'shell' })).status, 400)
  assert.equal(
    (
      await command({
        action: 'create',
        mix: { id: 'x', name: 'test', routes: { web: 'main' }, command: ['ignored'] }
      })
    ).status,
    400
  )
  assert.equal((await command({ action: 'clear' }, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await command({ text: 'x'.repeat(280000) })).status, 413)
  const state = await (await fetch(studio.url + '/api/state', { headers })).json()
  assert.equal(state.instances.length, 1)
  const res = await command({ action: 'create', mix: { id: 'x', name: 'Test', routes: { web: 'main' } } })
  assert.equal(res.status, 200)
  assert.equal((await (await fetch(studio.url + '/api/history/x', { headers })).json())[0].revision, 1)
  const exported = await (await fetch(studio.url + '/api/export', { headers })).json()
  assert.equal(exported.mixes.length, 3)
  assert.doesNotMatch(JSON.stringify(exported), /127.0.0.1|command|cwd/)
})

test('managed sample reproduces a two-service failure and repairs it with a live switch', async (t) => {
  const app = await openWorkspace(readConfig(join(orbit, 'stackmixer.json')), { root: orbit, demo: true })
  t.after(() => app.close())
  assert.equal(app.snapshot().instances.filter((i) => i.phase === 'ready').length, 7)
  const sweep = await app.sweep('baseline', 'checkout', [
    { service: 'catalog', variants: ['main', 'money'] },
    { service: 'checkout', variants: ['main', 'coupon', 'compat'] }
  ])
  assert.equal(sweep.runs.filter((r) => r.passed).length, 5)
  assert.deepEqual(sweep.minimalFailures, [['catalog=money', 'checkout=coupon']])
  assert.equal(sweep.runs[4].steps[2].response.totalCents, 103)
  assert.equal(app.feed().traces.length, 18)
  const mix = app.mix('combined')
  const routes = { ...mix.routes, checkout: 'compat' }
  app.update({ id: mix.id, name: mix.name, routes }, 1)
  const run = await app.run('combined', 'checkout')
  assert.equal(run.passed, true)
  assert.equal(run.steps[2].response.totalCents, 10320)
  assert.equal((await app.run('combined', 'invalid')).passed, true)
  assert.equal((await app.run('combined', 'stock')).passed, true)
  const original = app.processes.get('catalog', 'money').pid
  await app.processes.run('catalog', 'money', 'restart')
  assert.notEqual(app.processes.get('catalog', 'money').pid, original)
  await app.processes.run('catalog', 'money', 'stop')
  assert.equal((await fetch(mix.url + '/api/catalog/orbit-01')).status, 503)
  assert.equal((await fetch(app.mix('baseline').url + '/api/catalog/orbit-01')).status, 200)
  await app.processes.run('catalog', 'money', 'start')
  assert.equal((await app.run('combined', 'checkout')).passed, true)
})

test('a failed process is diagnosed and never treated as healthy', async (t) => {
  const folder = await temp(t)
  await writeFile(join(folder, 'fail.mjs'), "console.error('deliberate exit'); process.exitCode=7")
  const config = quickConfig(['web:3100'])
  config.services[0].variants = [{ id: 'main', command: ['node', 'fail.mjs'] }]
  const app = await openWorkspace(config, { root: folder, git: false })
  t.after(() => app.close())
  const item = app.processes.get('web', 'main')
  assert.equal(item.phase, 'crashed')
  assert.equal((await fetch(app.mix('baseline').url)).status, 503)
  await delay(50)
  assert.ok(app.feed().logs.some((line) => line.message.includes('deliberate exit')))
})
