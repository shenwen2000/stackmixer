import { createServer, type Server } from 'node:net'
import { request } from 'node:http'
import { Problem } from '../domain/schema.js'

export const host = '127.0.0.1'

export async function listen(server: Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    const failed = (err: Error) =>
      reject(new Problem(`Cannot listen on ${host}:${port} (${err.message})`, 409))
    server.once('error', failed)
    server.listen({ port, host, exclusive: true }, () => {
      server.off('error', failed)
      const bound = server.address()
      if (!bound || typeof bound === 'string') return reject(new Error('Missing TCP address'))
      resolve(bound.port)
    })
  })
}

export function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

/** Reserve unique candidates across the entire workspace, including stopped instances. */
export class Ports {
  readonly used = new Set<number>()
  constructor(reserved: number[]) {
    for (const p of reserved) this.used.add(p)
  }
  async choose() {
    for (let i = 0; i < 50; i++) {
      const probe = createServer()
      const port = await listen(probe)
      await closeServer(probe)
      if (this.used.has(port)) continue
      this.used.add(port)
      return port
    }
    throw new Problem('Failed to allocate another loopback port.')
  }
}

export async function checkFree(port: number) {
  const server = createServer()
  await listen(server, port)
  await closeServer(server)
}

export function probe(
  origin: string,
  path?: string,
  timeout = 1200
): Promise<{ ok: boolean; message?: string; ms: number }> {
  return new Promise((resolve) => {
    const start = performance.now()
    let settled = false
    const done = (ok: boolean, message?: string) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      resolve({ ok, message, ms: Math.round(performance.now() - start) })
    }
    const req = request(
      origin,
      {
        path: path || '/',
        method: path ? 'GET' : 'HEAD',
        agent: false,
        headers: { 'user-agent': 'StackMixer-Health/1' }
      },
      (res) => {
        const status = res.statusCode ?? 0
        const ok = !path || (status >= 200 && status < 400)
        done(ok, ok ? undefined : `HTTP ${status}`)
        res.destroy()
      }
    )
    const deadline = setTimeout(() => req.destroy(new Error('Health probe timed out')), timeout)
    req.on('error', (e) => done(false, e.message))
    req.end()
  })
}
