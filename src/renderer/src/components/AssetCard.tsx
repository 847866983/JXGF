import { Pencil, Trash2 } from 'lucide-react'
import type { Asset } from '@shared/types'
import { KindBadge } from './badges'
import { MediaImage } from './MediaImage'

export function AssetCard({
  asset,
  onClick,
  onEdit,
  onDelete
}: {
  asset: Asset
  onClick: () => void
  /** 提供时在右上角显示「编辑」按钮（角色卡片点开是大图工作台，编辑走这里） */
  onEdit?: () => void
  /** 提供时在右上角显示「删除整张资产卡」按钮（会连同其下所有图片一起删） */
  onDelete?: () => void
}): React.JSX.Element {
  const initial = (asset.name || '?').trim().charAt(0).toUpperCase() || '?'
  const versionCount = (asset.images ?? []).length

  return (
    <div className="panel group relative overflow-hidden text-left transition-colors hover:border-accent/40">
      <button
        type="button"
        className="relative block aspect-video w-full overflow-hidden"
        onClick={onClick}
        aria-label={`打开资产 ${asset.name || '未命名资产'}`}
      >
        <MediaImage
          src={asset.coverFile}
          alt={asset.name}
          className="h-full w-full object-cover"
          fallback={
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-ink-800 to-ink-950">
              <span className="text-4xl font-semibold text-slate-600">{initial}</span>
            </div>
          }
        />
        <div className="absolute left-2 top-2">
          <KindBadge kind={asset.kind} />
        </div>
        {versionCount > 0 && (
          <span className="absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-slate-200">
            {versionCount} 版
          </span>
        )}
      </button>
      {/* 操作按钮与主按钮同级，避免 button 内再嵌 role="button" 的非法嵌套交互 */}
      {onDelete && (
        <button
          type="button"
          title="删除整张资产卡（移入回收站）"
          aria-label={`删除资产 ${asset.name || '未命名资产'}`}
          className="absolute right-10 top-2 z-10 inline-flex h-6 w-6 items-center justify-center rounded bg-black/65 text-slate-200 pointer-events-none opacity-0 hover:bg-rose-600 hover:text-white focus:pointer-events-auto focus:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
          onClick={onDelete}
        >
          <Trash2 size={12} aria-hidden="true" />
        </button>
      )}
      {onEdit && (
        <button
          type="button"
          title="编辑资产信息"
          aria-label={`编辑资产 ${asset.name || '未命名资产'}`}
          className="absolute right-2 top-2 z-10 inline-flex h-6 w-6 items-center justify-center rounded bg-black/65 text-slate-200 pointer-events-none opacity-0 hover:bg-accent-600 hover:text-white focus:pointer-events-auto focus:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
          onClick={onEdit}
        >
          <Pencil size={12} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className="block w-full p-3 text-left"
        onClick={onClick}
        aria-label={`查看资产 ${asset.name || '未命名资产'} 详情`}
      >
        <div className="truncate text-sm font-medium text-white">{asset.name || '未命名资产'}</div>
        {asset.alias && <div className="mt-0.5 truncate text-xs text-slate-500">{asset.alias}</div>}
        {asset.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {asset.tags.slice(0, 4).map((t) => (
              <span key={t} className="rounded bg-white/5 px-1.5 py-0.5 text-[11px] text-slate-400">
                {t}
              </span>
            ))}
            {asset.tags.length > 4 && <span className="text-[11px] text-slate-600">+{asset.tags.length - 4}</span>}
          </div>
        )}
      </button>
    </div>
  )
}
