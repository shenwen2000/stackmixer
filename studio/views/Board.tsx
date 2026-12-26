import { useState } from 'react'
import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  CopyPlus,
  ExternalLink,
  GitBranch,
  History,
  Layers,
  LoaderCircle,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Sparkles,
  Split,
  Zap
} from 'lucide-react'
import type { ActiveMix, Run } from '../../src/domain/models'
import { useStudio } from '../lib/state'
import {
  Choice,
  Empty,
  IconButton,
  PageTitle,
  Pass,
  PhaseBadge,
  PreviewLink,
  ResultLine,
  RunButton,
  ScenarioSelect,
  ServiceIcon
} from '../lib/ui'
import { go, ms, sameInputs } from '../lib/client'

function Preview({ mix, small }: { mix: ActiveMix; small?: boolean }) {
  const { data, zh, dark, t } = useStudio()
  const [loaded, setLoaded] = useState(data.demo || !small)
  const [refresh, setRefresh] = useState(0)
  const src =
    mix.url +
    (data.demo
      ? `/?lang=${zh ? 'zh' : 'en'}&theme=${dark ? 'dark' : 'light'}&embed=${small ? '1' : '0'}`
      : '/')
  if (!loaded)
    return (
      <div className="unloaded">
        <Monitor size={25} />
        <span>{t('Load this preview in the board', '在面板中加载此预览')}</span>
        <button className="btn small" onClick={() => setLoaded(true)}>
          {t('Load', '加载')}
        </button>
      </div>
    )
  return (
    <div className={small ? 'embed' : 'browser'}>
      {!small && (
        <div className="browser-toolbar">
          <IconButton
            icon={RefreshCw}
            label={t('Reload', '重新加载')}
            onClick={() => setRefresh((v) => v + 1)}
          />
          <PreviewLink mix={mix} />
        </div>
      )}
      <iframe
        title={mix.name}
        key={`${mix.id}-${mix.revision}-${refresh}`}
        src={src}
        sandbox="allow-scripts allow-same-origin allow-forms"
        referrerPolicy="no-referrer"
      />
    </div>
  )
}

function RouteRow({ mix, service }: { mix: ActiveMix; service: string }) {
  const { data, open, t, variant } = useStudio()
  const item = variant(service, mix.routes[service])
  const changed = mix.routes[service] !== data.mixes[0]?.routes[service]
  const fault = mix.faults?.[service]
  const name = data.services.find((s) => s.id === service)?.name
  return (
    <div className="route-row">
      <div>
        <ServiceIcon service={service} />
        <span>{name}</span>
        {fault && <Zap className="warning" size={15} />}
      </div>
      <button
        className={`route-pick ${changed ? 'changed' : ''}`}
        aria-label={`${mix.name} · ${name} · ${item.label}`}
        title={t('Choose branch or configure a fault', '选择分支或注入故障')}
        onClick={() => open({ kind: 'variant', mix, service })}
      >
        <GitBranch size={14} />
        <code>{item.label}</code>
        <PhaseBadge phase={item.phase} dot />
        <ChevronDown size={14} />
      </button>
    </div>
  )
}

function MixCard({ mix, index }: { mix: ActiveMix; index: number }) {
  const { data, open, t, feed, scenario } = useStudio()
  const result = feed.runs.find((r) => r.scenario === scenario && sameInputs(mix, r))
  const Icon = index === 0 ? Layers : GitBranch
  return (
    <article className="mix-card panel" data-testid={`mix-${mix.id}`}>
      <header>
        <div className="mix-id">
          <span className={`mix-symbol ${index === 0 ? 'base' : ''}`}>
            <Icon size={19} />
          </span>
          <div>
            <h2>{mix.name}</h2>
            <PreviewLink mix={mix} />
          </div>
        </div>
        <div className="actions">
          <IconButton
            icon={CopyPlus}
            label={t('Duplicate', '复制组合') + ' ' + mix.name}
            onClick={() => open({ kind: 'new', from: mix })}
          />
          <IconButton
            icon={History}
            label={t('History', '历史') + ' ' + mix.name}
            onClick={() => open({ kind: 'history', mix })}
          />
          <IconButton
            icon={Settings2}
            label={t('Settings', '设置') + ' ' + mix.name}
            onClick={() => open({ kind: 'settings', mix })}
          />
        </div>
      </header>
      <Preview mix={mix} small />
      <section className="mix-routes">
        {data.services.map((s) => (
          <RouteRow key={s.id} mix={mix} service={s.id} />
        ))}
      </section>
      <footer>
        {result ? (
          <button className="flat result" onClick={() => open({ kind: 'run', run: result })}>
            <Pass ok={result.passed} />
            <span className="subtle">{ms(result.durationMs)}</span>
            <ArrowRight size={14} />
          </button>
        ) : (
          <Pass />
        )}
        <RunButton mix={mix} compact />
      </footer>
    </article>
  )
}

