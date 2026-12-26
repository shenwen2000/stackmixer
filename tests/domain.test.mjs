import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { quickConfig } from '../dist/domain/quick.js'
import { fileShape, parseConfig, parse, scenarioSchema, startupWaves } from '../dist/domain/schema.js'
import { cleanLog, cleanPath, excerpt } from '../dist/domain/privacy.js'
import { frontier, planMatrix } from '../dist/lab/matrix.js'
import { select, materialize } from '../dist/lab/runner.js'
import { junit } from '../dist/lab/reports.js'
import { parseWorktrees } from '../dist/runtime/git.js'
import { root } from './fixtures.mjs'

const config = () => quickConfig(['web:5173', 'api@main:3100', 'api@next:3101'])
const invalid = (fn, pattern) => {
  const item = config()
  fn(item)
  assert.throws(() => parseConfig(item), pattern)
}

test('generated JSON Schema matches the workspace format', async () => {
  const { title, description, ...published } = JSON.parse(await readFile(join(root, 'schema.json'), 'utf8'))
  assert.ok(title && description)
  assert.deepEqual(published, z.toJSONSchema(fileShape))
})

test('quick takes the first variant as the baseline and last as the candidate', () => {
  const value = config()
  assert.equal(value.mixes[0].routes.api, 'main')
  assert.equal(value.mixes[1].routes.api, 'next')
  assert.deepEqual(
    value.services.map((s) => s.path),
    ['/', '/api']
  )
  assert.equal(quickConfig(['site:8080:/home']).services[0].path, '/home')
  assert.throws(() => quickConfig(['bad host:1234']))
  assert.throws(() => quickConfig(['api:1234:/api', 'api@b:5678:/v2']))
  assert.throws(() => quickConfig([]))
})

test('process launch order is independent of declaration order', () => {
  const app = config()
  app.services[0].dependsOn = ['api']
  assert.deepEqual(
    startupWaves(app.services).map((w) => w.map((s) => s.id)),
    [['api'], ['web']]
  )
  invalid((x) => {
    x.services[0].dependsOn = ['unknown']
  }, /Missing/)
  invalid((x) => {
    x.services[0].dependsOn = ['api']
    x.services[1].dependsOn = ['web']
  }, /circular/)
})

test('duplicate ports, paths, service IDs, variants and mixes are diagnosed', () => {
  invalid((x) => {
    x.mixes[0].port = 3100
  }, /port/)
  invalid((x) => {
    x.services[1].path = '/'
  }, /route prefix/)
  invalid((x) => {
    x.services[1].id = 'web'
  }, /Duplicate service/)
  invalid((x) => {
    x.services[1].variants[1].id = 'main'
  }, /Duplicate variant/)
  invalid((x) => {
    x.mixes[1].id = 'baseline'
  }, /Duplicate mix/)
})

test('a mix must name a real variant for every service and fault', () => {
  invalid((x) => {
    delete x.mixes[1].routes.web
  }, /valid variant/)
  invalid((x) => {
    x.mixes[0].routes.more = 'main'
  }, /Unknown service/)
  invalid((x) => {
    x.mixes[0].faults = { more: { status: 429 } }
  }, /Unknown service/)
  invalid((x) => {
    x.mixes[0].faults = { api: { delayMs: 25000 } }
  }, /15000/)
  invalid((x) => {
    x.mixes[0].faults = { api: {} }
  }, /Set a delay/)
})

test('only explicit loopback service origins are accepted', () => {
  for (const url of [
    'https://example.com',
    'http://api.company.invalid:3100',
    'http://127.0.0.1:8080/api',
    'http://localhost:65536',
    'file:///tmp'
  ]) {
    invalid((x) => {
      x.services[0].variants[0].url = url
    })
  }
  const valid = config()
  valid.services[0].variants[0].url = 'http://localhost:8080'
  assert.doesNotThrow(() => parseConfig(valid))
})

test('unknown keys, empty commands and mixed ownership fail early', () => {
  invalid((x) => {
    x.serivces = []
  })
  invalid((x) => {
    x.services[0].variants = [{ id: 'main', command: [''] }]
  }, /Empty command/)
  invalid((x) => {
    x.services[0].variants[0].command = ['node', 'server.mjs']
  })
  invalid((x) => {
    x.services[0].path = '/api/'
  }, /prefix/)
})

