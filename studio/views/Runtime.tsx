import { useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronRight,
  ClipboardCopy,
  Download,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  Pause,
  Play,
  Plug,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  SquareTerminal,
  Trash2,
  Zap
} from 'lucide-react'
import type { Feed, Instance } from '../../src/domain/models'
import { useStudio } from '../lib/state'
import { api, bytes, download, ms, time } from '../lib/client'
import { Choice, Empty, Filter, HelpText, IconButton, PageTitle, PhaseBadge, ServiceIcon } from '../lib/ui'

export function ProcessActions({ item }: { item: Instance }) {
  const { t, execute, action, notify } = useStudio()
  const [busy, setBusy] = useState(false)
  const locked = busy || item.phase === 'starting' || item.phase === 'stopping'
  const alive = item.managed && item.pid !== undefined
  const perform = (operation: 'start' | 'restart' | 'stop' | 'probe') =>
    execute(async () => {
      setBusy(true)
      try {
        await action({ action: 'process', service: item.service, variant: item.variant, operation })
        notify(t('Service state updated', '服务状态已更新'))
      } finally {
        setBusy(false)
      }
    })
  return (
    <div className="actions process-actions">
      <IconButton
        label={t('Probe health', '检查健康状态')}
        icon={Activity}
        disabled={locked}
        onClick={() => perform('probe')}
      />
      {item.managed && (
        <IconButton
          label={alive ? t('Restart', '重启') : t('Start', '启动')}
          disabled={locked}
          icon={alive ? RotateCcw : Play}
          onClick={() => perform(alive ? 'restart' : 'start')}
        />
      )}
      {alive && (
        <IconButton
          label={t('Stop', '停止')}
          icon={Square}
          disabled={locked}
          onClick={() => perform('stop')}
        />
      )}
    </div>
  )
}

export function Services() {
  const { t, data, open, execute } = useStudio()
  return (
    <>
      <PageTitle
        sub={t(
          'One process per variant, shared by every mix that selects it.',
          '选择同一版本的组合共享一个进程。'
        )}
      >
        <button
          className="btn"
          onClick={() => execute(async () => download('stackmixer-recipes.json', await api('export')))}
        >
          <Download size={15} />
          {t('Export recipes', '导出组合')}
        </button>
        <button className="btn primary" onClick={() => open({ kind: 'connect' })}>
          <Plug size={15} />
          {t('Connect project', '接入项目')}
        </button>
      </PageTitle>
      <div className="stack">
        {data.services.map((service) => (
          <article className="panel service-block" key={service.id}>
            <header>
              <ServiceIcon service={service.id} />
              <h2>{service.name}</h2>
              <code className="tag">{service.path}</code>
              {service.stripPrefix && <small>{t('strip prefix', '去掉前缀')}</small>}
              {service.dependsOn?.length ? (
                <span className="muted">
                  {t('Starts after', '依赖')} {service.dependsOn.join(', ')}
                </span>
              ) : null}
            </header>
            {data.instances
              .filter((i) => i.service === service.id)
              .map((item) => (
                <div className="service-line" key={item.variant}>
                  <button className="flat process-name" onClick={() => open({ kind: 'instance', item })}>
                    <span>
                      <GitBranch size={15} />
                      <code className="trim">{item.label}</code>
                    </span>
                    <small>
                      {item.managed
                        ? item.pid
                          ? 'PID ' + item.pid
                          : t('Managed', '受管理')
                        : t('External', '外部服务')}
                      {item.git && ' · ' + item.git.commit.slice(0, 7)}
                    </small>
                  </button>
                  <PhaseBadge phase={item.phase} />
                  <a href={item.url} className="upstream" target="_blank" rel="noreferrer">
                    <code>{item.url.replace('http://', '')}</code>
                    <ArrowUpRight size={13} />
                  </a>
                  <span className="muted">{item.latencyMs !== undefined ? ms(item.latencyMs) : '—'}</span>
                  <div className="actions">
                    <ProcessActions item={item} />
                    <IconButton
                      label={t('Details', '详情')}
                      icon={ChevronRight}
                      onClick={() => open({ kind: 'instance', item })}
                    />
                  </div>
                  {item.problem && <div className="problem">{item.problem}</div>}
                </div>
              ))}
          </article>
        ))}
      </div>
    </>
  )
}

