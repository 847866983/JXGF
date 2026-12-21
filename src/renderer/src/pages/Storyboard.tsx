import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronUp, Copy, Plus, Pencil, Trash2 } from 'lucide-react'
import type { Episode, Scene, Script, ScriptStatus, Shot } from '@shared/types'
import { pushTrashEntry } from '@shared/trash'
import { useApp } from '../store/app'
import { EmptyState, PageHeader } from '../components/ui'
import { NoProject } from '../components/NoProject'
import { ShotStatusBadge } from '../components/badges'
import { ShotEditor, type ShotPatch } from '../components/ShotEditor'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { persistProject } from '../components/mutate'

const byIndex = (a: { index: number }, b: { index: number }): number => a.index - b.index

export default function Storyboard(): React.JSX.Element {
  const project = useApp((s) => s.project)

  const [newScriptName, setNewScriptName] = useState('')
  const [renamingScriptId, setRenamingScriptId] = useState<string | null>(null)
  const [renamingEpisodeId, setRenamingEpisodeId] = useState<string | null>(null)
  const [renamingSceneId, setRenamingSceneId] = useState<string | null>(null)
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(null)
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null)
  const [editingShotId, setEditingShotId] = useState<string | null>(null)
  const [editingEpisode, setEditingEpisode] = useState<Episode | null>(null)
  const [editingScene, setEditingScene] = useState<Scene | null>(null)
  /** 分镜多选（批量删除用） */
  const [selectedShotIds, setSelectedShotIds] = useState<string[]>([])
  const [pendingScene, setPendingScene] = useState<{ id: string; title: string; shotCount: number } | null>(null)
  const [pendingShotDelete, setPendingShotDelete] = useState<Shot | null>(null)
  const [pendingBatchDelete, setPendingBatchDelete] = useState(false)
  const [shotDirty, setShotDirty] = useState(false)
  const [discardShotOpen, setDiscardShotOpen] = useState(false)
  const renameCancelled = useRef(false)

  // 删除类确认弹窗（替代原生 window.confirm / window.alert）
  const [lastScriptAlert, setLastScriptAlert] = useState(false)
  const [pendingScript, setPendingScript] = useState<{ id: string; name: string; epCount: number } | null>(null)
  const [pendingEpisode, setPendingEpisode] = useState<{
    id: string
    title: string
    scCount: number
    shotCount: number
  } | null>(null)
  /** 删除进行中：防止用户连点触发两次级联删除 */
  const deleteBusy = useRef(false)
  const [searchParams, setSearchParams] = useSearchParams()

  // 全局搜索跳转：/director?tab=storyboard&scriptId/episodeId/sceneId/shotId=xxx → 定位到对应条目
  const deepScriptId = searchParams.get('scriptId')
  const deepEpisodeId = searchParams.get('episodeId')
  const deepSceneId = searchParams.get('sceneId')
  const deepShotId = searchParams.get('shotId')
  const hasDeepLink = Boolean(deepScriptId || deepEpisodeId || deepSceneId || deepShotId)
  useEffect(() => {
    if (!project || !hasDeepLink) return
    let scriptId = deepScriptId ?? ''
    let episodeId = deepEpisodeId ?? ''
    let sceneId = deepSceneId ?? ''
    const shot = deepShotId ? project.shots.find((s) => s.id === deepShotId) : null
    if (shot) sceneId = shot.sceneId
    const scene = sceneId ? project.scenes.find((sc) => sc.id === sceneId) : null
    if (scene) episodeId = scene.episodeId
    const episode = episodeId ? project.episodes.find((ep) => ep.id === episodeId) : null
    if (episode) scriptId = episode.scriptId
    const script = scriptId ? project.scripts.find((s) => s.id === scriptId) : null
    if (script) {
      if (project.settings.activeScriptId !== script.id) {
        void persistProject((draft) => {
          if (draft.scripts.some((s) => s.id === script.id)) draft.settings.activeScriptId = script.id
        })
      }
      if (episode) setSelectedEpisodeId(episode.id)
      else {
        setSelectedEpisodeId(null)
        setSelectedSceneId(null)
      }
      if (scene) setSelectedSceneId(scene.id)
      if (shot) {
        setEditingShotId(shot.id)
        setShotDirty(false)
      } else if (scene) {
        setEditingShotId(null)
        setShotDirty(false)
      }
      setSelectedShotIds([])
    }
    const next = new URLSearchParams(searchParams)
    for (const k of ['scriptId', 'episodeId', 'sceneId', 'shotId']) next.delete(k)
    setSearchParams(next, { replace: true })
  }, [project, hasDeepLink, deepScriptId, deepEpisodeId, deepSceneId, deepShotId, searchParams, setSearchParams])

  if (!project) {
    return (
      <div>
        <PageHeader title="剧本分镜" desc="剧本 → 剧集 → 场次 → 分镜" />
        <div className="px-8 pb-8">
          <NoProject />
        </div>
      </div>
    )
  }

  const scripts = [...project.scripts].sort(byIndex)
  const activeScript = scripts.find((s) => s.id === project.settings.activeScriptId) ?? scripts[0] ?? null
  const episodes = activeScript ? project.episodes.filter((e) => e.scriptId === activeScript.id).sort(byIndex) : []

  // 当前选中的场次（默认第一集第一场）
  const selectedEpisode = episodes.find((e) => e.id === selectedEpisodeId) ?? episodes[0] ?? null
  const scenes = selectedEpisode ? project.scenes.filter((s) => s.episodeId === selectedEpisode.id).sort(byIndex) : []
  const selectedScene = scenes.find((s) => s.id === selectedSceneId) ?? scenes[0] ?? null
  const shots = selectedScene ? project.shots.filter((s) => s.sceneId === selectedScene.id).sort(byIndex) : []

  const editingShot = editingShotId ? (project.shots.find((s) => s.id === editingShotId) ?? null) : null
  const selectedCount = shots.filter((s) => selectedShotIds.includes(s.id)).length

  const resetSelection = (): void => {
    setSelectedEpisodeId(null)
    setSelectedSceneId(null)
    setEditingShotId(null)
    setSelectedShotIds([])
    setShotDirty(false)
  }

  const switchScript = async (id: string): Promise<void> => {
    await persistProject((draft) => {
      draft.settings.activeScriptId = id
    })
    resetSelection()
  }

  const createScript = async (): Promise<void> => {
    const name = newScriptName.trim()
    if (!name) return
    const now = new Date().toISOString()
    await persistProject((draft) => {
      const index = draft.scripts.length ? Math.max(...draft.scripts.map((s) => s.index)) + 1 : 1
      const script: Script = { id: crypto.randomUUID(), index, name, createdAt: now }
      draft.scripts.push(script)
      draft.settings.activeScriptId = script.id
    })
    setNewScriptName('')
    resetSelection()
  }

  const renameScript = async (id: string, name: string): Promise<void> => {
    setRenamingScriptId(null)
    const next = name.trim()
    if (!next) return
    await persistProject((draft) => {
      const script = draft.scripts.find((s) => s.id === id)
      if (script) script.name = next
    })
  }

  const renameEpisode = async (id: string, raw: string): Promise<void> => {
    setRenamingEpisodeId(null)
    const next = raw.trim()
    if (!next) return
    await persistProject((draft) => {
      const episode = draft.episodes.find((ep) => ep.id === id)
      if (episode) episode.title = next
    })
  }

  const renameScene = async (id: string, raw: string): Promise<void> => {
    setRenamingSceneId(null)
    const next = raw.trim()
    if (!next) return
    await persistProject((draft) => {
      const scene = draft.scenes.find((sc) => sc.id === id)
      if (scene) scene.title = next
    })
  }

  const saveEpisodeMeta = async (
    id: string,
    patch: { title: string; summary: string; status: ScriptStatus }
  ): Promise<void> => {
    await persistProject((draft) => {
      const ep = draft.episodes.find((e) => e.id === id)
      if (!ep) return
      ep.title = patch.title.trim() || ep.title
      ep.summary = patch.summary
      ep.status = patch.status
    })
    setEditingEpisode(null)
  }

  const saveSceneMeta = async (
    id: string,
    patch: { title: string; location: string; time: string; summary: string }
  ): Promise<void> => {
    await persistProject((draft) => {
      const sc = draft.scenes.find((s) => s.id === id)
      if (!sc) return
      sc.title = patch.title.trim() || sc.title
      sc.location = patch.location.trim()
      sc.time = patch.time.trim()
      sc.summary = patch.summary
    })
    setEditingScene(null)
  }

  /** 请求删除剧本（级联其下所有剧集/场次/分镜）；最后一个剧本不允许删除 */
  const requestDeleteScript = (id: string): void => {
    if (deleteBusy.current) return
    const target = project?.scripts.find((s) => s.id === id)
    if (!target) return
    if ((project?.scripts.length ?? 0) <= 1) {
      setLastScriptAlert(true)
      return
    }
    if (pendingScript || pendingEpisode) return
    const epCount = project?.episodes.filter((e) => e.scriptId === id).length ?? 0
    setPendingScript({ id, name: target.name, epCount })
  }

  /** 确认后真正执行删除剧本（级联） */
  const confirmDeleteScript = async (id: string): Promise<void> => {
    if (deleteBusy.current) return
    deleteBusy.current = true
    setPendingScript(null)
    try {
      await persistProject((draft) => {
        const script = draft.scripts.find((s) => s.id === id)
        if (!script) return
        const episodes = draft.episodes.filter((e) => e.scriptId === id)
        const epIds = new Set(episodes.map((e) => e.id))
        const scenes = draft.scenes.filter((sc) => epIds.has(sc.episodeId))
        const sceneIds = new Set(scenes.map((sc) => sc.id))
        const shots = draft.shots.filter((sh) => sceneIds.has(sh.sceneId))
        pushTrashEntry(draft, {
          id: crypto.randomUUID(),
          kind: 'script',
          label: script.name,
          deletedAt: new Date().toISOString(),
          script: structuredClone(script),
          episodes: structuredClone(episodes),
          scenes: structuredClone(scenes),
          shots: structuredClone(shots)
        })
        draft.scripts = draft.scripts.filter((s) => s.id !== id)
        draft.episodes = draft.episodes.filter((e) => e.scriptId !== id)
        draft.scenes = draft.scenes.filter((sc) => !epIds.has(sc.episodeId))
        draft.shots = draft.shots.filter((sh) => !sceneIds.has(sh.sceneId))
        if (draft.settings.activeScriptId === id) draft.settings.activeScriptId = draft.scripts[0]?.id ?? null
        if (draft.settings.activeEpisodeId && epIds.has(draft.settings.activeEpisodeId)) {
          draft.settings.activeEpisodeId = draft.episodes[0]?.id ?? null
        }
      })
      resetSelection()
    } finally {
      deleteBusy.current = false
    }
  }

  /** 请求删除剧集（级联其下所有场次/分镜） */
  const requestDeleteEpisode = (episodeId: string, title: string): void => {
    if (deleteBusy.current) return
    const ep = project?.episodes.find((e) => e.id === episodeId)
    if (!ep) return
    if (pendingScript || pendingEpisode) return
    const scCount = project?.scenes.filter((s) => s.episodeId === episodeId).length ?? 0
    const shotCount =
      project?.shots.filter((sh) => project.scenes.some((s) => s.id === sh.sceneId && s.episodeId === episodeId))
        .length ?? 0
    setPendingEpisode({ id: episodeId, title, scCount, shotCount })
  }

  /** 确认后真正执行删除剧集（级联） */
  const confirmDeleteEpisode = async (episodeId: string): Promise<void> => {
    if (deleteBusy.current) return
    deleteBusy.current = true
    setPendingEpisode(null)
    try {
      await persistProject((draft) => {
        const episode = draft.episodes.find((e) => e.id === episodeId)
        if (!episode) return
        const scenes = draft.scenes.filter((s) => s.episodeId === episodeId)
        const sceneIds = new Set(scenes.map((s) => s.id))
        const shots = draft.shots.filter((sh) => sceneIds.has(sh.sceneId))
        pushTrashEntry(draft, {
          id: crypto.randomUUID(),
          kind: 'episode',
          label: episode.title,
          deletedAt: new Date().toISOString(),
          episode: structuredClone(episode),
          scenes: structuredClone(scenes),
          shots: structuredClone(shots)
        })
        draft.episodes = draft.episodes.filter((e) => e.id !== episodeId)
        draft.scenes = draft.scenes.filter((s) => s.episodeId !== episodeId)
        draft.shots = draft.shots.filter((sh) => !sceneIds.has(sh.sceneId))
        if (draft.settings.activeEpisodeId === episodeId) draft.settings.activeEpisodeId = draft.episodes[0]?.id ?? null
      })
      if (selectedEpisodeId === episodeId) resetSelection()
    } finally {
      deleteBusy.current = false
    }
  }

  /** 请求删除场次（级联其下所有分镜） */
  const requestDeleteScene = (sceneId: string, title: string): void => {
    if (deleteBusy.current) return
    const sc = project?.scenes.find((s) => s.id === sceneId)
    if (!sc) return
    if (pendingScene || pendingScript || pendingEpisode) return
    const shotCount = project?.shots.filter((sh) => sh.sceneId === sceneId).length ?? 0
    setPendingScene({ id: sceneId, title, shotCount })
  }

  /** 确认后真正执行删除场次（移入工程回收站，可恢复） */
  const confirmDeleteScene = async (sceneId: string): Promise<void> => {
    if (deleteBusy.current) return
    deleteBusy.current = true
    setPendingScene(null)
    try {
      await persistProject((draft) => {
        const scene = draft.scenes.find((sc) => sc.id === sceneId)
        if (!scene) return
        const shots = draft.shots.filter((sh) => sh.sceneId === sceneId)
        pushTrashEntry(draft, {
          id: crypto.randomUUID(),
          kind: 'scene',
          label: scene.title,
          deletedAt: new Date().toISOString(),
          scene: structuredClone(scene),
          shots: structuredClone(shots)
        })
        draft.scenes = draft.scenes.filter((sc) => sc.id !== sceneId)
        draft.shots = draft.shots.filter((sh) => sh.sceneId !== sceneId)
      })
      if (selectedSceneId === sceneId) {
        setSelectedSceneId(null)
        setEditingShotId(null)
        setSelectedShotIds([])
      }
    } finally {
      deleteBusy.current = false
    }
  }

  const createEpisode = async (): Promise<void> => {
    if (!activeScript) return
    let newId = ''
    await persistProject((draft) => {
      const siblings = draft.episodes.filter((e) => e.scriptId === activeScript.id)
      const index = siblings.length ? Math.max(...siblings.map((e) => e.index)) + 1 : 1
      const episode: Episode = {
        id: crypto.randomUUID(),
        scriptId: activeScript.id,
        index,
        title: `第 ${index} 集`,
        summary: '',
        status: 'idea'
      }
      newId = episode.id
      draft.episodes.push(episode)
    })
    setSelectedEpisodeId(newId)
    setSelectedSceneId(null)
    setEditingShotId(null)
    setSelectedShotIds([])
  }

  const createScene = async (episodeId: string): Promise<void> => {
    let newId = ''
    await persistProject((draft) => {
      const siblings = draft.scenes.filter((s) => s.episodeId === episodeId)
      const index = siblings.length ? Math.max(...siblings.map((s) => s.index)) + 1 : 1
      const scene: Scene = {
        id: crypto.randomUUID(),
        episodeId,
        index,
        title: `场次 ${index}`,
        location: '',
        time: '',
        summary: ''
      }
      newId = scene.id
      draft.scenes.push(scene)
    })
    setSelectedEpisodeId(episodeId)
    setSelectedSceneId(newId)
    setEditingShotId(null)
    setSelectedShotIds([])
  }

  const openShotEditor = (id: string): void => {
    setEditingShotId(id)
    setShotDirty(false)
  }

  const createShot = async (sceneId: string): Promise<void> => {
    const now = new Date().toISOString()
    let newId = ''
    await persistProject((draft) => {
      const siblings = draft.shots.filter((s) => s.sceneId === sceneId)
      const index = siblings.length ? Math.max(...siblings.map((s) => s.index)) + 1 : 1
      const shot: Shot = {
        id: crypto.randomUUID(),
        sceneId,
        index,
        title: `分镜 ${index}`,
        description: '',
        dialogue: '',
        camera: '',
        duration: 5,
        prompt: '',
        characterIds: [],
        assetIds: [],
        refImage: null,
        status: 'draft',
        outputs: [],
        createdAt: now,
        updatedAt: now
      }
      newId = shot.id
      draft.shots.push(shot)
    })
    openShotEditor(newId)
  }

  const selectEpisode = (id: string): void => {
    setSelectedEpisodeId(id)
    setSelectedSceneId(null)
    setEditingShotId(null)
    setSelectedShotIds([])
    setShotDirty(false)
  }

  const selectScene = (episodeId: string, sceneId: string): void => {
    setSelectedEpisodeId(episodeId)
    setSelectedSceneId(sceneId)
    setEditingShotId(null)
    setSelectedShotIds([])
    setShotDirty(false)
  }

  const saveShot = async (patch: ShotPatch): Promise<void> => {
    if (!editingShot) return
    await persistProject((draft) => {
      const shot = draft.shots.find((s) => s.id === editingShot.id)
      if (shot) {
        shot.title = patch.title
        shot.description = patch.description
        shot.dialogue = patch.dialogue
        shot.camera = patch.camera
        shot.duration = patch.duration
        shot.prompt = patch.prompt
        shot.assetIds = patch.assetIds
        shot.characterNotes = patch.characterNotes
        shot.updatedAt = new Date().toISOString()
      }
    })
    setEditingShotId(null)
    setShotDirty(false)
  }

  /** 请求关闭分镜编辑：有未保存修改时先确认，避免误点关闭丢失输入 */
  const requestCloseShotEditor = (): void => {
    if (shotDirty) {
      setDiscardShotOpen(true)
      return
    }
    setEditingShotId(null)
  }

  /** 上移 / 下移分镜（同场次内交换并重排序号） */
  const moveShot = async (shotId: string, dir: -1 | 1): Promise<void> => {
    if (!selectedScene) return
    const sceneId = selectedScene.id
    await persistProject((draft) => {
      const ordered = draft.shots.filter((s) => s.sceneId === sceneId).sort(byIndex)
      const i = ordered.findIndex((s) => s.id === shotId)
      const j = i + dir
      if (i < 0 || j < 0 || j >= ordered.length) return
      ;[ordered[i], ordered[j]] = [ordered[j], ordered[i]]
      ordered.forEach((s, idx) => {
        s.index = idx + 1
        s.updatedAt = new Date().toISOString()
      })
    })
  }

  /** 复制分镜：保留提示词/参数/引用，不复制成片产物与状态 */
  const duplicateShot = async (shotId: string): Promise<void> => {
    if (!selectedScene) return
    const sceneId = selectedScene.id
    let newId = ''
    await persistProject((draft) => {
      const ordered = draft.shots.filter((s) => s.sceneId === sceneId).sort(byIndex)
      const pos = ordered.findIndex((s) => s.id === shotId)
      const src = ordered[pos]
      if (!src) return
      const now = new Date().toISOString()
      const copy: Shot = {
        ...structuredClone(src),
        id: crypto.randomUUID(),
        title: `${src.title || '未命名分镜'} 副本`,
        status: 'draft',
        outputs: [],
        createdAt: now,
        updatedAt: now
      }
      newId = copy.id
      ordered.splice(pos + 1, 0, copy)
      ordered.forEach((s, idx) => {
        s.index = idx + 1
      })
      draft.shots.push(copy)
    })
    if (newId) openShotEditor(newId)
  }

  /** 单条删除：只弹确认，确认后移入回收站 */
  const deleteShot = async (): Promise<void> => {
    const target = pendingShotDelete
    if (!target || deleteBusy.current) return
    deleteBusy.current = true
    setPendingShotDelete(null)
    try {
      await persistProject((draft) => {
        const shot = draft.shots.find((s) => s.id === target.id)
        if (!shot) return
        pushTrashEntry(draft, {
          id: crypto.randomUUID(),
          kind: 'shot',
          label: `分镜 ${shot.index} · ${shot.title || '未命名'}`,
          deletedAt: new Date().toISOString(),
          shot: structuredClone(shot)
        })
        draft.shots = draft.shots.filter((s) => s.id !== target.id)
      })
      setSelectedShotIds((prev) => prev.filter((id) => id !== target.id))
      if (editingShotId === target.id) {
        setEditingShotId(null)
        setShotDirty(false)
      }
    } finally {
      deleteBusy.current = false
    }
  }

  /** 批量删除选中的分镜（逐条放入回收站快照） */
  const deleteSelectedShots = async (): Promise<void> => {
    if (deleteBusy.current) return
    const visible = shots.filter((s) => selectedShotIds.includes(s.id))
    if (visible.length === 0) return
    deleteBusy.current = true
    setPendingBatchDelete(false)
    try {
      await persistProject((draft) => {
        const ids = new Set(visible.map((s) => s.id))
        for (const s of draft.shots.filter((sh) => ids.has(sh.id))) {
          pushTrashEntry(draft, {
            id: crypto.randomUUID(),
            kind: 'shot',
            label: `分镜 ${s.index} · ${s.title || '未命名'}`,
            deletedAt: new Date().toISOString(),
            shot: structuredClone(s)
          })
        }
        draft.shots = draft.shots.filter((sh) => !ids.has(sh.id))
      })
      if (editingShot && visible.some((s) => s.id === editingShot.id)) {
        setEditingShotId(null)
        setShotDirty(false)
      }
      setSelectedShotIds([])
    } finally {
      deleteBusy.current = false
    }
  }

  return (
    <div>
      <PageHeader
        title="剧本分镜"
        desc="剧本 → 剧集 → 场次 → 分镜"
        crumbs={[
          project.name,
          activeScript?.name ?? '剧本',
          selectedEpisode?.title ?? '',
          selectedScene?.title ?? ''
        ].filter(Boolean)}
      />

      <div className="px-8 pb-8">
        {/* 顶部：剧本切换条 */}
        <div className="panel mb-4 p-3">
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-xs font-semibold uppercase tracking-widest text-slate-500">剧本</span>
            <div className="flex flex-1 flex-wrap items-center gap-1.5">
              {scripts.map((s) =>
                renamingScriptId === s.id ? (
                  <input
                    key={s.id}
                    className="field w-40 py-1"
                    defaultValue={s.name}
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void renameScript(s.id, e.currentTarget.value)
                      if (e.key === 'Escape') setRenamingScriptId(null)
                    }}
                    onBlur={(e) => void renameScript(s.id, e.currentTarget.value)}
                  />
                ) : (
                  <div
                    key={s.id}
                    onClick={() => void switchScript(s.id)}
                    className={`group flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors ${
                      activeScript?.id === s.id
                        ? 'bg-accent-600/20 text-accent-400'
                        : 'text-slate-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="truncate">{s.name}</span>
                    <button
                      className="text-slate-500 opacity-0 transition-opacity hover:text-white group-hover:opacity-100"
                      onClick={(e) => {
                        e.stopPropagation()
                        setRenamingScriptId(s.id)
                      }}
                      title="重命名剧本"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      className="text-slate-500 opacity-0 transition-opacity hover:text-red-400 group-hover:opacity-100"
                      onClick={(e) => {
                        e.stopPropagation()
                        requestDeleteScript(s.id)
                      }}
                      title="删除剧本（含其下剧集/场次/分镜）"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <input
                className="field w-36 py-1"
                placeholder="新剧本名称"
                value={newScriptName}
                onChange={(e) => setNewScriptName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void createScript()
                }}
              />
              <button
                className="btn-primary px-2.5 py-1.5"
                disabled={!newScriptName.trim()}
                onClick={() => void createScript()}
                title="新建剧本"
              >
                <Plus size={15} />
              </button>
            </div>
          </div>
        </div>

        {/* 下方：左树 + 右分镜列表 */}
        <div className="grid grid-cols-[300px_1fr] items-start gap-4">
          {/* 左：剧集 → 场次 树 */}
          <div className="panel p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-widest text-slate-500">剧集 / 场次</span>
              <button
                className="btn-ghost px-2 py-1 text-xs"
                disabled={!activeScript}
                onClick={() => void createEpisode()}
              >
                <Plus size={13} />
                剧集
              </button>
            </div>

            {episodes.length === 0 ? (
              <EmptyState title="暂无剧集" desc="点「剧集」新建第一集" />
            ) : (
              <div className="space-y-1">
                {episodes.map((ep) => {
                  const epScenes = project.scenes.filter((s) => s.episodeId === ep.id).sort(byIndex)
                  const epActive = selectedEpisode?.id === ep.id
                  return (
                    <div key={ep.id}>
                      <div
                        onClick={() => selectEpisode(ep.id)}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 ${
                          epActive ? 'bg-white/[0.06]' : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        {renamingEpisodeId === ep.id ? (
                          <input
                            className="field min-w-0 flex-1 !py-1"
                            defaultValue={ep.title}
                            autoFocus
                            aria-label="剧集名称"
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                e.currentTarget.blur()
                              }
                              if (e.key === 'Escape') {
                                renameCancelled.current = true
                                setRenamingEpisodeId(null)
                              }
                            }}
                            onBlur={(e) => {
                              if (renameCancelled.current) {
                                renameCancelled.current = false
                                return
                              }
                              void renameEpisode(ep.id, e.currentTarget.value)
                            }}
                          />
                        ) : (
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">{ep.title}</span>
                        )}
                        <span className="shrink-0 text-[11px] text-slate-500">{epScenes.length} 场</span>
                        <button
                          className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-accent-300"
                          onClick={(e) => {
                            e.stopPropagation()
                            setEditingEpisode(ep)
                          }}
                          title="编辑剧集信息"
                          aria-label={`编辑剧集 ${ep.title}`}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-accent-300"
                          onClick={(e) => {
                            e.stopPropagation()
                            renameCancelled.current = false
                            setRenamingEpisodeId(ep.id)
                          }}
                          title="重命名剧集"
                          aria-label={`重命名剧集 ${ep.title}`}
                        >
                          <Pencil size={11} className="opacity-70" />
                        </button>
                        <button
                          className="shrink-0 rounded px-1 py-0.5 text-xs text-slate-500 hover:bg-white/[0.06] hover:text-accent-400"
                          onClick={(e) => {
                            e.stopPropagation()
                            void createScene(ep.id)
                          }}
                          title="新建场次"
                        >
                          +场次
                        </button>
                        <button
                          className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-red-400"
                          onClick={(e) => {
                            e.stopPropagation()
                            requestDeleteEpisode(ep.id, ep.title)
                          }}
                          title="删除剧集（移入回收站）"
                          aria-label={`删除剧集 ${ep.title}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>

                      <div className="ml-4 border-l border-white/5 pl-2">
                        {epScenes.map((sc) => {
                          const scShots = project.shots.filter((s) => s.sceneId === sc.id)
                          const scActive = selectedScene?.id === sc.id
                          return (
                            <div
                              key={sc.id}
                              onClick={() => selectScene(ep.id, sc.id)}
                              className={`group flex items-center gap-1.5 rounded-lg px-2 py-1.5 ${
                                scActive ? 'bg-accent-600/15 text-accent-400' : 'hover:bg-white/[0.04]'
                              }`}
                            >
                              {renamingSceneId === sc.id ? (
                                <input
                                  className="field min-w-0 flex-1 !py-1"
                                  defaultValue={sc.title}
                                  autoFocus
                                  aria-label="场次名称"
                                  onClick={(e) => e.stopPropagation()}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault()
                                      e.currentTarget.blur()
                                    }
                                    if (e.key === 'Escape') {
                                      renameCancelled.current = true
                                      setRenamingSceneId(null)
                                    }
                                  }}
                                  onBlur={(e) => {
                                    if (renameCancelled.current) {
                                      renameCancelled.current = false
                                      return
                                    }
                                    void renameScene(sc.id, e.currentTarget.value)
                                  }}
                                />
                              ) : (
                                <span className="min-w-0 flex-1 truncate text-sm">{sc.title}</span>
                              )}
                              <span className="shrink-0 text-[11px] text-slate-500">{scShots.length} 镜</span>
                              <button
                                className="shrink-0 rounded p-1 text-slate-500 opacity-0 hover:bg-white/[0.06] hover:text-accent-300 group-hover:opacity-100 focus:opacity-100"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setEditingScene(sc)
                                }}
                                title="编辑场次信息"
                                aria-label={`编辑场次 ${sc.title}`}
                              >
                                <Pencil size={11} />
                              </button>
                              <button
                                className="shrink-0 rounded p-1 text-slate-500 opacity-0 hover:bg-white/[0.06] hover:text-accent-300 group-hover:opacity-100 focus:opacity-100"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  renameCancelled.current = false
                                  setRenamingSceneId(sc.id)
                                }}
                                title="重命名场次"
                                aria-label={`重命名场次 ${sc.title}`}
                              >
                                <Pencil size={10} className="opacity-70" />
                              </button>
                              <button
                                className="shrink-0 rounded p-1 text-slate-500 opacity-0 hover:bg-white/[0.06] hover:text-red-400 group-hover:opacity-100 focus:opacity-100"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  requestDeleteScene(sc.id, sc.title)
                                }}
                                title="删除场次（移入回收站）"
                                aria-label={`删除场次 ${sc.title}`}
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* 右：分镜列表 */}
          <div className="panel p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-widest text-slate-500">
                分镜{selectedScene ? ` · ${selectedScene.title}` : ''}
                {selectedCount > 0 && <span className="ml-2 normal-case text-accent-400">已选 {selectedCount}</span>}
              </span>
              {selectedScene && (
                <div className="flex items-center gap-1.5">
                  {selectedCount > 0 && (
                    <>
                      <button
                        className="btn-ghost !px-2 !py-1 text-xs"
                        onClick={() => setSelectedShotIds(shots.map((s) => s.id))}
                      >
                        全选
                      </button>
                      <button
                        className="btn-ghost !px-2 !py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                        onClick={() => setPendingBatchDelete(true)}
                      >
                        <Trash2 size={12} />
                        删除已选 {selectedCount}
                      </button>
                    </>
                  )}
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => void createShot(selectedScene.id)}>
                    <Plus size={13} />
                    分镜
                  </button>
                </div>
              )}
            </div>

            {!selectedScene ? (
              <EmptyState title="请选择一个场次" desc="在左侧树里点击场次查看其分镜" />
            ) : shots.length === 0 ? (
              <EmptyState title="该场次还没有分镜" desc="点「分镜」新建" />
            ) : (
              <div className="space-y-2">
                {shots.map((sh, idx) => {
                  const checked = selectedShotIds.includes(sh.id)
                  return (
                    <div
                      key={sh.id}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors ${
                        checked
                          ? 'border-accent/40 bg-accent-600/[0.08]'
                          : 'border-white/5 bg-white/[0.02] hover:border-accent/40 hover:bg-white/[0.04]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="shrink-0 accent-[#7c5cff]"
                        checked={checked}
                        onChange={() =>
                          setSelectedShotIds((prev) =>
                            prev.includes(sh.id) ? prev.filter((id) => id !== sh.id) : [...prev, sh.id]
                          )
                        }
                        aria-label={`选择分镜 ${sh.index} ${sh.title || '未命名'}`}
                      />
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        onClick={() => openShotEditor(sh.id)}
                      >
                        <span className="w-8 shrink-0 text-center text-sm font-semibold text-slate-400">
                          {sh.index}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-white">{sh.title || '未命名分镜'}</span>
                            <ShotStatusBadge status={sh.status} />
                          </span>
                          <span className="mt-0.5 line-clamp-2 block text-xs text-slate-500">
                            {sh.prompt || sh.description || '暂无提示词'}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-[11px] text-slate-500">{sh.duration}s</span>
                          <span className="block text-[11px] text-slate-600">{sh.outputs.length} 输出</span>
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          className="rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-accent-300 disabled:opacity-25"
                          disabled={idx === 0}
                          onClick={() => void moveShot(sh.id, -1)}
                          title="上移分镜"
                          aria-label={`上移分镜 ${sh.index}`}
                        >
                          <ChevronUp size={14} />
                        </button>
                        <button
                          className="rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-accent-300 disabled:opacity-25"
                          disabled={idx === shots.length - 1}
                          onClick={() => void moveShot(sh.id, 1)}
                          title="下移分镜"
                          aria-label={`下移分镜 ${sh.index}`}
                        >
                          <ChevronDown size={14} />
                        </button>
                        <button
                          className="rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-accent-300"
                          onClick={() => void duplicateShot(sh.id)}
                          title="复制分镜"
                          aria-label={`复制分镜 ${sh.index}`}
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          className="rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-red-400"
                          onClick={() => setPendingShotDelete(sh)}
                          title="删除分镜（移入回收站）"
                          aria-label={`删除分镜 ${sh.index}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 删除剧本确认（级联移入回收站，可恢复） */}
      {pendingScript && (
        <ConfirmDialog
          title="删除剧本"
          message={`确定删除剧本「${pendingScript.name}」吗？\n其下 ${pendingScript.epCount} 集及所有场次、分镜会一起移入回收站，可在「回收站」恢复。`}
          confirmText="移入回收站"
          cancelText="取消"
          danger
          onConfirm={() => void confirmDeleteScript(pendingScript.id)}
          onCancel={() => setPendingScript(null)}
        />
      )}

      {/* 删除剧集确认（级联移入回收站，可恢复） */}
      {pendingEpisode && (
        <ConfirmDialog
          title="删除剧集"
          message={`确定删除「${pendingEpisode.title}」吗？\n其下 ${pendingEpisode.scCount} 场、${pendingEpisode.shotCount} 个分镜会一起移入回收站，可在「回收站」恢复。`}
          confirmText="移入回收站"
          cancelText="取消"
          danger
          onConfirm={() => void confirmDeleteEpisode(pendingEpisode.id)}
          onCancel={() => setPendingEpisode(null)}
        />
      )}

      {pendingScene && (
        <ConfirmDialog
          title="删除场次"
          message={`确定删除场次「${pendingScene.title}」吗？\n其下 ${pendingScene.shotCount} 个分镜会一起移入回收站，可在「回收站」恢复。`}
          confirmText="移入回收站"
          cancelText="取消"
          danger
          onConfirm={() => void confirmDeleteScene(pendingScene.id)}
          onCancel={() => setPendingScene(null)}
        />
      )}

      {pendingShotDelete && (
        <ConfirmDialog
          title="删除分镜"
          message={`确定删除分镜 ${pendingShotDelete.index}「${pendingShotDelete.title || '未命名'}」吗？\n分镜会移入回收站，可在「回收站」恢复。`}
          confirmText="移入回收站"
          cancelText="取消"
          danger
          onConfirm={() => void deleteShot()}
          onCancel={() => setPendingShotDelete(null)}
        />
      )}

      {pendingBatchDelete && (
        <ConfirmDialog
          title="批量删除分镜"
          message={`确定删除选中的 ${selectedCount} 个分镜吗？\n它们会逐条移入回收站，可在「回收站」恢复。`}
          confirmText={`移入回收站（${selectedCount}）`}
          cancelText="取消"
          danger
          onConfirm={() => void deleteSelectedShots()}
          onCancel={() => setPendingBatchDelete(false)}
        />
      )}

      {editingEpisode && (
        <EpisodeMetaModal
          episode={editingEpisode}
          onClose={() => setEditingEpisode(null)}
          onSave={(patch) => void saveEpisodeMeta(editingEpisode.id, patch)}
        />
      )}

      {editingScene && (
        <SceneMetaModal
          scene={editingScene}
          onClose={() => setEditingScene(null)}
          onSave={(patch) => void saveSceneMeta(editingScene.id, patch)}
        />
      )}

      {/* 提示：至少保留一个剧本（alert 变体，只有一个「知道了」按钮） */}
      {lastScriptAlert && (
        <ConfirmDialog
          title="无法删除最后一个剧本"
          message="项目至少要保留一个剧本。可以先新建一个剧本，再删除这个。"
          confirmText="知道了"
          cancelText={null}
          onConfirm={() => setLastScriptAlert(false)}
          onCancel={() => setLastScriptAlert(false)}
        />
      )}

      {/* 分镜编辑弹窗：点遮罩/Esc/关闭先检查未保存修改 */}
      {editingShot && (
        <Modal
          title={`分镜 ${editingShot.index} · ${editingShot.title || '未命名'}`}
          onClose={requestCloseShotEditor}
          footer={
            <>
              <button
                className="btn-ghost text-rose-300 hover:bg-rose-500/10"
                onClick={() => setPendingShotDelete(editingShot)}
              >
                移入回收站
              </button>
              <button className="btn-ghost" onClick={requestCloseShotEditor}>
                关闭
              </button>
            </>
          }
        >
          <ShotEditor
            key={editingShot.id}
            shot={editingShot}
            assets={project.assets}
            onSave={(patch) => void saveShot(patch)}
            onDirtyChange={setShotDirty}
          />
        </Modal>
      )}

      {discardShotOpen && (
        <ConfirmDialog
          title="放弃未保存修改"
          message="分镜还有未保存的修改，关闭后会丢失。确定放弃吗？"
          confirmText="放弃修改"
          cancelText="继续编辑"
          danger
          onConfirm={() => {
            setDiscardShotOpen(false)
            setEditingShotId(null)
            setShotDirty(false)
          }}
          onCancel={() => setDiscardShotOpen(false)}
        />
      )}
    </div>
  )
}

function EpisodeMetaModal({
  episode,
  onClose,
  onSave
}: {
  episode: Episode
  onClose: () => void
  onSave: (patch: { title: string; summary: string; status: ScriptStatus }) => void
}): React.JSX.Element {
  const [title, setTitle] = useState(episode.title)
  const [summary, setSummary] = useState(episode.summary ?? '')
  const [status, setStatus] = useState<ScriptStatus>(episode.status ?? 'idea')
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    onSave({ title, summary, status })
  }
  return (
    <Modal
      title="编辑剧集信息"
      onClose={onClose}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" type="submit" form="episode-meta-form" disabled={!title.trim()}>
            保存
          </button>
        </>
      }
    >
      <form id="episode-meta-form" className="space-y-3" onSubmit={submit}>
        <div>
          <label className="label" htmlFor="episode-meta-title">
            剧集名称
          </label>
          <input
            id="episode-meta-title"
            className="field"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </div>
        <div>
          <label className="label" htmlFor="episode-meta-status">
            状态
          </label>
          <select
            id="episode-meta-status"
            className="field"
            value={status}
            onChange={(e) => setStatus(e.target.value as ScriptStatus)}
          >
            <option value="idea">构思</option>
            <option value="writing">编写中</option>
            <option value="ready">就绪</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="episode-meta-summary">
            梗概
          </label>
          <textarea
            id="episode-meta-summary"
            className="field min-h-[100px] resize-y"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </div>
      </form>
    </Modal>
  )
}

function SceneMetaModal({
  scene,
  onClose,
  onSave
}: {
  scene: Scene
  onClose: () => void
  onSave: (patch: { title: string; location: string; time: string; summary: string }) => void
}): React.JSX.Element {
  const [title, setTitle] = useState(scene.title)
  const [location, setLocation] = useState(scene.location ?? '')
  const [time, setTime] = useState(scene.time ?? '')
  const [summary, setSummary] = useState(scene.summary ?? '')
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    onSave({ title, location, time, summary })
  }
  return (
    <Modal
      title="编辑场次信息"
      onClose={onClose}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" type="submit" form="scene-meta-form" disabled={!title.trim()}>
            保存
          </button>
        </>
      }
    >
      <form id="scene-meta-form" className="space-y-3" onSubmit={submit}>
        <div>
          <label className="label" htmlFor="scene-meta-title">
            场次名称
          </label>
          <input
            id="scene-meta-title"
            className="field"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="scene-meta-location">
              地点
            </label>
            <input
              id="scene-meta-location"
              className="field"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="如：咖啡馆 / 星港调度室"
            />
          </div>
          <div>
            <label className="label" htmlFor="scene-meta-time">
              时间
            </label>
            <input
              id="scene-meta-time"
              className="field"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              placeholder="如：夜晚 / 清晨"
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="scene-meta-summary">
            场次梗概
          </label>
          <textarea
            id="scene-meta-summary"
            className="field min-h-[100px] resize-y"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </div>
      </form>
    </Modal>
  )
}
