import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { stage } from './stage.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const npm = process.env.npm_execpath
if (!npm?.endsWith('npm-cli.js')) throw new Error('Run via npm run test:pack')
const release = join(root, 'release')
const temporary = join(root, '.tmp')
await mkdir(release, { recursive: true })
await mkdir(temporary, { recursive: true })
const folder = await mkdtemp(join(temporary, 'consumer-'))
const invoke = async (cwd, ...args) => {
  const { stdout } = await promisify(execFile)(process.execPath, args, {
    cwd,
    windowsHide: true,
    timeout: 90000,
    maxBuffer: 4 * 1024 * 1024
  })
  return stdout
}
const npmArgs = [
  '--cache',
  join(folder, 'cache'),
  '--offline',
  '--no-audit',
  '--no-fund',
  '--ignore-scripts',
  '--no-update-notifier'
]
try {
  const distribution = join(folder, 'distribution')
  await stage(root, distribution)
  console.log('Staged CLI, SDK, definitions and Studio')
  const [pkg] = JSON.parse(
    await invoke(distribution, npm, 'pack', '--pack-destination', release, '--json', ...npmArgs)
  )
  assert.match(pkg.filename, /^stackmixer-[0-9.]+\.tgz$/)
  const tarball = join(release, pkg.filename)
  const files = pkg.files.map((f) => f.path)
  for (const required of [
    'dist/studio/index.html',
    'dist/cli.js',
    'dist/index.js',
    'dist/index.d.ts',
    'examples/orbit/service.mjs',
    'LICENSE',
    'schema.json',
    'THIRD_PARTY.md'
  ]) {
    assert.ok(files.includes(required), 'Missing ' + required)
  }
  assert.ok(
    !files.some((file) => file.includes('.sqlite') || file.startsWith('.tmp/') || file.includes('.env'))
  )
  assert.ok(files.includes('dist/vendor/index.js'))
  console.log(`Installing ${pkg.entryCount} files into an empty offline consumer`)
  await writeFile(
    join(folder, 'package.json'),
    JSON.stringify({ name: 'clean-consumer', private: true, type: 'module' })
  )
  await invoke(folder, npm, 'install', tarball, ...npmArgs)
  const installed = join(folder, 'node_modules', 'stackmixer', 'dist', 'cli.js')
  const result = JSON.parse(
    await invoke(
      folder,
      installed,
      'check',
      '--example',
      '--mix',
      'baseline',
      '--scenario',
      'checkout',
      '--json',
      '-'
    )
  )
  assert.equal(result.runs[0].passed, true)
  await writeFile(
    join(folder, 'consumer.mjs'),
    `
    import { openWorkspace, quickConfig, serveStudio } from 'stackmixer'
    import { createServer } from 'node:http'
    import assert from 'node:assert/strict'
    const target = createServer((req,res) => res.end('Hello from a separate app'))
    await new Promise(r => target.listen(0,'127.0.0.1',r))
    const app = await openWorkspace(quickConfig(['web:' + target.address().port]))
    const studio = await serveStudio(app)
    try {
      assert.equal(await (await fetch(app.mix('baseline').url)).text(),'Hello from a separate app')
      const page = await (await fetch(studio.url)).text()
      assert.match(page, /<title>StackMixer<\\/title>/)
      const asset = page.match(/src="(\\/assets\\/[^"]+\\.js)"/)[1]
      assert.equal((await fetch(studio.url + asset)).status,200)
    } finally {
      await studio.close()
      await app.close()
      target.close()
    }
  `
  )
  await invoke(folder, 'consumer.mjs')
  await writeFile(
    join(folder, 'consumer.mts'),
    `
    import { type Config, type Workspace, readConfig, openWorkspace } from 'stackmixer'
    const config: Config = readConfig('manifest.json')
    const ws: Workspace = await openWorkspace(config)
    await ws.close()
  `
  )
  await invoke(
    folder,
    join(root, 'node_modules/typescript/bin/tsc'),
    '--noEmit',
    '--strict',
    '--target',
    'es2023',
    '--module',
    'NodeNext',
    '--types',
    'node',
    'consumer.mts'
  )
  const sha = createHash('sha256')
    .update(await readFile(tarball))
    .digest('hex')
  await writeFile(join(release, 'SHA256SUMS'), sha + '  ' + pkg.filename + '\n')
  console.log(`${pkg.filename} (${Math.ceil(pkg.size / 1024)} KiB) · Offline CLI, SDK and browser assets OK`)
} finally {
  if (!resolve(folder).startsWith(join(temporary, 'consumer-'))) throw new Error('Invalid consumer folder')
  await rm(folder, { recursive: true, force: true, maxRetries: 3 })
}
