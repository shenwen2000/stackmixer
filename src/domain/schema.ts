import { z } from 'zod'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const id = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,47}$/, 'Use a lowercase slug (1–48 characters).')
  .refine((value) => !['constructor', 'prototype'].includes(value), 'Reserved identifier')
const label = z.string().trim().min(1).max(80)
const port = z.number().int().min(1).max(65535)
const localPath = z
  .string()
  .max(2048)
  .regex(/^\/(?!\/)[^\s\\#\x00-\x1f]*$/, 'Use an absolute, local path such as /api/health')
const command = z.array(z.string().max(4096)).min(1).max(128)
const selector = z
  .string()
  .max(300)
  .regex(/^\$(?:\.[A-Za-z0-9_-]+|\[\d+\])*$/, 'Use $.field or $.list[0].field')
const env = z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(4096))
const origin = z
  .string()
  .regex(
    /^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}\/?$/,
    'Only http://127.0.0.1:PORT or http://localhost:PORT is supported'
  )
  .refine((s) => Number(s.match(/:(\d+)\/?$/)?.[1]) <= 65535, 'Invalid port number')

const variantFields = {
  id,
  label: label.optional(),
  cwd: z.string().min(1).max(2048).optional(),
  health: localPath.optional()
}

export const variantSchema = z.union([
  z.strictObject({ ...variantFields, url: origin }),
  z.strictObject({
    ...variantFields,
    command,
    env: env.optional(),
    port: port.optional(),
    startupMs: z.number().int().min(250).max(180000).optional(),
    restart: z.enum(['never', 'on-failure']).optional()
  })
])

export const serviceSchema = z.strictObject({
  id,
  name: label,
  path: z
    .string()
    .max(256)
    .regex(
      /^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/,
      'Use / or a prefix such as /api/orders without a trailing slash'
    ),
  stripPrefix: z.boolean().optional(),
  dependsOn: z.array(id).max(32).optional(),
  variants: z.array(variantSchema).min(1).max(32)
})

const faultSchema = z
  .strictObject({
    delayMs: z.number().int().min(0).max(15000).optional(),
    status: z.number().int().min(400).max(599).optional()
  })
  .refine((fault) => !!fault.delayMs || !!fault.status, 'Set a delay or status')

export const mixSchema = z.strictObject({
  id,
  name: label,
  routes: z.record(id, id),
  faults: z.record(id, faultSchema).optional(),
  port: port.optional()
})

const checkSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('status'), value: z.number().int().min(100).max(599) }),
  z.strictObject({ op: z.literal('equals'), path: selector, value: z.json() }),
  z.strictObject({ op: z.literal('exists'), path: selector }),
  z.strictObject({ op: z.literal('contains'), path: selector, value: z.string().max(1024) }),
  z.strictObject({ op: z.literal('underMs'), value: z.number().int().min(1).max(60000) })
])
export const stepSchema = z
  .strictObject({
    name: label,
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']),
    path: localPath,
    json: z.json().optional(),
    capture: z
      .record(
        z
          .string()
          .regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/)
          .refine((k) => k !== 'runId', 'runId is reserved'),
        selector
      )
      .optional(),
    expect: z.array(checkSchema).min(1).max(32),
    timeoutMs: z.number().int().min(50).max(60000).optional()
  })
  .refine(
    (s) => s.json === undefined || (s.method !== 'GET' && s.method !== 'HEAD'),
    'GET and HEAD cannot send a JSON body'
  )
export const scenarioSchema = z.strictObject({
  id,
  name: label,
  description: z.string().max(500).optional(),
  steps: z.array(stepSchema).min(1).max(32)
})

export const fileShape = z.strictObject({
  $schema: z.string().optional(),
  version: z.literal(1),
  name: label,
  services: z.array(serviceSchema).min(1).max(32),
  mixes: z.array(mixSchema).min(1).max(24),
  scenarios: z.array(scenarioSchema).max(100).optional(),
  redact: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
  redactPaths: z.array(localPath).max(32).optional()
})

