import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const [, , service, variant] = process.argv
const storefront = service === 'storefront' && readFileSync(new URL('./shop.html', import.meta.url))
const product = { sku: 'orbit-01', name: 'Orbit One', priceCents: 12900 }

// Agent A keeps the original price and adds a friendlier money object in dollars.
if (variant === 'money') product.money = { currency: 'USD', amount: 129, unit: 'dollars' }

function quote({ product, coupon, shippingCents = 0 }) {
  // Agent B prefers the new field when present, but assumes both values are cents.
  let price = product.priceCents
  if (variant === 'coupon') price = product.money?.amount ?? product.priceCents
  if (variant === 'compat' && product.money?.unit === 'dollars')
    price = Math.round(product.money.amount * 100)
  const discount = coupon === 'ORBIT20' ? 0.2 : 0
  const totalCents = Math.round(price * (1 - discount)) + shippingCents
  return { subtotalCents: price, discountPercent: discount * 100, shippingCents, totalCents }
}

const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  function reply(status, data) {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(data))
    if (path !== '/health') console.log(req.method, path, status)
  }
  if (path === '/health') return reply(200, { ok: true })
  if (storefront && path === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(storefront)
    return
  }
  if (service === 'catalog' && path === '/orbit-01') return reply(200, { product })
  if (service === 'shipping' && path === '/standard') return reply(200, { costCents: 0, days: 3 })
  if (service === 'checkout' && path === '/quote' && req.method === 'POST') {
    let text = ''
    for await (const chunk of req) {
      text += chunk
      if (text.length > 8192) return reply(413, { error: 'Request too large' })
    }
    try {
      const input = JSON.parse(text)
      if (input.coupon && input.coupon !== 'ORBIT20') return reply(422, { error: 'Unknown coupon' })
      const result = quote(input)
      if (!Number.isSafeInteger(result.totalCents)) throw new Error()
      console.log(`Quoted ${input.product.sku} at ${result.totalCents} cents`)
      return reply(200, result)
    } catch {
      return reply(400, { error: 'Invalid product' })
    }
  }
  reply(404, { error: 'Not found' })
})
server.listen(Number(process.env.PORT), '127.0.0.1', () => {
  console.log(`${service}/${variant} listening at 127.0.0.1:${server.address().port}`)
})
