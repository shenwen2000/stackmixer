#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { basename, dirname, join, resolve } from 'node:path'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { quickConfig } from './domain/quick.js'
import { Problem, parseConfig, readConfig, type Config } from './domain/schema.js'
import type { Axis, Run } from './domain/models.js'
import { addTree, checkout, inspectGit } from './runtime/git.js'
import { discover } from './runtime/discover.js'
import { probe } from './runtime/network.js'
import { version, Workspace } from './runtime/workspace.js'
import { serveStudio } from './server/studio.js'
import { htmlReport, junit, summary } from './lab/reports.js'

const help = `
StackMixer v${version}
Test branches together before you merge.

  stackmixer demo                            Launch the bundled storefront
  stackmixer quick web:5173 api@main:3100 api@next:3101
                                             Mix existing servers in memory
  stackmixer init web:5173 api@main:3100 api@next:3101
                                             Save a new stackmixer.json
  stackmixer scan web=../web api=../api       Suggest a manifest from Git worktrees
      --save                                 Create a new file instead of printing
  stackmixer up                              Start a trusted workspace
  stackmixer doctor                          Inspect configuration, Git and external servers
  stackmixer attach <service> <id> <folder>   Register an existing worktree
  stackmixer checkout <service> <id> <ref>    Materialize a detached worktree
  stackmixer check [--mix ID] [--scenario ID]
  stackmixer matrix --scenario ID --axis api=main,next [--axis web=main,v2]

  -c, --config FILE         Default ./stackmixer.json
  -p, --port NUMBER         Studio port (default assigned by the OS)
      --ephemeral           Disable disk persistence for up
      --no-git              Skip Git metadata collection
      --json FILE           Save a CI report (- for stdout)
      --junit FILE          Save JUnit XML
      --html FILE           Save an offline, expandable report
      --example             Run check, matrix or doctor against Orbit Supply
  -h, --help                Show this message
  -v, --version             Print version

Workspaces may run local programs. Review commands before starting a project.
https://github.com/shenwen2000/stackmixer
`

function parsePort(input?: string) {
  if (!input) return 0
  if (!/^\d+$/.test(input) || Number(input) > 65535)
    throw new Problem('Choose a studio port between 0 and 65535.')
  return Number(input)
}

function axes(strings: string[] = []): Axis[] {
  if (!strings.length) throw new Problem('Add --axis <service>=<baseline>,<variant>[,…]')
  return strings.map((text) => {
    const [service, variants] = text.split('=')
    if (!service || !variants) throw new Problem(`Invalid axis "${text}"`)
    return { service, variants: variants.split(',') }
  })
}

