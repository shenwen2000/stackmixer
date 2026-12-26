import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { setTimeout as wait } from 'node:timers/promises'
import { Problem, startupWaves, type Config, type Variant } from '../domain/schema.js'
import type { Instance, Log, Phase } from '../domain/models.js'
import { cleanLog } from '../domain/privacy.js'
import { inspectGit } from './git.js'
import { checkFree, host, Ports, probe } from './network.js'

type Output = (entry: Log) => void
type Command = Extract<Variant, { command: string[] }>
type Action = 'start' | 'stop' | 'restart' | 'probe'

function argv(command: string[], port: number) {
  const [program, ...args] = command.map((text) =>
    text.replaceAll('{port}', String(port)).replaceAll('{host}', host)
  )
  if (program === 'node') return [process.execPath, ...args]
  // Avoid passing user-supplied arguments through cmd.exe on Windows.
  if (process.platform === 'win32' && ['npm', 'npm.cmd'].includes(program)) {
    const npm = [
      process.env.npm_execpath,
      resolve(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
    ].find((p) => p?.endsWith('npm-cli.js') && existsSync(p))
    if (!npm) throw new Error('Cannot find npm-cli.js. Use a direct Node command instead.')
    return [process.execPath, npm, ...args]
  }
  return [program, ...args]
}

function pipeLines(stream: NodeJS.ReadableStream, log: (text: string) => void) {
  const decoder = new StringDecoder('utf8')
  let tail = ''
  stream.on('data', (data: Buffer) => {
    const parts = (tail + decoder.write(data)).split(/\r?\n|\r/)
    tail = (parts.pop() || '').slice(-4096)
    for (const line of parts.slice(0, 100)) if (line.trim()) log(line)
    if (parts.length > 100) log('[batch truncated]')
  })
  stream.on('end', () => {
    tail += decoder.end()
    if (tail.trim()) log(tail)
  })
}

async function endTree(child: ChildProcess) {
  const pid = child.pid
  if (!pid || child.exitCode !== null || child.signalCode) return
  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  if (process.platform === 'win32') {
    await new Promise<void>((done) =>
      execFile(
        'taskkill.exe',
        ['/PID', String(pid), '/T', '/F'],
        { windowsHide: true, timeout: 4000 },
        (error) => {
          if (error && child.exitCode === null && !child.signalCode) child.kill()
          done()
        }
      )
    )
  } else {
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
  await Promise.race([exited, wait(1700, undefined, { ref: false })])
  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* The group exited cleanly. */
    }
  }
}

class Slot {
  readonly state: Instance
  private child?: ChildProcess
  private probing = false
  private stopping = false
  private generation = 0
  private retries = 0
  private retryTimer?: ReturnType<typeof setTimeout>
  private interrupt?: AbortController
  private action?: Promise<void>
  private readonly cwd: string
  constructor(
    root: string,
    readonly service: string,
    readonly variant: Variant,
    private readonly ports: Ports,
    private readonly log: (kind: Log['kind'], message: string) => void,
    private readonly notify: () => void,
    private readonly gitEnabled: boolean
  ) {
    this.cwd = resolve(root, variant.cwd ?? '.')
    this.state = {
      service,
      variant: variant.id,
      label: variant.label || variant.id,
      phase: 'idle',
      managed: 'command' in variant,
      url: 'url' in variant ? new URL(variant.url).origin : '',
      restarts: 0,
      checks: 0
    }
  }

  async updateGit() {
    if (this.gitEnabled && ('command' in this.variant || this.variant.cwd)) {
      this.state.git = await inspectGit(this.cwd)
    }
  }

  private phase(phase: Phase, message?: string) {
    if (this.state.phase === phase && message === this.state.problem) return
    this.state.phase = phase
    this.state.problem = message
    this.log('system', message ? `${phase} · ${message}` : phase)
    this.notify()
  }

  async health() {
    if (
      this.probing ||
      this.stopping ||
      !this.state.url ||
      !['ready', 'unhealthy'].includes(this.state.phase)
    )
      return
    this.probing = true
    try {
      const gen = this.generation
      const p = await probe(this.state.url, this.variant.health)
      if (gen !== this.generation || this.stopping || this.state.phase === 'crashed') return
      this.state.latencyMs = p.ms
      this.state.checks++
      this.phase(p.ok ? 'ready' : 'unhealthy', p.message)
    } finally {
      this.probing = false
    }
  }

  private onExit(child: ChildProcess, message: string, failed: boolean) {
    if (this.child !== child) return
    this.child = undefined
    delete this.state.pid
    if (this.stopping) return
    this.phase('crashed', message)
    const v = this.variant
    if ('command' in v && v.restart === 'on-failure' && failed && this.retries < 3) {
      const delay = 500 * 2 ** this.retries++
      this.log('system', `Retry ${this.retries}/3 in ${delay}ms`)
      this.retryTimer = setTimeout(() => {
        void this.perform('start', true).catch(() => {})
      }, delay)
    }
  }

