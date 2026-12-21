import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { useApp } from '../store/app'
import { Modal } from './Modal'

type ResultType = 'quick' | 'asset' | 'script' | 'episode' | 'scene' | 'shot'

interface SearchResult {
  id: string
  type: ResultType
  title: string
  sub: string
  badge: string
  to: string
}

const BADGE: Record<ResultType, { label: string; cls: string }> = {
  quick: { label: '快捷入口', cls: 'bg-white/[0.06] text-slate-300' },
  asset: { label: '资产', cls: 'bg-emerald-500/15 text-emerald-300' },
  script: { label: '剧本', cls: 'bg-accent-600/20 text-accent-300' },
  episode: { label: '剧集', cls: 'bg-sky-500/15 text-sky-300' },
  scene: { label: '场次', cls: 'bg-amber-500/15 text-amber-300' },
  shot: { label: '分镜', cls: 'bg-rose-500/15 text-rose-300' }
}

const QUICK_LINKS: Omit<SearchResult, 'type' | 'badge'>[] = [
  { id: 'q-dashboard', title: '仪表盘', sub: '硬件状态、ComfyUI 连接与项目列表', to: '/dashboard' },
  { id: 'q-assets', title: '资产管理', sub: '角色 / 场景 / 道具资产库', to: '/assets' },
  { id: 'q-director', title: '导演台', sub: '分段生成、文案台与时间轴', to: '/director' },
  { id: 'q-storyboard', title: '剧本与分镜', sub: '剧本 → 剧集 → 场次 → 分镜', to: '/director?tab=storyboard' },
  { id: 'q-memory', title: '记忆库', sub: '世界观 / 角色 / 风格 / 连续性 / 决策日志', to: '/memory' },
  { id: 'q-ai', title: 'AI 助手', sub: 'H3AI 导演助理', to: '/ai' },
  { id: 'q-queue', title: '生成队列', sub: '任务进度、失败重试与历史', to: '/queue' },
  { id: 'q-trash', title: '回收站', sub: '已删除的工程 / 资产 / 剧本 / 分镜', to: '/trash' },
  { id: 'q-settings', title: '设置', sub: '工作流模板、MCP、数据维护与更新', to: '/settings' }
]

/**
 * 全局搜索（Ctrl+K / Cmd+K）：跨资产、剧本、剧集、场次、分镜检索并跳转。
 * 输入为空时展示常用页面快捷入口。
 */
export function GlobalSearch(): React.JSX.Element {
  const open = useApp((s) => s.searchOpen)
  const setOpen = useApp((s) => s.setSearchOpen)
  const project = useApp((s) => s.project)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const close = (): void => {
    setOpen(false)
    setQuery('')
    setActive(0)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        const st = useApp.getState()
        if (st.searchOpen) {
          close()
        } else {
          st.setSearchOpen(true)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const results = useMemo<SearchResult[]>(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      return QUICK_LINKS.map((x) => ({
        ...x,
        type: 'quick' as const,
        badge: BADGE.quick.label
      }))
    }
    if (!project) return []
    const hits: SearchResult[] = []
    const match = (...parts: (string | undefined | null)[]): boolean =>
      parts.some((p) => (p ?? '').toLowerCase().includes(q))

    for (const a of project.assets) {
      if (!match(a.name, a.alias, a.description, a.prompt, ...(a.tags ?? []))) continue
      hits.push({
        id: `asset:${a.id}`,
        type: 'asset',
        title: a.name || '未命名资产',
        sub: [a.alias, a.description, (a.tags ?? []).join(' / ')].filter(Boolean).join(' · ') || '资产',
        badge: BADGE.asset.label,
        to: `/assets?q=${encodeURIComponent(a.name)}`
      })
    }
    for (const s of project.scripts) {
      if (!match(s.name)) continue
      hits.push({
        id: `script:${s.id}`,
        type: 'script',
        title: s.name,
        sub: '剧本',
        badge: BADGE.script.label,
        to: `/director?tab=storyboard&scriptId=${s.id}`
      })
    }
    for (const ep of project.episodes) {
      if (!match(ep.title, ep.summary)) continue
      hits.push({
        id: `episode:${ep.id}`,
        type: 'episode',
        title: ep.title,
        sub: ep.summary || '剧集',
        badge: BADGE.episode.label,
        to: `/director?tab=storyboard&episodeId=${ep.id}`
      })
    }
    for (const sc of project.scenes) {
      if (!match(sc.title, sc.location, sc.time, sc.summary)) continue
      hits.push({
        id: `scene:${sc.id}`,
        type: 'scene',
        title: sc.title,
        sub: [sc.location, sc.time, sc.summary].filter(Boolean).join(' · ') || '场次',
        badge: BADGE.scene.label,
        to: `/director?tab=storyboard&sceneId=${sc.id}`
      })
    }
    for (const sh of project.shots) {
      if (!match(sh.title, sh.description, sh.prompt, sh.dialogue, sh.camera)) continue
      hits.push({
        id: `shot:${sh.id}`,
        type: 'shot',
        title: `分镜 ${sh.index} · ${sh.title || '未命名'}`,
        sub: sh.prompt || sh.description || '分镜',
        badge: BADGE.shot.label,
        to: `/director?tab=storyboard&shotId=${sh.id}`
      })
    }
    return hits.slice(0, 60)
  }, [project, query])

  const choose = (r: SearchResult | undefined): void => {
    if (!r) return
    close()
    navigate(r.to)
  }

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(results.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(results[active])
    }
  }

  if (!open) return <></>

  return (
    <Modal
      title="全局搜索"
      size="lg"
      onClose={close}
      footer={
        <div className="flex w-full items-center justify-between text-[11px] text-slate-500">
          <span>↑↓ 选择 · Enter 打开 · Esc 关闭</span>
          <span>{query.trim() ? `找到 ${results.length} 条结果` : '输入关键词搜索当前工程'}</span>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            className="field !py-2.5 pl-9 pr-9 text-sm"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onInputKeyDown}
            placeholder="搜索资产、剧本、剧集、场次、分镜…"
            aria-label="全局搜索关键词"
          />
          {query && (
            <button
              type="button"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:bg-white/10 hover:text-white"
              onClick={() => {
                setQuery('')
                setActive(0)
              }}
              title="清空搜索"
              aria-label="清空搜索"
            >
              <X size={14} />
            </button>
          )}
        </div>
        {!project && query.trim() && (
          <div className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            还没有打开工程，只能使用上方快捷入口。先在仪表盘打开或新建一个工程后再搜索资产与分镜。
          </div>
        )}
        {results.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">没有匹配的结果，换个关键词试试。</div>
        ) : (
          <div className="max-h-[420px] space-y-1 overflow-y-auto" role="listbox" aria-label="搜索结果">
            {results.map((r, i) => {
              const b = BADGE[r.type]
              return (
                <button
                  key={r.id}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                    i === active ? 'bg-accent-600/20' : 'hover:bg-white/[0.05]'
                  }`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(r)}
                >
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${b.cls}`}>{b.label}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-slate-200">{r.title}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-slate-500">{r.sub}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-600">{r.type === 'quick' ? '打开' : '跳转'}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
