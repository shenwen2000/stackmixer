import type { Config, Mix, Rule, Scenario } from './schema.js'

export type GitInfo = {
  branch: string | null
  commit: string
  dirty: boolean
  worktrees: { path: string; branch: string | null; commit: string; current: boolean }[]
}

export type Phase = 'idle' | 'starting' | 'ready' | 'stopping' | 'stopped' | 'unhealthy' | 'crashed'
export interface Instance {
  service: string
  variant: string
  label: string
  managed: boolean
  phase: Phase
  url: string
  pid?: number
  startedAt?: number
  restarts: number
  checks: number
  latencyMs?: number
  problem?: string
  git?: GitInfo
}

export interface ActiveMix extends Mix {
  url: string
  revision: number
  source: 'file' | 'studio'
  changed: boolean
}

export interface Trace {
  id: string
  at: number
  mix: string
  revision: number
  service: string
  variant: string
  target: string
  method: string
  path: string
  status: number
  durationMs: number
  bytes: number
  runId?: string
  fault?: string
  error?: string
  commit?: string
}

export interface Log {
  seq: number
  at: number
  service: string
  variant: string
  kind: 'stdout' | 'stderr' | 'system'
  message: string
}

export interface Assertion {
  rule: Rule
  passed: boolean
  actual: unknown
}

export interface StepResult {
  service?: string
  variant?: string
  forwarded?: boolean
  name: string
  path: string
  method: string
  status: number
  durationMs: number
  traceId?: string
  error?: string
  passed: boolean
  assertions: Assertion[]
  response?: unknown
}

export interface Run {
  sources: Record<string, { label: string; branch?: string | null; commit?: string; dirty?: boolean }>
  unverified?: string[]
  id: string
  at: number
  mix: string
  mixName: string
  scenario: string
  name: string
  revision: number
  routes: Mix['routes']
  faults: Mix['faults']
  durationMs: number
  passed: boolean
  steps: StepResult[]
  group?: string
}

export type Axis = { service: string; variants: string[] }
export interface Sweep {
  id: string
  at: number
  base: string
  routes: Mix['routes']
  scenario: string
  axes: Axis[]
  runs: Run[]
  minimalFailures: string[][]
  complete: boolean
}

export interface HistoryEntry {
  source: ActiveMix['source']
  followsManifest: boolean
  revision: number
  at: number
  mix: Mix
}

export type ServiceSummary = Pick<
  Config['services'][number],
  'id' | 'name' | 'path' | 'stripPrefix' | 'dependsOn'
>
export interface Snapshot {
  version: string
  name: string
  demo: boolean
  startedAt: number
  services: ServiceSummary[]
  instances: Instance[]
  mixes: ActiveMix[]
  scenarios: (Scenario & { source: 'file' | 'studio' })[]
  running: number
  warnings: string[]
  persistent: boolean
}

export interface Feed {
  traces: Trace[]
  logs: Log[]
  runs: Run[]
}
