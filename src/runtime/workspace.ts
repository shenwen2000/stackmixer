import { EventEmitter } from 'node:events'
import { isDeepStrictEqual } from 'node:util'
import { resolve } from 'node:path'
import {
  parse,
  parseConfig,
  mixSchema,
  scenarioSchema,
  Problem,
  validateMix,
  type Config,
  type Mix,
  type Scenario
} from '../domain/schema.js'
import type { ActiveMix, Axis, Feed, Log, Run, Snapshot, Sweep, Trace } from '../domain/models.js'
import { sweepMatrix } from '../lab/matrix.js'
import { runScenario } from '../lab/runner.js'
import { Gateway } from './gateway.js'
import { Store } from './store.js'
import { Supervisor } from './supervisor.js'

export const version = '0.1.0'

export type WorkspaceOptions = {
  root?: string
  database?: string
  demo?: boolean
  git?: boolean
}

export type Event =
  | { type: 'state' }
  | { type: 'trace'; value: Trace }
  | { type: 'log'; value: Log }
  | { type: 'run'; value: Run }
  | { type: 'sweep'; value: Sweep }
  | { type: 'clear' }

interface Channel {
  mix: ActiveMix
  gateway: Gateway
}

function definition(mix: ActiveMix): Mix {
  const { id, name, port, routes, faults } = mix
  return {
    id,
    name,
    ...(port ? { port } : {}),
    routes,
    ...(faults && Object.keys(faults).length ? { faults } : {})
  }
}

export class Workspace {
  readonly config: Config
  readonly store: Store
  readonly processes: Supervisor
  private readonly events = new EventEmitter<{ event: [Event] }>()
  private readonly channels = new Map<string, Channel>()
  private readonly pending = new Set<string>()
  private readonly recipes = new Map<string, Scenario>()
  private readonly jobs = new Map<AbortController, Promise<unknown>>()
  private readonly inUse = new Map<string, number>()
  private readonly logs: Log[] = []
  private readonly startedAt = Date.now()
  private readonly warnings: string[] = []
  private closed = false
  private stopping?: Promise<void>

  constructor(
    input: Config,
    readonly options: WorkspaceOptions = {}
  ) {
    this.config = parseConfig(input)
    this.events.setMaxListeners(50)
    this.store = new Store(options.database)
    this.processes = new Supervisor(
      this.config,
      resolve(options.root ?? '.'),
      (value) => {
        this.logs.unshift(value)
        if (this.logs.length > 600) this.logs.pop()
        this.emit({ type: 'log', value })
      },
      () => this.emit({ type: 'state' }),
      options.git ?? !options.demo
    )
  }

  private emit(event: Event) {
    if (!this.closed) this.events.emit('event', event)
  }
  subscribe(listener: (event: Event) => void) {
    this.events.on('event', listener)
    return () => {
      this.events.off('event', listener)
    }
  }

  async start() {
    for (const stored of this.store.recipes()) {
      if (!this.config.scenarios?.some((s) => s.id === stored.id))
        this.recipes.set(stored.id, parse(scenarioSchema, stored))
    }
    const overrides = new Map(this.store.latest().map((entry) => [entry.mix.id, entry]))
    const defaults = new Map(this.config.mixes.map((m) => [m.id, m]))
    const own = [...overrides.values()].filter((v) => v.source === 'studio').map((v) => v.mix.id)
    const ids = new Set([...defaults.keys(), ...own])
    for (const id of ids) {
      if (this.closed) throw new Problem('Startup cancelled')
      const initial = defaults.get(id)
      const override = overrides.get(id)
      let selected: Mix | undefined = initial
      const source = initial ? 'file' : 'studio'
      if (override && override.source === source && !override.followsManifest) {
        try {
          selected = validateMix(this.config.services, parse(mixSchema, override.mix))
        } catch {
          this.warnings.push(`Ignored stale routes for ${id}. Check the workspace manifest.`)
        }
      }
      if (!selected) continue
      if (initial) selected = { ...selected, port: initial.port }
      const changed =
        !override ||
        override.source !== source ||
        !isDeepStrictEqual(JSON.parse(JSON.stringify(selected)), override.mix)
      await this.attach(selected, (override?.revision ?? 0) + (changed ? 1 : 0), source, changed)
    }
    await this.processes.start()
  }