export function Worktrees() {
  const { data, t, action, execute, copy, notify } = useStudio()
  const [refreshing, setRefreshing] = useState(false)
  const repos = data.instances.filter((i) => i.git)
  return (
    <>
      <PageTitle
        sub={t(
          'Local Git metadata for the configured working directories.',
          '查看每个工作目录的本地 Git 信息。'
        )}
      >
        <button
          className="btn"
          disabled={refreshing}
          onClick={() =>
            execute(async () => {
              setRefreshing(true)
              try {
                await action({ action: 'git' })
                notify(t('Git metadata refreshed', '已刷新 Git 信息'))
              } finally {
                setRefreshing(false)
              }
            })
          }
        >
          <RefreshCw className={refreshing ? 'spin' : ''} size={15} />
          {t('Refresh', '刷新')}
        </button>
      </PageTitle>
      {!repos.length && (
        <section className="panel">
          <Empty
            icon={FolderGit2}
            title={
              data.demo
                ? t('The demo uses labeled variants', '演示使用带标签的版本')
                : t('No Git working directories found', '未找到 Git 工作目录')
            }
            detail={t(
              'Set cwd for a local variant to see its current commit, modified state and neighboring worktrees. A detected checkout does not prove which code an external server loaded.',
              '为版本配置 cwd 后可查看提交、未提交状态和其他工作树。检测到的目录无法证明一个外部服务实际加载了哪个版本。'
            )}
          >
            <a href="#guide" className="btn">
              <GitFork size={15} />
              {t('Connect a worktree', '接入工作树')}
            </a>
          </Empty>
        </section>
      )}
      <div className="stack">
        {repos.map((item) => (
          <section className="panel repo" key={item.service + ':' + item.variant}>
            <header>
              <ServiceIcon service={item.service} />
              <h2>
                {item.service} · {item.label}
              </h2>
              <span className="tag">{item.git!.dirty ? t('Modified', '有修改') : t('Clean', '干净')}</span>
            </header>
            {item.git!.worktrees.map((w) => (
              <div className="tree" key={w.path}>
                <div className="tree-name">
                  <GitBranch size={15} />
                  <strong>{w.branch ?? 'HEAD'}</strong>
                  {w.current && (
                    <span className="badge good">
                      <Check size={13} />
                      {t('Current', '当前')}
                    </span>
                  )}
                </div>
                <code className="trim" title={w.path}>
                  {w.path}
                </code>
                <span>
                  <GitCommitHorizontal size={15} />
                  <code>{w.commit.slice(0, 8)}</code>
                </span>
                <IconButton
                  icon={ClipboardCopy}
                  label={t('Copy path', '复制路径')}
                  onClick={() => copy(w.path)}
                />
              </div>
            ))}
          </section>
        ))}
      </div>
      <HelpText>
        {t(
          'Run stackmixer attach <service> <variant> <directory> to register an existing worktree. Commands can only be added from your terminal or manifest.',
          '在终端运行 stackmixer attach <服务> <版本> <目录> 注册工作树。只能通过终端或配置文件添加启动命令。'
        )}
      </HelpText>
    </>
  )
}

function StreamTools({
  logs,
  frozen,
  freeze,
  rows
}: {
  logs?: boolean
  frozen?: Feed
  freeze: (value?: Feed) => void
  rows: unknown[]
}) {
  const { t, feed, open } = useStudio()
  return (
    <>
      <button className="btn" onClick={() => freeze(frozen ? undefined : feed)}>
        {frozen ? <Play size={14} /> : <Pause size={14} />}
        {frozen ? t('Resume', '恢复') : t('Pause', '暂停')}
      </button>
      <IconButton
        label={t('Export filtered data', '导出所选数据')}
        icon={Download}
        onClick={() => download(logs ? 'logs.json' : 'traffic.json', rows)}
      />
      <IconButton
        label={t('Clear history', '清空历史记录')}
        icon={Trash2}
        onClick={() => open({ kind: 'clear' })}
      />
    </>
  )
}

