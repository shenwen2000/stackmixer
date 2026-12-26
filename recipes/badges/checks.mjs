import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const build = readFileSync(new URL('build.json', import.meta.url))
createServer((req, res) => {
  if (req.url !== '/checks/latest') return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(build)
}).listen(Number(process.env.PORT), process.env.HOST)
