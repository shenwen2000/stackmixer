import { randomUUID } from 'node:crypto'
import {
  createServer,
  request,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse
} from 'node:http'
import type { Duplex } from 'node:stream'
import type { Socket } from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'
import { cleanPath } from '../domain/privacy.js'
import type { ActiveMix, Instance, Trace } from '../domain/models.js'
import type { Config, Service } from '../domain/schema.js'
import { listen, closeServer, host } from './network.js'

interface Binding {
  mix: ActiveMix
  runId?: string
}
type Options = {
  config: Config
  current: () => ActiveMix
  lookup: (service: string, variant: string) => Instance
  record: (event: Trace) => void
}

const skipHeaders = new Set([
  'connection',
  'proxy-connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'expect'
])

function filterHeaders(msg: IncomingMessage) {
  const connection = (msg.headers.connection ?? '').split(',').map((s) => s.trim().toLowerCase())
  const out: OutgoingHttpHeaders = Object.create(null)
  for (const [key, value] of Object.entries(msg.headers)) {
    if (skipHeaders.has(key) || connection.includes(key) || key.startsWith('x-stackmixer-')) continue
    out[key] = value
  }
  return out
}

export function matchRoute(services: Service[], raw: string) {
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return undefined
  const question = raw.indexOf('?')
  const path = question < 0 ? raw : raw.slice(0, question)
  const query = question < 0 ? '' : raw.slice(question)
  let service: Service | undefined
  for (const s of services) {
    if (s.path === '/' || path === s.path || path.startsWith(s.path + '/')) {
      if (!service || service.path.length < s.path.length) service = s
    }
  }
  if (!service) return undefined
  const targetPath =
    service.stripPrefix && service.path !== '/' ? path.slice(service.path.length) || '/' : path
  return { service, targetPath: targetPath + query }
}

function responseHead(status: number, headers: OutgoingHttpHeaders) {
  const lines = Object.entries(headers).flatMap(([key, v]) =>
    (Array.isArray(v) ? v : [v]).map((value) => `${key}: ${value}`)
  )
  return [
    `HTTP/1.1 ${status} ${status === 101 ? 'Switching Protocols' : 'Proxy error'}`,
    ...lines,
    '',
    ''
  ].join('\r\n')
}

export class Gateway {
  private readonly server = createServer()
  private readonly sockets = new Set<Socket>()
  private readonly pins = new Map<string, Binding>()
  private readonly abort = new AbortController()
  url = ''