export function Traffic() {
  const { feed, data, t, open } = useStudio()
  const [frozen, freeze] = useState<Feed>()
  const [filter, change] = useState('')
  const [mix, setMix] = useState('')
  const [service, setService] = useState('')
  const [errors, toggle] = useState(false)
  const rows = (frozen || feed).traces.filter(
    (r) =>
      (!mix || mix === r.mix) &&
      (!service || service === r.service) &&
      (!errors || r.status >= 400) &&
      [r.path, r.method, r.service + '@' + r.variant, r.status, r.commit, r.runId, r.mix]
        .join(' ')
        .toLowerCase()
        .includes(filter.trim().toLowerCase())
  )
  return (
    <>
      <PageTitle
        sub={t(
          'Gateway requests only. Query strings, bodies and headers are omitted.',
          '只记录经过网关的请求，不记录查询参数、请求体和请求头。'
        )}
      >
        <StreamTools frozen={frozen} freeze={freeze} rows={rows} />
      </PageTitle>
      <div className="toolbar">
        <Filter value={filter} change={change} placeholder={t('Search requests…', '搜索请求…')} />
        <Choice
          label={t('Mix', '组合')}
          value={mix}
          onChange={setMix}
          options={[{ id: '', name: t('All mixes', '全部组合') }, ...data.mixes]}
        />
        <Choice
          label={t('Service', '服务')}
          value={service}
          onChange={setService}
          options={[{ id: '', name: t('All services', '全部服务') }, ...data.services]}
        />
        <button
          className={`chip ${errors ? 'selected' : ''}`}
          aria-pressed={errors}
          onClick={() => toggle(!errors)}
        >
          {t('Errors only', '仅错误')}
        </button>
      </div>
      <div className="panel table-scroll">
        <table className="table">
          <thead>
            <tr>
              {[
                'Time|时间',
                'Method|方法',
                'Path|路径',
                'Status|状态',
                'Mix|组合',
                'Target|目标',
                'Size|大小',
                'Duration|耗时'
              ].map((label) => (
                <th key={label}>{t(label.split('|')[0], label.split('|')[1])}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => (
              <tr key={item.id} className="clickable" onClick={() => open({ kind: 'trace', trace: item })}>
                <td>
                  <code>{time(item.at)}</code>
                </td>
                <td>
                  <code className="method">{item.method}</code>
                </td>
                <td>
                  <button className="flat trim path" title={item.path}>
                    {item.path}
                  </button>
                </td>
                <td>
                  <span className={item.status < 400 ? 'success' : 'failure'}>{item.status}</span>{' '}
                  {item.fault && <Zap size={12} className="warning" />}
                </td>
                <td>
                  {item.mix} <small>r{item.revision}</small>
                </td>
                <td>
                  <code>
                    {item.service}@{item.variant}
                  </code>
                </td>
                <td>{bytes(item.bytes)}</td>
                <td>{ms(item.durationMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <Empty
            icon={Search}
            title={t('No matching requests', '没有匹配的请求')}
            detail={t('Try opening a preview or changing the filters.', '尝试打开预览或修改筛选条件。')}
          />
        )}
      </div>
    </>
  )
}

export function Logs() {
  const { feed, data, t } = useStudio()
  const [frozen, freeze] = useState<Feed>()
  const [filter, change] = useState('')
  const [service, setService] = useState('')
  const [kind, setKind] = useState('')
  const rows = (frozen || feed).logs.filter(
    (r) =>
      (!service || service === r.service) &&
      (!kind || kind === r.kind) &&
      [r.message, r.service + '@' + r.variant, r.kind]
        .join(' ')
        .toLowerCase()
        .includes(filter.trim().toLowerCase())
  )
  return (
    <>
      <PageTitle
        sub={t(
          'Recent process output, newest first. Logs stay in memory.',
          '运行输出按时间倒序排列，日志只保存在内存。'
        )}
      >
        <StreamTools frozen={frozen} freeze={freeze} rows={rows} logs />
      </PageTitle>
      <div className="toolbar">
        <Filter value={filter} change={change} placeholder={t('Filter output…', '筛选输出…')} />
        <Choice
          label={t('Service', '服务')}
          value={service}
          onChange={setService}
          options={[{ id: '', name: t('All services', '全部服务') }, ...data.services]}
        />
        <Choice
          label={t('Stream', '类型')}
          value={kind}
          onChange={setKind}
          options={[
            { id: '', name: t('All streams', '全部类型') },
            ...['system', 'stdout', 'stderr'].map((id) => ({ id, name: id }))
          ]}
        />
      </div>
      <div className="terminal">
        {!rows.length && <Empty icon={SquareTerminal} title={t('No matching logs', '没有匹配的日志')} />}
        {rows.map((log) => (
          <div key={log.seq}>
            <time>{time(log.at)}</time>
            <span>
              {log.service}@{log.variant}
            </span>
            <em className={log.kind}>{log.kind}</em>
            <code>{log.message}</code>
          </div>
        ))}
      </div>
    </>
  )
}
