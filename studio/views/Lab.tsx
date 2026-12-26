import { useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  CopyPlus,
  Download,
  FlaskConical,
  GitBranch,
  History,
  LoaderCircle,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  X
} from 'lucide-react'
import type { Run, Sweep } from '../../src/domain/models'
import { htmlReport } from '../../src/lab/reports'
import { useStudio } from '../lib/state'
import {
  Choice,
  Empty,
  Filter,
  IconButton,
  PageTitle,
  Pass,
  ResultLine,
  ScenarioSelect,
  ServiceIcon
} from '../lib/ui'
import { download, ms, time } from '../lib/client'

export function Matrix() {
  const { data, t, sweeps, open, scenario, action, execute, variant } = useStudio()
  const [base, setBase] = useState(data.mixes[0].id)
  const [selection, setSelection] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      data.services
        .filter((s) => data.instances.filter((i) => i.service === s.id).length > 1)
        .slice(0, 2)
        .map((s) => [
          s.id,
          data.instances
            .filter((i) => i.service === s.id && i.variant !== data.mixes[0].routes[s.id])
            .slice(0, 1)
            .map((i) => i.variant)
        ])
    )
  )
  const [busy, setBusy] = useState(false)
  const [selected, select] = useState('')
  const mix = data.mixes.find((m) => m.id === base) ?? data.mixes[0]
  const axes = data.services
    .map((s) => ({
      service: s.id,
      variants: [mix.routes[s.id], ...(selection[s.id] || []).filter((v) => v !== mix.routes[s.id])]
    }))
    .filter((axis) => axis.variants.length > 1)
  const cases = axes.reduce((count, a) => count * a.variants.length, 1)
  const last = sweeps.find((e) => e.id === selected) ?? sweeps[0]
  const misses = [...new Set(last?.runs.flatMap((r) => r.unverified ?? []) ?? [])]
  const failures = last?.runs.filter((r) => !r.passed).length ?? 0
  const possible = data.services.filter((s) => data.instances.filter((i) => i.service === s.id).length > 1)
  const allowed = cases <= 24 && axes.length <= 4 && cases > 1 && !!scenario
  const toggle = (service: string, id: string) => {
    const list = selection[service] ?? []
    setSelection({
      ...selection,
      [service]: list.includes(id) ? list.filter((v) => v !== id) : [...list, id]
    })
  }
  const start = async () => {
    setBusy(true)
    try {
      const result = await action<Sweep>({ action: 'sweep', mix: mix.id, scenario, axes })
      select(result.id)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <PageTitle sub={t('Find branch combinations that fail together.', '找出同时启用才会失败的分支组合。')}>
        {!!data.running && (
          <button className="btn" onClick={() => execute(() => action({ action: 'cancel' }))}>
            <Square size={13} />
            {t('Stop all runs', '停止全部运行')}
          </button>
        )}
        <button className="btn primary" disabled={!allowed || busy} onClick={() => execute(start)}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <Play size={14} />}
          {busy ? t('Running…', '执行中…') : t('Run matrix', '运行矩阵')} · {cases}
        </button>
      </PageTitle>
      <section className="panel axes">
        <header>
          <label>
            {t('Base mix', '基准组合')}
            <Choice
              label={t('Base mix', '基准组合')}
              value={mix.id}
              options={data.mixes}
              onChange={setBase}
            />
          </label>
          <label>
            {t('Scenario', '场景')}
            <ScenarioSelect />
          </label>
          <span className="muted">{t('Up to 4 axes and 24 runs', '最多 4 个维度，24 个组合')}</span>
        </header>
        {possible.map((service) => (
          <div key={service.id} className="axis">
            <h3>
              <ServiceIcon service={service.id} />
              {service.name}
            </h3>
            <div>
              {data.instances
                .filter((i) => i.service === service.id)
                .map((item) => {
                  const baseline = mix.routes[service.id] === item.variant
                  const on = baseline || selection[service.id]?.includes(item.variant) || false
                  return (
                    <button
                      className={`chip ${on ? 'selected' : ''}`}
                      aria-pressed={on}
                      disabled={baseline}
                      key={item.variant}
                      onClick={() => toggle(service.id, item.variant)}
                    >
                      {on ? <Check size={14} /> : <Plus size={14} />}
                      <code>{item.label}</code>
                      {baseline && <small>{t('base', '基准')}</small>}
                    </button>
                  )
                })}
            </div>
          </div>
        ))}
        {!possible.length && (
          <Empty title={t('Add another branch to start a matrix', '添加另一个分支就可以运行矩阵了')}>
            <a href="#guide" className="text">
              {t('See how', '查看方法')}
            </a>
          </Empty>
        )}
        <p className="hint">
          {t(
            'Each cell sends real requests. Use disposable test data for writes. All cells share the same upstream processes.',
            '每格都会发送真实请求，所有组合共享同一批上游进程。写入场景请使用可丢弃的测试数据。'
          )}
        </p>
        {(axes.length > 4 || cases > 24) && (
          <p className="failure">{t('Reduce the number of selected variants.', '请减少选择的版本数量。')}</p>
        )}
      </section>

      {last ? (
        <>
          <section className="section-title">
            <h2>{t('Matrix results', '矩阵结果')}</h2>
            <div className="actions">
              <Choice
                label={t('Saved matrices', '已保存的矩阵')}
                onChange={select}
                value={last.id}
                options={sweeps.map((s) => ({
                  name: `${s.scenario} · ${s.base} · ${time(s.at)}`,
                  id: s.id
                }))}
              />
              <IconButton
                icon={Download}
                label={t('Export matrix', '导出矩阵')}
                onClick={() => download('matrix.json', last)}
              />
              <button
                className="btn small"
                onClick={() => download('matrix.html', htmlReport(last.runs, last.minimalFailures))}
              >
                HTML
              </button>
            </div>
          </section>
          <div className="panel matrix-result">
            <div className="matrix-summary">
              <Pass
                ok={last.complete && !misses.length ? !failures : undefined}
                text={
                  !last.complete
                    ? t('Cancelled', '已取消')
                    : misses.length
                      ? t('Unverified', '未验证')
                      : failures
                        ? `${failures}/${last.runs.length} ${t('failed', '失败')}`
                        : `${last.runs.length}/${last.runs.length} ${t('passed', '通过')}`
                }
              />
              <span>{last.runs[0]?.name}</span>
              <span className="muted">{t('Select a cell to inspect it', '点击任意结果查看详情')}</span>
            </div>
            {misses.length > 0 && (
              <div className="notice">
                {t(
                  'No upstream response on these axes in one or more cells. Add a step targeting each service.',
                  '部分组合没有收到以下服务的上游响应，请为每个服务添加请求步骤。'
                )}{' '}
                {misses.join(', ')}
              </div>
            )}
            {last.axes.length === 2 ? (
              <MatrixGrid sweep={last} />
            ) : (
              <div className="matrix-list">
                {last.runs.map((run) => (
                  <button key={run.id} onClick={() => open({ kind: 'run', run })}>
                    <Pass ok={run.passed} />
                    <span className="chips">
                      {last.axes.map((a) => (
                        <code className="tag" key={a.service}>
                          {a.service} ·{' '}
                          {variant(a.service, run.routes[a.service])?.label || run.routes[a.service]}
                        </code>
                      ))}
                    </span>
                    <ChevronRight size={15} />
                  </button>
                ))}
              </div>
            )}
            {!!last.minimalFailures.length && (
              <div className="frontier">
                <h3>
                  {last.minimalFailures[0].length === 0
                    ? t('The baseline also failed', '基准组合也失败了')
                    : t('Minimal failing changes', '最小失败变更组合')}
                </h3>
                <p>
                  {last.minimalFailures[0].length === 0
                    ? t(
                        'Resolve the baseline first. This run does not isolate a new interaction.',
                        '请先修复基准组合。此次运行无法定位新的冲突。'
                      )
                    : t(
                        'Every tested subset of these changes passed. Re-run with clean data to confirm.',
                        '测试过的每个真子集均通过，请使用干净数据复跑确认。'
                      )}
                </p>
                {last.minimalFailures.map((set) => {
                  const run = last.runs.find(
                    (r) =>
                      !r.passed &&
                      set.every((str) => {
                        const [s, v] = str.split('=')
                        return r.routes[s] === v
                      }) &&
                      Object.keys(r.routes).filter((s) => r.routes[s] !== last.routes[s]).length ===
                        set.length
                  )
                  if (!run) return null
                  return (
                    <button
                      className="frontier-row"
                      key={set.join(',')}
                      onClick={() => open({ kind: 'run', run })}
                    >
                      {set.map((str) => (
                        <code key={str}>
                          <GitBranch size={13} />
                          {str}
                        </code>
                      ))}
                      <ResultLine run={run} />
                      <ArrowRight size={15} />
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <Empty
          title={t('No matrix yet', '还没有矩阵结果')}
          detail={t('Select branches and a scenario, then run the matrix.', '选择分支和场景后运行矩阵。')}
        />
      )}
    </>
  )
}

function MatrixGrid({ sweep }: { sweep: Sweep }) {
  const { data, t, variant, open } = useStudio()
  const [rows, cols] = sweep.axes
  const title = (id: string) => data.services.find((s) => s.id === id)?.name || id
  return (
    <div className="table-scroll">
      <table className="matrix-grid">
        <thead>
          <tr>
            <th>
              {title(rows.service)} <span>↓</span> &nbsp; {title(cols.service)} <span>→</span>
            </th>
            {cols.variants.map((col) => (
              <th key={col}>
                <code>{variant(cols.service, col)?.label || col}</code>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.variants.map((row) => (
            <tr key={row}>
              <th>
                <code>{variant(rows.service, row)?.label || row}</code>
              </th>
              {cols.variants.map((col) => {
                const run = sweep.runs.find(
                  (r) => r.routes[cols.service] === col && r.routes[rows.service] === row
                )
                if (!run) return <td key={col}>—</td>
                const Icon = run.passed ? Check : X
                const quote =
                  data.demo && run.scenario === 'checkout'
                    ? (run.steps.at(-1)?.response as { totalCents?: number })?.totalCents
                    : undefined
                return (
                  <td key={col}>
                    <button
                      className={run.unverified ? 'unsure' : run.passed ? 'ok' : 'no'}
                      onClick={() => open({ kind: 'run', run })}
                    >
                      <span>
                        <Icon size={17} strokeWidth={2.4} />
                        {run.unverified
                          ? t('Unverified', '未验证')
                          : run.passed
                            ? t('Pass', '通过')
                            : t('Fail', '失败')}
                      </span>
                      <small>
                        {typeof quote === 'number' ? '$' + (quote / 100).toFixed(2) : ms(run.durationMs)}
                      </small>
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Scenarios() {
  const { t, data, open, execute, action, notify } = useStudio()
  const [id, choose] = useState(data.mixes[0].id)
  const [removing, confirm] = useState('')
  return (
    <>
      <PageTitle
        sub={t('Turn multi-step requests into repeatable checks.', '将多步请求保存成可复用的自动化检查。')}
      >
        <Choice options={data.mixes} label={t('Run against', '运行目标')} value={id} onChange={choose} />
        <button className="btn primary" onClick={() => open({ kind: 'recipe' })}>
          <Plus size={15} />
          {t('New scenario', '新建场景')}
        </button>
      </PageTitle>
      <div className="stack">
        {data.scenarios.map((item) => (
          <article className="panel recipe" key={item.id}>
            <header>
              <div>
                <span className="mix-symbol">
                  <FlaskConical size={18} />
                </span>
                <div>
                  <h2>{item.name}</h2>
                  <small>
                    {item.id} · {item.source === 'file' ? 'stackmixer.json' : 'Studio'}
                  </small>
                </div>
              </div>
              <div className="actions">
                <IconButton
                  icon={CopyPlus}
                  label={t('Duplicate', '复制')}
                  onClick={() => open({ kind: 'recipe', item, duplicate: true })}
                />
                <IconButton
                  icon={Pencil}
                  label={item.source === 'file' ? t('View JSON', '查看 JSON') : t('Edit', '编辑')}
                  onClick={() => open({ kind: 'recipe', item })}
                />
                {item.source === 'studio' && (
                  <IconButton icon={Trash2} label={t('Delete', '删除')} onClick={() => confirm(item.id)} />
                )}
                <button
                  className="btn small"
                  onClick={() =>
                    execute(async () => {
                      const run = await action<Run>({ action: 'run', mix: id, scenario: item.id })
                      open({ kind: 'run', run })
                    })
                  }
                >
                  <Play size={13} />
                  {t('Run', '运行')}
                </button>
              </div>
            </header>
            {removing === item.id && (
              <div className="notice actions">
                {t('Delete this scenario?', '删除这个场景？')}
                <button className="btn small" onClick={() => confirm('')}>
                  {t('Cancel', '取消')}
                </button>
                <button
                  className="btn small destructive"
                  onClick={() =>
                    execute(async () => {
                      await action({ action: 'removeRecipe', id: item.id })
                      confirm('')
                      notify(t('Scenario deleted', '已删除场景'))
                    })
                  }
                >
                  {t('Delete', '删除')}
                </button>
              </div>
            )}
            {item.description && <p>{item.description}</p>}
            <ol>
              {item.steps.map((step, index) => (
                <li key={index}>
                  <span>{index + 1}</span>
                  <code className="method">{step.method}</code>
                  <code>{step.path}</code>
                  <span>{step.name}</span>
                  <span>
                    {step.expect.length} {t('checks', '项检查')}
                  </span>
                </li>
              ))}
            </ol>
          </article>
        ))}
        {!data.scenarios.length && (
          <Empty
            icon={FlaskConical}
            title={t('Create your first scenario', '创建第一个场景')}
            detail={t(
              'Start with a simple GET request and check its status.',
              '从一次 GET 请求和状态码检查开始。'
            )}
          />
        )}
      </div>
    </>
  )
}

export function Runs() {
  const { t, data, feed, open, action, execute } = useStudio()
  const [filter, change] = useState('')
  const [state, pick] = useState('all')
  const runs = feed.runs.filter(
    (r) =>
      (state === 'all' || r.passed === (state === 'passed')) &&
      [r.mixName, r.name, r.id, ...Object.values(r.routes)]
        .join(' ')
        .toLowerCase()
        .includes(filter.toLowerCase())
  )
  return (
    <>
      <PageTitle sub={t('Inspect saved assertions and response excerpts.', '查看历史断言与响应片段。')}>
        {data.running > 0 && (
          <button className="btn" onClick={() => execute(() => action({ action: 'cancel' }))}>
            <Square size={14} />
            {t('Stop all runs', '停止全部运行')}
          </button>
        )}
        <button className="btn" onClick={() => download('stackmixer-runs.json', runs)}>
          <Download size={15} />
          {t('Export', '导出')}
        </button>
        <button className="btn" onClick={() => download('runs.html', htmlReport(runs))}>
          HTML
        </button>
      </PageTitle>
      <div className="toolbar">
        <Filter
          value={filter}
          change={change}
          placeholder={t('Filter by mix, scenario or variant…', '搜索组合、场景或版本…')}
        />
        <Choice
          value={state}
          onChange={pick}
          label={t('Status', '结果')}
          options={[
            { id: 'all', name: t('All results', '全部结果') },
            { id: 'passed', name: t('Passed', '通过') },
            { id: 'failed', name: t('Failed', '失败') }
          ]}
        />
      </div>
      <div className="panel table-scroll">
        <table className="table">
          <thead>
            <tr>
              {[
                'Time|时间',
                'Result|结果',
                'Scenario|场景',
                'Mix|组合',
                'Checks|检查',
                'Duration|耗时',
                '|'
              ].map((title) => (
                <th key={title}>{t(title.split('|')[0], title.split('|')[1])}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.id} className="clickable" onClick={() => open({ kind: 'run', run })}>
                <td>
                  <code>{time(run.at)}</code>
                </td>
                <td>
                  <Pass ok={run.passed} />
                </td>
                <td>
                  <button className="flat">{run.name}</button>
                </td>
                <td>
                  {run.mixName} {run.group && <small>· {t('matrix', '矩阵')}</small>}
                </td>
                <td>
                  <ResultLine run={run} />
                </td>
                <td>{ms(run.durationMs)}</td>
                <td>
                  <IconButton
                    label={t('Run again on current mix', '使用当前组合复跑')}
                    icon={RotateCcw}
                    disabled={!data.mixes.some((m) => m.id === run.mix)}
                    onClick={(e) => {
                      e.stopPropagation()
                      execute(async () => {
                        const next = await action<Run>({
                          action: 'run',
                          mix: run.mix,
                          scenario: run.scenario
                        })
                        open({ kind: 'run', run: next })
                      })
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!runs.length && (
          <Empty icon={History} title={t('No matching runs', '没有匹配的运行记录')}>
            <a href="#scenarios" className="text">
              {t('Browse scenarios', '查看场景库')}
            </a>
          </Empty>
        )}
      </div>
    </>
  )
}