test('scenario inputs reject invalid routes and unsupported shape', () => {
  const scenario = config().scenarios[0]
  const fn = (step) => parse(scenarioSchema, { ...scenario, steps: [{ ...scenario.steps[0], ...step }] })
  for (const path of ['https://example.com', '//host', '/a b', '/\\bad', '/#frag'])
    assert.throws(() => fn({ path }))
  assert.throws(() => fn({ json: { bad: true } }))
  assert.throws(() => fn({ capture: { variable: '$.*' } }))
  assert.throws(() => fn({ expect: [] }))
})

test('capture templates preserve types for full values and reject missing variables', () => {
  const data = { items: [{ price: 0 }, { price: 2 }], zero: false }
  assert.equal(select(data, '$.items[0].price'), 0)
  assert.equal(select(data, '$.zero'), false)
  assert.equal(select(data, '$.constructor'), undefined)
  assert.equal(select(data, '$.missing[1].price'), undefined)
  const context = new Map([
    ['a', data],
    ['n', 3]
  ])
  assert.deepEqual(materialize({ whole: '{{a}}', str: 'item-{{n}}', num: '{{n}}' }, context), {
    whole: data,
    str: 'item-3',
    num: 3
  })
  assert.throws(() => materialize('{{unknown}}', context), /Missing capture/)
  assert.throws(() => materialize('str-{{a}}', context), /not a scalar/)
})

test('redaction covers nested values, paths, log tokens and configurable keys', () => {
  assert.equal(cleanPath('/a?private=x', {}), '/a')
  assert.equal(cleanPath('/a/b/c', { redactPaths: ['/a'] }), '/[hidden]')
  assert.equal(cleanPath('/abc', { redactPaths: ['/a'] }), '/abc')
  const result = excerpt({ id: 0, apiKey: 'secret', a: [{ personal: 'ssn', session: 'value' }] }, [
    'personal'
  ])
  assert.deepEqual(result, { id: 0, apiKey: '[hidden]', a: [{ personal: '[hidden]', session: '[hidden]' }] })
  assert.doesNotMatch(cleanLog('Bearer private token=password'), /private|password/)
  assert.ok(excerpt('x'.repeat(5000)).length <= 500)
})

test('matrix requires baseline coverage, distinct services and a bounded Cartesian product', () => {
  const app = config()
  const base = app.mixes[0]
  const axis = { service: 'api', variants: ['main', 'next'] }
  assert.equal(planMatrix(app, base, [axis]).length, 2)
  assert.throws(() => planMatrix(app, base, [axis, axis]), /distinct services/)
  assert.throws(() => planMatrix(app, base, [{ service: 'api', variants: ['next', 'other'] }]), /baseline/)
  assert.throws(
    () => planMatrix(app, base, [{ service: 'api', variants: ['main', 'main'] }]),
    /distinct variants/
  )
  assert.throws(
    () => planMatrix(app, base, [{ service: 'api', variants: ['main', 'other'] }]),
    /Unknown variant/
  )
  app.services[1].variants = Array.from({ length: 25 }, (_, i) => ({ id: i ? 'v' + i : 'main' }))
  assert.throws(
    () => planMatrix(app, base, [{ service: 'api', variants: app.services[1].variants.map((v) => v.id) }]),
    /24/
  )
})

test('frontier finds incomparable failures and distinguishes a broken baseline', () => {
  const base = { a: '0', b: '0', c: '0' }
  const records = Array.from({ length: 8 }, (_, n) => ({
    routes: { a: String(n & 1), b: String((n >> 1) & 1), c: String((n >> 2) & 1) },
    passed: !(n & 1) && (n & 6) !== 6
  }))
  assert.deepEqual(frontier(base, records), [['a=1'], ['b=1', 'c=1']])
  records[0].passed = false
  assert.deepEqual(frontier(base, records), [[]])
  assert.deepEqual(frontier(base, []), [])
})

test('JUnit XML escapes branch labels, diagnostics and control characters', () => {
  const report = junit([
    {
      name: 'A&B',
      routes: { api: 'main' },
      mix: 'ci',
      passed: false,
      durationMs: 15,
      steps: [{ name: '<step>"', error: '\u0001bad > &', passed: false }]
    }
  ])
  assert.match(report, /failures="1"/)
  assert.match(report, /A&amp;B/)
  assert.match(report, /&lt;step&gt;&quot;/)
  assert.doesNotMatch(report, /\u0001/)
})

test('Git porcelain preserves spaces and detached worktrees', () => {
  const tree = parseWorktrees(
    'worktree /repo with spaces\0HEAD abc\0branch refs/heads/topic/x\0\0worktree /second\0HEAD def\0detached\0\0',
    '/second'
  )
  assert.equal(tree[0].branch, 'topic/x')
  assert.equal(tree[1].branch, null)
  assert.equal(tree[1].current, true)
})