  private async attach(spec: Mix, revision: number, source: ActiveMix['source'], persist: boolean) {
    if (this.channels.size + this.pending.size >= 24) throw new Problem('Maximum 24 mixes per workspace.')
    if (this.channels.has(spec.id) || this.pending.has(spec.id))
      throw new Problem('That mix ID already exists.', 409)
    this.pending.add(spec.id)
    const gateway = new Gateway({
      config: this.config,
      current: () => this.channel(spec.id).mix,
      lookup: (s, v) => this.processes.get(s, v),
      record: (value) => {
        this.store.writeTrace(value)
        this.emit({ type: 'trace', value })
      }
    })
    try {
      const url = await gateway.start(spec.port)
      if (this.closed) throw new Problem('Workspace is closing', 409)
      const mix: ActiveMix = { ...spec, revision, url, source, changed: false }
      mix.changed = this.changed(mix)
      if (persist) this.store.save(definition(mix), revision, source, source === 'file' && !mix.changed)
      this.channels.set(mix.id, { gateway, mix })
      this.emit({ type: 'state' })
      return structuredClone(mix)
    } catch (e) {
      await gateway.close()
      throw e
    } finally {
      this.pending.delete(spec.id)
    }
  }

  private changed(mix: ActiveMix) {
    const original = this.config.mixes.find((m) => m.id === mix.id)
    return !!original && !isDeepStrictEqual(definition(mix), original)
  }

  private channel(id: string) {
    const result = this.channels.get(id)
    if (!result) throw new Problem(`Unknown mix ${id}`, 404)
    return result
  }
  mix(id: string) {
    return structuredClone(this.channel(id).mix)
  }
  history(id: string) {
    this.channel(id)
    return this.store.history(id)
  }

  async create(input: Mix) {
    const mix = validateMix(this.config.services, parse(mixSchema, input))
    if (mix.port) throw new Problem('Set fixed preview ports in the workspace manifest.')
    return this.attach(mix, (this.store.history(mix.id)[0]?.revision ?? 0) + 1, 'studio', true)
  }

  update(input: Mix, revision: number) {
    const validated = validateMix(this.config.services, parse(mixSchema, input))
    const channel = this.channel(validated.id)
    const previous = channel.mix
    if (previous.revision !== revision)
      throw new Problem('This mix changed in another tab. Refresh and try again.', 409)
    const next: ActiveMix = {
      ...validated,
      port: previous.port,
      revision: revision + 1,
      url: previous.url,
      source: previous.source,
      changed: false
    }
    next.changed = this.changed(next)
    this.store.save(definition(next), next.revision, next.source, next.source === 'file' && !next.changed)
    channel.mix = next
    this.emit({ type: 'state' })
    return structuredClone(next)
  }

  restore(id: string, revision: number, to?: number) {
    const entry =
      to === undefined
        ? this.config.mixes.find((m) => m.id === id)
        : this.history(id).find((e) => e.revision === to)?.mix
    if (!entry) throw new Problem('Requested revision does not exist.', 404)
    return this.update(entry, revision)
  }

  async remove(id: string, revision: number) {
    const channel = this.channel(id)
    if (revision !== channel.mix.revision || this.inUse.has(id))
      throw new Problem('Mix changed or is still in use.', 409)
    if (channel.mix.source === 'file')
      throw new Problem('File-backed mixes can only be removed in the workspace manifest.')
    this.channels.delete(id)
    this.store.drop(id)
    await channel.gateway.close()
    this.emit({ type: 'state' })
  }

  recipe(id: string) {
    const item = this.config.scenarios?.find((s) => s.id === id) ?? this.recipes.get(id)
    if (!item) throw new Problem(`Unknown scenario ${id}`, 404)
    return structuredClone(item)
  }
  saveRecipe(input: Scenario) {
    const item = parse(scenarioSchema, input)
    if (this.config.scenarios?.some((s) => s.id === item.id))
      throw new Problem('Duplicate the scenario to edit a manifest definition.', 409)
    if (!this.recipes.has(item.id) && this.recipes.size >= 100)
      throw new Problem('Maximum 100 custom scenarios.')
    this.store.saveRecipe(item)
    this.recipes.set(item.id, item)
    this.emit({ type: 'state' })
    return structuredClone(item)
  }
  removeRecipe(id: string) {
    if (!this.recipes.delete(id)) throw new Problem('Unknown custom scenario.', 404)
    this.store.dropRecipe(id)
    this.emit({ type: 'state' })
  }