async function doctor(config: Config, root: string) {
  console.log(`${config.name} · ${config.services.length} services, ${config.mixes.length} mixes`)
  let ok = true
  for (const s of config.services) {
    for (const v of s.variants) {
      const git = v.cwd ? await inspectGit(resolve(root, v.cwd)) : undefined
      const branch = git
        ? ` · ${git.branch ?? 'detached'} @ ${git.commit.slice(0, 8)}${git.dirty ? ' (modified)' : ''}`
        : ''
      const info = `${s.id}@${v.id}  ${s.path}${branch}`
      if ('url' in v) {
        const status = await probe(v.url, v.health)
        if (!status.ok) ok = false
        console.log(
          `  ${status.ok ? 'OK' : 'DOWN'}   ${info} · ${v.url} · ${status.message ?? status.ms + 'ms'}`
        )
      } else console.log(`  PLAN ${info} · ${v.command[0]} · ${v.cwd ?? '.'}`)
    }
  }
  if (!ok) process.exitCode = 1
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      config: { type: 'string', short: 'c' },
      port: { type: 'string', short: 'p' },
      'no-git': { type: 'boolean' },
      ephemeral: { type: 'boolean' },
      json: { type: 'string' },
      junit: { type: 'string' },
      mix: { type: 'string' },
      scenario: { type: 'string' },
      axis: { type: 'string', multiple: true },
      example: { type: 'boolean' },
      save: { type: 'boolean' },
      html: { type: 'string' }
    }
  })
  const [cmd, ...args] = positionals
  if (values.version) {
    console.log(version)
    return
  }
  if (values.help || !cmd || cmd === 'help') {
    console.log(help)
    return
  }
  if (
    !['demo', 'quick', 'up', 'init', 'scan', 'doctor', 'checkout', 'attach', 'check', 'matrix'].includes(cmd)
  ) {
    throw new Problem(`Unknown command "${cmd}". Run stackmixer --help.`)
  }
  if (values.example && !['check', 'doctor', 'matrix'].includes(cmd))
    throw new Problem('Use --example with check, matrix or doctor.')
  if (args.length && !['quick', 'init', 'scan', 'checkout', 'attach'].includes(cmd))
    throw new Problem('Unexpected arguments. Run stackmixer --help.')
  const demo = cmd === 'demo' || !!values.example
  const file = demo
    ? fileURLToPath(new URL('../examples/orbit/stackmixer.json', import.meta.url))
    : resolve(values.config ?? 'stackmixer.json')
  const root = dirname(file)
  const format = (data: unknown) => JSON.stringify(data, null, 2) + '\n'

  if (cmd === 'scan') {
    const { config, warnings } = await discover(args, root)
    for (const message of warnings) console.error(message)
    if (values.save) {
      await writeFile(file, format(config), { flag: 'wx', mode: 0o600 })
      console.log(
        `Created ${file}. Review every command, route and PORT setting before running stackmixer up.`
      )
    } else process.stdout.write(format(config))
    return
  }
  if (cmd === 'init') {
    const config = quickConfig(args.length ? args : ['web:5173', 'api@main:3100', 'api@next:3101'])
    await writeFile(file, format(config), { flag: 'wx' })
    console.log(`Created ${file}. Review the services and run stackmixer up.`)
    return
  }
  const config = cmd === 'quick' ? quickConfig(args) : readConfig(file)
  if (cmd === 'doctor') {
    await doctor(config, root)
    return
  }

  if (cmd === 'checkout' || cmd === 'attach') {
    if (args.length !== 3)
      throw new Problem(
        `Usage: stackmixer ${cmd} <service> <variant> ${cmd === 'attach' ? '<directory>' : '<ref>'}`
      )
    const [service, variant, source] = args
    const original = await readFile(file, 'utf8')
    const result =
      cmd === 'checkout'
        ? await checkout(config, root, service, variant, source)
        : { config: await addTree(config, root, service, variant, resolve(source)), path: resolve(source) }
    if (original !== (await readFile(file, 'utf8')))
      throw new Problem(`Config changed. Worktree remains at ${result.path}`)
    const temp = file + '.' + randomUUID() + '.tmp'
    await writeFile(temp, format(parseConfig(result.config)), { flag: 'wx', mode: 0o600 })
    await rename(temp, file)
    console.log(
      `Registered ${service}@${variant} at ${result.path}. Install project dependencies there if needed, then restart StackMixer.`
    )
    return
  }

  const ci = cmd === 'check' || cmd === 'matrix'
  const port = parsePort(values.port)
  if (
    port &&
    config.services.some((s) =>
      s.variants.some((v) => 'url' in v && Number(new URL(v.url).port || 80) === port)
    )
  ) {
    throw new Problem('The studio and an external service cannot share a port.')
  }
  const database =
    cmd === 'up' && !values.ephemeral ? join(root, '.stackmixer', basename(file) + '.sqlite') : ':memory:'
  const app = new Workspace(config, { root, demo, database, git: !values['no-git'] && !demo })
  let studio: Awaited<ReturnType<typeof serveStudio>> | undefined
  let finish!: () => void
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  let interrupted = false
  const interrupt = () => {
    interrupted = true
    finish()
    if (!studio) void app.close()
  }
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  try {
    await app.start()
    if (interrupted) return
    if (ci) {
      const scenarios = values.scenario ? [values.scenario] : (config.scenarios ?? []).map((s) => s.id)
      if (!scenarios.length) throw new Problem('Define a scenario before running checks.')
      const runs: Run[] = []
      const output = values.json === '-' ? console.error : console.log
      let report: unknown
      let conflicts: string[][] = []
      if (cmd === 'matrix') {
        if (scenarios.length > 1)
          throw new Problem('Choose one --scenario for this matrix: ' + scenarios.join(', '))
        const sweep = await app.sweep(values.mix ?? config.mixes[0].id, scenarios[0], axes(values.axis))
        for (const run of sweep.runs) {
          output(
            Object.entries(run.routes)
              .map(([s, v]) => s + '=' + v)
              .join('  ')
          )
          output(summary(run))
        }
        for (const conflict of sweep.minimalFailures)
          output('Smallest failing set · ' + (conflict.join(' + ') || 'baseline failed'))
        runs.push(...sweep.runs)
        report = sweep
        conflicts = sweep.minimalFailures
        if (!sweep.complete) process.exitCode = 1
      } else {
        for (const mix of values.mix ? [values.mix] : config.mixes.map((m) => m.id)) {
          for (const scenario of scenarios) {
            const run = await app.run(mix, scenario)
            output(summary(run))
            runs.push(run)
          }
        }
        report = { runs }
      }
      if (values.json === '-') process.stdout.write(format(report))
      else if (values.json) await writeFile(values.json, format(report))
      if (values.junit) await writeFile(values.junit, junit(runs))
      if (values.html) await writeFile(values.html, htmlReport(runs, conflicts))
      if (runs.some((run) => !run.passed)) process.exitCode = 1
      return
    }

    if (demo) {
      const example = await app.sweep('baseline', 'checkout', [
        { service: 'catalog', variants: ['main', 'money'] },
        { service: 'checkout', variants: ['main', 'coupon'] }
      ])
      if (example.complete && example.minimalFailures.length)
        console.log(
          'Demo caught a failing combination ·',
          example.minimalFailures[0].join(' + ') || 'baseline'
        )
    }
    if (interrupted) return
    studio = await serveStudio(app, { port })
    const snapshot = app.snapshot()
    console.log(`\n  StackMixer ${version} · ${config.name}\n  Studio   ${studio.url}\n`)
    for (const mix of snapshot.mixes) console.log(`  ${mix.name.padEnd(16)} ${mix.url}`)
    for (const item of snapshot.instances.filter((s) => s.phase !== 'ready'))
      console.warn(`  ! ${item.service}/${item.variant} · ${item.problem}`)
    console.log(
      `\n  ${snapshot.persistent ? 'Local history enabled' : 'In-memory session'} · Ctrl+C to stop\n`
    )
    await done
  } finally {
    if (studio) await studio.close()
    await app.close()
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  }
}

main().catch((error) => {
  console.error('StackMixer · ' + (error instanceof Error ? error.message : String(error)))
  process.exitCode = 2
})
