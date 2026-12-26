import type { ReactNode, ButtonHTMLAttributes } from 'react'
import { useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  BadgeCheck,
  Box,
  Boxes,
  Check,
  ChevronDown,
  CircleDashed,
  CodeXml,
  Copy,
  CreditCard,
  FileCode2,
  FlaskConical,
  GitBranch,
  GitFork,
  Grid2x2,
  LayoutGrid,
  ListChecks,
  LoaderCircle,
  Monitor,
  Network,
  Package,
  PanelLeft,
  Play,
  Rows3,
  ScrollText,
  Search,
  Server,
  SquareTerminal,
  Truck,
  X,
  type LucideIcon
} from 'lucide-react'
import type { ActiveMix, Phase, Run } from '../../src/domain/models'
import type { Page } from './client'
import { useStudio } from './state'

export const pages: Record<Page, { en: string; zh: string; icon: LucideIcon }> = {
  board: { en: 'Mix board', zh: '组合面板', icon: LayoutGrid },
  compare: { en: 'Previews', zh: '并排预览', icon: PanelLeft },
  services: { en: 'Services', zh: '服务管理', icon: Boxes },
  trees: { en: 'Worktrees', zh: '工作树', icon: GitFork },
  traffic: { en: 'Traffic', zh: '请求追踪', icon: Activity },
  logs: { en: 'Logs', zh: '运行日志', icon: SquareTerminal },
  matrix: { en: 'Matrix', zh: '组合矩阵', icon: Grid2x2 },
  scenarios: { en: 'Scenarios', zh: '场景库', icon: FlaskConical },
  runs: { en: 'Run history', zh: '运行历史', icon: ListChecks },
  guide: { en: 'Quick guide', zh: '快速指南', icon: FileCode2 }
}

export function IconButton({
  label,
  icon: Icon,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: LucideIcon }) {
  return (
    <button type="button" aria-label={label} title={label} className={'icon-btn ' + className} {...rest}>
      <Icon size={16} />
    </button>
  )
}

