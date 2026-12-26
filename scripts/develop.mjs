import { createServer } from 'vite'
import { resolve } from 'node:path'
import { openWorkspace, readConfig, serveStudio } from '../dist/index.js'

const root = resolve('examples/orbit')
const app = await openWorkspace(readConfig(resolve(root, 'stackmixer.json')), { root, demo: true })
let studio, dev
async function close() {
  await dev?.close()
  await studio?.close()
  await app.close()
}
try {
  await app.sweep('baseline', 'checkout', [
    { service: 'catalog', variants: ['main', 'money'] },
    { service: 'checkout', variants: ['main', 'coupon'] }
  ])
  studio = await serveStudio(app)
  const port = 5173
  const host = '127.0.0.1:' + port
  dev = await createServer({
    server: {
      host: '127.0.0.1',
      port,
      strictPort: true,
      cors: false,
      proxy: {
        '/api': {
          target: studio.url,
          changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReq', (outgoing, req) => {
              if (
                req.headers.host === host &&
                (!req.headers.origin || req.headers.origin === 'http://' + host)
              ) {
                outgoing.setHeader('origin', studio.url)
              } else outgoing.setHeader('origin', 'null')
            })
          }
        }
      }
    }
  })
  await dev.listen()
  dev.printUrls()
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, close)
} catch (e) {
  await close()
  throw e
}
