import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUpRight,
  BookOpen,
  Boxes,
  ChevronRight,
  CircleHelp,
  ExternalLink,
  Languages,
  Menu,
  Moon,
  Plug,
  Search,
  Sun,
  X
} from 'lucide-react'
import { Provider, useStudio } from './lib/state'
import type { Page } from './lib/client'
import { IconButton, JsonBlock, Logotype, PageTitle, pages } from './lib/ui'
import { Board, Compare } from './views/Board'
import { Matrix, Scenarios, Runs } from './views/Lab'
import { Services, Traffic, Logs, Worktrees } from './views/Runtime'
import { Modal } from './views/Details'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './style.css'
import './panels.css'
import './responsive.css'

const repo = 'https://github.com/shenwen2000/stackmixer'

function Guide() {
  const { t, open, zh } = useStudio()
  const steps = [
    {
      title: t('Make the two changes collide', '重现两个分支一起运行的故障'),
      text: t(
        'In the Orbit demo, Catalog adds a dollar amount. Checkout reads that amount as cents. Open Matrix to see both branches pass in isolation, then inspect the failing cell. On Mix board, choose fix/units for Checkout and run the check again.',
        '示例中，商品服务新增了美元金额，结账服务却把它当成美分。打开组合矩阵查看两个分支各自通过、合并失败的情况。然后回到组合面板，把结账服务切换到 fix/units 再次验证。'
      ),
      snippet: 'stackmixer demo'
    },
    {
      title: t('Connect servers you already run', '接入已有的本地服务'),
      text: t(
        'The first service owns /. Other services get their own prefix. Use same-origin paths such as /api/items in your frontend. Hard-coded external URLs skip the gateway. To save a manifest, replace quick with init.',
        '首个服务占用根路由，后续服务使用各自的路径前缀。前端请使用 /api/items 等同源相对地址。硬编码的外部地址会绕过网关。将 quick 替换为 init 可保存配置。'
      ),
      snippet: 'stackmixer quick web:5173 api@main:3100 api@next:3101'
    },
    {
      title: t('Run local worktrees together', '组合本机工作树'),
      text: t(
        'Set a command and cwd in the first variant of a managed service. Listen on process.env.PORT or pass {port} as an argument. Attach an existing checkout or create a new detached one. Only run workspaces you trust.',
        '在托管服务的首个版本中设置 command 和 cwd。使用环境变量 PORT 或 {port} 参数监听指定端口。你可以接入已有工作树，或创建分离工作树。请只启动可信的项目。'
      ),
      snippet:
        'stackmixer attach api next ../api-next\nstackmixer checkout web redesign feature/redesign\nstackmixer up'
    },
    {
      title: t('Bring a failing combination to CI', '在 CI 复现冲突'),
      text: t(
        'Choose one scenario and up to four axes. Run cells sequentially using real HTTP. State, databases, cookies and queues are not isolated. The preview gateway routes incoming requests only.',
        '选择一个测试场景和最多四个维度，通过真实 HTTP 顺序执行。进程状态、数据库、Cookie 和队列均不隔离。预览网关只处理经过它的请求。'
      ),
      snippet:
        'stackmixer matrix --scenario checkout --axis catalog=main,money --axis checkout=main,coupon --junit report.xml'
    }
  ]
  return (
    <>
      <PageTitle sub={t('From the first preview to CI.', '从第一次预览到 CI。')}>
        <a
          className="btn"
          href={repo + (zh ? '/blob/main/README.zh-CN.md' : '#readme')}
          target="_blank"
          rel="noreferrer"
        >
          <BookOpen size={15} />
          {t('Documentation', '文档')}
          <ArrowUpRight size={14} />
        </a>
        <button className="btn primary" onClick={() => open({ kind: 'connect' })}>
          <Plug size={15} />
          {t('Connect project', '接入项目')}
        </button>
      </PageTitle>
      <div className="guide stack">
        {steps.map((step, i) => (
          <article className="panel" key={i}>
            <h2>
              <span>{i + 1}</span>
              {step.title}
            </h2>
            <p>{step.text}</p>
            <JsonBlock label={t('Terminal', '终端')} value={step.snippet} />
          </article>
        ))}
      </div>
    </>
  )
}

