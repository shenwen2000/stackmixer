import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { id, mixSchema, parse, Problem, scenarioSchema } from '../domain/schema.js'
import { closeServer, host, listen } from '../runtime/network.js'
import type { Event, Workspace } from '../runtime/workspace.js'

const revision = z.number().int().min(1)
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), mix: mixSchema }),
  z.strictObject({ action: z.literal('update'), mix: mixSchema, revision }),
  z.strictObject({ action: z.literal('restore'), id, revision, to: revision.optional() }),
  z.strictObject({ action: z.literal('remove'), id, revision }),
  z.strictObject({
    action: z.literal('process'),
    service: id,
    variant: id,
    operation: z.enum(['start', 'restart', 'stop', 'probe'])
  }),
  z.strictObject({ action: z.literal('git') }),
  z.strictObject({ action: z.literal('saveRecipe'), recipe: scenarioSchema }),
  z.strictObject({ action: z.literal('removeRecipe'), id }),
  z.strictObject({ action: z.literal('run'), mix: id, scenario: id }),
  z.strictObject({
    action: z.literal('sweep'),
    mix: id,
    scenario: id,
    axes: z
      .array(z.strictObject({ service: id, variants: z.array(id).min(2).max(24) }))
      .min(1)
      .max(4)
  }),
  z.strictObject({ action: z.literal('cancel') }),
  z.strictObject({ action: z.literal('clear') })
])
export type Command = z.infer<typeof command>

async function perform(app: Workspace, op: Command) {
  switch (op.action) {
    case 'create':
      return app.create(op.mix)
    case 'update':
      return app.update(op.mix, op.revision)
    case 'restore':
      return app.restore(op.id, op.revision, op.to)
    case 'remove':
      return app.remove(op.id, op.revision)
    case 'process':
      return app.processes.run(op.service, op.variant, op.operation)
    case 'git':
      return app.processes.refreshGit()
    case 'saveRecipe':
      return app.saveRecipe(op.recipe)
    case 'removeRecipe':
      return app.removeRecipe(op.id)
    case 'run':
      return app.run(op.mix, op.scenario)
    case 'sweep':
      return app.sweep(op.mix, op.scenario, op.axes)
    case 'cancel':
      return app.cancel()
    case 'clear':
      return app.clear()
  }
}

function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value ?? { ok: true }))
}

async function readCommand(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Problem('Send JSON.', 415)
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > 262144) {
      req.resume()
      throw new Problem('Command exceeds 256 KiB.', 413)
    }
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new Problem('Invalid JSON.')
  }
  return parse(command, body)
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.png': 'image/png'
}

export type StudioOptions = { port?: number; assets?: string }

export async function serveStudio(app: Workspace, options: StudioOptions = {}) {
  const assets = options.assets ?? fileURLToPath(new URL('../studio', import.meta.url))
  const clients = new Set<ServerResponse>()
  const server = createServer()
  const port = await listen(server, options.port)
  const url = `http://${host}:${port}`
  const authority = new URL(url).host

  const broadcast = (event: Event) => {
    if (clients.size === 0) return
    const data = `data: ${JSON.stringify(event)}\n\n`
    for (const client of clients) {
      if (client.writableLength > 2 * 1024 * 1024) client.destroy()
      else client.write(data)
    }
  }
  const unsubscribe = app.subscribe(broadcast)
  const heartbeat = setInterval(() => {
    for (const client of clients) client.write(': keepalive\n\n')
  }, 15000)
  heartbeat.unref()

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('x-frame-options', 'DENY')
    res.setHeader(
      'content-security-policy',
      [
        "default-src 'self'",
        "object-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "connect-src 'self'",
        'frame-src http://127.0.0.1:* http://localhost:*',
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "form-action 'self'"
      ].join('; ')
    )
    if (req.headers.host !== authority) throw new Problem('Use the local studio address.', 421)
    const path = req.url?.split('?', 1)[0] || '/'
    if (path.startsWith('/api/')) {
      if (req.headers.origin && req.headers.origin !== url) throw new Problem('Origin not allowed.', 403)
      const site = req.headers['sec-fetch-site']
      if (site && site !== 'same-origin' && site !== 'none') throw new Problem('Cross-origin request.', 403)
      if (path === '/api/events' && req.method === 'GET') {
        if (req.headers.accept !== 'text/event-stream') throw new Problem('Open via EventSource.', 406)
        if (clients.size >= 32) throw new Problem('Too many streaming clients.', 429)
        res.writeHead(200, { 'content-type': 'text/event-stream', connection: 'keep-alive' })
        res.write('retry: 1400\n\n')
        clients.add(res)
        res.once('close', () => clients.delete(res))
        return
      }
      if (req.headers['x-stackmixer'] !== 'studio') throw new Problem('Missing client header.', 403)
      if (req.method === 'GET') {
        if (path === '/api/state') return json(res, app.snapshot())
        if (path === '/api/feed') return json(res, app.feed())
        if (path === '/api/sweeps') return json(res, app.store.sweeps(5))
        if (path === '/api/export') return json(res, app.exportRecipes())
        if (path.startsWith('/api/history/')) return json(res, app.history(parse(id, path.slice(13))))
      }
      if (req.method === 'POST' && path === '/api/command')
        return json(res, await perform(app, await readCommand(req)))
      throw new Problem('Unknown API route.', 404)
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') throw new Problem('Method not allowed.', 405)
    const filename = path === '/' ? 'index.html' : path.slice(1)
    if (!/^(?:assets\/)?[A-Za-z0-9_-]+\.[a-z0-9]+$/.test(filename) || !mime[extname(filename)]) {
      throw new Problem('Unknown asset.', 404)
    }
    const data = await readFile(join(assets, filename)).catch(() => undefined)
    if (!data) throw new Problem('Studio assets missing. Run npm run build first.', 404)
    res.writeHead(200, { 'content-type': mime[extname(filename)] }).end(data)
  }
  server.on('request', (req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent || res.destroyed) return res.destroy()
      const problem = error instanceof Problem ? error : new Problem('Studio request failed.', 500)
      json(res, { error: problem.message }, problem.status)
    })
  })
  return {
    url,
    async close() {
      unsubscribe()
      clearInterval(heartbeat)
      for (const client of clients) client.end()
      clients.clear()
      const closing = closeServer(server)
      server.closeAllConnections()
      await closing
    }
  }
}
