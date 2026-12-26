import { execFile } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { relative, resolve } from 'node:path'
import type { GitInfo } from '../domain/models.js'
import { id, parse, parseConfig, Problem, type Config } from '../domain/schema.js'

const execute = promisify(execFile)
async function git(cwd: string, ...args: string[]) {
  const result = await execute('git', ['--no-optional-locks', ...args], {
    cwd,
    timeout: 12000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  })
  return result.stdout.trimEnd()
}

export function parseWorktrees(raw: string, root: string): GitInfo['worktrees'] {
  return raw
    .split('\0\0')
    .filter(Boolean)
    .flatMap((block) => {
      const lines = block.split('\0')
      const field = (key: string) => lines.find((line) => line.startsWith(key + ' '))?.slice(key.length + 1)
      const path = field('worktree')
      const commit = field('HEAD')
      if (!path || !commit || lines.includes('prunable')) return []
      return [
        {
          path,
          commit,
          branch: field('branch')?.replace(/^refs\/heads\//, '') ?? null,
          current: relative(root, path) === ''
        }
      ]
    })
}

/** A branch name without a commit is deliberately treated as unknown. */
export async function inspectGit(cwd: string): Promise<GitInfo | undefined> {
  try {
    const root = await git(cwd, 'rev-parse', '--show-toplevel')
    const [head, raw, changes] = await Promise.all([
      git(root, 'rev-parse', 'HEAD'),
      git(root, 'worktree', 'list', '--porcelain', '-z'),
      git(root, 'status', '--porcelain', '--untracked-files=normal')
    ])
    const worktrees = parseWorktrees(raw, root)
    return {
      branch: worktrees.find((t) => t.current)?.branch ?? null,
      commit: head,
      dirty: changes.length > 0,
      worktrees
    }
  } catch {
    return undefined
  }
}

export function slug(value: string) {
  let base = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  if (!id.safeParse(base).success) base = 'v-' + (base || 'local')
  return base
}

export async function addTree(
  config: Config,
  root: string,
  serviceId: string,
  variantId: string,
  directory: string
) {
  parse(id, variantId)
  const service = config.services.find((s) => s.id === serviceId)
  if (!service) throw new Problem(`Unknown service ${serviceId}`)
  if (service.variants.some((v) => v.id === variantId))
    throw new Problem(`Variant ${variantId} already exists`)
  const source = service.variants[0]
  if (!('command' in source))
    throw new Problem('The first variant must have a command to reuse for this worktree.')
  const path = await realpath(resolve(root, directory))
  if (!(await stat(path)).isDirectory()) throw new Problem(`Expected a directory at ${path}`)
  const tree = await inspectGit(path)
  if (!tree) throw new Problem(`No checked-out Git commit found at ${path}`)
  const copied = structuredClone(config)
  const target = copied.services.find((s) => s.id === serviceId)!
  const variant = {
    ...source,
    id: variantId,
    cwd: relative(root, path).split('\\').join('/') || '.',
    label: tree.branch || tree.commit.slice(0, 8)
  }
  delete variant.port
  target.variants.push(variant)
  return parseConfig(copied)
}

export async function checkout(
  config: Config,
  root: string,
  serviceId: string,
  variantId: string,
  ref: string
) {
  parse(id, variantId)
  const service = config.services.find((s) => s.id === serviceId)
  if (!service || !('command' in service.variants[0])) throw new Problem('Choose a managed service.')
  if (service.variants.some((v) => v.id === variantId))
    throw new Problem(`Variant ${variantId} already exists`)
  const cwd = resolve(root, service.variants[0].cwd ?? '.')
  const repo = await git(cwd, 'rev-parse', '--show-toplevel')
  const commit = await git(repo, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}')
  const path = resolve(root, '.stackmixer', 'trees', serviceId, variantId)
  await git(repo, 'worktree', 'add', '--detach', path, commit)
  const updated = await addTree(config, root, serviceId, variantId, resolve(path, relative(repo, cwd)))
  const variants = updated.services.find((s) => s.id === serviceId)!.variants
  variants[variants.length - 1].label = ref.slice(0, 64) + ' · ' + commit.slice(0, 8)
  return { config: updated, path }
}