function Breakdown({ run, mix }: { run: Run; mix: ActiveMix }) {
  const { data, t, update, run: play, execute, open } = useStudio()
  const [saving, setSaving] = useState(false)
  const suggested =
    data.demo &&
    mix.routes.catalog === 'money' &&
    mix.routes.checkout === 'coupon' &&
    run.scenario === 'checkout' &&
    !Object.keys(mix.faults ?? {}).length &&
    run.steps.at(-1)?.response &&
    (run.steps.at(-1)?.response as { totalCents?: number })?.totalCents === 103
  return (
    <section className="finding panel">
      <span className="alert-icon">
        <CircleAlert size={20} />
      </span>
      <div className="finding-body">
        <h3>
          {suggested
            ? t('Price mismatch when both branches run together', '两个分支同时运行时，价格不匹配')
            : t('Failed check', '检查失败') + ' · ' + run.name}
        </h3>
        <div>
          {!!suggested && <code>HTTP {run.steps.at(-1)?.status}</code>}
          <ResultLine run={run} />
          <button className="text" onClick={() => open({ kind: 'run', run })}>
            {t('Inspect run', '查看详情')}
            <ArrowRight size={13} />
          </button>
        </div>
      </div>
      {!!suggested && (
        <button
          className="btn primary"
          disabled={saving}
          onClick={() =>
            execute(async () => {
              setSaving(true)
              try {
                const fixed = await update(mix, { routes: { ...mix.routes, checkout: 'compat' } })
                await play(fixed, false)
              } finally {
                setSaving(false)
              }
            })
          }
        >
          {saving ? <LoaderCircle className="spin" size={15} /> : <GitBranch size={15} />}{' '}
          {t('Try fix/units', '试用 fix/units')}
        </button>
      )}
    </section>
  )
}

