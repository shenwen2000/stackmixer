import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ActiveMix, Feed, Instance, Run, Snapshot, Sweep, Trace } from '../../src/domain/models'
import type { Event } from '../../src/runtime/workspace'
import type { Mix, Scenario } from '../../src/domain/schema'
import { api, currentPage, definition, go, type Command, type Page } from './client'

export type Overlay =
  | { kind: 'palette' | 'connect' | 'clear' }
  | { kind: 'new'; from?: Mix }
  | { kind: 'settings' | 'history' | 'remove'; mix: ActiveMix }
  | { kind: 'variant'; mix: ActiveMix; service: string }
  | { kind: 'run'; run: Run }
  | { kind: 'trace'; trace: Trace }
  | { kind: 'instance'; item: Instance }
  | { kind: 'recipe'; item?: Scenario; duplicate?: boolean }

type Toast = { message: string; error: boolean }
interface Context {
  data: Snapshot
  feed: Feed
  sweeps: Sweep[]
  online: boolean
  page: Page
  zh: boolean
  dark: boolean
  toggleLanguage: () => void
  toggleTheme: () => void
  t: (en: string, zh: string) => string
  scenario: string
  selectScenario: (id: string) => void
  open: (modal: Overlay | null) => void
  overlay: Overlay | null
  toast?: Toast
  notify: (message: string, error?: boolean) => void
  action: <T = unknown>(op: Command) => Promise<T>
  execute: (fn: () => Promise<unknown> | void) => void
  update: (mix: ActiveMix, changes: Partial<Mix>) => Promise<ActiveMix>
  copy: (value: string) => void
  variant: (service: string, id: string) => Instance
  run: (mix: ActiveMix, inspect?: boolean) => Promise<Run>
}
const context = createContext<Context | null>(null)
export function useStudio() {
  const state = useContext(context)
  if (!state) throw new Error('Missing workspace')
  return state
}
type Theme = 'light' | 'dark'
const initialLang = () =>
  new URLSearchParams(location.search).get('lang') ||
  localStorage.getItem('language') ||
  navigator.language.slice(0, 2)
const initialTheme = () => (localStorage.getItem('theme') || 'light') as Theme

