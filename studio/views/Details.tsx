import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  CopyPlus,
  Download,
  GitBranch,
  Layers,
  Plug,
  Search,
  X
} from 'lucide-react'
import type { Instance, Run, Trace } from '../../src/domain/models'
import { useStudio, type Overlay } from '../lib/state'
import { bytes, download, go, ms, routes, time } from '../lib/client'
import { IconButton, JsonBlock, pages, Pass, PhaseBadge, ServiceIcon } from '../lib/ui'
import { Connect, HistoryList, MixEditor, RecipeEditor, VariantEditor } from './Editors'
import { ProcessActions } from './Runtime'

function Pairs({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="pairs">
      {items.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function InstanceDetails({ item }: { item: Instance }) {
  const { data, t, feed } = useStudio()
  const live = data.instances.find((i) => i.service === item.service && i.variant === item.variant) ?? item
  const records = feed.logs
    .filter((log) => log.service === item.service && log.variant === item.variant)
    .slice(0, 12)
  return (
    <div className="form">
      <div className="row">
        <ServiceIcon service={item.service} />
        <strong>
          {item.service} · {live.label}
        </strong>
        <PhaseBadge phase={live.phase} />
        <span className="spacer" />
        <ProcessActions item={live} />
      </div>
      {live.problem && <p className="failure">{live.problem}</p>}
      <Pairs
        items={[
          [t('Endpoint', '服务地址'), live.url || '—'],
          [t('Type', '类型'), live.managed ? t('Managed', '受管理') : t('External', '外部服务')],
          ['PID', live.pid ?? '—'],
          [t('Started', '启动时间'), live.startedAt ? new Date(live.startedAt).toLocaleString() : '—'],
          [t('Restarts', '重启次数'), live.restarts],
          [t('Probes', '健康检查次数'), live.checks],
          [
            t('Git checkout', '检测到的提交'),
            live.git ? `${live.git.branch ?? 'HEAD'} · ${live.git.commit.slice(0, 10)}` : '—'
          ],
          [
            t('Used by', '使用组合'),
            data.mixes
              .filter((m) => m.routes[item.service] === item.variant)
              .map((m) => m.name)
              .join(', ') || '—'
          ]
        ]}
      />
      <JsonBlock
        value={records.map((r) => time(r.at) + '  ' + r.message).join('\n') || '—'}
        label={t('Recent logs', '最近日志')}
      />
    </div>
  )
}

function TraceDetails({ trace }: { trace: Trace }) {
  const { t, feed, open } = useStudio()
  const run = feed.runs.find((r) => r.id === trace.runId)
  return (
    <div className="form">
      <div className="row">
        <code className="method">{trace.method}</code>
        <code className="wrap">{trace.path}</code>
        <span className="spacer" />
        <strong className={trace.status >= 400 ? 'failure' : 'success'}>{trace.status}</strong>
      </div>
      <div className="request-path">
        <span>
          <Layers size={16} />
          {trace.mix} <small>r{trace.revision}</small>
        </span>
        <ArrowRight size={17} />
        <span>
          <ServiceIcon service={trace.service} tiny />
          {trace.service}
        </span>
        <ArrowRight size={17} />
        <span>
          <GitBranch size={15} />
          {trace.variant}
        </span>
      </div>
      {trace.error && <div className="notice">{trace.error}</div>}
      <Pairs
        items={[
          [t('Request ID', '请求 ID'), trace.id],
          [t('Started', '开始时间'), new Date(trace.at).toLocaleString()],
          [t('Duration', '耗时'), ms(trace.durationMs)],
          [t('Bytes received', '接收数据'), bytes(trace.bytes)],
          [t('Selected upstream', '所选上游'), trace.target],
          [t('Checkout snapshot', '工作树快照'), trace.commit || '—'],
          [t('Injected fault', '注入的故障'), trace.fault || '—'],
          [t('Scenario run', '场景运行'), trace.runId || '—']
        ]}
      />
      {run && (
        <button className="btn" onClick={() => open({ kind: 'run', run })}>
          {t('Inspect scenario run', '查看场景运行')}
          <ArrowRight size={14} />
        </button>
      )}
    </div>
  )
}

function RunDetails({ run }: { run: Run }) {
  const { t, open, feed, data } = useStudio()
  const canCreate = data.services.every((s) =>
    data.instances.some((i) => i.service === s.id && i.variant === run.routes[s.id])
  )
  const moved = Object.entries(run.sources || {})
    .filter(([service, source]) => {
      const git = data.instances.find((i) => i.service === service && i.variant === run.routes[service])?.git
      return source.commit && (source.commit !== git?.commit || source.dirty !== git?.dirty)
    })
    .map(([service]) => service)
  return (
    <div className="form">
      <div className="row">
        <Pass ok={run.passed} />
        <h3>{run.name}</h3>
        <span className="spacer" />
        <span className="subtle">{ms(run.durationMs)}</span>
      </div>
      <div className="chips">
        {Object.entries(run.routes).map(([service, v]) => {
          const source = run.sources?.[service]
          return (
            <code className="tag" key={service}>
              {service}@{v}
              {source?.commit && ' · ' + source.commit.slice(0, 8) + (source.dirty ? '*' : '')}
            </code>
          )
        })}
      </div>
      {moved.length > 0 && (
        <div className="notice">
          {t('Checkout differs from this run or is missing.', '当前工作树与当时不同或已不可用。')}{' '}
          {moved.join(', ')}
        </div>
      )}
      {run.unverified && (
        <div className="notice">
          {t('No upstream response for', '未验证的服务')} {run.unverified.join(', ')}
        </div>
      )}
      {run.steps.map((step, i) => {
        const trace = feed.traces.find((item) => item.id === step.traceId)
        return (
          <details key={i} className="step-detail" open={!step.passed}>
            <summary>
              <ChevronRight size={15} />
              <strong>
                {i + 1}. {step.name}
              </strong>
              <span className="spacer" />
              <small>{ms(step.durationMs)}</small>
              <Pass ok={step.passed} />
            </summary>
            <div>
              <div className="row">
                <code className="method">{step.method}</code>
                <code className="wrap">{step.path}</code>
                <span className="spacer" />
                <code>{step.status || '—'}</code>
              </div>
              {!!step.error && <p className="failure">{step.error}</p>}
              {step.assertions.map((a, k) => (
                <div className="assertion" key={k}>
                  {a.passed ? <Check size={15} className="success" /> : <X size={15} className="failure" />}
                  <code>
                    {'path' in a.rule ? a.rule.path : a.rule.op}{' '}
                    {'value' in a.rule ? JSON.stringify(a.rule.value) : a.rule.op}
                  </code>
                  <span className="spacer" />
                  <span className="muted">{t('actual', '实际')}</span>
                  <code className={a.passed ? 'success' : 'failure'}>{JSON.stringify(a.actual)}</code>
                </div>
              ))}
              {step.response !== undefined && (
                <JsonBlock value={step.response} label={t('JSON response excerpt', 'JSON 响应片段')} />
              )}
              {trace && (
                <button className="text" onClick={() => open({ kind: 'trace', trace })}>
                  {t('View gateway request', '查看网关请求')}
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
          </details>
        )
      })}
      <div className="dialog-actions">
        <button className="btn" onClick={() => download('run-' + run.id + '.json', run)}>
          <Download size={14} />
          {t('Export', '导出')}
        </button>
        {canCreate && (
          <button
            className="btn primary"
            onClick={() =>
              open({
                kind: 'new',
                from: { id: run.mix, name: run.mixName, routes: run.routes, faults: run.faults }
              })
            }
          >
            <CopyPlus size={15} />
            {t('Create mix from run', '从本次运行创建组合')}
          </button>
        )}
      </div>
    </div>
  )
}

function Palette() {
  const { t, data, open } = useStudio()
  const [query, change] = useState('')
  const entries = [
    ...routes.map((page) => ({
      title: t(pages[page].en, pages[page].zh),
      Icon: pages[page].icon,
      choose() {
        open(null)
        go(page)
      }
    })),
    { title: t('New mix', '新建组合'), Icon: CopyPlus, choose: () => open({ kind: 'new' }) },
    { title: t('Connect project', '接入项目'), Icon: Plug, choose: () => open({ kind: 'connect' }) },
    ...data.instances.map((item) => ({
      title: `${item.service} · ${item.label}`,
      Icon: GitBranch,
      choose: () => open({ kind: 'instance', item })
    }))
  ].filter((e) => e.title.toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="palette">
      <div className="filter">
        <Search size={17} />
        <input
          autoFocus
          aria-label={t('Search', '搜索')}
          type="search"
          value={query}
          onKeyDown={(e) => {
            if (e.key === 'Enter') entries[0]?.choose()
          }}
          onChange={(e) => change(e.target.value)}
          placeholder={t('Search pages, services or actions…', '搜索页面、服务或操作…')}
        />
      </div>
      {entries.map(({ title, Icon, choose }, i) => (
        <button key={i} onClick={choose}>
          <Icon size={16} />
          {title}
        </button>
      ))}
      {!entries.length && <p>{t('No matches', '没有匹配项')}</p>}
    </div>
  )
}

function Confirm({
  target
}: {
  target: Extract<Overlay, { kind: 'settings' | 'history' | 'remove' }> | null
}) {
  const { t, open, action, execute } = useStudio()
  return (
    <div className="form">
      <p>
        {target
          ? t(
              'This closes the local preview and deletes its revision history. Your source code and running services are untouched.',
              '关闭此本地预览并删除它的路由历史。源码与服务进程会保留。'
            )
          : t(
              'Delete local traces, runs, matrices and in-memory logs? Your mix definitions and scenarios will remain.',
              '清除本机的追踪记录、运行报告、矩阵和内存日志？组合和场景将保留。'
            )}
      </p>
      <div className="dialog-actions">
        <button className="btn" onClick={() => open(null)}>
          {t('Cancel', '取消')}
        </button>
        <button
          className="btn destructive"
          onClick={() =>
            execute(async () => {
              await action(
                target
                  ? { action: 'remove', id: target.mix.id, revision: target.mix.revision }
                  : { action: 'clear' }
              )
              open(null)
            })
          }
        >
          {t('Confirm deletion', '确认删除')}
        </button>
      </div>
    </div>
  )
}

function content(overlay: Overlay, t: (en: string, zh: string) => string): [string, ReactNode] {
  switch (overlay.kind) {
    case 'instance':
      return [t('Service instance', '服务实例'), <InstanceDetails item={overlay.item} />]
    case 'trace':
      return [t('Request details', '请求详情'), <TraceDetails trace={overlay.trace} />]
    case 'run':
      return [t('Run details', '运行详情'), <RunDetails run={overlay.run} />]
    case 'new':
      return [t('New mix', '新建组合'), <MixEditor from={overlay.from} />]
    case 'settings':
      return [t('Mix settings', '组合设置'), <MixEditor existing={overlay.mix} />]
    case 'history':
      return [t('Routing history', '路由历史'), <HistoryList mix={overlay.mix} />]
    case 'variant':
      return [t('Switch variant', '切换版本'), <VariantEditor mix={overlay.mix} service={overlay.service} />]
    case 'recipe':
      return [
        t('Scenario editor', '场景编辑器'),
        <RecipeEditor key={String(overlay.duplicate)} item={overlay.item} duplicate={overlay.duplicate} />
      ]
    case 'connect':
      return [t('Connect a project', '接入本地项目'), <Connect />]
    case 'clear':
      return [t('Clear history', '清空历史记录'), <Confirm target={null} />]
    case 'remove':
      return [t('Delete mix', '删除组合') + ' · ' + overlay.mix.name, <Confirm target={overlay} />]
    case 'palette':
      return [t('Jump to', '快速跳转'), <Palette />]
  }
}

export function Modal({ item }: { item: Overlay }) {
  const { t, open, toast } = useStudio()
  const ref = useRef<HTMLDialogElement>(null)
  const [title, body] = content(item, t)
  useEffect(() => {
    const node = ref.current!
    node.showModal()
    node.querySelector<HTMLInputElement>('input:not([disabled])')?.focus()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={() => open(null)}
      onClick={(e) => {
        if (e.target === ref.current) open(null)
      }}
    >
      <div className="dialog-inner">
        <header>
          <h2 id="dialog-title">{title}</h2>
          <IconButton icon={X} label={t('Close', '关闭')} onClick={() => open(null)} />
        </header>
        {body}
        {toast && (
          <div role="status" className={`toast inside ${toast.error ? 'danger' : ''}`}>
            {toast.message}
          </div>
        )}
      </div>
    </dialog>
  )
}