export function PageTitle({
  title,
  sub,
  children
}: {
  title?: string
  sub?: ReactNode
  children?: ReactNode
}) {
  const { t, page } = useStudio()
  return (
    <header className="page-title">
      <div>
        <h1>{title ?? t(pages[page].en, pages[page].zh)}</h1>
        {sub && <div className="subtitle">{sub}</div>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  )
}

export function ServiceIcon({ service, tiny = false }: { service: string; tiny?: boolean }) {
  const icons = [Monitor, Package, CreditCard, Truck, Server, Network, CodeXml, Box]
  const { data } = useStudio()
  const index =
    Math.max(
      0,
      data.services.findIndex((s) => s.id === service)
    ) % icons.length
  const Glyph = icons[index]
  return (
    <span className={`service-icon hue-${index % 6} ${tiny ? 'tiny' : ''}`}>
      <Glyph size={tiny ? 14 : 17} />
    </span>
  )
}

export function Pass({ ok, text, square }: { ok?: boolean; text?: string; square?: boolean }) {
  const { t } = useStudio()
  const Icon = ok === undefined ? CircleDashed : ok ? Check : X
  return (
    <span className={`badge ${ok === undefined ? 'neutral' : ok ? 'good' : 'bad'} ${square ? 'square' : ''}`}>
      <Icon size={13} strokeWidth={2.6} />
      {text ?? (ok === undefined ? t('Untested', '未运行') : ok ? t('Passed', '通过') : t('Failed', '失败'))}
    </span>
  )
}

const statuses: Record<Phase, string> = {
  idle: '空闲',
  starting: '正在启动',
  ready: '就绪',
  stopping: '正在停止',
  stopped: '已停止',
  unhealthy: '健康检查失败',
  crashed: '异常退出'
}
export function PhaseBadge({ phase, dot }: { phase: Phase; dot?: boolean }) {
  const { t } = useStudio()
  const color = phase === 'ready' ? 'good' : ['unhealthy', 'crashed'].includes(phase) ? 'bad' : 'neutral'
  const label = t(phase.slice(0, 1).toUpperCase() + phase.slice(1), statuses[phase])
  return dot ? (
    <i className={`status-dot ${color}`} aria-label={label} title={label} />
  ) : (
    <span className={`badge ${color}`}>
      <i className="status-dot" />
      {label}
    </span>
  )
}

export function Choice({
  label,
  value,
  options,
  onChange,
  className,
  disabled
}: {
  label: string
  value: string
  options: { id: string; name: string }[]
  onChange: (id: string) => void
  className?: string
  disabled?: boolean
}) {
  return (
    <span className={`choice ${className || ''}`}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </span>
  )
}

export function ScenarioSelect() {
  const { data, scenario, selectScenario, t } = useStudio()
  return (
    <Choice
      label={t('Scenario', '场景')}
      value={scenario}
      onChange={selectScenario}
      options={data.scenarios.length ? data.scenarios : [{ id: '', name: t('No scenarios', '暂无场景') }]}
    />
  )
}

export function Filter({
  value,
  change,
  placeholder
}: {
  value: string
  change: (s: string) => void
  placeholder: string
}) {
  return (
    <label className="filter">
      <Search size={15} />
      <input
        type="search"
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}

export function PreviewLink({ mix, plain }: { mix: ActiveMix; plain?: boolean }) {
  const { copy, t } = useStudio()
  const label = t('Open ', '打开 ') + mix.name
  return (
    <span className="preview-link">
      <a title={label} aria-label={label} href={mix.url} target="_blank" rel="noreferrer">
        {!plain && <code>{mix.url.replace('http://', '')}</code>}
        <ArrowUpRight size={15} />
      </a>
      {!plain && <IconButton label={t('Copy URL', '复制地址')} icon={Copy} onClick={() => copy(mix.url)} />}
    </span>
  )
}

export function Empty({
  icon: Icon = Rows3,
  title,
  detail,
  children
}: {
  icon?: LucideIcon
  title: string
  detail?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="empty">
      <span>
        <Icon size={23} />
      </span>
      <h3>{title}</h3>
      {detail && <p>{detail}</p>}
      {children}
    </div>
  )
}

export function ResultLine({ run }: { run: Run }) {
  const { t } = useStudio()
  if (run.unverified)
    return (
      <span className="warning">
        {t('Unverified', '未验证')} · {run.unverified.join(', ')}
      </span>
    )
  const step = run.steps.find((s) => !s.passed)
  if (!step)
    return (
      <span className="result-line success">
        <BadgeCheck size={15} />
        {run.steps.length} {t('steps passed', '步均通过')}
      </span>
    )
  const problem = step.assertions.find((a) => !a.passed)
  if (!problem) return <span className="result-line failure">{step.error || step.name}</span>
  const check = problem.rule
  return (
    <span className="result-line">
      <code>{'path' in check ? check.path : check.op}</code>
      <span className="success">{JSON.stringify('value' in check ? check.value : true)}</span>
      <span className="muted">→</span>
      <strong className="failure">{JSON.stringify(problem.actual)}</strong>
    </span>
  )
}

export function RunButton({ mix, compact = false }: { mix: ActiveMix; compact?: boolean }) {
  const [busy, setBusy] = useState(false)
  const { t, execute, run } = useStudio()
  const Icon = busy ? LoaderCircle : Play
  return (
    <button
      className={`btn ${compact ? 'small' : 'primary'}`}
      disabled={busy}
      onClick={() =>
        execute(async () => {
          setBusy(true)
          try {
            await run(mix)
          } finally {
            setBusy(false)
          }
        })
      }
    >
      <Icon size={14} className={busy ? 'spin' : ''} />
      {t('Run check', '运行检查')}
    </button>
  )
}

export function BranchLabel({ service, variant }: { service: string; variant: string }) {
  const studio = useStudio()
  const item = studio.variant(service, variant)
  return (
    <span className="branch-label">
      <GitBranch size={13} />
      {item?.label || variant}
    </span>
  )
}

export function JsonBlock({ value, label = 'JSON' }: { value: unknown; label?: string }) {
  const { copy, t } = useStudio()
  const data = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return (
    <div className="code-block">
      <div>
        <span>{label}</span>
        <IconButton label={t('Copy', '复制')} icon={Copy} onClick={() => copy(data)} />
      </div>
      <pre>{data}</pre>
    </div>
  )
}

export function Logotype() {
  return (
    <span className="logotype">
      <img src="/mark.svg" alt="" width="31" height="31" />
      StackMixer
    </span>
  )
}

export function HelpText({ children }: { children: ReactNode }) {
  return (
    <div className="help">
      <ScrollText size={17} />
      <span>{children}</span>
    </div>
  )
}
