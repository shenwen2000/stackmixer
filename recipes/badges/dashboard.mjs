import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { badge } from './badge.mjs'

const html = readFileSync(new URL('index.html', import.meta.url))

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    return res.end(html)
  }
  if (req.method !== 'POST' || req.url !== '/badge') return res.writeHead(404).end()
  try {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 16384) return res.writeHead(413).end()
    }
    const { build } = JSON.parse(body)
    if (typeof build?.state !== 'string') return res.writeHead(400).end()
    const state = badge(build)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ state }))
  } catch {
    res.writeHead(400).end()
  }
}).listen(Number(process.env.PORT), process.env.HOST)