export type Config = z.infer<typeof fileShape>
export type Variant = z.infer<typeof variantSchema>
export type Service = z.infer<typeof serviceSchema>
export type Mix = z.infer<typeof mixSchema>
export type Scenario = z.infer<typeof scenarioSchema>
export type Step = z.infer<typeof stepSchema>
export type Rule = z.infer<typeof checkSchema>
export type Json = z.infer<ReturnType<typeof z.json>>
export type Fault = z.infer<typeof faultSchema>

export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message)
  }
}

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  throw new Problem(
    parsed.error.issues
      .slice(0, 6)
      .map((i) => `${i.path.join('.') || 'Input'} · ${i.message}`)
      .join('\n')
  )
}

function unique(values: (string | number)[], what: string) {
  const seen = new Set<string | number>()
  for (const key of values) {
    if (seen.has(key)) throw new Problem(`Duplicate ${what} "${key}"`)
    seen.add(key)
  }
}

export function validateMix(services: Service[], mix: Mix) {
  for (const service of services) {
    if (!service.variants.some((v) => v.id === mix.routes[service.id])) {
      throw new Problem(`Mix "${mix.id}" needs a valid variant for ${service.id}`)
    }
  }
  for (const service of [...Object.keys(mix.routes), ...Object.keys(mix.faults ?? {})]) {
    if (!services.some((s) => s.id === service)) throw new Problem(`Unknown service "${service}"`)
  }
  return mix
}

/** Parallelism is allowed inside a wave. A dependency is always in an earlier wave. */
export function startupWaves(services: Service[]): Service[][] {
  const done = new Set<string>()
  const waves: Service[][] = []
  while (done.size < services.length) {
    const wave = services.filter((s) => !done.has(s.id) && s.dependsOn?.every((d) => done.has(d)) !== false)
    if (!wave.length) {
      throw new Problem(
        `Missing or circular dependency involving ${services
          .filter((s) => !done.has(s.id))
          .map((s) => s.id)
          .join(', ')}`
      )
    }
    waves.push(wave)
    for (const s of wave) done.add(s.id)
  }
  return waves
}

export function parseConfig(input: unknown): Config {
  const config = parse(fileShape, input)
  unique(
    config.services.map((s) => s.id),
    'service'
  )
  unique(
    config.services.map((s) => s.path),
    'route prefix'
  )
  unique(
    config.mixes.map((m) => m.id),
    'mix'
  )
  unique(
    (config.scenarios ?? []).map((s) => s.id),
    'scenario'
  )
  const ports = config.mixes.flatMap((m) => (m.port ? [m.port] : []))
  const externalPorts = new Set<number>()
  let size = 0
  for (const s of config.services) {
    unique(
      s.variants.map((v) => v.id),
      `variant in ${s.id}`
    )
    for (const v of s.variants) {
      size++
      if ('url' in v) externalPorts.add(Number(new URL(v.url).port || 80))
      if ('command' in v) {
        if (!v.command[0].trim()) throw new Problem(`Empty command for ${v.id}`)
        if (v.port) ports.push(v.port)
      }
    }
  }
  if (size > 96) throw new Problem('This workspace exceeds 96 service variants.')
  unique([...ports, ...externalPorts], 'listening port')
  startupWaves(config.services)
  for (const mix of config.mixes) validateMix(config.services, mix)
  return config
}

export function readConfig(filename = 'stackmixer.json') {
  const file = resolve(filename)
  try {
    const raw: string = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    if (raw.length > 2 * 1024 * 1024) throw new Problem('Config exceeds 2 MiB')
    return parseConfig(JSON.parse(raw))
  } catch (error) {
    throw new Problem(`${file}\n${error instanceof Error ? error.message : String(error)}`)
  }
}
