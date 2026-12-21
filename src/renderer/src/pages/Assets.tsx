import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BookText, Image, Layers, Plus, Upload } from 'lucide-react'
import type { Asset, AssetKind } from '@shared/types'
import { pushTrashEntry } from '@shared/trash'
import { useApp } from '../store/app'
import { EmptyState, PageHeader } from '../components/ui'
import { AssetCard } from '../components/AssetCard'
import { kindLabel } from '../components/badges'
import { AssetForm, type AssetFormData } from '../components/AssetForm'
import { AssetGenerateDialog } from '../components/AssetGenerateDialog'
import { CharacterAssetWizard } from '../components/CharacterAssetWizard'
import { AssetBatchGenerateDialog } from '../components/AssetBatchGenerateDialog'
import { ScriptImportDialog, type ExtractedChar } from '../components/ScriptImportDialog'
import { MediaImage } from '../components/MediaImage'
import { NoProject } from '../components/NoProject'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { persistProject } from '../components/mutate'

type Filter = 'all' | AssetKind

const tabs: { id: Filter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'character', label: '角色' },
  { id: 'scene', label: '场景' },
  { id: 'prop', label: '道具' }
]

export default function Assets(): React.JSX.Element {
  const project = useApp((s) => s.project)
  const refreshJobs = useApp((s) => s.refreshJobs)
  const pushNotice = useApp((s) => s.pushNotice)

  // 后台生成轮询：有任务在跑时每 5 秒刷新任务列表。
  // ⚠️ 不要在这里 openProject 重读工程——done 事件会带最新工程快照自动刷新（App.tsx），
  // 而轮询里的磁盘重读会与主进程的产物回写竞态，把刚写回的生成图冲掉（表现为
  // 「生成完成但资产里不显示」）。任务列表刷新用轻量的 refreshJobs 就够了。
  useEffect(() => {
    if (!project?.id) return
    const timer = window.setInterval(() => {
      void refreshJobs()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [project?.id, refreshJobs])
  const [filter, setFilter] = useState<Filter>('all')
  const [formOpen, setFormOpen] = useState(false)
  const [delMsg, setDelMsg] = useState<string | null>(null)
  const [editing, setEditing] = useState<Asset | null>(null)
  const [formDirty, setFormDirty] = useState(false)
  const [pendingDiscard, setPendingDiscard] = useState(false)
  const [generating, setGenerating] = useState<Asset | null>(null)
  const [wizardAsset, setWizardAsset] = useState<Asset | null>(null)
  const [batchOpen, setBatchOpen] = useState(false)
  const [scriptOpen, setScriptOpen] = useState(false)
  const [importingImages, setImportingImages] = useState(false)
  const [searchParams] = useSearchParams()
  const queryParam = searchParams.get('q') ?? ''
  const [query, setQuery] = useState(queryParam)

  // 全局搜索跳到资产页时自动填入搜索词
  useEffect(() => {
    if (queryParam) setQuery(queryParam)
  }, [queryParam])
  /** 待确认删除的资产（非 null 时渲染确认弹窗） */
  const [assetToDelete, setAssetToDelete] = useState<Asset | null>(null)
  /** 删除进行中：防止连点触发两次删除 */
  const deleteBusy = useRef(false)

  if (!project) {
    return (
      <div>
        <PageHeader title="资产管理" desc="角色 / 场景 / 道具的统一资产库，供所有剧本共享" />
        {delMsg && (
          <div className="mx-8 mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">{delMsg}</div>
        )}
        <div className="px-8 pb-8">
          <NoProject />
        </div>
      </div>
    )
  }

  const assets = project.assets
  const byKind = filter === 'all' ? assets : assets.filter((a) => a.kind === filter)
  const q = query.trim().toLowerCase()
  const filtered = q
    ? byKind.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          (a.description ?? '').toLowerCase().includes(q) ||
          (a.prompt ?? '').toLowerCase().includes(q) ||
          (a.alias ?? '').toLowerCase().includes(q) ||
          (a.tags ?? []).some((t) => t.toLowerCase().includes(q))
      )
    : byKind
  const countOf = (f: Filter): number => (f === 'all' ? assets.length : assets.filter((a) => a.kind === f).length)

  /** 取 store 里的最新资产（避免重开弹窗时用到过期快照） */
  const freshAsset = (id: string): Asset | null => useApp.getState().project?.assets.find((a) => a.id === id) ?? null

  /** 选择本地图片并直接创建资产：当前筛选为角色/场景/道具时按该类型建，否则默认角色 */
  const importLocalImages = async (): Promise<void> => {
    if (importingImages) return
    setImportingImages(true)
    try {
      const r = await window.api.mediaImportImages()
      if (r.cancelled || !r.files?.length) return
      const kind: AssetKind = filter === 'all' ? 'character' : filter
      const now = new Date().toISOString()
      await persistProject((draft) => {
        for (const f of r.files) {
          draft.assets.push({
            id: crypto.randomUUID(),
            name: (f.name || '本地图片').slice(0, 80),
            kind,
            alias: '',
            tags: [],
            description: '',
            prompt: '',
            negative: '',
            coverFile: f.file,
            images: [f.file],
            versions: [],
            createdAt: now,
            updatedAt: now
          })
        }
      })
      pushNotice('ok', `已导入 ${r.files.length} 张本地图片为${kindLabel[kind]}资产，可直接编辑或用于分镜参考`)
    } catch (err) {
      pushNotice('danger', `导入本地图片失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setImportingImages(false)
    }
  }

  const openCreate = (): void => {
    setEditing(null)
    setFormDirty(false)
    setFormOpen(true)
  }

  const openEdit = (asset: Asset): void => {
    setEditing(asset)
    setFormDirty(false)
    setFormOpen(true)
  }

  /** 点卡片：角色 → 角色工作台（大图预览）；其余 → 编辑弹窗 */
  const openAsset = (asset: Asset): void => {
    if (asset.kind === 'character') {
      setWizardAsset(asset)
    } else {
      openEdit(asset)
    }
  }

  const closeForm = (): void => {
    setFormOpen(false)
    setEditing(null)
    setFormDirty(false)
  }

  /** 关闭编辑弹窗：有未保存修改时先确认，避免误点遮罩/取消丢失输入 */
  const requestCloseForm = (): void => {
    if (formDirty) {
      setPendingDiscard(true)
      return
    }
    closeForm()
  }

  const handleSubmit = async (data: AssetFormData): Promise<void> => {
    if (!data.name) return
    const now = new Date().toISOString()
    await persistProject((draft) => {
      if (editing) {
        const idx = draft.assets.findIndex((a) => a.id === editing.id)
        if (idx >= 0) {
          draft.assets[idx] = { ...draft.assets[idx], ...data, updatedAt: now }
        }
      } else {
        const asset: Asset = {
          id: crypto.randomUUID(),
          ...data,
          coverFile: null,
          images: [],
          versions: [],
          createdAt: now,
          updatedAt: now
        }
        draft.assets.push(asset)
      }
    })
    closeForm()
  }

  /** 剧本提取出的角色批量创建为角色资产（已存在同名则跳过，避免重复） */
  const handleImportCharacters = async (chars: ExtractedChar[]): Promise<void> => {
    const now = new Date().toISOString()
    let created = 0
    let skipped = 0
    await persistProject((draft) => {
      const existing = new Set(draft.assets.map((a) => a.name.trim().toLowerCase()))
      for (const c of chars) {
        const name = c.name.trim()
        if (!name || existing.has(name.toLowerCase())) {
          skipped += 1
          continue
        }
        existing.add(name.toLowerCase())
        draft.assets.push({
          id: crypto.randomUUID(),
          name,
          kind: 'character',
          alias: c.alias,
          tags: c.tags,
          description: c.description || c.alias,
          prompt: c.prompt,
          negative: '',
          coverFile: null,
          images: [],
          versions: [],
          createdAt: now,
          updatedAt: now
        })
        created += 1
      }
    })
    setDelMsg(
      `已导入 ${created} 个角色资产${skipped > 0 ? `，跳过 ${skipped} 个同名资产` : ''}。` +
        `点角色卡片进入工作台生成形象图，生成后在分镜提示词里写角色名即可绑定。`
    )
  }

  /** 点删除：只弹确认弹窗，真正删除在 onConfirm 里做 */
  const handleDelete = (asset: Asset): void => {
    if (deleteBusy.current) return
    setAssetToDelete(asset)
  }

  /** 确认后删除整个资产卡（含其下所有图片） */
  const confirmDeleteAsset = async (asset: Asset): Promise<void> => {
    if (deleteBusy.current) return
    deleteBusy.current = true
    setAssetToDelete(null)
    try {
      await persistProject((draft) => {
        // 软删除：连完整快照放进工程回收站，磁盘图片暂不删除，恢复后仍可用
        pushTrashEntry(draft, {
          id: crypto.randomUUID(),
          kind: 'asset',
          label: asset.name || '未命名资产',
          deletedAt: new Date().toISOString(),
          asset: structuredClone(asset)
        })
        draft.assets = draft.assets.filter((a) => a.id !== asset.id)
      })
      closeForm()
    } finally {
      deleteBusy.current = false
    }
  }

  /** 把某张生成图设为绑定图（封面，视频生成时作为参考图传给模型） */
  const handleSetCover = async (assetId: string, img: string): Promise<void> => {
    await persistProject((draft) => {
      const a = draft.assets.find((x) => x.id === assetId)
      if (a) {
        a.coverFile = img
        a.updatedAt = new Date().toISOString()
      }
    })
  }

  /** 删除某张生成图；若删的是绑定图，自动改绑到剩下的第一张 */
  const handleRemoveImage = async (assetId: string, img: string): Promise<void> => {
    try {
      await persistProject((draft) => {
        const a = draft.assets.find((x) => x.id === assetId)
        if (!a) return
        a.images = a.images.filter((x) => x !== img)
        if (a.coverFile === img) a.coverFile = a.images[0] ?? null
        a.updatedAt = new Date().toISOString()
      })
      // 清理磁盘文件（主进程以磁盘上的 project.json 为准，扫描全部工程后删除）
      const del = await window.api.mediaDeleteFile(img)
      if (!del.deleted)
        setDelMsg(`图片已从项目移除，但磁盘文件删除失败：${del.reason ?? '未知原因'}。可稍后重试或手动删除。`)
      else setDelMsg(null)
    } catch (err) {
      setDelMsg(`删除失败：${String((err as Error)?.message ?? err)}`)
    }
  }

  // 始终用最新项目数据里的资产（生成/改绑定后能实时反映）
  const editingLive = editing ? (project.assets.find((a) => a.id === editing.id) ?? editing) : null

  return (
    <div>
      <PageHeader
        title="资产管理"
        desc="角色 / 场景 / 道具的统一资产库，供所有剧本共享"
        crumbs={[project.name, '资产管理']}
        actions={
          <>
            <button className="btn-ghost" onClick={() => setScriptOpen(true)} title="导入剧本文本，AI 自动提取角色资产">
              <BookText size={15} />
              导入剧本
            </button>
            <button
              className="btn-ghost"
              disabled={importingImages}
              onClick={() => void importLocalImages()}
              title={`选择本地图片创建资产（当前：${filter === 'all' ? '默认角色' : kindLabel[filter]}）`}
            >
              <Upload size={15} />
              {importingImages ? '导入中…' : '导入本地图片'}
            </button>
            <button className="btn-ghost" onClick={() => setBatchOpen(true)}>
              <Layers size={15} />
              一键生成
            </button>
            <button className="btn-primary" onClick={openCreate}>
              <Plus size={15} />
              新建资产
            </button>
          </>
        }
      />

      <div className="px-8 pb-8">
        {delMsg && (
          <div className="mb-3 flex items-start justify-between gap-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-[11px] leading-relaxed text-emerald-300">
            <span>{delMsg}</span>
            <button className="shrink-0 text-emerald-400/70 hover:text-emerald-200" onClick={() => setDelMsg(null)}>
              ✕
            </button>
          </div>
        )}
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex w-fit items-center gap-1 rounded-lg border border-white/5 bg-ink-900 p-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setFilter(t.id)}
                className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                  filter === t.id ? 'bg-accent-600/20 text-accent-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
                <span className="ml-1.5 text-xs text-slate-500">{countOf(t.id)}</span>
              </button>
            ))}
          </div>
          <input
            className="field max-w-[240px]"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索名称 / 标签 / 描述…"
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title={q ? '没有匹配的资产' : '没有资产'}
            desc={q ? '换个关键词试试' : '点击右上角「新建资产」创建角色 / 场景 / 道具'}
          />
        ) : (
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-3 2xl:grid-cols-4">
            {filtered.map((asset) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                onClick={() => openAsset(asset)}
                onEdit={() => openEdit(asset)}
                onDelete={() => handleDelete(asset)}
              />
            ))}
          </div>
        )}
      </div>

      {formOpen && (
        <Modal
          title={editing ? '编辑资产' : '新建资产'}
          onClose={requestCloseForm}
          footer={
            <>
              {editing && (
                <button className="btn-ghost text-rose-300 hover:bg-rose-500/10" onClick={() => handleDelete(editing)}>
                  删除
                </button>
              )}
              {editingLive && (
                <button
                  className="btn-ghost"
                  disabled={formDirty}
                  title={formDirty ? '资产信息有未保存修改，请先保存再生成' : '生成 / 再生成图'}
                  onClick={() => {
                    const a = editingLive
                    setFormOpen(false) // 关掉编辑弹窗，避免被生成弹窗遮挡
                    if (a.kind === 'character') {
                      setWizardAsset(a) // 角色资产：三步向导
                    } else {
                      setGenerating(a) // 场景 / 道具：沿用旧对话框
                    }
                  }}
                >
                  <Image size={15} />
                  生成 / 再生成图
                </button>
              )}
              <button className="btn-ghost" onClick={requestCloseForm}>
                取消
              </button>
              <button className="btn-primary" type="submit" form="asset-form">
                保存
              </button>
            </>
          }
        >
          {editingLive && editingLive.images.length > 0 && (
            <div className="mb-5">
              <label className="label">生成图（点图设为绑定图，视频生成时用它当参考）</label>
              <div className="grid grid-cols-4 gap-2">
                {editingLive.images.map((img) => {
                  const bound = editingLive.coverFile === img
                  return (
                    <div
                      key={img}
                      className={`group relative aspect-square overflow-hidden rounded-lg border ${
                        bound ? 'border-accent-500 ring-1 ring-accent-500' : 'border-white/10'
                      }`}
                    >
                      <button
                        type="button"
                        className="h-full w-full"
                        onClick={() => void handleSetCover(editingLive.id, img)}
                        title={bound ? '当前绑定图' : '点此设为绑定图'}
                      >
                        <MediaImage
                          src={img}
                          alt=""
                          className="h-full w-full object-cover"
                          fallback={<div className="h-full w-full bg-ink-850" />}
                        />
                      </button>
                      {bound && (
                        <span className="pointer-events-none absolute left-1 top-1 rounded bg-accent-600 px-1.5 py-0.5 text-[11px] text-white">
                          绑定
                        </span>
                      )}
                      <button
                        type="button"
                        className="absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded bg-black/60 text-xs text-white group-hover:flex hover:bg-rose-600"
                        title="删除这张"
                        onClick={() => void handleRemoveImage(editingLive.id, img)}
                      >
                        ×
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          <AssetForm
            key={editing?.id ?? 'new'}
            initial={editing}
            submitId="asset-form"
            onSubmit={(d) => void handleSubmit(d)}
            onDirtyChange={setFormDirty}
          />
        </Modal>
      )}

      {generating && (
        <AssetGenerateDialog
          asset={generating}
          onClose={() => {
            // 生成弹窗关闭后，用最新资产重开编辑弹窗（避免旧快照）
            const fresh = freshAsset(generating.id)
            setGenerating(null)
            if (fresh) {
              setEditing(fresh)
              setFormOpen(true)
            }
          }}
        />
      )}

      {wizardAsset && (
        <CharacterAssetWizard
          asset={wizardAsset}
          onClose={() => {
            // 角色编辑已整合进工作台，关闭即回列表（不再弹旧编辑框）
            setWizardAsset(null)
          }}
        />
      )}

      {batchOpen && <AssetBatchGenerateDialog onClose={() => setBatchOpen(false)} />}

      {scriptOpen && (
        <ScriptImportDialog onClose={() => setScriptOpen(false)} onImport={(chars) => handleImportCharacters(chars)} />
      )}

      {pendingDiscard && (
        <ConfirmDialog
          title="放弃未保存修改"
          message="资产信息还有未保存的修改，关闭后会丢失。确定放弃吗？"
          confirmText="放弃修改"
          cancelText="继续编辑"
          danger
          onConfirm={() => {
            setPendingDiscard(false)
            closeForm()
          }}
          onCancel={() => setPendingDiscard(false)}
        />
      )}

      {/* 删除整个资产卡：移入工程回收站，可恢复 */}
      {assetToDelete && (
        <ConfirmDialog
          title="删除资产卡"
          message={`确定删除整个「${assetToDelete.name}」资产卡吗？\n其下 ${(assetToDelete.images ?? []).length} 张图片会保留在回收站快照中，可在「回收站」恢复。`}
          confirmText="移入回收站"
          cancelText="取消"
          danger
          onConfirm={() => void confirmDeleteAsset(assetToDelete)}
          onCancel={() => setAssetToDelete(null)}
        />
      )}
    </div>
  )
}