const views: Record<Page, () => ReactNode> = {
  board: Board,
  compare: Compare,
  services: Services,
  trees: Worktrees,
  traffic: Traffic,
  logs: Logs,
  matrix: Matrix,
  scenarios: Scenarios,
  runs: Runs,
  guide: Guide
}

function Shell() {
  const { page, data, t, open, online, dark, toggleTheme, toggleLanguage, overlay } = useStudio()
  const [menu, showMenu] = useState(false)
  const title = t(pages[page].en, pages[page].zh)
  const View = views[page]
  const nav = (id: Page) => {
    const { icon: Icon, en, zh } = pages[id]
    return (
      <a
        key={id}
        className={'nav-item ' + (page === id ? 'selected' : '')}
        aria-current={page === id ? 'page' : undefined}
        href={'#' + id}
        onClick={() => showMenu(false)}
      >
        <Icon size={17} />
        {t(en, zh)}
        {id === 'services' && <span className="counter">{data.services.length}</span>}
        {id === 'traffic' && online && <i className="status-dot good" />}
      </a>
    )
  }
  return (
    <div className="shell">
      {menu && (
        <button
          className="backdrop"
          aria-label={t('Close menu', '关闭菜单')}
          onClick={() => showMenu(false)}
        />
      )}
      <aside className={menu ? 'open' : ''}>
        <div className="brand">
          <a href="#board" onClick={() => showMenu(false)}>
            <Logotype />
          </a>
          <IconButton
            className="mobile-only"
            label={t('Close menu', '关闭菜单')}
            icon={X}
            onClick={() => showMenu(false)}
          />
        </div>
        <nav>
          <div className="nav-label">{t('Workspace', '工作区')}</div>
          {(['board', 'compare', 'services', 'trees'] as const).map(nav)}
          <div className="nav-label">{t('Testing', '测试')}</div>
          {(['matrix', 'scenarios', 'runs'] as const).map(nav)}
          <div className="nav-label">{t('Observe', '观测')}</div>
          {(['traffic', 'logs'] as const).map(nav)}
        </nav>
        <div className="rail-bottom">
          <button
            className="nav-item"
            onClick={() => {
              showMenu(false)
              open({ kind: 'connect' })
            }}
          >
            <Plug size={17} />
            {t('Connect project', '接入项目')}
          </button>
          {nav('guide')}
          <a className="nav-item" href={repo} target="_blank" rel="noreferrer">
            <ExternalLink size={16} />
            GitHub
            <ArrowUpRight className="push" size={14} />
          </a>
        </div>
        <footer>
          <i className={`status-dot ${online ? 'good' : 'bad'}`} />
          {online ? t('Local server', '本地服务') : t('Reconnecting…', '正在重连…')}
          <code>v{data.version}</code>
        </footer>
      </aside>
      <main>
        <div className="topbar">
          <IconButton
            icon={Menu}
            className="mobile-only"
            label={t('Open menu', '打开菜单')}
            onClick={() => showMenu(true)}
          />
          <div className="crumb">
            <Boxes size={16} />
            <strong className="trim">{data.name}</strong>
            <ChevronRight size={14} />
            <span>{title}</span>
          </div>
          {data.demo && <span className="demo-tag">{t('Demo', '演示')}</span>}
          <div className="spacer" />
          <button
            className="search-shortcut"
            aria-label={t('Jump to', '跳转')}
            onClick={() => open({ kind: 'palette' })}
          >
            <Search size={15} />
            <span>{t('Jump to…', '快速跳转…')}</span>
            <kbd>{/mac/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          <span className="divider" />
          <IconButton icon={Languages} label={t('中文', 'English')} onClick={toggleLanguage} />
          <IconButton
            icon={dark ? Sun : Moon}
            label={dark ? t('Light mode', '亮色模式') : t('Dark mode', '深色模式')}
            onClick={toggleTheme}
          />
          <a
            className="icon-btn support"
            title={t('Quick guide', '快速指南')}
            href="#guide"
            aria-label={t('Quick guide', '快速指南')}
          >
            <CircleHelp size={17} />
          </a>
        </div>
        <div className="content">
          {!online && (
            <div className="notice">
              {t('Disconnected from the local server. Waiting to reconnect…', '无法连接本地服务，正在重试…')}
            </div>
          )}
          <View />
        </div>
      </main>
      {overlay && <Modal key={overlay.kind} item={overlay} />}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <Provider>
    <Shell />
  </Provider>
)