  private async task<T>(
    mix: string,
    work: (signal: AbortSignal, channel: Channel) => Promise<T>
  ): Promise<T> {
    const channel = this.channel(mix)
    if (this.jobs.size >= 4 || this.closed) throw new Problem('Runner busy. Try again in a moment.', 429)
    const controller = new AbortController()
    const promise = work(controller.signal, channel)
    this.jobs.set(controller, promise)
    this.inUse.set(mix, (this.inUse.get(mix) ?? 0) + 1)
    this.emit({ type: 'state' })
    try {
      return await promise
    } finally {
      this.jobs.delete(controller)
      const left = this.inUse.get(mix)! - 1
      if (left) this.inUse.set(mix, left)
      else this.inUse.delete(mix)
      this.emit({ type: 'state' })
    }
  }

  private async play(
    mix: ActiveMix,
    scenario: Scenario,
    gateway: Gateway,
    signal: AbortSignal,
    group?: string,
    verifyServices?: string[]
  ) {
    const sources = Object.fromEntries(
      Object.entries(mix.routes).map(([service, id]) => {
        const { label, git } = this.processes.get(service, id)
        return [service, { label, branch: git?.branch, commit: git?.commit, dirty: git?.dirty }]
      })
    )
    const result = await runScenario({
      config: this.config,
      mix,
      scenario,
      gateway,
      group,
      signal,
      sources,
      verifyServices
    })
    this.store.writeRun(result)
    this.emit({ type: 'run', value: result })
    return result
  }

  run(mix: string, scenario: string) {
    return this.task(mix, (signal, channel) =>
      this.play(channel.mix, this.recipe(scenario), channel.gateway, signal)
    )
  }
  sweep(mix: string, scenario: string, axes: Axis[]) {
    return this.task(mix, async (signal, channel) => {
      const recipe = this.recipe(scenario)
      const value = await sweepMatrix(
        this.config,
        channel.mix,
        scenario,
        axes,
        (cell, group) =>
          this.play(
            cell,
            recipe,
            channel.gateway,
            signal,
            group,
            axes.map((a) => a.service)
          ),
        signal
      )
      this.store.writeSweep(value)
      this.emit({ type: 'sweep', value })
      return value
    })
  }
  cancel() {
    for (const controller of this.jobs.keys()) controller.abort()
  }
  clear() {
    this.store.clear()
    this.logs.length = 0
    this.emit({ type: 'clear' })
  }

  feed(): Feed {
    return { logs: this.logs.slice(0, 250), traces: this.store.traces(), runs: this.store.runs() }
  }
  snapshot(): Snapshot {
    return structuredClone({
      version,
      name: this.config.name,
      startedAt: this.startedAt,
      demo: !!this.options.demo,
      persistent: this.store.filename !== ':memory:',
      warnings: this.warnings,
      running: this.jobs.size,
      services: this.config.services.map(({ variants: _variants, ...s }) => s),
      instances: this.processes.all(),
      mixes: [...this.channels.values()].map((c) => c.mix),
      scenarios: [
        ...(this.config.scenarios || []).map((s) => ({ ...s, source: 'file' as const })),
        ...[...this.recipes.values()].map((s) => ({ ...s, source: 'studio' as const }))
      ]
    })
  }

  exportRecipes() {
    return {
      version: 1 as const,
      name: this.config.name,
      mixes: [...this.channels.values()].map(({ mix }) => {
        const recipe = definition(mix)
        delete recipe.port
        return recipe
      }),
      scenarios: this.snapshot().scenarios.map(({ source: _source, ...s }) => s)
    }
  }

  close() {
    return (this.stopping ??= this.shutdown())
  }
  private async shutdown() {
    this.closed = true
    this.cancel()
    await Promise.allSettled(this.jobs.values())
    await Promise.all([...this.channels.values()].map((c) => c.gateway.close()))
    await this.processes.close()
    this.store.close()
    this.events.removeAllListeners()
  }
}

export async function openWorkspace(config: Config, options: WorkspaceOptions = {}) {
  const app = new Workspace(config, options)
  try {
    await app.start()
    return app
  } catch (e) {
    await app.close()
    throw e
  }
}
