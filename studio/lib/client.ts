import type { Command } from '../../src/server/studio'
import type { ActiveMix, Run } from '../../src/domain/models'
import type { Mix } from '../../src/domain/schema'

export type { Command }
export async function api<T>(path: string, op?: Command): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: op ? 'POST' : 'GET',
    headers: { 'x-stackmixer': 'studio', 'content-type': 'application/json' },
    body: op ? JSON.stringify(op) : undefined
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}

export function definition(mix: ActiveMix): Mix {
  return { id: mix.id, name: mix.name, routes: { ...mix.routes }, faults: { ...mix.faults } }
}

const ordered = (obj: object | undefined) => Object.entries(obj || {}).sort(([a], [b]) => a.localeCompare(b))
export function sameInputs(mix: Mix, run: Run) {
  return (
    JSON.stringify(ordered(mix.routes)) === JSON.stringify(ordered(run.routes)) &&
    JSON.stringify(ordered(mix.faults)) === JSON.stringify(ordered(run.faults))
  )
}

export function slug(text: string) {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 38)
  return /^[a-z]/.test(base) ? base : `mix-${base || Date.now().toString(36).slice(-5)}`
}

export function download(name: string, item: unknown) {
  const link = document.createElement('a')
  const html = name.endsWith('.html') && typeof item === 'string'
  const href = URL.createObjectURL(
    new Blob([html ? item : JSON.stringify(item, null, 2) + '\n'], {
      type: html ? 'text/html' : 'application/json'
    })
  )
  link.href = href
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 3000)
}

export function time(at: number) {
  return new Date(at).toLocaleTimeString('en-GB', { hour12: false })
}

export function bytes(count: number) {
  return count >= 1048576
    ? (count / 1048576).toFixed(1) + ' MB'
    : count >= 1024
      ? (count / 1024).toFixed(1) + ' KB'
      : count + ' B'
}

export function ms(value: number) {
  return value >= 1000 ? (value / 1000).toFixed(2) + ' s' : Math.round(value) + ' ms'
}

export const routes = [
  'board',
  'compare',
  'services',
  'trees',
  'traffic',
  'logs',
  'matrix',
  'scenarios',
  'runs',
  'guide'
] as const
export type Page = (typeof routes)[number]
export function currentPage(): Page {
  const page = location.hash.slice(1)
  return routes.find((r) => r === page) || 'board'
}
export function go(page: Page) {
  location.hash = page
}
