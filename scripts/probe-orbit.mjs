import { fileURLToPath } from 'node:url'
import { readConfig, openWorkspace, summary } from '../dist/index.js'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../examples/orbit/', import.meta.url))
const app = await openWorkspace(readConfig(root + '/stackmixer.json'), { root, demo: true })
try {
  const statuses = app.snapshot().instances
  assert.equal(statuses.filter((i) => i.phase === 'ready').length, 7, JSON.stringify(statuses))
  const matrix = await app.sweep('baseline', 'checkout', [
    { service: 'catalog', variants: ['main', 'money'] },
    { service: 'checkout', variants: ['main', 'coupon', 'compat'] }
  ])
  for (const run of matrix.runs) console.log(run.routes.catalog, run.routes.checkout, summary(run))
  assert.deepEqual(matrix.minimalFailures, [['catalog=money', 'checkout=coupon']])
  assert.equal(matrix.runs.filter((r) => r.passed).length, 5)
  assert.equal(app.feed().traces.length, 18)
} finally {
  await app.close()
}
