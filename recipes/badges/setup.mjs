import { execFile } from 'node:child_process'
import { copyFile, mkdir, realpath, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { discover, parseConfig } from '../../dist/index.js'

const execute = promisify(execFile)
const serialized = (data) => JSON.stringify(data, null, 2) + '\n'

export const axes = [
  { service: 'dashboard', variants: ['main', 'feat-badge'] },
  { service: 'checks', variants: ['main', 'feat-details'] }
]

const scenario = {
  id: 'badge',
  name: 'A failed build must show a failed badge',
  steps: [
    {
      name: 'Fetch a failed build',
      method: 'GET',
      path: '/checks/latest',
      capture: { build: '$' },
      expect: [
        { op: 'status', value: 200 },
        { op: 'equals', path: '$.state', value: 'failed' }
      ]
    },
    {
      name: 'Render the same build on the dashboard',
      method: 'POST',
      path: '/badge',
      json: { build: '{{build}}' },
      expect: [
        { op: 'status', value: 200 },
        { op: 'equals', path: '$.state', value: 'failed' }
      ]
    }
  ]
}

// Only write into a newly created directory. Keep all fixture commits local.
export async function prepare(folder, python) {
  if (
    ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY'].some(
      (name) => process.env[name]
    )
  )
    throw new Error('Run this example outside a Git hook or custom Git environment.')
  if (python) {
    await execute(python, ['-c', 'import sys; assert sys.version_info >= (3, 8)'], {
      timeout: 8000,
      windowsHide: true
    })
  }
  await mkdir(resolve(folder), { mode: 0o700 })
  const root = await realpath(folder)
  const file = (name) => join(root, name)
  const hooks = file('empty-hooks')
  await mkdir(hooks)
  const git = async (cwd, ...args) => {
    await execute(
      'git',
      [
        '-c',
        'user.name=StackMixer Example',
        '-c',
        'user.email=example@example.invalid',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'core.hooksPath=' + hooks,
        ...args
      ],
      { cwd, timeout: 15000, windowsHide: true }
    )
  }
  const repo = async (name) => {
    const dir = file(name)
    await mkdir(dir)
    await git(dir, 'init', '--template=', '-b', 'main')
    await copyFile(new URL(name + '.mjs', import.meta.url), join(dir, 'server.mjs'))
    return dir
  }
  const commit = async (cwd, message) => {
    await git(cwd, 'add', '--', '.')
    await git(cwd, 'commit', '-m', message)
  }
  const branch = async (repo, folder, name, base = 'main') => {
    const tree = file(folder)
    await git(repo, 'worktree', 'add', '-b', name, tree, base)
    return tree
  }

  const checks = await repo('checks')
  await copyFile(new URL('checks.py', import.meta.url), join(checks, 'checks.py'))
  const build = { id: 814, state: 'failed' }
  await writeFile(join(checks, 'build.json'), serialized(build))
  await commit(checks, 'Return overall build status')
  const details = await branch(checks, 'checks-details', 'feat/details')
  await writeFile(
    join(details, 'build.json'),
    serialized({
      ...build,
      checks: [
        { name: 'Compile', state: 'passed' },
        { name: 'Tests', state: 'failed' }
      ]
    })
  )
  await commit(details, 'Expose individual check results alongside the overall status')

  const dashboard = await repo('dashboard')
  await copyFile(new URL('index.html', import.meta.url), join(dashboard, 'index.html'))
  const saveBadge = async (dir, code, message) => {
    await writeFile(join(dir, 'badge.mjs'), code + '\n')
    await commit(dir, message)
  }
  await saveBadge(
    dashboard,
    'export const badge = (build) => build.state',
    'Display the overall build status'
  )
  const candidate = await branch(dashboard, 'dashboard-badge', 'feat/badge')
  await saveBadge(
    candidate,
    'export const badge = (build) => build.checks?.[0]?.state ?? build.state',
    'Prefer check details when available'
  )
  const fixed = await branch(dashboard, 'dashboard-fix', 'fix/overall', 'feat/badge')
  await saveBadge(
    fixed,
    `export function badge(build) {
  // A single passing check cannot override a failed build.
  if (build.state !== 'passed') return build.state
  return build.checks?.some((check) => check.state !== 'passed') ? 'failed' : 'passed'
}`,
    'Require the overall result and every check to pass'
  )

  const { config, warnings } = await discover(['dashboard=dashboard', 'checks=checks'], root, root)
  if (warnings.length) throw new Error(warnings.join('\n'))
  config.name = 'Build badges'
  config.services[0].name = 'Dashboard'
  config.services[1].name = 'Checks API'
  // Do not depend on how Git orders linked directories on this machine.
  for (const [i, service] of config.services.entries()) {
    const order = [...axes[i].variants, 'fix-overall']
    service.variants.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
    for (const variant of service.variants) {
      variant.health = i === 0 ? '/' : '/checks/latest'
      if (i === 1 && python) variant.command = [python, 'checks.py']
    }
  }
  config.mixes[1].routes = { dashboard: 'feat-badge', checks: 'feat-details' }
  config.scenarios = [scenario]
  const checked = parseConfig(config)
  await writeFile(file('stackmixer.json'), serialized(checked), { flag: 'wx' })
  return { root, config: checked }
}
