import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Copy,
  Cpu,
  Download,
  FolderKanban,
  FolderPlus,
  Gauge,
  HardDrive,
  ListOrdered,
  Pencil,
  RefreshCw,
  Trash2,
  Upload
} from 'lucide-react'
import type { ProjectSummary } from '@shared/types'
import { useApp } from '../store/app'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { OnboardingChecklist } from '../components/OnboardingChecklist'
import { EmptyState, PageHeader, StatCard } from '../components/ui'

export default function Dashboard(): React.JSX.Element {
  const hardware = useApp((s) => s.hardware)
  const comfy = useApp((s) => s.comfy)
  const loadHardware = useApp((s) => s.loadHardware)
  const refreshComfy = useApp((s) => s.refreshComfy)
  const openProject = useApp((s) => s.openProject)
  const createProject = useApp((s) => s.createProject)
  const renameProject = useApp((s) => s.renameProject)
  const deleteProject = useApp((s) => s.deleteProject)
  const duplicateProject = useApp((s) => s.duplicateProject)
  const navigate = useNavigate()

  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [newName, setNewName] = useState('')
  /** 正在导出/导入的工程 id（'import' 表示导入） */
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** 正在行内改名的工程 id */
  const [renamingId, setRenamingId] = useState<string | null>(null)
  /** 等待确认删除的工程（null = 不显示确认框） */
  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null)
  /** 行内改名按 Esc 取消时置 true，失焦时据此放弃提交 */
  const renameCancelled = useRef(false)

  /** 导出整个工程（含全部媒体文件）为单个 .jxproj */
  const exportProject = async (id: string, name: string): Promise<void> => {
    setBusy(id)
    setNotice(null)
    try {
      const r = await window.api.projectExport(id)
      if (r.cancelled) return
      const mb = ((r.totalBytes ?? 0) / 1024 / 1024).toFixed(1)
      setNotice(`已导出「${name}」：${r.mediaCount ?? 0} 个媒体文件 · ${mb}MB\n${r.outPath ?? ''}`)
    } catch (e) {
      setNotice(`导出失败：${String((e as Error).message ?? e)}`)
    } finally {
      setBusy(null)
    }
  }

  /** 导入工程包 */
  const importProject = async (): Promise<void> => {
    setBusy('import')
    setNotice(null)
    try {
      const r = await window.api.projectImport()
      if (r.cancelled) return
      loadProjects()
      const nm = (r.project as { name?: string } | undefined)?.name ?? ''
      setNotice(`已导入工程「${nm}」：${r.mediaCount ?? 0} 个媒体文件`)
    } catch (e) {
      setNotice(`导入失败：${String((e as Error).message ?? e)}`)
    } finally {
      setBusy(null)
    }
  }

  const loadProjects = (): void => {
    void window.api.projectList().then(setProjects)
  }

  /** 提交行内改名（Enter / 失焦都走这里；Esc 直接取消） */
  const commitRename = async (id: string, raw: string): Promise<void> => {
    setRenamingId(null)
    const next = raw.trim()
    const cur = projects.find((p) => p.id === id)
    if (!next || !cur || next === cur.name) return
    setBusy(id)
    setNotice(null)
    try {
      await renameProject(id, next)
      loadProjects()
      setNotice(`已重命名为「${next}」`)
    } catch (e) {
      setNotice(`重命名失败：${String((e as Error).message ?? e)}`)
    } finally {
      setBusy(null)
    }
  }

  /** 复制整个工程（含全部媒体）为一份新工程，不切换当前打开的工程 */
  const duplicateOne = async (p: ProjectSummary): Promise<void> => {
    setBusy(p.id)
    setNotice(null)
    try {
      const copy = await duplicateProject(p.id)
      loadProjects()
      setNotice(`已复制为「${copy.name}」`)
    } catch (e) {
      setNotice(`复制失败：${String((e as Error).message ?? e)}`)
    } finally {
      setBusy(null)
    }
  }

  /** 确认框点「删除」后才真正删（主进程再做一次路径安全校验） */
  const confirmDelete = async (): Promise<void> => {
    const p = pendingDelete
    setPendingDelete(null)
    if (!p) return
    setBusy(p.id)
    setNotice(null)
    try {
      const r = await deleteProject(p.id)
      loadProjects()
      const jobsNote =
        r.cancelled > 0
          ? `\n同时取消了 ${r.cancelled} 个进行中的生成任务`
          : r.removed > 0
            ? `\n已清理该工程的 ${r.removed} 条任务记录`
            : ''
      setNotice(`已删除「${p.name}」${jobsNote}`)
    } catch (e) {
      setNotice(`删除失败：${String((e as Error).message ?? e)}`)
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    void loadHardware()
    void refreshComfy()
    loadProjects()
    // ComfyUI 状态改为 App 根组件统一轮询（单一数据源），这里不再各自起定时器
  }, [loadHardware, refreshComfy])

  const gpu = hardware?.gpu
  const vram = gpu?.vramKnown ? `${(gpu.vramMB / 1024).toFixed(0)} GB` : '未知'

  return (
    <div>
      <PageHeader
        title="仪表盘"
        desc="本机硬件能力、ComfyUI 状态与项目总览"
        actions={
          <button className="btn-ghost" onClick={() => void loadHardware()}>
            <RefreshCw size={15} />
            重新检测
          </button>
        }
      />

      <OnboardingChecklist />

      <div className="grid grid-cols-4 gap-4 px-8">
        <StatCard
          label="显卡"
          value={gpu?.name ?? '检测中…'}
          hint={gpu ? (gpu.driver ? `驱动 ${gpu.driver}` : '驱动未知') : '正在读取硬件信息'}
          tone={gpu?.vendor === 'nvidia' ? 'ok' : 'warn'}
          icon={<Cpu size={16} />}
        />
        <StatCard
          label="显存"
          value={vram}
          hint={hardware ? hardware.preset.label : undefined}
          tone={gpu?.vendor === 'nvidia' && gpu.vramMB >= 6144 ? 'ok' : 'warn'}
          icon={<HardDrive size={16} />}
        />
        <StatCard
          label="生成档位"
          value={hardware?.preset.label ?? '—'}
          hint={
            hardware
              ? `${hardware.preset.video.width}×${hardware.preset.video.height} @ ${hardware.preset.video.frames} 帧`
              : undefined
          }
          icon={<Gauge size={16} />}
        />
        <StatCard
          label="ComfyUI"
          value={comfy?.online ? '已连接' : '未连接'}
          hint={comfy?.online ? `v${comfy.version}` : '请确认已启动并配置地址'}
          tone={comfy?.online ? 'ok' : 'bad'}
        />
      </div>

      <div className="mt-4 grid grid-cols-3 gap-4 px-8">
        <div className="panel col-span-2 p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
            <Gauge size={15} className="text-accent-400" />
            硬件建议
          </div>
          {hardware?.recommendations.length ? (
            <ul className="space-y-2">
              {hardware.recommendations.map((r, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-slate-300">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent-400" />
                  {r}
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-sm text-slate-500">检测中…</div>
          )}
        </div>

        <div className="panel p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
            <HardDrive size={15} className="text-accent-400" />
            运行环境
          </div>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-500">模式</span>
              <span className="text-slate-200">
                {hardware?.comfyMode === 'local-full'
                  ? '本地全功能'
                  : hardware?.comfyMode === 'local-image'
                    ? '本地图片'
                    : '远程'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">队列</span>
              <span className="text-slate-200">
                {comfy ? `${comfy.queueRunning} 运行 / ${comfy.queueRemaining} 等待` : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="px-8 pb-8">
        <div className="mb-3 mt-6 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">项目</h2>
          <div className="flex items-center gap-2">
            <input
              className="field w-56"
              placeholder="新项目名称"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newName.trim()) {
                  void createProject(newName.trim()).then(() => {
                    setNewName('')
                    loadProjects()
                  })
                }
              }}
            />
            <button className="btn-ghost" disabled={busy === 'import'} onClick={() => void importProject()}>
              <Upload size={15} />
              {busy === 'import' ? '导入中…' : '导入工程'}
            </button>
            <button
              className="btn-primary"
              disabled={!newName.trim()}
              onClick={() =>
                void createProject(newName.trim()).then(() => {
                  setNewName('')
                  loadProjects()
                })
              }
            >
              <FolderPlus size={15} />
              新建
            </button>
          </div>
        </div>

        {notice && (
          <div className="mb-3 whitespace-pre-wrap rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-300">
            {notice}
          </div>
        )}

        {projects.length === 0 ? (
          <EmptyState title="还没有项目" desc="点击右上角「新建」创建你的第一个视频项目" />
        ) : (
          <div className="grid grid-cols-3 gap-4">
            {projects.map((p) => {
              const renaming = renamingId === p.id
              const head = (
                <>
                  <div className="relative h-[76px] w-full overflow-hidden bg-gradient-to-br from-accent-600/25 via-indigo-600/15 to-ink-900">
                    <div className="absolute inset-0 flex items-center gap-3 px-4">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-lg font-semibold text-white/90">
                        {(p.name || '?').trim().charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        {renaming ? (
                          <input
                            className="field w-full py-1"
                            defaultValue={p.name}
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitRename(p.id, e.currentTarget.value)
                              if (e.key === 'Escape') {
                                // 标记后失焦不再提交，避免 Esc 被 onBlur 兜底又存回去
                                renameCancelled.current = true
                                setRenamingId(null)
                              }
                            }}
                            onBlur={(e) => {
                              if (renameCancelled.current) {
                                renameCancelled.current = false
                                return
                              }
                              void commitRename(p.id, e.currentTarget.value)
                            }}
                          />
                        ) : (
                          <>
                            <div className="flex items-center gap-2">
                              <span className="truncate font-semibold text-white">{p.name}</span>
                              {p.id === localStorage.getItem('jxgf:lastProject') && (
                                <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] text-emerald-300">
                                  最近
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-white/50">
                              更新于 {new Date(p.updatedAt).toLocaleString()}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 px-4 pt-3">
                    <span className="rounded-md bg-white/[0.06] px-2 py-1 text-[11px] text-slate-400">
                      <b className="text-slate-200">{p.scriptCount}</b> 剧本
                    </span>
                    <span className="rounded-md bg-white/[0.06] px-2 py-1 text-[11px] text-slate-400">
                      <b className="text-slate-200">{p.shotCount}</b> 分镜
                    </span>
                    <span className="rounded-md bg-white/[0.06] px-2 py-1 text-[11px] text-slate-400">
                      <b className="text-slate-200">{p.assetCount}</b> 资产
                    </span>
                  </div>
                </>
              )
              return (
                <div key={p.id} className="panel group overflow-hidden transition-colors hover:border-accent/40">
                  {renaming ? (
                    // 改名态不能包在 button 里（button 内不允许交互控件），改成普通容器
                    <div className="block w-full text-left">{head}</div>
                  ) : (
                    <button
                      className="block w-full text-left"
                      onClick={() => void openProject(p.id).then(() => navigate('/assets'))}
                    >
                      {head}
                    </button>
                  )}
                  <div className="mt-3 flex gap-2 border-t border-white/5 px-4 py-3">
                    <button
                      className="btn-ghost flex-1 !px-2 !py-1.5 text-xs"
                      onClick={() => void openProject(p.id).then(() => navigate('/assets'))}
                    >
                      <FolderKanban size={13} />
                      资产管理
                    </button>
                    <button
                      className="btn-ghost flex-1 !px-2 !py-1.5 text-xs"
                      onClick={() => void openProject(p.id).then(() => navigate('/director?tab=storyboard'))}
                    >
                      <ListOrdered size={13} />
                      剧本分镜
                    </button>
                    <button
                      className="btn-ghost flex-1 !px-2 !py-1.5 text-xs"
                      disabled={busy === p.id}
                      title="导出整个工程（含资产图、参考图、成片等全部媒体）"
                      onClick={() => void exportProject(p.id, p.name)}
                    >
                      <Download size={13} />
                      {busy === p.id ? '处理中…' : '导出'}
                    </button>
                  </div>
                  {/* 第二行：工程管理（改名 / 复制 / 删除），与第一行的打开类操作分开，避免卡片按钮挤成一排 */}
                  <div className="flex gap-2 border-t border-white/5 px-4 py-2">
                    <button
                      className="btn-ghost flex-1 !px-2 !py-1.5 text-xs"
                      disabled={busy === p.id}
                      title="重命名工程"
                      onClick={() => {
                        renameCancelled.current = false
                        setRenamingId(p.id)
                      }}
                    >
                      <Pencil size={13} />
                      重命名
                    </button>
                    <button
                      className="btn-ghost flex-1 !px-2 !py-1.5 text-xs"
                      disabled={busy === p.id}
                      title="复制整个工程（含全部剧本、分镜、资产与图片）为一份新工程"
                      onClick={() => void duplicateOne(p)}
                    >
                      <Copy size={13} />
                      复制
                    </button>
                    <button
                      className="btn-ghost flex-1 !px-2 !py-1.5 text-xs text-rose-300 hover:text-rose-200"
                      disabled={busy === p.id}
                      title="删除工程（移入回收站，可恢复）"
                      onClick={() => setPendingDelete(p)}
                    >
                      <Trash2 size={13} />
                      删除
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {pendingDelete && (
        <ConfirmDialog
          title="删除工程"
          danger
          confirmText="删除"
          message={`确定要删除工程「${pendingDelete.name}」吗？\n\n工程会连同全部剧本、分镜、资产图片与记忆库一起移入回收站，可在「回收站」恢复或永久删除。`}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  )
}
