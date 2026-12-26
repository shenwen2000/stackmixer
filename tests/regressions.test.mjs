import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { openWorkspace, quickConfig, summary, junit } from '../dist/index.js'
import { server, temp } from './fixtures.mjs'

test('a passing homepage alone cannot establish compatibility of untouched API variants', async (t) => {
  const web = await server(t, (_req, res) => res.end('home'))
  const api = await server(t, (_req, res) => res.writeHead(500).end('oops'))
  const config = quickConfig([
    'web:' + new URL(web.origin).port,
    'api@main:' + new URL(api.origin).port,
    'api@next:' + new URL(api.origin).port
  ])
  const app = await openWorkspace(config)
  try {
    const result = await app.sweep('baseline', 'smoke', [{ service: 'api', variants: ['main', 'next'] }])
    assert.deepEqual(
      result.runs.map((r) => r.unverified),
      [['api'], ['api']]
    )
    assert.ok(result.runs.every((r) => !r.passed))
    assert.deepEqual(result.minimalFailures, [])
    assert.match(summary(result.runs[0]), /UNVERIFIED/)
    assert.match(junit(result.runs), /No upstream response from api/)
  } finally {
    await app.close()
  }
})

test('a mocked 503 is not evidence of a call reaching an upstream', async (t) => {
  const target = await server(t, (_req, res) => res.end('home'))
  const config = quickConfig([
    'web@main:' + new URL(target.origin).port,
    'web@next:' + new URL(target.origin).port
  ])
  config.mixes[0].faults = { web: { status: 503 } }
  config.scenarios[0].steps[0].expect[0].value = 503
  const app = await openWorkspace(config)
  try {
    const regular = await app.run('baseline', 'smoke')
    assert.ok(regular.passed)
    const sweep = await app.sweep('baseline', 'smoke', [{ service: 'web', variants: ['main', 'next'] }])
    assert.ok(sweep.runs.every((r) => r.unverified?.includes('web')))
  } finally {
    await app.close()
  }
})

test('per-run data keys are unique across cells but stable inside one scenario', async (t) => {
  const paths = []
  const target = await server(t, (req, res) => {
    if (req.method !== 'HEAD') paths.push(req.url)
    res.end('ok')
  })
  const config = quickConfig([
    'web@main:' + new URL(target.origin).port,
    'web@next:' + new URL(target.origin).port
  ])
  const step = config.scenarios[0].steps[0]
  step.path = '/test/{{runId}}'
  config.scenarios[0].steps.push({ ...step })
  const app = await openWorkspace(config)
  try {
    const sweep = await app.sweep('baseline', 'smoke', [{ service: 'web', variants: ['main', 'next'] }])
    assert.equal(new Set(paths).size, 2)
    assert.equal(paths[0], paths[1])
    assert.equal(paths[0], '/test/' + sweep.runs[0].id)
    assert.ok(sweep.runs.every((r) => r.passed))
  } finally {
    await app.close()
  }
})

test('manifest edits survive restart without reviving removed previews', async (t) => {
  const folder = await temp(t)
  const target = await server(t, (_req, res) => res.end('ok'))
  const config = quickConfig([
    'web@main:' + new URL(target.origin).port,
    'web@next:' + new URL(target.origin).port
  ])
  const opts = { database: join(folder, 'state.sqlite') }
  let app = await openWorkspace(config, opts)
  try {
    await app.create({ id: 'local', name: 'Personal', routes: { web: 'next' } })
    app.update({ id: 'baseline', name: 'Edited', routes: { web: 'next' } }, 1)
    app.restore('baseline', 2)
    await app.close()
    config.mixes.pop()
    config.mixes[0].name = 'New baseline'
    app = await openWorkspace(config, opts)
    assert.deepEqual(
      app.snapshot().mixes.map((m) => m.id),
      ['baseline', 'local']
    )
    assert.equal(app.mix('baseline').name, 'New baseline')
    assert.equal(app.mix('baseline').revision, 4)
    assert.equal(app.mix('local').source, 'studio')
    assert.equal((await app.create({ id: 'combined', name: 'New mix', routes: { web: 'next' } })).revision, 2)
  } finally {
    await app.close()
  }
})