  private async launchManaged(v: Command, signal: AbortSignal) {
    const port = this.state.url
      ? Number(new URL(this.state.url).port || 80)
      : (v.port ?? (await this.ports.choose()))
    this.state.url = `http://${host}:${port}`
    await checkFree(port)
    if (signal.aborted) return
    const [bin, ...args] = argv(v.command, port)
    const child = spawn(bin, args, {
      cwd: this.cwd,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...v.env,
        HOST: host,
        PORT: String(port),
        STACKMIXER_SERVICE: this.service,
        STACKMIXER_VARIANT: v.id
      }
    })
    this.child = child
    this.state.pid = child.pid
    this.state.startedAt = Date.now()
    child.once('error', (e) => this.onExit(child, e.message, true))
    child.once('exit', (code, sig) => this.onExit(child, `Exited (${sig ?? code})`, code !== 0))
    pipeLines(child.stdout, (text) => this.log('stdout', text))
    pipeLines(child.stderr, (text) => this.log('stderr', text))
    const until = Date.now() + (v.startupMs ?? 12000)
    while (this.child === child && !signal.aborted) {
      const p = await probe(this.state.url, v.health, 800)
      if (this.child !== child || signal.aborted) return
      this.state.checks++
      this.state.latencyMs = p.ms
      if (p.ok) {
        this.phase('ready')
        return
      }
      if (Date.now() >= until) {
        this.phase('unhealthy', `Startup timed out · ${p.message}`)
        return
      }
      await wait(110, undefined, { signal }).catch(() => {})
    }
  }

  private async launch() {
    if (this.stopping || this.child || this.state.phase === 'ready') return
    this.generation++
    this.interrupt = new AbortController()
    const signal = this.interrupt.signal
    this.phase('starting')
    try {
      if ('command' in this.variant) await this.launchManaged(this.variant, signal)
      else {
        const p = await probe(this.state.url, this.variant.health)
        if (signal.aborted) return
        this.state.latencyMs = p.ms
        this.state.checks++
        this.phase(p.ok ? 'ready' : 'unhealthy', p.message)
      }
    } catch (error) {
      if (!signal.aborted) this.phase('crashed', error instanceof Error ? error.message : String(error))
    }
  }

  async stop() {
    clearTimeout(this.retryTimer)
    this.stopping = true
    this.generation++
    this.interrupt?.abort()
    if (this.child) {
      this.phase('stopping')
      await endTree(this.child)
    }
    this.child = undefined
    delete this.state.pid
    delete this.state.startedAt
    this.phase('stopped')
  }

  async perform(action: Action, automatic = false) {
    if (this.action) throw new Problem('Another action is running for this variant.', 409)
    if (action !== 'probe' && !this.state.managed)
      throw new Problem('This variant is managed outside StackMixer.')
    this.action = (async () => {
      if (action === 'probe') {
        await Promise.all([this.health(), this.updateGit()])
        return
      }
      clearTimeout(this.retryTimer)
      if (!automatic) this.retries = 0
      if (action !== 'start') await this.stop()
      if (action === 'stop') return
      if (automatic || action === 'restart') this.state.restarts++
      this.stopping = false
      await Promise.all([this.launch(), this.updateGit()])
    })()
    try {
      await this.action
    } finally {
      this.action = undefined
      this.notify()
    }
  }

  async init() {
    await Promise.all([this.launch(), this.updateGit()])
  }
  async dispose() {
    this.interrupt?.abort()
    await this.action?.catch(() => {})
    await this.stop()
  }
}

export class Supervisor {
  private readonly slots = new Map<string, Slot>()
  private readonly waves: Slot[][]
  private timer?: ReturnType<typeof setInterval>
  private seq = 0
  private closed = false
  constructor(
    config: Config,
    root: string,
    write: Output,
    private readonly notify: () => void,
    gitEnabled = true
  ) {
    const reserved = config.mixes.map((m) => m.port || 0)
    for (const s of config.services) {
      for (const v of s.variants) reserved.push('url' in v ? Number(new URL(v.url).port || 80) : v.port || 0)
    }
    const ports = new Ports(reserved)
    this.waves = startupWaves(config.services).map((wave) =>
      wave.flatMap((service) =>
        service.variants.map((variant) => {
          const item = new Slot(
            root,
            service.id,
            variant,
            ports,
            (kind, message) => {
              write({
                seq: ++this.seq,
                at: Date.now(),
                service: service.id,
                variant: variant.id,
                kind,
                message: cleanLog(message)
              })
            },
            notify,
            gitEnabled
          )
          this.slots.set(`${service.id}:${variant.id}`, item)
          return item
        })
      )
    )
  }
  async start() {
    for (const wave of this.waves) {
      if (this.closed) return
      await Promise.all(wave.map((s) => s.init()))
    }
    if (this.closed) return
    this.timer = setInterval(() => {
      for (const slot of this.slots.values()) void slot.health()
    }, 5000)
    this.timer.unref()
  }
  get(service: string, variant: string) {
    const slot = this.slots.get(`${service}:${variant}`)
    if (!slot) throw new Problem(`Unknown variant ${service}/${variant}`, 404)
    return slot.state
  }
  all() {
    return Array.from(this.slots.values(), (slot) => slot.state)
  }
  async run(service: string, variant: string, action: Action) {
    this.get(service, variant)
    if (this.closed) throw new Problem('Workspace is closing', 409)
    return this.slots.get(`${service}:${variant}`)!.perform(action)
  }
  async refreshGit() {
    await Promise.all([...this.slots.values()].map((s) => s.updateGit()))
    this.notify()
  }
  async close() {
    this.closed = true
    clearInterval(this.timer)
    for (const wave of [...this.waves].reverse()) await Promise.all(wave.map((s) => s.dispose()))
  }
}
