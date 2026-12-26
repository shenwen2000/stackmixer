import type { Config } from './schema.js'

const secret =
  /authorization|password|passwd|secret|token|cookie|api[-_]?key|session|credential|private[-_]?key|credit[-_]?card/i
export function cleanLog(text: string) {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\b(Bearer|Basic)\s+\S+/gi, '$1 [hidden]')
    .replace(
      /(\b(?:password|token|secret|session|authorization|cookie|api[_-]?key)\s*["']?\s*[=:]\s*["']?)[^\s"',;]+/gi,
      '$1[hidden]'
    )
    .slice(0, 2048)
}

export function cleanPath(path: string, config: Pick<Config, 'redactPaths'>) {
  const value = path.split(/[?#]/, 1)[0]
  if (config.redactPaths?.some((p) => value === p || value.startsWith(p.endsWith('/') ? p : p + '/')))
    return '/[hidden]'
  return value.slice(0, 500)
}

/** Used for diagnostic excerpts only, after assertions have evaluated the real response. */
export function redact(value: unknown, fields: string[] = [], depth = 0): unknown {
  if (depth > 10) return '…'
  if (typeof value === 'string') return cleanLog(value).slice(0, 500)
  if (Array.isArray(value)) return value.slice(0, 32).map((v) => redact(v, fields, depth + 1))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 60)
        .map(([key, v]) => [
          key,
          secret.test(key) || fields.some((f) => f.toLowerCase() === key.toLowerCase())
            ? '[hidden]'
            : redact(v, fields, depth + 1)
        ])
    )
  }
  return value
}

export function excerpt(value: unknown, fields: string[] = [], limit = 4096) {
  if (value === undefined) return '[missing]'
  const result = redact(value, fields)
  const text = JSON.stringify(result)
  return text.length > limit ? text.slice(0, limit) + '…' : result
}

export function sensitivePath(path: string, fields: string[] = []) {
  return path
    .split('.')
    .some((s) => secret.test(s) || fields.some((f) => s.toLowerCase() === f.toLowerCase()))
}