export function Board() {
  const { data, feed, t, open, scenario, run, execute, notify } = useStudio()
  const [busy, setBusy] = useState(false)
  const paired = data.mixes.map((mix) => ({
    mix,
    result: feed.runs.find((r) => r.scenario === scenario && sameInputs(mix, r))
  }))
  const issue = paired.find((item) => item.result && !item.result.passed)
  const ready = data.instances.filter((i) => i.phase === 'ready').length
  const passed = paired.every((item) => item.result?.passed)
  return (
    <>
      <PageTitle
        sub={
          <>
            <i className={`status-dot ${ready === data.instances.length ? 'good' : 'bad'}`} />
            {ready}/{data.instances.length} {t('variants ready', '个版本就绪')}
            <span>·</span>
            {data.services.length} {t('services', '个服务')}
          </>
        }
      >
        <a className="btn" href="#compare">
          <Split size={15} />
          {t('Compare', '对比预览')}
        </a>
        <button className="btn primary" onClick={() => open({ kind: 'new' })}>
          <Plus size={16} />
          {t('New mix', '新建组合')}
        </button>
      </PageTitle>
      {data.warnings.map((s) => (
        <p className="notice" key={s}>
          {s}
        </p>
      ))}
      <div className="board-tools">
        <span>{t('Scenario', '场景')}</span>
        <ScenarioSelect />
        <button
          className="btn small"
          disabled={busy}
          onClick={() => {
            if (!scenario) return go('scenarios')
            execute(async () => {
              setBusy(true)
              let count = 0
              try {
                for (const mix of data.mixes) if ((await run(mix, false)).passed) count++
                notify(`${count}/${data.mixes.length} ${t('mixes passed', '个组合通过')}`)
              } finally {
                setBusy(false)
              }
            })
          }}
        >
          {busy ? <LoaderCircle className="spin" size={14} /> : <Play size={13} />}{' '}
          {t('Check all', '检查全部')}
        </button>
        <a className="text" href="#matrix">
          {t('Open matrix', '查看矩阵')}
          <ArrowRight size={14} />
        </a>
      </div>
      <div className="mix-grid">
        {data.mixes.map((mix, i) => (
          <MixCard key={mix.id} mix={mix} index={i} />
        ))}
      </div>
      {issue && issue.result ? (
        <Breakdown run={issue.result} mix={issue.mix} />
      ) : (
        passed && (
          <section className="finding panel resolved">
            <span className="alert-icon">
              <Sparkles size={18} />
            </span>
            <div className="finding-body">
              <h3>{t('Every mix passed', '全部组合均通过')}</h3>
              <p>
                {t(
                  'Inspect the run history or test more branch combinations.',
                  '查看运行历史，或继续验证其他分支组合。'
                )}
              </p>
            </div>
            <a className="btn" href="#matrix">
              {t('Open matrix', '查看矩阵')}
              <ArrowRight size={15} />
            </a>
          </section>
        )
      )}
      {data.mixes.length === 1 && (
        <button className="clone-tip" onClick={() => open({ kind: 'new', from: data.mixes[0] })}>
          <CopyPlus size={20} />
          {t('Duplicate your first mix and swap a branch', '复制第一个组合，尝试切换分支')}
        </button>
      )}
      <section className="recent">
        <header>
          <h2>{t('Live traffic', '实时请求')}</h2>
          <a href="#traffic" className="text">
            {t('View all', '全部请求')}
            <ArrowRight size={14} />
          </a>
        </header>
        <div className="panel">
          {!feed.traces.length && (
            <Empty
              title={t('No requests yet', '暂时没有请求')}
              detail={t('Open a preview or run a check.', '打开预览或运行检查。')}
            />
          )}
          {feed.traces.slice(0, 5).map((item) => (
            <button
              type="button"
              className="recent-row"
              key={item.id}
              onClick={() => open({ kind: 'trace', trace: item })}
            >
              <code className="method">{item.method}</code>
              <code className="trim">{item.path}</code>
              <code className="trim">
                {item.service}@{item.variant}
              </code>
              <span className={item.status < 400 ? 'success' : 'failure'}>{item.status}</span>
              <span>{ms(item.durationMs)}</span>
            </button>
          ))}
        </div>
      </section>
    </>
  )
}

export function Compare() {
  const { t, data, open } = useStudio()
  const [left, setLeft] = useState(data.mixes[0].id)
  const [right, setRight] = useState(data.mixes[1]?.id ?? data.mixes[0].id)
  const [reload, setReload] = useState(0)
  const lookup = (id: string) => data.mixes.find((m) => m.id === id) ?? data.mixes[0]
  const column = (id: string, change: (value: string) => void, label: string) => {
    const mix = lookup(id)
    return (
      <div className="panel compare-pane">
        <header>
          <Choice value={mix.id} onChange={change} options={data.mixes} label={label} />
          <a className="btn small" href={mix.url} target="_blank" rel="noreferrer">
            <ExternalLink size={14} />
            {t('Open', '打开')}
          </a>
        </header>
        <Preview mix={mix} key={reload} />
        <div className="mix-routes">
          {data.services.map((s) => (
            <RouteRow key={s.id} service={s.id} mix={mix} />
          ))}
        </div>
      </div>
    )
  }
  return (
    <>
      <PageTitle
        sub={t(
          'Compare two live origins. Some apps block embedding or share cookies.',
          '对比两个实时预览。部分应用会禁止嵌入或共享 Cookie。'
        )}
      >
        <button className="btn" onClick={() => setReload((r) => r + 1)}>
          <RefreshCw size={15} />
          {t('Reload both', '全部刷新')}
        </button>
        <button className="btn primary" onClick={() => open({ kind: 'new' })}>
          <Plus size={15} />
          {t('New mix', '新建组合')}
        </button>
      </PageTitle>
      <div className="mix-grid">
        {column(left, setLeft, t('Left mix', '左边的组合'))}
        {column(right, setRight, t('Right mix', '右边的组合'))}
      </div>
    </>
  )
}
