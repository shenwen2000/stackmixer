import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { resolve, join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { listen, closeServer } from '../dist/runtime/network.js'

export const exec = promisify(execFile)
export const root = fileURLToPath(new URL('../', import.meta.url))
export const cli = join(root, 'dist', 'cli.js')
export const orbit = join(root, 'examples', 'orbit')

export async function temp(t) {
  const base = join(root, '.tmp')
  await mkdir(base, { recursive: true })
  const directory = await mkdtemp(join(base, 'test-'))
  t.after(async () => {
    if (!resolve(directory).startsWith(join(base, 'test-'))) throw new Error('Unexpected temporary path')
    await rm(directory, { force: true, recursive: true, maxRetries: 5, retryDelay: 200 })
  })
  return directory
}

export async function server(t, handler) {
  const app = createServer(handler)
  const origin = 'http://127.0.0.1:' + (await listen(app))
  t.after(() => {
    app.closeAllConnections()
    return closeServer(app)
  })
  return { origin, app }
}

export async function git(cwd, ...args) {
  return (
    await exec(
      'git',
      [
        '-c',
        'user.name=StackMixer Tests',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args
      ],
      { cwd }
    )
  ).stdout.trim()
}

export async function createRepo(directory, source, filename = 'server.mjs') {
  await mkdir(directory, { recursive: true })
  await git(directory, 'init', '-b', 'main')
  await writeFile(join(directory, filename), source)
  await git(directory, 'add', filename)
  await git(directory, 'commit', '-m', 'Fixture')
}
