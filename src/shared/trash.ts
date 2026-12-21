import type { Episode, Project, Scene, Shot, TrashEntry } from './types'

/** 回收站最多保留的条目数：足够覆盖日常误删，又不会让 project.json 无限膨胀 */
export const MAX_TRASH_ENTRIES = 100

export const TRASH_KIND_LABEL: Record<TrashEntry['kind'], string> = {
  asset: '资产卡',
  script: '剧本',
  episode: '剧集',
  scene: '场次',
  shot: '分镜'
}

export function pushTrashEntry(project: Project, entry: TrashEntry): void {
  const list = project.trash ?? []
  list.push(entry)
  project.trash = list.slice(-MAX_TRASH_ENTRIES)
}

export function removeTrashEntry(project: Project, id: string): TrashEntry | null {
  const list = project.trash ?? []
  const idx = list.findIndex((e) => e.id === id)
  if (idx < 0) return null
  const [removed] = list.splice(idx, 1)
  project.trash = list
  return removed ?? null
}

/** 回收站条目仍占用的媒体文件（恢复期间不能被孤儿清理误删） */
export function mediaFilesOfTrashEntry(entry: TrashEntry): string[] {
  const out = new Set<string>()
  const addShot = (shot: Shot): void => {
    for (const o of shot.outputs ?? []) if (o.file) out.add(o.file)
    if (shot.refImage) out.add(shot.refImage)
  }
  if (entry.kind === 'asset') {
    if (entry.asset.coverFile) out.add(entry.asset.coverFile)
    for (const f of entry.asset.images ?? []) if (f) out.add(f)
  } else if (entry.kind === 'shot') {
    addShot(entry.shot)
  } else {
    for (const shot of entry.shots) addShot(shot)
  }
  return [...out]
}

function nextIndex<T extends { index: number }>(items: T[]): number {
  return items.length ? Math.max(...items.map((x) => x.index)) + 1 : 1
}

function assertUnique(existing: { id: string }[], restored: { id: string }[], label: string): void {
  const ids = new Set(existing.map((x) => x.id))
  for (const item of restored) {
    if (ids.has(item.id)) throw new Error(`已有同 id 的${label}，无法恢复（可能已恢复过一次）`)
  }
}

function appendShots(project: Project, shots: Shot[], sceneId: string): void {
  const ordered = [...shots].sort((a, b) => a.index - b.index)
  for (const raw of ordered) {
    const shot = structuredClone(raw)
    shot.sceneId = sceneId
    shot.index = nextIndex(project.shots.filter((s) => s.sceneId === sceneId))
    project.shots.push(shot)
  }
}

function appendScenes(project: Project, scenes: Scene[], shots: Shot[], episodeId: string): void {
  const ordered = [...scenes].sort((a, b) => a.index - b.index)
  for (const raw of ordered) {
    const scene = structuredClone(raw)
    scene.episodeId = episodeId
    scene.index = nextIndex(project.scenes.filter((s) => s.episodeId === episodeId))
    project.scenes.push(scene)
    appendShots(
      project,
      shots.filter((sh) => sh.sceneId === raw.id),
      scene.id
    )
  }
}

function appendEpisodes(project: Project, episodes: Episode[], scenes: Scene[], shots: Shot[], scriptId: string): void {
  const ordered = [...episodes].sort((a, b) => a.index - b.index)
  for (const raw of ordered) {
    const episode = structuredClone(raw)
    episode.scriptId = scriptId
    episode.index = nextIndex(project.episodes.filter((e) => e.scriptId === scriptId))
    project.episodes.push(episode)
    appendScenes(
      project,
      scenes.filter((sc) => sc.episodeId === raw.id),
      shots,
      episode.id
    )
  }
}

/**
 * 从工程回收站恢复一个条目。
 * - 父级不存在、同 id 冲突时抛错，不修改工程；
 * - 恢复后把条目从回收站移除；
 * - 恢复的条目排到同级末尾（内部保持原相对顺序），避免 index 冲突。
 */
export function restoreTrashEntry(project: Project, entryId: string): TrashEntry {
  const entry = (project.trash ?? []).find((e) => e.id === entryId)
  if (!entry) throw new Error('回收站条目不存在或已恢复')

  if (entry.kind === 'asset') {
    if (project.assets.some((a) => a.id === entry.asset.id)) throw new Error('该资产已存在，无法恢复')
    project.assets.push(structuredClone(entry.asset))
  } else if (entry.kind === 'script') {
    assertUnique(project.scripts, [entry.script], '剧本')
    assertUnique(project.episodes, entry.episodes, '剧集')
    assertUnique(project.scenes, entry.scenes, '场次')
    assertUnique(project.shots, entry.shots, '分镜')
    const script = structuredClone(entry.script)
    script.index = nextIndex(project.scripts)
    project.scripts.push(script)
    appendEpisodes(project, entry.episodes, entry.scenes, entry.shots, script.id)
    if (!project.settings.activeScriptId) project.settings.activeScriptId = script.id
  } else if (entry.kind === 'episode') {
    const parent = project.scripts.find((s) => s.id === entry.episode.scriptId)
    if (!parent) throw new Error('所属剧本已不存在，请先恢复剧本')
    assertUnique(project.episodes, [entry.episode], '剧集')
    assertUnique(project.scenes, entry.scenes, '场次')
    assertUnique(project.shots, entry.shots, '分镜')
    appendEpisodes(project, [entry.episode], entry.scenes, entry.shots, parent.id)
  } else if (entry.kind === 'scene') {
    const parent = project.episodes.find((e) => e.id === entry.scene.episodeId)
    if (!parent) throw new Error('所属剧集已不存在，请先恢复剧集')
    assertUnique(project.scenes, [entry.scene], '场次')
    assertUnique(project.shots, entry.shots, '分镜')
    appendScenes(project, [entry.scene], entry.shots, parent.id)
  } else {
    const parent = project.scenes.find((s) => s.id === entry.shot.sceneId)
    if (!parent) throw new Error('所属场次已不存在，请先恢复场次')
    assertUnique(project.shots, [entry.shot], '分镜')
    appendShots(project, [entry.shot], parent.id)
  }

  removeTrashEntry(project, entry.id)
  return entry
}
