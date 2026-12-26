import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { WebSocket, WebSocketServer } from 'ws'
import { Gateway, matchRoute } from '../dist/runtime/gateway.js'
import { listen, closeServer } from '../dist/runtime/network.js'

const services = [
  { id: 'site', path: '/' },
  { id: 'api', path: '/api' },
  { id: 'pricing', path: '/api/price', stripPrefix: true }
]

async function setup(t) {
  const traces = []
  let active = { id: 'mix', revision: 1, routes: { site: 'a', api: 'b', pricing: 'b' } }
  const upstream = createServer(async (req, res) => {
    const chunks = []
    for await (const data of req) chunks.push(data)
    if (req.url === '/delay') await wait(100)
    if (req.url === '/chunks') {
      res.write('one\n')
      await wait(100)
      res.end('two\n')
      return
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: 'http://' + req.headers.host + '/cart' }).end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json', 'x-stackmixer-mix': 'wrong' })
    res.end(JSON.stringify({ headers: req.headers, path: req.url, body: Buffer.concat(chunks).toString() }))
  })
  const server = new WebSocketServer({ server: upstream })
  server.on('connection', (s) => s.on('message', (data) => s.send('echo:' + data)))
  const url = 'http://127.0.0.1:' + (await listen(upstream))
  const gateway = new Gateway({
    lookup: (_, variant) => ({ phase: variant === 'dead' ? 'crashed' : 'ready', url }),
    current: () => active,
    config: { services, redactPaths: ['/users'] },
    record: (trace) => traces.push(trace)
  })
  await gateway.start()
  t.after(async () => {
    await gateway.close()
    for (const ws of server.clients) ws.terminate()
    server.close()
    await closeServer(upstream)
  })
  return {
    gateway,
    url: gateway.url,
    traces,
    active,
    change(update) {
      active = { ...active, ...update }
    }
  }
}

test('longest route respects path boundaries, query strings and optional stripping', () => {
  assert.equal(matchRoute(services, '/apiary').service.id, 'site')
  assert.equal(matchRoute(services, '/api/price?x=/').targetPath, '/?x=/')
  assert.equal(matchRoute(services, '/api/price/offer?x=2').targetPath, '/offer?x=2')
  assert.equal(matchRoute(services, '/api/foo').service.id, 'api')
  assert.equal(matchRoute(services.slice(1), '/other'), undefined)
  for (const path of ['//remote', 'http://other/', '/\\x'])
    assert.equal(matchRoute(services, path), undefined)
})

test('HTTP passes bodies through, filters diagnostic headers and never records query values', async (t) => {
  const { url, traces } = await setup(t)
  const res = await fetch(url + '/api/price/cart?id=private', {
    method: 'POST',
    headers: { 'x-stackmixer-service': 'imposter' },
    body: 'payload'
  })
  assert.equal(res.headers.get('x-stackmixer-mix'), 'mix')
  const data = await res.json()
  assert.equal(data.headers['x-stackmixer-service'], undefined)
  assert.equal(data.path, '/cart?id=private')
  assert.equal(data.body, 'payload')
  assert.equal(traces.length, 1)
  assert.equal(traces[0].id, res.headers.get('x-stackmixer-trace'))
  assert.equal(traces[0].service, 'pricing')
  assert.ok(traces[0].bytes > 0)
  assert.doesNotMatch(JSON.stringify(traces), /private|payload/)
  await (await fetch(url + '/users/private')).text()
  assert.equal(traces[1].path, '/[hidden]')
})

test('a mix change between stream chunks does not relabel the in-flight request', async (t) => {
  const { url, traces, change } = await setup(t)
  const res = await fetch(url + '/chunks')
  const reader = res.body.getReader()
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'one\n')
  change({ revision: 2, routes: { site: 'new' } })
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'two\n')
  await (await fetch(url + '/')).text()
  assert.deepEqual(
    traces.map((r) => [r.revision, r.variant]),
    [
      [1, 'a'],
      [2, 'new']
    ]
  )
})

test('scenario pins provide a consistent snapshot across requests', async (t) => {
  const { url, gateway, traces, active, change } = await setup(t)
  const pin = gateway.pin(active, 'case')
  const headers = { 'x-stackmixer-pin': pin.key }
  change({ revision: 2, routes: { site: 'new' } })
  const json = await (await fetch(url, { headers })).json()
  assert.equal(json.headers['x-stackmixer-pin'], undefined)
  assert.equal(traces[0].variant, 'a')
  assert.equal(traces[0].runId, 'case')
  pin.release()
  assert.equal((await fetch(url, { headers })).status, 409)
})

test('faults are scoped to a service and a stopped target returns a diagnostic 503', async (t) => {
  const { url, traces, change } = await setup(t)
  change({ faults: { api: { status: 429, delayMs: 20 } } })
  const denied = await fetch(url + '/api/items')
  assert.equal(denied.status, 429)
  assert.match(traces[0].fault, /429/)
  assert.ok(traces[0].durationMs >= 15)
  assert.equal((await fetch(url + '/')).status, 200)
  change({ routes: { site: 'dead' } })
  assert.equal((await fetch(url + '/')).status, 503)
})

test('absolute same-upstream redirects go back through the gateway', async (t) => {
  const { url } = await setup(t)
  const redirect = await fetch(url + '/api/price/redirect', { redirect: 'manual' })
  assert.equal(redirect.headers.get('location'), url + '/api/price/cart')
})

test('WebSocket upgrade and frames work through a stripped gateway path', async (t) => {
  const { url, traces } = await setup(t)
  const socket = new WebSocket(url.replace('http:', 'ws:') + '/api/price/socket')
  await once(socket, 'open')
  socket.send('hello')
  const [data] = await once(socket, 'message')
  assert.equal(data.toString(), 'echo:hello')
  assert.equal(traces[0].method, 'WS')
  assert.equal(traces[0].status, 101)
  socket.close()
  await once(socket, 'close')
})

test('rejects an unrelated Host before contacting the upstream', async (t) => {
  const { url, traces } = await setup(t)
  const req = request(url, { headers: { host: 'external.invalid' } })
  req.end()
  const [response] = await once(req, 'response')
  response.resume()
  assert.equal(response.statusCode, 421)
  assert.equal(traces.length, 0)
})
