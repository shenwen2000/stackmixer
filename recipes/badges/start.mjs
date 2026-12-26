import { parseArgs } from 'node:util'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { openWorkspace, serveStudio } from '../../dist/index.js'
import { axes, prepare } from './setup.mjs'

async function start() {
  const { values } = parseArgs({
    options: {
      prepare: { type: 'string' },
      python: { type: 'string' }
    }
  })
  const path = values.prepare
    ? resolve(values.prepare)
    : join(tmpdir(), 'stackmixer-badges-' + randomUUID().slice(0, 8))
  const { root, config } = await prepare(path, values.python)
  console.log('Two local Git repositories and three linked worktrees in', root)
  if (values.prepare) return

  const stop = Promise.withResolvers()
  const interrupt = () => stop.resolve()
  const onInput = (chunk) => {
    if (/[\r\n]/.test(chunk.toString())) interrupt()
  }
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  let app, studio
  try {
    app = await openWorkspace(config, { root })
    const results = await app.sweep('baseline', 'badge', axes)
    if (
      !results.complete ||
      results.runs.filter((run) => run.passed).length !== 3 ||
      results.minimalFailures[0]?.length !== 2
    ) {
      throw new Error(
        'The example did not reproduce the expected results. Run stackmixer doctor in the generated folder.'
      )
    }
    studio = await serveStudio(app)
    console.log('Studio', studio.url)
    console.log(
      'Open Matrix and inspect the failed cell. On Mix board, switch Candidate → Dashboard to fix/overall and run the check again.'
    )
    console.log('Press Enter or Ctrl+C to stop. The local Git examples remain in the folder printed above.')
    process.stdin.on('data', onInput)
    await stop.promise
  } finally {
    process.stdin.off('data', onInput)
    process.stdin.pause()
    await studio?.close()
    await app?.close()
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  }
}

start().catch((error) => {
  console.error('Build badges ·', error.message)
  process.exitCode = 1
})