  constructor(private readonly options: Options) {
    this.server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.once('close', () => this.sockets.delete(socket))
    })
    this.server.on('request', (req, res) => this.forward(req, res))
    this.server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => socket.destroy())
      if (req.headers.upgrade?.toLowerCase() !== 'websocket') {
        socket.destroy()
        return
      }
      this.forward(req, undefined, { socket, head })
    })
  }

  async start(port?: number) {
    const actual = await listen(this.server, port)
    this.url = `http://${host}:${actual}`
    return this.url
  }

  /** Pins are scoped to one run. Neither the pin nor the runner's key reaches upstream. */
  pin(mix: ActiveMix, runId: string) {
    const key = randomUUID()
    this.pins.set(key, { mix: structuredClone(mix), runId })
    return { key, release: () => this.pins.delete(key) }
  }

  private forward(req: IncomingMessage, res?: ServerResponse, ws?: { socket: Duplex; head: Buffer }) {
    const started = performance.now()
    const raw = req.url || '/'
    const response = res || ws!.socket
    const error = (status: number, message: string) => {
      if (res?.headersSent || response.destroyed) {
        response.destroy()
        return
      }
      const body = JSON.stringify({ error: message, source: 'stackmixer' })
      const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' }
      if (res) res.writeHead(status, headers).end(body)
      else ws!.socket.end(responseHead(status, headers) + body)
    }
    const authority = new URL(this.url).host
    if (req.headers.host !== authority && req.headers.host !== authority.replace(host, 'localhost')) {
      error(421, 'Use the local preview URL.')
      return
    }
    const pin = req.headers['x-stackmixer-pin']
    const binding = typeof pin === 'string' ? this.pins.get(pin) : undefined
    if (pin && !binding) {
      error(409, 'This test run has expired.')
      return
    }
    const mix = binding?.mix ?? this.options.current()
    const route = matchRoute(this.options.config.services, raw)
    if (!route) {
      error(404, 'No service owns this path.')
      return
    }
    const { service, targetPath } = route
    const variant = mix.routes[service.id]
    const instance = this.options.lookup(service.id, variant)
    const fault = mix.faults?.[service.id]
    const trace: Trace = {
      id: randomUUID(),
      at: Date.now(),
      mix: mix.id,
      revision: mix.revision,
      service: service.id,
      variant,
      target: instance.url,
      method: ws ? 'WS' : req.method || 'GET',
      path: cleanPath(raw, this.options.config),
      status: 0,
      durationMs: 0,
      bytes: 0,
      runId: binding?.runId,
      fault:
        fault &&
        [fault.delayMs ? `+${fault.delayMs}ms` : '', fault.status ? `HTTP ${fault.status}` : '']
          .filter(Boolean)
          .join(' · '),
      commit: instance.git?.commit
    }
    let recorded = false
    const finish = (status: number, problem?: string) => {
      if (recorded) return
      recorded = true
      trace.durationMs = Math.round((performance.now() - started) * 10) / 10
      trace.status = status
      trace.error = problem
      this.options.record({ ...trace })
    }
    const fail = (status: number, message: string) => {
      if (recorded) return
      finish(status, message)
      error(status, message)
    }
    const meta = {
      'x-stackmixer-trace': trace.id,
      'x-stackmixer-mix': mix.id,
      'x-stackmixer-revision': String(mix.revision),
      'x-stackmixer-service': service.id,
      'x-stackmixer-variant': variant
    }
    for (const [key, value] of Object.entries(meta)) res?.setHeader(key, value)
    response.once('close', () => {
      if (!recorded) finish(499, 'Client disconnected')
    })

    const send = () => {
      if (recorded || response.destroyed || this.abort.signal.aborted) return
      if (fault?.status) {
        fail(fault.status, 'Injected response')
        return
      }
      if (instance.phase !== 'ready' || !trace.target) {
        fail(503, `${service.id}/${variant} is ${instance.phase}`)
        return
      }
      const target = new URL(trace.target)
      const headers = filterHeaders(req)
      headers.host = target.host
      headers['x-forwarded-host'] = req.headers.host
      headers['x-forwarded-proto'] = 'http'
      headers['x-forwarded-for'] = host
      if (ws) {
        headers.connection = 'Upgrade'
        headers.upgrade = 'websocket'
      }
      const upstream = request(target, {
        method: req.method,
        path: targetPath,
        headers,
        agent: false,
        timeout: 30000
      })
      upstream.on('timeout', () => {
        upstream.destroy()
        fail(504, 'Upstream timed out')
      })
      upstream.on('error', () => fail(502, 'Unable to reach the selected upstream'))
      response.once('close', () => upstream.destroy())
      upstream.on('response', (source) => {
        const status = source.statusCode || 502
        if (!res) {
          source.destroy()
          fail(status, 'WebSocket upgrade rejected')
          return
        }
        const out = filterHeaders(source)
        if (typeof out.location === 'string' && out.location.startsWith(target.origin + '/')) {
          out.location =
            this.url +
            (service.stripPrefix && service.path !== '/' ? service.path : '') +
            out.location.slice(target.origin.length)
        }
        res.setHeader('x-stackmixer-forwarded', '1')
        res.writeHead(status, out)
        res.flushHeaders()
        source.on('data', (data: Buffer) => {
          trace.bytes += data.byteLength
        })
        source.once('error', () => fail(502, 'Upstream closed before completing its response'))
        res.once('finish', () => finish(status))
        res.once('close', () => source.destroy())
        source.pipe(res)
      })
      upstream.on('upgrade', (source, peer, peerHead) => {
        if (!ws || ws.socket.destroyed) {
          peer.destroy()
          return
        }
        peer.setTimeout(0)
        const out = { ...filterHeaders(source), ...meta, connection: 'Upgrade', upgrade: 'websocket' }
        ws.socket.write(responseHead(101, out))
        if (peerHead.length) ws.socket.write(peerHead)
        if (ws.head.length) peer.write(ws.head)
        peer.on('error', () => ws.socket.destroy())
        peer.once('close', () => ws.socket.destroy())
        ws.socket.once('close', () => peer.destroy())
        peer.pipe(ws.socket).pipe(peer)
        finish(101)
      })
      if (ws) upstream.end()
      else req.pipe(upstream)
    }
    const dispatch = () => {
      try {
        send()
      } catch {
        fail(502, 'Invalid upstream request')
      }
    }
    if (fault?.delayMs) {
      void pause(fault.delayMs, undefined, { signal: this.abort.signal }).then(dispatch, () => {})
    } else dispatch()
  }

  async close() {
    this.abort.abort()
    this.pins.clear()
    for (const socket of this.sockets) socket.destroy()
    if (this.server.listening) await closeServer(this.server)
  }
}