export function Provider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Snapshot>()
  const [feed, setFeed] = useState<Feed>({ traces: [], logs: [], runs: [] })
  const [sweeps, setSweeps] = useState<Sweep[]>([])
  const [online, setOnline] = useState(false)
  const [failed, setFailed] = useState(false)
  const [page, setPage] = useState(currentPage)
  const [language, setLanguage] = useState(initialLang)
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [overlay, open] = useState<Overlay | null>(null)
  const [toast, setToast] = useState<Toast>()
  const [selected, selectScenario] = useState('')
  const serial = useRef(0)
  const zh = language === 'zh'
  const t = (en: string, cn: string) => (zh ? cn : en)
  const notify = (message: string, error = false) => setToast({ message, error })
  const fail = (e: unknown) => notify(e instanceof Error ? e.message : String(e), true)
  const execute = (fn: () => Promise<unknown> | void) => {
    void Promise.resolve().then(fn).catch(fail)
  }
  const refresh = useCallback(async () => {
    const ticket = ++serial.current
    const incoming = await api<Snapshot>('state')
    if (ticket === serial.current) setData(incoming)
  }, [])

  useEffect(() => {
    const handle = () => {
      setPage(currentPage())
      open(null)
      window.scrollTo(0, 0)
    }
    const shortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        open({ kind: 'palette' })
      }
    }
    window.addEventListener('hashchange', handle)
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('hashchange', handle)
      window.removeEventListener('keydown', shortcut)
    }
  }, [])
  useEffect(() => {
    document.documentElement.lang = zh ? 'zh-CN' : 'en'
    document.documentElement.dataset.theme = theme
  }, [theme, zh])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(undefined), toast.error ? 6000 : 2400)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    let cancelled = false
    let loading = false
    let queue: Event[] = []
    let stateTimer = 0
    let flushTimer = 0
    const flush = () => {
      flushTimer = 0
      if (loading || !queue.length) return
      const batch = queue
      queue = []
      setFeed((previous) => {
        const result = { ...previous }
        for (const evt of batch) {
          switch (evt.type) {
            case 'log':
              result.logs = [evt.value, ...result.logs].slice(0, 500)
              break
            case 'trace':
              result.traces = [evt.value, ...result.traces].slice(0, 500)
              break
            case 'run':
              result.runs = [evt.value, ...result.runs].slice(0, 100)
              break
            case 'clear':
              result.logs = []
              result.traces = []
              result.runs = []
              break
          }
        }
        return result
      })
      for (const evt of batch) {
        if (evt.type === 'clear') setSweeps([])
        if (evt.type === 'sweep')
          setSweeps((prev) => [evt.value, ...prev.filter((s) => s.id !== evt.value.id)].slice(0, 5))
      }
    }
    const es = new EventSource('/api/events')
    es.onopen = () => {
      loading = true
      Promise.all([refresh(), api<Feed>('feed'), api<Sweep[]>('sweeps')])
        .then(([, next, matrices]) => {
          if (cancelled) return
          setFeed(next)
          setSweeps(matrices)
          setOnline(true)
          setFailed(false)
          queue = queue.filter((e) =>
            e.type === 'trace'
              ? !next.traces.some((r) => r.id === e.value.id)
              : e.type === 'run'
                ? !next.runs.some((r) => r.id === e.value.id)
                : e.type === 'log'
                  ? !next.logs.some((r) => r.seq === e.value.seq)
                  : true
          )
        })
        .catch(() => setFailed(true))
        .finally(() => {
          loading = false
          if (!cancelled) flush()
        })
    }
    es.onerror = () => {
      setOnline(false)
      setFailed(true)
    }
    es.onmessage = (msg) => {
      const evt = JSON.parse(msg.data) as Event
      if (evt.type === 'state') {
        if (!stateTimer)
          stateTimer = window.setTimeout(() => {
            stateTimer = 0
            void refresh().catch(() => setOnline(false))
          }, 120)
      } else {
        queue.push(evt)
        if (queue.length > 1500) queue.shift()
        if (!flushTimer) flushTimer = window.setTimeout(flush, 70)
      }
    }
    const poll = window.setInterval(() => {
      if (!document.hidden) void refresh().catch(() => setOnline(false))
    }, 11000)
    return () => {
      cancelled = true
      es.close()
      clearTimeout(stateTimer)
      clearTimeout(flushTimer)
      clearInterval(poll)
    }
  }, [refresh])

  if (!data)
    return (
      <div className="splash">
        <img src="/mark.svg" alt="" width="46" />
        {failed ? (
          <>
            <p>{t('Cannot connect to the studio.', '无法连接本地工作台。')}</p>
            <button className="btn" onClick={() => location.reload()}>
              {t('Retry', '重试')}
            </button>
          </>
        ) : (
          t('Connecting to StackMixer…', '正在连接 StackMixer…')
        )}
      </div>
    )

  const scenario = data.scenarios.find((s) => s.id === selected)?.id || data.scenarios[0]?.id || ''
  const action = async <T,>(cmd: Command) => {
    const response = await api<T>('command', cmd)
    await refresh()
    return response
  }
  const value: Context = {
    data,
    feed,
    online,
    zh,
    dark: theme === 'dark',
    sweeps,
    t,
    page,
    overlay,
    open,
    toast,
    action,
    execute,
    scenario,
    selectScenario,
    notify,
    toggleLanguage: () => {
      const next = zh ? 'en' : 'zh'
      setLanguage(next)
      localStorage.setItem('language', next)
      const url = new URL(location.href)
      url.searchParams.delete('lang')
      history.replaceState(null, '', url)
    },
    toggleTheme: () => {
      const next = theme === 'dark' ? 'light' : 'dark'
      setTheme(next)
      localStorage.setItem('theme', next)
    },
    variant: (s, id) => data.instances.find((i) => i.service === s && i.variant === id)!,
    update: (mix, changes) =>
      action<ActiveMix>({
        action: 'update',
        mix: { ...definition(mix), ...changes },
        revision: mix.revision
      }),
    copy: (text) =>
      execute(async () => {
        await navigator.clipboard.writeText(text)
        notify(t('Copied', '已复制'))
      }),
    run: async (mix, inspect = true) => {
      if (!scenario) {
        go('scenarios')
        throw new Error(t('Add a scenario to run a check.', '请先添加一个场景。'))
      }
      const run = await action<Run>({ action: 'run', mix: mix.id, scenario })
      if (inspect) open({ kind: 'run', run })
      return run
    }
  }
  return (
    <context.Provider value={value}>
      {children}
      {toast && !overlay && (
        <div role="status" className={`toast ${toast.error ? 'danger' : ''}`}>
          {toast.message}
        </div>
      )}
    </context.Provider>
  )
}
