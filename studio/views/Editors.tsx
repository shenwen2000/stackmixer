import { useEffect, useState } from 'react'
import { Check, ChevronRight, Copy, Download, GitBranch, History, RotateCcw, Trash2, Zap } from 'lucide-react'
import type { ActiveMix, HistoryEntry } from '../../src/domain/models'
import type { Fault, Mix, Scenario } from '../../src/domain/schema'
import { useStudio } from '../lib/state'
import { api, download, go, slug, time } from '../lib/client'
import { Choice, HelpText, JsonBlock, PhaseBadge, ServiceIcon } from '../lib/ui'

export function MixEditor({ existing, from }: { existing?: ActiveMix; from?: Mix }) {
  const { data, t, open, action, execute, update, notify } = useStudio()
  const template = existing || from || data.mixes[0]
  const [name, setName] = useState(existing ? existing.name : from ? from.name + t(' copy', ' 副本') : '')
  const [routes, setRoutes] = useState(template.routes)
  const [base, setBase] = useState(template.id)
  const [id, setId] = useState(existing?.id ?? '')
  const [busy, setBusy] = useState(false)
  const generated = slug(name)
  const selected = data.mixes.find((m) => m.id === base)
  const faults = from ? from.faults : selected?.faults
  const save = async () => {
    if (!name.trim()) throw new Error(t('Enter a mix name.', '请输入组合名称。'))
    setBusy(true)
    try {
      if (existing) await update(existing, { name, routes })
      else await action({ action: 'create', mix: { id: id || generated, name, routes, faults } })
      open(null)
      go('board')
      notify(existing ? t('Mix updated', '组合更新成功') : t('New preview is live', '新预览已就绪'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault()
        execute(save)
      }}
    >
      <div className="field-grid">
        <label>
          {t('Name', '名称')}
          <input
            required
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="Candidate"
          />
        </label>
        <label>
          {t('Mix ID', '组合 ID')}
          <input
            value={id}
            disabled={!!existing}
            placeholder={generated}
            maxLength={48}
            onChange={(e) => setId(e.target.value)}
          />
        </label>
      </div>
      {!existing && !from && (
        <label>
          {t('Start from', '使用以下组合为起点')}
          <Choice
            label={t('Source mix', '源组合')}
            options={data.mixes}
            value={base}
            onChange={(value) => {
              setBase(value)
              setRoutes(data.mixes.find((m) => m.id === value)!.routes)
            }}
          />
        </label>
      )}
      <div className="edit-routes">
        {data.services.map((service) => (
          <div key={service.id}>
            <span>
              <ServiceIcon service={service.id} />
              {service.name}
            </span>
            <Choice
              label={service.name}
              value={routes[service.id]}
              onChange={(value) => setRoutes({ ...routes, [service.id]: value })}
              options={data.instances
                .filter((i) => i.service === service.id)
                .map((i) => ({ id: i.variant, name: i.label }))}
            />
          </div>
        ))}
      </div>
      {existing?.source === 'file' && (
        <HelpText>
          {t(
            'Changes are local. Reset to load the manifest definition again.',
            '修改只保留在本机。重置可恢复为配置文件中的定义。'
          )}
        </HelpText>
      )}
      <div className="dialog-actions">
        {existing?.source === 'studio' && (
          <button
            type="button"
            className="btn danger-text"
            onClick={() => open({ kind: 'remove', mix: existing })}
          >
            <Trash2 size={15} />
            {t('Delete', '删除')}
          </button>
        )}
        {existing?.changed && (
          <button
            type="button"
            className="btn"
            onClick={() =>
              execute(async () => {
                await action({ action: 'restore', id: existing.id, revision: existing.revision })
                open(null)
              })
            }
          >
            <RotateCcw size={14} />
            {t('Reset', '重置')}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => open(null)}>
          {t('Cancel', '取消')}
        </button>
        <button className="btn primary" disabled={busy}>
          {existing ? t('Save changes', '保存') : t('Create mix', '创建组合')}
        </button>
      </div>
    </form>
  )
}

export function VariantEditor({ mix, service }: { mix: ActiveMix; service: string }) {
  const { t, data, open, execute, update, notify } = useStudio()
  const [busy, setBusy] = useState(false)
  const fault = mix.faults?.[service]
  const [delay, setDelay] = useState(String(fault?.delayMs || ''))
  const [status, setStatus] = useState(String(fault?.status || ''))
  const [expanded, expand] = useState(!!fault)
  const info = data.services.find((s) => s.id === service)!
  const active = mix.routes[service]
  const save = async (id: string, next?: Fault | null) => {
    const faults = { ...mix.faults }
    if (next === null) delete faults[service]
    else if (next) faults[service] = next
    setBusy(true)
    try {
      if (id !== active || next !== undefined)
        await update(mix, { routes: { ...mix.routes, [service]: id }, faults })
      open(null)
      notify(t('Routing updated', '路由已更新'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="form">
      <div className="route-context">
        <ServiceIcon service={service} />
        <strong>{mix.name}</strong>
        <ChevronRight size={14} />
        <span>{info.name}</span>
        <code>{info.path}</code>
      </div>
      <div className="variants">
        {data.instances
          .filter((i) => i.service === service)
          .map((item) => (
            <button
              key={item.variant}
              className={item.variant === active ? 'chosen' : ''}
              type="button"
              disabled={busy}
              onClick={() => execute(() => save(item.variant))}
            >
              <GitBranch size={17} />
              <span>
                <code>{item.label}</code>
                <small>
                  {item.git && item.git.commit.slice(0, 8) + ' · '}
                  {item.url.replace('http://', '')}
                </small>
              </span>
              <PhaseBadge phase={item.phase} />
              {active === item.variant && <Check size={16} />}
            </button>
          ))}
      </div>
      <button className="text" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <Zap size={15} />
        {t('Fault injection', '注入故障')}
        <ChevronRight className={expanded ? 'rotated' : ''} size={14} />
      </button>
      {expanded && (
        <>
          <p>
            {t(
              'Only this service in this mix is affected. A forced status skips the upstream.',
              '只影响当前组合中的这个服务。设置强制状态码后不会请求上游。'
            )}
          </p>
          <div className="field-grid">
            <label>
              {t('Delay (ms)', '延迟（毫秒）')}
              <input
                type="number"
                min={0}
                max={15000}
                value={delay}
                placeholder="0 – 15000"
                onChange={(e) => setDelay(e.target.value)}
              />
            </label>
            <label>
              {t('Force status', '强制状态码')}
              <input
                type="number"
                min={400}
                max={599}
                value={status}
                placeholder="400 – 599"
                onChange={(e) => setStatus(e.target.value)}
              />
            </label>
          </div>
          <div className="dialog-actions">
            {fault && (
              <button className="btn" disabled={busy} onClick={() => execute(() => save(active, null))}>
                {t('Clear fault', '清除故障')}
              </button>
            )}
            <button
              className="btn primary"
              disabled={busy || (!delay && !status)}
              onClick={() =>
                execute(() =>
                  save(active, {
                    ...(delay ? { delayMs: Number(delay) } : {}),
                    ...(status ? { status: Number(status) } : {})
                  })
                )
              }
            >
              {t('Apply fault', '应用故障')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

export function HistoryList({ mix }: { mix: ActiveMix }) {
  const { t, open, action, execute, notify } = useStudio()
  const [entries, set] = useState<HistoryEntry[]>([])
  const [failure, setFailure] = useState('')
  useEffect(() => {
    void api<HistoryEntry[]>('history/' + mix.id)
      .then(set)
      .catch((e) => setFailure(e.message))
  }, [mix.id])
  return (
    <div className="form">
      <p>
        {mix.name} ·{' '}
        {t(
          'Restoring creates a new revision. It does not revert source code or application data.',
          '恢复会创建新的路由版本，不会撤销源码与业务数据。'
        )}
      </p>
      {failure && <p className="failure">{failure}</p>}
      {entries.map((entry) => (
        <article key={entry.revision} className="history-entry">
          <header>
            <History size={16} />
            <strong>
              r{entry.revision} · {entry.mix.name}
            </strong>
            <time>{time(entry.at)}</time>
            <span className="spacer" />
            {entry.revision === mix.revision ? (
              <span className="badge good">{t('Current', '当前')}</span>
            ) : (
              <button
                className="btn small"
                onClick={() =>
                  execute(async () => {
                    await action({
                      action: 'restore',
                      id: mix.id,
                      revision: mix.revision,
                      to: entry.revision
                    })
                    open(null)
                    notify(t('Routes restored', '已恢复路由'))
                  })
                }
              >
                {t('Restore', '恢复')}
              </button>
            )}
          </header>
          <div className="chips">
            {Object.entries(entry.mix.routes).map(([service, v]) => (
              <code className="tag" key={service}>
                {service}@{v}
                {entry.mix.faults?.[service] && <Zap size={12} className="warning" />}
              </code>
            ))}
          </div>
        </article>
      ))}
    </div>
  )
}

export function RecipeEditor({ item, duplicate }: { item?: Scenario; duplicate?: boolean }) {
  const { data, t, action, execute, open, notify, selectScenario } = useStudio()
  const locked = !!item && !duplicate && data.scenarios.some((s) => s.id === item.id && s.source === 'file')
  const [name, setName] = useState(item?.name ? item.name + (duplicate ? ' copy' : '') : '')
  const [path, setPath] = useState('/')
  const [status, setStatus] = useState('200')
  const [advanced, setAdvanced] = useState(!!item)
  const [text, setText] = useState(() =>
    item
      ? JSON.stringify(
          {
            id: item.id + (duplicate ? '-copy' : ''),
            name,
            description: item.description,
            steps: item.steps
          },
          null,
          2
        )
      : ''
  )
  const [busy, setBusy] = useState(false)
  const basic = (): Scenario => ({
    name,
    id: slug(name),
    steps: [
      { name: name || 'Request', method: 'GET', path, expect: [{ op: 'status', value: Number(status) }] }
    ]
  })
  const save = async () => {
    const recipe: Scenario = advanced ? JSON.parse(text) : basic()
    if (data.scenarios.some((s) => s.id === recipe.id) && (!item || duplicate || item.id !== recipe.id)) {
      throw new Error(
        t('Choose a new ID. This scenario already exists.', '已存在相同 ID 的场景，请更换 ID。')
      )
    }
    setBusy(true)
    try {
      await action({ action: 'saveRecipe', recipe })
      selectScenario(recipe.id)
      open(null)
      notify(t('Scenario saved', '已保存场景'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault()
        execute(save)
      }}
    >
      {!advanced ? (
        <>
          <label>
            {t('Name', '场景名称')}
            <input
              required
              placeholder="Health check"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="field-grid">
            <label>
              GET
              <input required value={path} onChange={(e) => setPath(e.target.value)} />
            </label>
            <label>
              {t('Expected status', '预期状态码')}
              <input
                required
                type="number"
                min={100}
                max={599}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            className="text"
            onClick={() => {
              setText(JSON.stringify(basic(), null, 2))
              setAdvanced(true)
            }}
          >
            {t('Edit as multi-step JSON', '编辑为多步 JSON')}
            <ChevronRight size={14} />
          </button>
        </>
      ) : (
        <label>
          {t('Scenario JSON', '场景 JSON')}
          <textarea
            className="editor"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            readOnly={locked}
          />
        </label>
      )}
      <HelpText>
        {locked
          ? t(
              'Defined in the manifest. Duplicate it to try changes.',
              '场景由配置文件定义，可复制后尝试修改。'
            )
          : t(
              'Use local test data. Scenario definitions and redacted JSON excerpts can be stored on this computer.',
              '请使用测试数据。场景定义和脱敏后的 JSON 片段可能存于本机。'
            )}
      </HelpText>
      <div className="dialog-actions">
        {advanced && (
          <button
            type="button"
            className="btn"
            onClick={() => execute(() => download('scenario.json', JSON.parse(text)))}
          >
            <Download size={14} />
            {t('Export', '导出')}
          </button>
        )}
        {locked ? (
          <button
            type="button"
            className="btn primary"
            onClick={() => open({ kind: 'recipe', item, duplicate: true })}
          >
            <Copy size={14} />
            {t('Duplicate', '复制')}
          </button>
        ) : (
          <button className="btn primary" disabled={busy}>
            {t('Save scenario', '保存场景')}
          </button>
        )}
      </div>
    </form>
  )
}

export function Connect() {
  const { t } = useStudio()
  const [value, set] = useState('web:5173\napi@main:3100\napi@next:3101')
  const parts = value.trim().split(/\s+/)
  const ok = parts.every((s) =>
    /^[a-z][a-z0-9_-]*(?:@[a-z][a-z0-9_-]*)?:[1-9]\d{0,4}(?::\/[A-Za-z0-9_/-]*)?$/.test(s)
  )
  return (
    <div className="form">
      <p>
        {t(
          'Use servers you already run. List one service per line, with an optional variant and path prefix.',
          '复用已在运行的本地服务。每行一个服务，版本名和路径前缀可选。'
        )}
      </p>
      <label>
        {t('service@variant:port[:/path]', '服务@版本:端口[:/路径]')}
        <textarea
          spellCheck={false}
          rows={5}
          className="mono"
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      {ok ? (
        <>
          <JsonBlock
            label={t('Start a separate session', '启动独立会话')}
            value={`stackmixer quick ${parts.join(' ')}`}
          />
          <JsonBlock
            label={t('Save in your project directory', '在你的项目目录保存')}
            value={`stackmixer init ${parts.join(' ')}\nstackmixer up`}
          />
        </>
      ) : (
        <p className="failure">
          {t('Use a port and local service name for every line.', '每行请填写服务名和本机端口。')}
        </p>
      )}
      <HelpText>
        {t(
          'Use the CLI in your own terminal. The first service gets /, others get /service. Your frontend must request relative paths such as /api/cart. Use node dist/cli.js in a source checkout.',
          '在自己的终端执行 CLI。首个服务默认为 /，其余为 /服务名。请让前端使用 /api/cart 这样的相对地址。从源码运行时将 stackmixer 替换为 node dist/cli.js。'
        )}
      </HelpText>
    </div>
  )
}
