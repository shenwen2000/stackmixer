import { readFile, realpath, stat } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { id, parse, parseConfig, Problem, type Service, type Variant } from '../domain/schema.js'
import { inspectGit, slug } from './git.js'

async function suggest(folder: string) {
  let scripts: Record<string, unknown> | undefined
  try {
    const manifest = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'))
    scripts = manifest.scripts
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new Problem(`Cannot read the package.json in ${folder}`)
  }
  for (const key of ['dev', 'start']) {
    const script = scripts?.[key]
    if (typeof script !== 'string' || !script.trim()) continue
    const command = ['npm', 'run', key]
    if (/^vite(?:\s|$)/.test(script) && !/--port\b|--host\b|&&|\|/.test(script)) {
      command.push('--', '--host', '{host}', '--port', '{port}', '--strictPort')
    }
    return command
  }
  for (const name of ['server.mjs', 'server.js', 'server.cjs']) {
    if (
      await stat(join(folder, name)).then(
        (s) => s.isFile(),
        () => false
      )
    )
      return ['node', name]
  }
  return undefined
}

/**
 * Reads Git and package metadata only. Never opens a port or executes the suggested
 * scripts. Each supplied subdirectory is resolved relative to its own worktree.
 */
export async function discover(specs: string[], outputRoot: string, cwd = process.cwd()) {
  if (!specs.length)
    throw new Problem('List local repositories, for example stackmixer scan web=../frontend api=../backend')
  const warnings: string[] = []
  const services: Service[] = []
  for (const spec of specs) {
    const cut = spec.indexOf('=')
    if (cut < 1 || cut === spec.length - 1)
      throw new Problem('Expected a service name and a local directory, e.g. web=../web')
    const service = parse(id, spec.slice(0, cut))
    const folder = await realpath(resolve(cwd, spec.slice(cut + 1)))
    const git = await inspectGit(folder)
    const current = git?.worktrees.find((w) => w.current)
    if (!git || !current) throw new Problem(`No checked-out Git repository found in ${folder}`)
    const subfolder = relative(current.path, folder)
    const variants: Variant[] = []
    for (const tree of [...git.worktrees].sort((a, b) => Number(b.current) - Number(a.current))) {
      const path = resolve(tree.path, subfolder)
      const command = await suggest(path)
      if (!command) {
        if (tree.current)
          throw new Problem(
            `No npm dev/start script or server entry in ${path}. Use quick for existing processes.`
          )
        warnings.push(`Skipped ${path} (no recognized entry point)`)
        continue
      }
      const label = tree.branch ?? 'detached-' + tree.commit.slice(0, 8)
      const name = slug(label)
      let value = name
      let count = 1
      while (variants.some((v) => v.id === value)) value = name + '-' + ++count
      variants.push({
        id: value,
        label: label.slice(0, 80),
        cwd: relative(outputRoot, path).replaceAll('\\', '/') || '.',
        command
      })
    }
    services.push({ id: service, name: service, path: services.length ? '/' + service : '/', variants })
  }
  const baseline = Object.fromEntries(services.map((s) => [s.id, s.variants[0].id]))
  const candidate = Object.fromEntries(services.map((s) => [s.id, (s.variants[1] || s.variants[0]).id]))
  const config = parseConfig({
    version: 1,
    name: 'Local worktrees',
    services,
    mixes: [
      { id: 'baseline', name: 'Baseline', routes: baseline },
      { id: 'combined', name: 'Candidate', routes: candidate }
    ],
    scenarios: [
      {
        id: 'smoke',
        name: 'Home page returns 200',
        steps: [{ name: 'Check root', method: 'GET', path: '/', expect: [{ op: 'status', value: 200 }] }]
      }
    ]
  })
  return { config, warnings }
}
