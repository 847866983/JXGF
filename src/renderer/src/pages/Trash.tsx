import { useCallback, useEffect, useState } from 'react'
import { FolderOpen, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import type { ProjectTrashItem, TrashEntry } from '@shared/types'
import { TRASH_KIND_LABEL, mediaFilesOfTrashEntry, removeTrashEntry, restoreTrashEntry } from '@shared/trash'
import { useApp } from '../store/app'
import { EmptyState, PageHeader } from '../components/ui'
import { NoProject } from '../components/NoProject'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { persistProject } from '../components/mutate'

type PendingConfirm = { type: 'project'; item: ProjectTrashItem } | { type: 'entry'; entry: TrashEntry; files: number }

export default function Trash(): React.JSX.Element {
  const project = useApp((s) => s.project)
  const pushNotice = useApp((s) => s.pushNotice)
  const [projectTrash, setProjectTrash] = useState<ProjectTrashItem[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null)

  const loadProjectTrash = useCallback(async (): Promise<void> => {
    try {
      setProjectTrash(await window.api.projectTrashList())
    } catch (err) {
      pushNotice('danger', `读取工程回收站失败：${String((err as Error)?.message ?? err)}`)
    }
  }, [pushNotice])

  useEffect(() => {
    void loadProjectTrash()
  }, [loadProjectTrash])

  const restoreProject = async (item: ProjectTrashItem): Promise<void> => {
    if (busy) return
    setBusy(`p:${item.trashId}`)
    try {
      await window.api.projectTrashRestore(item.trashId)
      await loadProjectTrash()
      pushNotice('ok', `已恢复工程「${item.name}」`)
    } catch (err) {
      pushNotice('danger', `恢复工程失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setBusy(null)
    }
  }

  const purgeProject = async (item: ProjectTrashItem): Promise<void> => {
    if (busy) return
    setBusy(`p:${item.trashId}`)
    try {
      await window.api.projectTrashPurge(item.trashId)
      await loadProjectTrash()
      pushNotice('ok', `已永久删除工程「${item.name}」`)
    } catch (err) {
      pushNotice('danger', `永久删除工程失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setBusy(null)
    }
  }

  const restoreEntry = async (entry: TrashEntry): Promise<void> => {
    if (busy) return
    setBusy(`e:${entry.id}`)
    try {
      await persistProject((draft) => {
        restoreTrashEntry(draft, entry.id)
      })
      pushNotice('ok', `已恢复${TRASH_KIND_LABEL[entry.kind]}「${entry.label}」`)
    } catch (err) {
      pushNotice('danger', `恢复失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setBusy(null)
    }
  }

  const purgeEntry = async (entry: TrashEntry): Promise<void> => {
    if (busy) return
    setBusy(`e:${entry.id}`)
    try {
      const files = mediaFilesOfTrashEntry(entry)
      await persistProject((draft) => {
        removeTrashEntry(draft, entry.id)
      })
      // 项目落盘后再清理媒体文件；主进程会再次扫描全部工程，仍被引用的会保留
      let removed = 0
      for (const f of files) {
        const r = await window.api.mediaDeleteFile(f)
        if (r.deleted) removed += 1
      }
      pushNotice(
        'ok',
        `已永久删除${TRASH_KIND_LABEL[entry.kind]}「${entry.label}」${removed > 0 ? `，清理 ${removed} 个媒体文件` : ''}`
      )
    } catch (err) {
      pushNotice('danger', `永久删除失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setBusy(null)
    }
  }

  const entries = [...(project?.trash ?? [])].sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1))

  return (
    <div>
      <PageHeader
        title="回收站"
        desc="删除的工程、资产卡、剧本、剧集、场次与分镜会先进入这里，可恢复或永久删除"
        actions={
          <button className="btn-ghost" onClick={() => void loadProjectTrash()} disabled={busy !== null}>
            <RefreshCw size={15} />
            刷新
          </button>
        }
      />

      <div className="space-y-6 px-8 pb-8">
        <section>
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500">
            <FolderOpen size={14} />
            已删除的工程
            <span className="text-slate-600">{projectTrash.length}</span>
          </div>
          {projectTrash.length === 0 ? (
            <EmptyState compact title="工程回收站为空" desc="在仪表盘删除工程后，工程会完整移到这里，可随时恢复。" />
          ) : (
            <div className="space-y-2">
              {projectTrash.map((item) => (
                <div key={item.trashId} className="panel flex items-center gap-3 p-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-white">{item.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      删除于 {new Date(item.deletedAt).toLocaleString()} · 原工程 id {item.originalId}
                    </div>
                  </div>
                  <button
                    className="btn-ghost !px-2.5 !py-1.5 text-xs"
                    disabled={busy !== null}
                    onClick={() => void restoreProject(item)}
                  >
                    <RotateCcw size={13} />
                    恢复
                  </button>
                  <button
                    className="btn-ghost !px-2.5 !py-1.5 text-xs text-rose-300 hover:bg-rose-500/10"
                    disabled={busy !== null}
                    onClick={() => setConfirm({ type: 'project', item })}
                  >
                    <Trash2 size={13} />
                    永久删除
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500">
            <Trash2 size={14} />
            当前工程回收站
            <span className="text-slate-600">{entries.length}</span>
          </div>
          {!project ? (
            <NoProject />
          ) : entries.length === 0 ? (
            <EmptyState
              compact
              title="工程回收站为空"
              desc="删除资产卡、剧本、剧集、场次或分镜后，会保留完整快照在这里，可一键恢复。"
            />
          ) : (
            <div className="space-y-2">
              {entries.map((entry) => (
                <div key={entry.id} className="panel flex items-center gap-3 p-3.5">
                  <span className="shrink-0 rounded bg-white/[0.06] px-2 py-0.5 text-[11px] text-slate-400">
                    {TRASH_KIND_LABEL[entry.kind]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-white">{entry.label || '未命名'}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      删除于 {new Date(entry.deletedAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    className="btn-ghost !px-2.5 !py-1.5 text-xs"
                    disabled={busy !== null}
                    onClick={() => void restoreEntry(entry)}
                  >
                    <RotateCcw size={13} />
                    恢复
                  </button>
                  <button
                    className="btn-ghost !px-2.5 !py-1.5 text-xs text-rose-300 hover:bg-rose-500/10"
                    disabled={busy !== null}
                    onClick={() => setConfirm({ type: 'entry', entry, files: mediaFilesOfTrashEntry(entry).length })}
                  >
                    <Trash2 size={13} />
                    永久删除
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {confirm?.type === 'project' && (
        <ConfirmDialog
          title="永久删除工程"
          danger
          confirmText="永久删除"
          message={`将彻底删除工程「${confirm.item.name}」的全部文件（含媒体与记忆库），无法恢复。`}
          onConfirm={() => {
            const item = confirm.item
            setConfirm(null)
            void purgeProject(item)
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.type === 'entry' && (
        <ConfirmDialog
          title={`永久删除${TRASH_KIND_LABEL[confirm.entry.kind]}`}
          danger
          confirmText="永久删除"
          message={`将永久删除「${confirm.entry.label}」的回收站快照${confirm.files > 0 ? `，并清理 ${confirm.files} 个媒体文件（仍被其它内容引用的会保留）` : ''}，无法恢复。`}
          onConfirm={() => {
            const entry = confirm.entry
            setConfirm(null)
            void purgeEntry(entry)
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  )
}
