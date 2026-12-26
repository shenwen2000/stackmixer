import { parseConfig, Problem, type Config, type Service } from './schema.js'

export function quickConfig(specs: string[]): Config {
  const items = new Map<string, Service>()
  const syntax = 'Expected service@variant:port[:/path], for example web:5173 api@main:3000 api@branch:3001.'
  if (!specs.length) throw new Problem(syntax)
  for (const spec of specs) {
    const parsed = /^([a-z][a-z0-9_-]*)(?:@([a-z][a-z0-9_-]*))?:(\d{1,5})(?::(\/.*))?$/.exec(spec)
    if (!parsed) throw new Problem(syntax)
    const [, name, label = 'main', port, prefix] = parsed
    const service = items.get(name) ?? {
      id: name,
      name,
      path: prefix || (items.size === 0 ? '/' : '/' + name),
      variants: []
    }
    if (prefix && service.path !== prefix)
      throw new Problem(`All variants of ${name} must use the same prefix.`)
    service.variants.push({ id: label, url: 'http://127.0.0.1:' + port })
    items.set(name, service)
  }
  const services = [...items.values()]
  const build = (candidate: boolean) =>
    Object.fromEntries(services.map((s) => [s.id, s.variants[candidate ? s.variants.length - 1 : 0].id]))
  return parseConfig({
    version: 1,
    name: 'Local services',
    services,
    mixes: [
      { id: 'baseline', name: 'Baseline', routes: build(false) },
      { id: 'combined', name: 'Candidate', routes: build(true) }
    ],
    scenarios: [
      {
        id: 'smoke',
        name: 'Home page returns 200',
        steps: [{ name: 'Home page', method: 'GET', path: '/', expect: [{ op: 'status', value: 200 }] }]
      }
    ]
  })
}
