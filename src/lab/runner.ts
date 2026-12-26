import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Problem, type Config, type Json, type Rule, type Scenario, type Step } from '../domain/schema.js'
import type { ActiveMix, Assertion, Run, StepResult } from '../domain/models.js'
import { cleanPath, excerpt, sensitivePath } from '../domain/privacy.js'
import type { Gateway } from '../runtime/gateway.js'

export function select(input: unknown, selector: string): unknown {
  let cursor = input
  for (const part of selector.slice(1).matchAll(/\.([A-Za-z0-9_-]+)|\[(\d+)\]/g)) {
    const key = part[1] ?? part[2]
    if (!cursor || typeof cursor !== 'object' || !Object.hasOwn(cursor, key)) return undefined
    cursor = (cursor as Record<string, unknown>)[key]
  }
  return cursor
}

const placeholder = /\{\{([a-zA-Z][\w]*)\}\}/g
type Variables = Map<string, unknown>

function getVariable(vars: Variables, name: string) {
  if (!vars.has(name)) throw new Problem(`Missing capture "{{${name}}}"`)
  return vars.get(name)
}

function interpolate(str: string, vars: Variables, path = false) {
  return str.replace(placeholder, (_, name: string) => {
    const value = getVariable(vars, name)
    if (value !== null && typeof value === 'object') throw new Problem(`Capture "${name}" is not a scalar`)
    if (path && (value === '.' || value === '..')) throw new Problem('Invalid path segment in capture')
    return path ? encodeURIComponent(String(value)) : String(value)
  })
}

export function materialize(json: Json, vars: Variables, depth = 0): unknown {
  if (depth > 32) throw new Problem('JSON template is too deep')
  if (typeof json === 'string') {
    const token = json.match(/^\{\{([a-zA-Z][\w]*)\}\}$/)
    return token ? getVariable(vars, token[1]) : interpolate(json, vars)
  }
  if (Array.isArray(json)) return json.map((x) => materialize(x, vars, depth + 1))
  if (json && typeof json === 'object')
    return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, materialize(v, vars, depth + 1)]))
  return json
}

function evaluate(rule: Rule, step: StepResult, body: unknown, vars: Variables, fields: string[]): Assertion {
  if (rule.op === 'status') return { rule, passed: rule.value === step.status, actual: step.status }
  if (rule.op === 'underMs') return { rule, passed: step.durationMs < rule.value, actual: step.durationMs }
  const val = select(body, rule.path)
  const privateField = sensitivePath(rule.path, fields)
  const actual = privateField ? '[hidden]' : excerpt(val, fields, 1024)
  if (rule.op === 'exists') return { rule, actual, passed: val !== undefined }
  const expected = materialize(rule.value, vars)
  const passed =
    rule.op === 'contains'
      ? typeof val === 'string' && typeof expected === 'string' && val.includes(expected)
      : isDeepStrictEqual(val, expected)
  const safeRule = { ...rule, value: privateField ? '[hidden]' : excerpt(rule.value, fields, 1024) } as Rule
  return { rule: safeRule, actual, passed }
}

async function readResponse(res: Response) {
  if (!res.body) return null
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 1024 * 1024) {
      await reader.cancel()
      throw new Problem('Scenario response exceeds 1 MiB')
    }
    chunks.push(Buffer.from(value))
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) return null
  if (res.headers.get('content-type')?.includes('json')) {
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new Problem('Upstream returned invalid JSON')
    }
  }
  return text
}

interface Context {
  config: Config
  sources: Run['sources']
  verifyServices?: string[]
  gateway: Gateway
  scenario: Scenario
  mix: ActiveMix
  signal: AbortSignal
  group?: string
}

async function executeStep(ctx: Context, step: Step, vars: Variables, key: string) {
  const fields = ctx.config.redact || []
  const start = performance.now()
  const result: StepResult = {
    name: step.name,
    path: cleanPath(step.path, ctx.config),
    method: step.method,
    status: 0,
    durationMs: 0,
    assertions: [],
    passed: false
  }
  const deadline = AbortSignal.timeout(step.timeoutMs ?? 8000)
  try {
    const path = interpolate(step.path, vars, true)
    if (path.length > 8192) throw new Problem('Interpolated path exceeds 8 KiB')
    const url = new URL(ctx.gateway.url + path)
    if (url.origin !== ctx.gateway.url) throw new Problem('Scenario requests must use the preview gateway')
    const body = step.json === undefined ? undefined : JSON.stringify(materialize(step.json, vars))
    if (body && Buffer.byteLength(body) > 1024 * 1024) throw new Problem('Scenario request exceeds 1 MiB')
    const res = await fetch(url, {
      method: step.method,
      redirect: 'manual',
      body,
      headers: { 'x-stackmixer-pin': key, ...(body ? { 'content-type': 'application/json' } : {}) },
      signal: AbortSignal.any([deadline, ctx.signal])
    })
    result.traceId = res.headers.get('x-stackmixer-trace') ?? undefined
    result.service = res.headers.get('x-stackmixer-service') ?? undefined
    result.variant = res.headers.get('x-stackmixer-variant') ?? undefined
    result.forwarded = res.headers.get('x-stackmixer-forwarded') === '1'
    result.status = res.status
    const data = await readResponse(res)
    result.durationMs = Math.round((performance.now() - start) * 10) / 10
    if (typeof data !== 'string') result.response = excerpt(data, fields)
    for (const [name, selector] of Object.entries(step.capture || {})) {
      const value = select(data, selector)
      if (value === undefined) throw new Problem(`Missing ${selector} for capture "${name}"`)
      vars.set(name, value)
    }
    result.assertions = step.expect.map((rule) => evaluate(rule, result, data, vars, fields))
    result.passed = result.assertions.every((a) => a.passed)
  } catch (e) {
    result.durationMs = Math.round((performance.now() - start) * 10) / 10
    result.error = ctx.signal.aborted
      ? 'Run cancelled'
      : deadline.aborted
        ? 'Step timed out'
        : e instanceof Problem
          ? e.message
          : 'Could not complete the local request'
  }
  return result
}

/** Runs are intentionally sequential. Captures and routing pins never escape this run. */
export async function runScenario(ctx: Context): Promise<Run> {
  const { mix, gateway, scenario } = ctx
  const id = randomUUID()
  const pin = gateway.pin(mix, id)
  const vars: Variables = new Map([['runId', id]])
  const run: Run = {
    id,
    at: Date.now(),
    scenario: scenario.id,
    name: scenario.name,
    sources: ctx.sources,
    mix: mix.id,
    mixName: mix.name,
    revision: mix.revision,
    routes: { ...mix.routes },
    faults: mix.faults,
    steps: [],
    passed: false,
    durationMs: 0,
    group: ctx.group
  }
  const start = performance.now()
  try {
    for (const step of scenario.steps) {
      const result = await executeStep(ctx, step, vars, pin.key)
      run.steps.push(result)
      if (!result.passed) break
    }
    run.passed = run.steps.length === scenario.steps.length && run.steps.every((s) => s.passed)
    if (run.passed && ctx.verifyServices) {
      const missed = ctx.verifyServices.filter(
        (s) =>
          !run.steps.some((step) => step.forwarded && step.service === s && step.variant === mix.routes[s])
      )
      if (missed.length) {
        run.unverified = missed
        run.passed = false
      }
    }
    run.durationMs = Math.round((performance.now() - start) * 10) / 10
    return run
  } finally {
    pin.release()
  }
}
