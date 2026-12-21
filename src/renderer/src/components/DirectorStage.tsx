import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Eye, Film, Info, Link2, PenLine, Play, Settings2, Wand2 } from 'lucide-react'
import type { SegmentSettings, Shot } from '@shared/types'
import { MEM_PRESETS } from '@shared/node-params'
import { alignFrames, framesFor, ratioOf, RATIO_OPTIONS } from '../lib/segment'
import LocalFilm, { type LocalClip } from './LocalFilm'
import DeskPanel from './DeskPanel'
import { RefBindingPanel, type RefPick, type RefAssetOption } from './RefBindingPanel'

/**
 * 导演台 · 分段导演（照节点包网页端导演台的剪辑器布局重做）
 *
 * 三段式，视觉与操作顺序即参考图：
 *   ┌ 工具条：成片监视器 · 工程 · 段数 ｜ 切剧集 / 节点参数 / 全部渲染
 *   ├ 左：成片监视器（预览 + 生成本段） 右：段参数面板（规格 / 提示词 / 参考图 tab）
 *   └ 时间轴：全片总览 · 段块轨道（按帧长）· 刻度尺 · 批量入口
 *
 * 参数行沿用参考图的紧凑排布（label 左、控件右、行间细分隔），字段与
 * SegmentSettings 一一对应，改完即时写回。推理仍在 ComfyUI 后端。
 */

export interface DirectorStageProps {
  projectName: string
  episodes: { id: string; title: string }[]
  episodeId: string
  onEpisode: (id: string) => void
  shots: Shot[]
  curShot: Shot | null
  onSelect: (id: string) => void
  curSeg: SegmentSettings | null
  onPatch: (patch: Partial<SegmentSettings>) => void
  prompt: string
  onPrompt: (v: string) => void
  onSavePrompt: () => void
  onGenerateOne: () => void
  onGenerateAll: () => void
  canGenerate: boolean
  batchRunning: boolean
  pendingCount: number
  globalPrompt: string
  onGlobalPrompt: (v: string) => void
  onSaveGlobal: () => void
  presets: string[]
  onPresets: (list: string[]) => void
  onOpenParams: () => void
  characterNames: string[]
  refPicks: RefPick[]
  availableRefAssets: RefAssetOption[]
  onAddRef: (assetId: string) => void
  onRemoveRef: (assetId: string) => void
  aliasMode: boolean
  onToggleAlias: (v: boolean) => void
  onBindRef: (name: string) => void
  onUnbindRef: (name: string, tag: string) => void
  submitting: boolean
  /** 时间轴工具栏 */
  onAppendShot: () => void
  onExportFilm: (file: string, name: string) => void
  onPushWhole: () => void
  onOpenProjects: () => void
  onPatchSegment: (shotId: string, patch: Partial<SegmentSettings>) => void
  onKeepTake: (shotId: string, outputId: string) => void
  /** 删除指定段的某个产物版本 */
  onDeleteTake: (shotId: string, outputId: string) => void
  /** 请求无缝整片 data URL（多段导成一个视频）；返回 null 退回分段播放 */
  onRequestWholeFilm: () => Promise<string | null>
  /** 重抽指定段（生成新版本） */
  onRegenShot: (shotId: string) => void
  /** 潜空间续接：把当前段末尾当下一段开头，设置下一段并生成 */
  onContinueToNext: (shotId: string) => void
  /** 生成前清晰度档位：当前档位（custom = 未套档，沿用用户现有参数） */
  clarityTier: ClarityTierId | 'custom'
  /** 按本机显存推荐的档位 */
  clarityRecommended: ClarityTierId
  /** 本机显存（GB），未知为 0 */
  clarityVramGB: number
  /** 当前段画布像素数（百万像素），用于提示是否超出该档建议 */
  clarityCanvasMP: number
  /** 套用某个清晰度档位（一次性改 阶段/放大重绘/SelfLift/显存/时间分块） */
  onClarity: (id: ClarityTierId) => void
  /** 把本剧集所有段的画布降到草案档（显式操作，不随档位自动执行） */
  onShrinkCanvas: () => void
}

const fieldCls =
  'h-6 rounded border border-white/10 bg-ink-950/70 px-1.5 text-[11px] text-slate-200 outline-none transition-colors focus:border-accent/60'

/** 数字格：本地文本态，失焦/回车才提交，避免输入中间态反复写盘 */
function NumCell({
  value,
  onCommit,
  min,
  max,
  step = 1,
  className = '',
  title
}: {
  value: number
  onCommit: (n: number) => void
  min?: number
  max?: number
  step?: number
  className?: string
  title?: string
}): React.JSX.Element {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = (): void => {
    let n = Number(text)
    if (!Number.isFinite(n)) {
      setText(String(value))
      return
    }
    if (min !== undefined) n = Math.max(min, n)
    if (max !== undefined) n = Math.min(max, n)
    setText(String(n))
    onCommit(n)
  }
  return (
    <input
      type="number"
      title={title}
      step={step}
      className={`${fieldCls} ${className}`}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      }}
    />
  )
}

/** 参数行：固定宽 label + 一组紧凑控件 + 右侧说明 */
function Row({
  label,
  children,
  hint
}: {
  label: string
  children: React.ReactNode
  hint?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-h-[32px] items-center gap-2 border-b border-white/[0.04] px-2.5 py-1 last:border-b-0">
      <span className="w-[62px] shrink-0 text-[11px] text-slate-500">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
      {hint != null && <span className="ml-auto shrink-0 text-[11px] text-slate-600">{hint}</span>}
    </div>
  )
}

/** 画布尺寸预设：[宽, 高, 标注]。对齐节点包 H3 导演台的档位列表。 */
type SizePreset = [number, number, string?]
const SIZE_PRESETS: Record<string, SizePreset[]> = {
  '16:9': [
    [1344, 768, '本地'],
    [1248, 704],
    [1120, 640],
    [1024, 576],
    [896, 512],
    [800, 448],
    [768, 448, '700阶段'],
    [672, 384],
    [608, 352, '草案'],
    [576, 320, '草案']
  ],
  '9:16': [
    [768, 1344, '本地'],
    [704, 1248],
    [640, 1120],
    [576, 1024],
    [512, 896],
    [448, 800],
    [448, 768, '700阶段'],
    [384, 672],
    [352, 608, '草案'],
    [320, 576, '草案']
  ],
  '1:1': [
    [768, 768, '本地'],
    [704, 704],
    [640, 640],
    [576, 576],
    [512, 512, '草案'],
    [448, 448, '草案']
  ],
  '4:3': [
    [1024, 768, '本地'],
    [896, 672],
    [768, 576],
    [640, 480],
    [512, 384, '草案']
  ],
  '3:4': [
    [768, 1024, '本地'],
    [672, 896],
    [576, 768],
    [480, 640],
    [384, 512, '草案']
  ],
  '21:9': [
    [1344, 576, '本地'],
    [1120, 480],
    [896, 384],
    [768, 320, '草案']
  ]
}

/** 比例不在预设表时（如硬件低配档 896×480）的通用档位，保证下拉永远有可选项 */
const COMMON_SIZES: SizePreset[] = [
  [1344, 768, '本地'],
  [1280, 720],
  [1120, 640],
  [1024, 576],
  [960, 544],
  [896, 512],
  [896, 480, '低配档'],
  [800, 448],
  [768, 448],
  [672, 384],
  [608, 352],
  [576, 320]
]

/* ========================================================================
 * 生成前「清晰度档位」
 *
 * 背景：省显存的开关散落在三个面板里（阶段开关 / 段级放大重绘 / 节点级参数），
 * 用户没法一次调对 —— 于是「界面显示 A、实际跑 B」。
 * 这里把一档 = 一组同时生效的值，套用时一次性写进：
 *   ① stages（一采/二采/三采/超分）—— 关掉的阶段整组节点不执行（workflow-convert 级联删除）
 *   ② segment.upscale（放大重绘：倍数 / 模式）—— 关闭时放大倍数锁 1.0（节点下限就是 1）
 *   ③ nodeParams.selfLift（满分辨率分块 / token 分块 / 权重缓存 / 级间倍率）
 *   ④ nodeParams.memOpt（BanZhang_H3MemoryOptimizer 省显存档位）
 *   ⑤ nodeParams.vram（显存守卫预留）
 *   ⑥ nodeParams.upscaleTimeChunk（放大时间分块）
 *
 * ⚠️ 口径与 src/main/core/template-adapt.ts 完全一致（tokenChunk / weightCache / guardGB
 *    的显存分档），这样「界面显示的值」= 「实际注入的值」，不会两套数。
 * ⚠️ 「0.2」这类降分辨率值**不能填**：UpscaleParams.放大倍数 与 SelfLift.级间倍率
 *    的下限都是 1.0，填小于 1 要么被钳到 1，要么反向放大（显存猛增）。
 *    省显存只能靠：关二采三采 + 分块调小 + 缩小画布。
 * ==================================================================== */

export type ClarityTierId = 'eco' | 'standard' | 'hd'

export interface ClarityTier {
  id: ClarityTierId
  label: string
  /** 一句话适用人群 */
  fit: string
  desc: string
  /** 阶段开关：关掉的阶段整组节点不执行 */
  stages: { first: boolean; second: boolean; third: boolean; superRes: boolean }
  /** 段级放大重绘（H3 链路写进 BanZhang_MMH3_UpscaleParams） */
  upscaleEnabled: boolean
  upscaleScale: number
  /** BanZhang_H3MemoryOptimizer 省显存档位 */
  memPreset: (gb: number) => string
  /** SelfLift 级间倍率（节点下限 1.0） */
  selfLiftScale: string
  /** SelfLift 满分辨率分块 */
  selfLiftTiling: string
  /** SelfLift token 分块大小（口径同 template-adapt.pickTokenChunk） */
  tokenChunk: (gb: number) => number
  /** SelfLift 权重缓存预算（口径同 template-adapt.pickWeightCache） */
  weightCache: (gb: number) => number
  /** 显存守卫预留 GB（口径同 template-adapt 的 VRAM_Guard 分档） */
  guardGB: (gb: number) => number
  /** 放大时间分块 */
  upscaleTimeChunk: string
  /** 该档建议的画布上限（百万像素），仅作提示，不自动改画布 */
  maxMP: number
}

/** token 分块：与 template-adapt.pickTokenChunk 同口径 */
const tierTokenChunk = (gb: number): number => (gb >= 24 ? 8192 : gb >= 12 ? 4096 : gb >= 8 ? 2048 : 1024)
/** 权重缓存：与 template-adapt.pickWeightCache 同口径 */
const tierWeightCache = (gb: number): number => (gb >= 24 ? 8 : gb >= 16 ? 6 : gb >= 12 ? 4 : gb >= 8 ? 2 : 1)
/** 显存守卫预留：与 template-adapt 的 VRAM_Guard 分档同口径 */
const tierGuardGB = (gb: number): number => (gb >= 12 ? 0.5 : gb >= 8 ? 0.8 : 1.0)
/** H3 主模型省显存档位：与 template-adapt.pickMemPreset 同口径 */
const tierMemPreset = (gb: number): string => (gb >= 16 ? MEM_PRESETS[0] : gb >= 8 ? MEM_PRESETS[1] : MEM_PRESETS[2])

export const CLARITY_TIERS: Record<ClarityTierId, ClarityTier> = {
  eco: {
    id: 'eco',
    label: '极速省显存',
    fit: '6~8GB 卡 / 显存吃紧',
    desc: '只跑一采，不放大不超分；SelfLift 切 16 块、H3 开启强力省显存、显存守卫多留 1GB。',
    stages: { first: true, second: false, third: false, superRes: false },
    upscaleEnabled: false,
    upscaleScale: 1,
    memPreset: () => MEM_PRESETS[2],
    selfLiftScale: '1.5',
    selfLiftTiling: '16 块（低显存救急）',
    tokenChunk: () => 1024,
    weightCache: () => 1,
    guardGB: () => 1.0,
    upscaleTimeChunk: '12',
    maxMP: 0.5
  },
  standard: {
    id: 'standard',
    label: '标准',
    fit: '12GB+ 卡',
    desc: '一采 + 二采，不做放大重绘与超分；分块 / 缓存 / 预留按本机显存自动取档。',
    stages: { first: true, second: true, third: false, superRes: false },
    upscaleEnabled: false,
    upscaleScale: 1,
    memPreset: tierMemPreset,
    selfLiftScale: '1.5',
    selfLiftTiling: '自动（按显存智能规划）',
    tokenChunk: tierTokenChunk,
    weightCache: tierWeightCache,
    guardGB: tierGuardGB,
    upscaleTimeChunk: '自动（按显存）',
    maxMP: 1.0
  },
  hd: {
    id: 'hd',
    label: '高清',
    fit: '16GB+ 卡',
    desc: '三采全开 + 放大重绘 1.5× + RTX 超分；真放大模型由模板按显存自动保留（≥12GB）。',
    stages: { first: true, second: true, third: true, superRes: true },
    upscaleEnabled: true,
    upscaleScale: 1.5,
    memPreset: tierMemPreset,
    selfLiftScale: '1.5',
    selfLiftTiling: '自动（按显存智能规划）',
    tokenChunk: tierTokenChunk,
    weightCache: tierWeightCache,
    guardGB: tierGuardGB,
    upscaleTimeChunk: '自动（按显存）',
    maxMP: 2.0
  }
}

export const CLARITY_TIER_LIST: ClarityTier[] = [CLARITY_TIERS.eco, CLARITY_TIERS.standard, CLARITY_TIERS.hd]

/** 本机显存（GB）。未知显存返回 0（= 走最保守档）。 */
export function vramGBOf(gpu: { vramMB: number; vramKnown: boolean } | undefined | null): number {
  if (!gpu || !gpu.vramKnown) return 0
  const gb = gpu.vramMB / 1024
  return Number.isFinite(gb) && gb > 0 ? gb : 0
}

/** 默认档位：按本机显存给（16GB+ 高清 / 12GB+ 标准 / 其余或未知 → 极速省显存）。 */
export function recommendedClarityTier(gb: number): ClarityTierId {
  if (gb >= 16) return 'hd'
  if (gb >= 12) return 'standard'
  return 'eco'
}

/** 该档位具体改了哪些字段（界面提示用，逐字对应实际写入的字段） */
export function describeClarityTier(tier: ClarityTier, gb: number): string[] {
  const st = tier.stages
  const on = [st.first && '一采', st.second && '二采', st.third && '三采', st.superRes && '超分'].filter(Boolean)
  return [
    `生成阶段：${on.join(' / ')}（关掉的阶段整组节点不执行）`,
    `放大重绘：${tier.upscaleEnabled ? `开启 · 按倍数 ${tier.upscaleScale}×` : '关闭（放大倍数锁 1.0 = 不放大）'}`,
    `SelfLift：级间倍率 ${tier.selfLiftScale} · 满分辨率分块「${tier.selfLiftTiling}」 · token 分块 ${tier.tokenChunk(gb)} · 权重缓存 ${tier.weightCache(gb)}GB`,
    `H3 显存优化：${tier.memPreset(gb)}`,
    `显存守卫预留：${tier.guardGB(gb)} GB`,
    `放大时间分块：${tier.upscaleTimeChunk}`
  ]
}

/** 该比例下最小的画布档位（草案档），用于「一键把画布降到草案档」 */
export function draftSizeFor(w: number, h: number): [number, number] {
  const list = SIZE_PRESETS[ratioOf(w, h)]?.length ? SIZE_PRESETS[ratioOf(w, h)] : COMMON_SIZES
  const last = list[list.length - 1]
  return [last[0], last[1]]
}

/** 「规格」tab：参考图的密集参数表，字段与 SegmentSettings 一一对应 */
function SpecPanel({
  seg,
  onPatch
}: {
  seg: SegmentSettings
  onPatch: (patch: Partial<SegmentSettings>) => void
}): React.JSX.Element {
  const [durLocal, setDurLocal] = useState(Math.round(seg.durationSec))
  const [showPins, setShowPins] = useState(false)
  useEffect(() => setDurLocal(Math.round(seg.durationSec)), [seg.durationSec])

  const patch = (p: Partial<SegmentSettings>): void => onPatch(p)
  // 比例框永远显示由当前宽高归一出的标准比例（忽略旧数据里可能存着的 "576:320" 数字串）
  const normRatio = ratioOf(seg.width, seg.height)
  const canvasLong = Math.max(seg.width, seg.height) // 后端「跟画布」= 跟随画布长边
  const applyRatio = (ratio: string): void => {
    const [w, h] = SIZE_PRESETS[ratio]?.[0] ?? COMMON_SIZES[0]
    patch({ ratio, width: w, height: h })
  }
  const sizeList: SizePreset[] = SIZE_PRESETS[normRatio]?.length ? SIZE_PRESETS[normRatio] : COMMON_SIZES
  // 图片参考：match = 跟随画布长边（数值档为固定长边）
  const imgMatch = seg.refImageSize === 'match' || seg.refImageSize === 'match_canvas'
  const imgLong = imgMatch ? canvasLong : Number(seg.refImageSize) || canvasLong
  // 视频参考：默认固定 768；勾「跟画布」时数值等于画布长边
  const vidMatch = seg.refVideoSize === canvasLong
  const vidLong = seg.refVideoSize || 768
  const stages = seg.stages ?? { first: true, second: true, third: true, superRes: false }

  const commitDur = (): void => patch({ durationSec: durLocal, frames: framesFor(durLocal, seg.fps) })
  const commitFrames = (f: number): void => {
    const af = alignFrames(f)
    patch({ frames: af, durationSec: Math.round(((af - 1) / seg.fps) * 100) / 100 })
  }

  return (
    <div>
      <Row label="画布" hint={`${((seg.width * seg.height) / 1e6).toFixed(2)} MP`}>
        <select
          className={`${fieldCls} w-[62px]`}
          value={normRatio}
          onChange={(e) => applyRatio(e.target.value)}
          title="画面宽高比（切换会套用该比例的默认生成尺寸）"
        >
          {RATIO_OPTIONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <select
          className={`${fieldCls} w-[124px]`}
          value={`${seg.width}x${seg.height}`}
          title="生成视频尺寸（本地 / 700阶段 / 低配档 / 草案 为档位标注）"
          onChange={(e) => {
            const [w, h] = e.target.value.split('x').map(Number)
            patch({ width: w, height: h, ratio: ratioOf(w, h) })
          }}
        >
          {sizeList.map(([w, h, tag]) => (
            <option key={`${w}x${h}`} value={`${w}x${h}`}>
              {w} x {h}
              {tag ? ` · ${tag}` : ''}
            </option>
          ))}
          {!sizeList.some(([w, h]) => w === seg.width && h === seg.height) && (
            <option value={`${seg.width}x${seg.height}`}>
              {seg.width} x {seg.height} · 自定义
            </option>
          )}
        </select>
        <NumCell
          value={seg.width}
          onCommit={(w) => patch({ width: w, ratio: ratioOf(w, seg.height) })}
          className="w-14"
          min={64}
        />
        <span className="text-[11px] text-slate-600">×</span>
        <NumCell
          value={seg.height}
          onCommit={(h) => patch({ height: h, ratio: ratioOf(seg.width, h) })}
          className="w-14"
          min={64}
        />
      </Row>

      <Row label="时长" hint={`${seg.fps} fps`}>
        <input
          type="range"
          min={1}
          max={30}
          step={1}
          value={durLocal}
          onChange={(e) => setDurLocal(Number(e.target.value))}
          onPointerUp={commitDur}
          onKeyUp={commitDur}
          className="h-1.5 w-28 cursor-pointer accent-[#7c5cff]"
          title="拖动设定秒数"
        />
        <NumCell
          value={durLocal}
          onCommit={(d) => {
            setDurLocal(d)
            patch({ durationSec: d, frames: framesFor(d, seg.fps) })
          }}
          className="w-12"
          min={1}
        />
        <span className="text-[11px] text-slate-600">秒</span>
        <NumCell value={seg.frames} onCommit={commitFrames} className="w-14" min={5} />
        <span className="text-[11px] text-slate-600">帧</span>
      </Row>

      <Row label="图片参考" hint={`长边 ${imgLong}px${imgMatch ? '（跟画布）' : ''}`}>
        <input
          type="checkbox"
          className="accent-[#7c5cff]"
          checked={imgMatch}
          onChange={(e) => patch({ refImageSize: e.target.checked ? 'match' : String(canvasLong) })}
        />
        <span className="text-[11px] text-slate-500">跟画布</span>
        <NumCell value={imgLong} onCommit={(n) => patch({ refImageSize: String(n) })} className="w-14" min={64} />
      </Row>

      <Row label="视频参考" hint={`长边 ${vidLong}px${vidMatch ? '（跟画布）' : '（固定档）'}`}>
        <input
          type="checkbox"
          className="accent-[#7c5cff]"
          checked={vidMatch}
          onChange={(e) => patch({ refVideoSize: e.target.checked ? canvasLong : 768 })}
        />
        <span className="text-[11px] text-slate-500">跟画布</span>
        <NumCell value={vidLong} onCommit={(n) => patch({ refVideoSize: n })} className="w-14" min={64} />
        <NumCell value={seg.refVideoFps} onCommit={(n) => patch({ refVideoFps: n })} className="w-12" min={1} />
        <span className="text-[11px] text-slate-600">fps</span>
      </Row>

      <Row label="放大重叠" hint={seg.refScaleHd <= 1 ? '不额外缩放（只能放大，不能低于 1）' : undefined}>
        <span className="text-[11px] text-slate-500">参考档位倍数</span>
        {/* 下限锁 1.0：后端 csglide_cast._ref_hd_scale() 是 max(1.0, m)，填小于 1 会静默按 1 跑 */}
        <NumCell
          value={Math.max(1, seg.refScaleHd)}
          onCommit={(n) => patch({ refScaleHd: n })}
          className="w-12"
          step={0.1}
          min={1}
          title="参考档位倍数：只能放大，不能降低（下限 1.0）。后端对小于 1 的值一律按 1.0 执行，不会报错。"
        />
      </Row>

      <Row label="抽帧" hint={seg.rife.fps >= 24 ? '不抽帧' : `抽到 ${seg.rife.fps} fps`}>
        <NumCell
          value={seg.rife.fps}
          onCommit={(n) => patch({ rife: { ...seg.rife, fps: n } })}
          className="w-12"
          min={1}
        />
        <span className="text-[11px] text-slate-600">fps</span>
        <label className="ml-2 flex items-center gap-1 text-[11px] text-slate-500">
          <input
            type="checkbox"
            className="accent-[#7c5cff]"
            checked={seg.rife.enabled}
            onChange={(e) => patch({ rife: { ...seg.rife, enabled: e.target.checked } })}
          />
          启用插帧
        </label>
      </Row>

      <Row label="语义桥">
        <input
          className={`${fieldCls} w-[92px]`}
          value={seg.bridgeAdapter}
          onChange={(e) => patch({ bridgeAdapter: e.target.value })}
          placeholder="默认(v1)"
          title="语义桥模型 / adapter"
        />
        <select
          className={`${fieldCls} w-[64px]`}
          value={seg.bridgeMode}
          onChange={(e) => patch({ bridgeMode: e.target.value })}
          title="范围"
        >
          <option value="full">全量</option>
          <option value="head">首帧</option>
          <option value="tail">尾帧</option>
        </select>
        <span className="text-[11px] text-slate-600">强度</span>
        <NumCell value={seg.bridgeAlpha} onCommit={(n) => patch({ bridgeAlpha: n })} className="w-12" step={0.1} />
      </Row>

      <Row label="整片空间">
        <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
          <input
            type="checkbox"
            className="accent-[#7c5cff]"
            checked={seg.pushWhole}
            onChange={(e) => patch({ pushWhole: e.target.checked })}
          />
          发送（把整片潜空间带到下一段）
        </label>
      </Row>

      <Row label="首尾帧" hint="多参考模式下不参与">
        <button
          className="rounded border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[11px] text-slate-400 hover:text-slate-200"
          onClick={() => setShowPins((v) => !v)}
        >
          {showPins ? '收起 ▲' : '展开 ▼'}
        </button>
        {showPins && (
          <>
            <span className="text-[11px] text-slate-600">头</span>
            <NumCell value={seg.pinHead} onCommit={(n) => patch({ pinHead: n })} className="w-12" min={0} />
            <span className="text-[11px] text-slate-600">尾</span>
            <NumCell value={seg.pinTail} onCommit={(n) => patch({ pinTail: n })} className="w-12" min={0} />
          </>
        )}
      </Row>

      <div className="mt-1.5 border-t border-white/10 px-2.5 pt-2">
        <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-slate-600">生成</div>
        <Row label="方式">
          {(
            [
              ['ref2va', '参考图'],
              ['video', '参考视频'],
              ['t2v', '纯文生']
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              className={`rounded px-2 py-0.5 text-[11px] ${
                seg.genMode === m
                  ? 'bg-accent-600/30 text-accent-200 ring-1 ring-accent-500/60'
                  : 'bg-white/5 text-slate-400 hover:bg-white/10'
              }`}
              onClick={() => patch({ genMode: m })}
            >
              {label}
            </button>
          ))}
        </Row>
        {seg.genMode === 't2v' && (
          <div className="mt-1 text-[11px] text-slate-600">
            「纯文生」实际走「多参考」模式并清空全部参考（后端没有独立的纯文生模式），画面只由提示词与随机种子决定。
          </div>
        )}
        <Row label="续接" hint={seg.contMode === 'none' ? '独立成段' : '接上一段尾帧'}>
          <select
            className={`${fieldCls} w-[118px]`}
            value={seg.contMode}
            onChange={(e) => patch({ contMode: e.target.value as SegmentSettings['contMode'] })}
          >
            <option value="none">不续接</option>
            <option value="latent">潜空间续接</option>
            <option value="video">视频续接</option>
          </select>
          {seg.contMode !== 'none' && (
            <>
              <NumCell
                value={seg.contFrames ?? 22}
                onCommit={(n) => patch({ contFrames: n })}
                className="w-12"
                min={0}
                title="承接帧数 5/22/39/56/73…"
              />
              <span className="text-[11px] text-slate-600">承接帧</span>
            </>
          )}
        </Row>
        <Row label="阶段">
          {(
            [
              ['first', '一采'],
              ['second', '二采'],
              ['third', '三采'],
              ['superRes', '超分']
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex items-center gap-1 text-[11px] text-slate-400">
              <input
                type="checkbox"
                className="accent-[#7c5cff]"
                checked={stages[k]}
                onChange={(e) => patch({ stages: { ...stages, [k]: e.target.checked } })}
              />
              {label}
            </label>
          ))}
        </Row>
      </div>
    </div>
  )
}

export default function DirectorStage(props: DirectorStageProps): React.JSX.Element {
  const { shots, curShot, curSeg, prompt, onSavePrompt, onSaveGlobal } = props
  const [tab, setTab] = useState<'spec' | 'prompt' | 'ref'>('spec')
  const [clarityOpen, setClarityOpen] = useState(false)
  const activeTier = props.clarityTier === 'custom' ? null : CLARITY_TIERS[props.clarityTier]
  const recommendedTier = CLARITY_TIERS[props.clarityRecommended]

  // 提示词自动保存（停顿 1.2 秒）；失焦也立刻保存
  useEffect(() => {
    if (!curShot) return
    const timer = window.setTimeout(() => onSavePrompt(), 1200)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt])

  // Ctrl/Cmd+S：立即保存本段提示词与全片文案（跳过 1.2s 自动保存等待）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's') return
      e.preventDefault()
      onSavePrompt()
      onSaveGlobal()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onSavePrompt, onSaveGlobal])

  const curIndex = curShot ? shots.indexOf(curShot) : -1
  const prev = curIndex > 0 ? shots[curIndex - 1] : null
  const next = curIndex >= 0 && curIndex < shots.length - 1 ? shots[curIndex + 1] : null
  const pick = (shot: Shot | null): void => {
    if (shot) props.onSelect(shot.id)
  }

  /** 从每段已生成的 outputs 里挑出当前成片，交给本地整片组件 */
  const localClips: LocalClip[] = shots.map((s, i) => {
    const outs = s.outputs ?? []
    const kept = outs.find((o) => o.kept !== false)
    const chosen = kept ?? outs[outs.length - 1]
    const seg = s.segment
    return {
      shotId: s.id,
      index: i + 1,
      file: chosen?.file ?? null,
      kind: chosen?.kind === 'image' ? 'image' : 'video',
      frames: seg?.frames ?? 100,
      durationSec: seg?.durationSec ?? 5,
      contMode: seg?.contMode ?? 'none',
      pinHead: seg?.pinHead ?? 0,
      pinTail: seg?.pinTail ?? 0,
      takes: outs.map((o, k) => ({
        id: o.id,
        label: `v${k + 1}`,
        file: o.file,
        kept: o.kept !== false
      }))
    }
  })
  const localFps = curSeg?.fps ?? 24

  return (
    <LocalFilm
      clips={localClips}
      fps={localFps}
      activeShotId={curShot?.id}
      onSelectShot={(shotId) => props.onSelect(shotId)}
      onAppendShot={props.onAppendShot}
      onExportFilm={props.onExportFilm}
      onPushWhole={props.onPushWhole}
      onOpenProjects={props.onOpenProjects}
      onPatchPin={(shotId, field, value) => props.onPatchSegment(shotId, { [field]: value })}
      onCancelContinue={(shotId) => props.onPatchSegment(shotId, { contMode: 'none' })}
      onRegenShot={(shotId) => props.onRegenShot(shotId)}
      onContinueToNext={(shotId) => props.onContinueToNext(shotId)}
      onKeepTake={(shotId, takeId) => props.onKeepTake(shotId, takeId)}
      onDeleteTake={(shotId, takeId) => props.onDeleteTake(shotId, takeId)}
      onRequestWholeFilm={() => props.onRequestWholeFilm()}
      viewerClassName="h-[300px]"
      render={({ viewer, timeline }) => (
        <div className="flex flex-col gap-3">
          {/* ============ 顶栏：成片监视器 / 工程 / 段数 / 全局操作 ============ */}
          <div className="panel flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
            <div className="flex items-center gap-2">
              <Film size={14} className="text-accent-400" />
              <span className="text-xs font-medium text-slate-200">成片监视器</span>
              <span className="text-[11px] text-slate-600">
                {props.projectName} · {shots.length} 段 · 待生成{' '}
                <span className="text-amber-300">{props.pendingCount}</span>
              </span>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <select
                className={`${fieldCls} w-[150px]`}
                value={props.episodeId}
                onChange={(e) => props.onEpisode(e.target.value)}
                title="切换剧集"
              >
                {props.episodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.title}
                  </option>
                ))}
              </select>
              {/* 生成前清晰度档位：一档同时改 阶段开关 / 放大重绘 / SelfLift 分块 / 显存守卫 */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] text-slate-600">清晰度</span>
                <select
                  className={`${fieldCls} w-[118px] ${props.clarityTier === 'custom' ? 'border-amber-500/60 text-amber-200' : ''}`}
                  value={props.clarityTier}
                  onChange={(e) => {
                    const v = e.target.value
                    if (v !== 'custom') props.onClarity(v as ClarityTierId)
                  }}
                  title="生成前选清晰度档位：一档同时改 阶段开关 / 放大重绘 / SelfLift 分块 / 显存守卫 / 放大时间分块"
                >
                  {CLARITY_TIER_LIST.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} · {t.fit}
                    </option>
                  ))}
                  <option value="custom" disabled>
                    自定义（未套档）
                  </option>
                </select>
                <button
                  className={`rounded p-1 text-[11px] ${clarityOpen ? 'text-accent-300' : 'text-slate-500 hover:text-slate-200'}`}
                  onClick={() => setClarityOpen((v) => !v)}
                  title="查看该档位具体改了什么"
                >
                  <Info size={13} />
                </button>
              </div>
              <button
                className="btn-ghost px-2.5 py-1 text-[11px]"
                onClick={props.onOpenParams}
                title="SLA / 显存 / Sigma / 视频合成 / RTX / LoRA 等全片节点参数"
              >
                <Settings2 size={12} /> 节点参数
              </button>
              <button
                className="btn-primary px-2.5 py-1 text-[11px]"
                disabled={!props.canGenerate || props.batchRunning || props.shots.length === 0}
                onClick={props.onGenerateAll}
                title={
                  props.pendingCount > 0
                    ? '按时间轴顺序渲染未生成的段（已生成的跳过）；段与段按潜空间续接串联'
                    : '所有段都已生成 —— 点此按时间轴顺序全部重渲染，各段产出新版本'
                }
              >
                <Play size={12} /> {props.batchRunning ? '渲染中…' : props.pendingCount > 0 ? '全部渲染' : '全部重渲染'}
              </button>
            </div>
          </div>

          {/* ============ 清晰度档位说明：生成前可见，逐条列出该档实际写入的字段 ============ */}
          {(clarityOpen || props.clarityTier === 'custom') && (
            <div className="panel px-3 py-2 text-[11px] leading-relaxed text-slate-400">
              {activeTier ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-200">当前档位：{activeTier.label}</span>
                    <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-slate-500">{activeTier.fit}</span>
                    <span className="text-slate-500">{activeTier.desc}</span>
                  </div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-500">
                    {describeClarityTier(activeTier, props.clarityVramGB).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-amber-300">当前未套用任何档位 —— 参数仍是各面板里的旧值。</span>
                  <button
                    className="btn-ghost px-2 py-0.5 text-[11px]"
                    onClick={() => props.onClarity(props.clarityRecommended)}
                  >
                    套用推荐档：{recommendedTier.label}
                  </button>
                  <span className="text-slate-500">
                    {props.clarityVramGB > 0
                      ? `本机显存 ${props.clarityVramGB.toFixed(1)} GB → 推荐「${recommendedTier.label}」`
                      : '未检测到显存 → 默认推荐最省显存的「极速省显存」'}
                  </span>
                </div>
              )}
              <div className="mt-1.5 flex flex-wrap items-center gap-2 border-t border-white/5 pt-1.5">
                <span
                  className={
                    props.clarityCanvasMP > (activeTier?.maxMP ?? 0) && activeTier ? 'text-amber-300' : 'text-slate-500'
                  }
                >
                  本段画布 {props.clarityCanvasMP.toFixed(2)} MP
                  {activeTier ? `（该档建议 ≤ ${activeTier.maxMP.toFixed(1)} MP）` : ''}
                </span>
                <button
                  className="btn-ghost px-2 py-0.5 text-[11px]"
                  onClick={props.onShrinkCanvas}
                  title="把本剧集所有段的画布降到该比例下的最小档（草案档），显存占用按像素数线性下降"
                >
                  把画布降到草案档
                </button>
                <span className="text-slate-600">
                  放大倍数 / 级间倍率的下限是 1.0，填 0.2 不会降分辨率（会被钳回 1.0 或反向放大）；
                  省显存要靠「关二采三采 + 分块调小 + 缩小画布」。
                </span>
              </div>
            </div>
          )}

          {/* ============ 主体：左监视器 / 右参数面板 ============ */}
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.06fr)] gap-3">
            {/* 左：整片监视器（上方大窗口播放拼接后的整片，时间轴在下方） */}
            <section className="panel flex flex-col overflow-hidden">
              <div className="flex items-center gap-2 border-b border-white/5 px-3 py-2">
                <Eye size={13} className="text-accent-400" />
                <span className="text-[11px] font-medium text-slate-300">整片预览</span>
                <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[11px] text-slate-400">
                  正在编辑第 {curIndex + 1} 段
                </span>
                <div className="ml-auto flex items-center gap-0.5">
                  <button
                    className="rounded p-0.5 text-slate-500 hover:text-slate-200 disabled:opacity-25"
                    disabled={!prev}
                    onClick={() => pick(prev)}
                    title="上一段"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    className="rounded p-0.5 text-slate-500 hover:text-slate-200 disabled:opacity-25"
                    disabled={!next}
                    onClick={() => pick(next)}
                    title="下一段"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
              <div className="relative flex-1 bg-black p-1.5">
                {viewer}
                {props.submitting && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-xs text-accent-200">
                    正在生成…
                  </div>
                )}
              </div>
              <div className="border-t border-white/5 p-2.5">
                <button
                  className="btn-primary w-full"
                  disabled={!curShot || props.submitting}
                  onClick={props.onGenerateOne}
                >
                  <Wand2 size={13} /> {props.submitting ? '渲染中…' : '渲染本段'}
                </button>
                <div className="mt-1.5 text-center text-[11px] text-slate-500">
                  清晰度档位：
                  <span className={activeTier ? 'text-accent-300' : 'text-amber-300'}>
                    {activeTier ? activeTier.label : '未套档'}
                  </span>
                  {activeTier && (
                    <span className="text-slate-600">
                      {' · '}
                      {[
                        activeTier.stages.first && '一采',
                        activeTier.stages.second && '二采',
                        activeTier.stages.third && '三采',
                        activeTier.stages.superRes && '超分'
                      ]
                        .filter(Boolean)
                        .join('/')}
                      {activeTier.upscaleEnabled ? ` · 放大 ${activeTier.upscaleScale}×` : ' · 不放大'}
                    </span>
                  )}
                </div>
              </div>
            </section>

            {/* 右：段参数面板 */}
            <section className="panel flex flex-col overflow-hidden" style={{ maxHeight: 580 }}>
              <div className="flex items-center border-b border-white/5 px-2.5">
                {(
                  [
                    ['spec', '规格', <Settings2 key="i" size={12} />],
                    ['prompt', '提示词', <PenLine key="i" size={12} />],
                    ['ref', '参考图', <Link2 key="i" size={12} />]
                  ] as const
                ).map(([k, label, icon]) => (
                  <button
                    key={k}
                    className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-[11px] transition-colors ${
                      tab === k
                        ? 'border-accent-500 text-accent-200'
                        : 'border-transparent text-slate-500 hover:text-slate-300'
                    }`}
                    onClick={() => setTab(k)}
                  >
                    {icon}
                    {label}
                  </button>
                ))}
                <span className="ml-auto text-[11px] text-slate-600">第 {curIndex + 1} 段</span>
              </div>
              <div className="flex-1 overflow-y-auto">
                {!curShot || !curSeg ? (
                  <div className="px-3 py-16 text-center text-xs text-slate-500">
                    这个剧集还没有分段，请先在「剧本与分镜」里添加分镜
                  </div>
                ) : tab === 'spec' ? (
                  <SpecPanel seg={curSeg} onPatch={props.onPatch} />
                ) : tab === 'prompt' ? (
                  <div className="p-3">
                    <DeskPanel
                      globalPrompt={props.globalPrompt}
                      onGlobalPrompt={props.onGlobalPrompt}
                      onSaveGlobal={props.onSaveGlobal}
                      segmentPrompt={prompt}
                      onSegmentPrompt={props.onPrompt}
                      onSaveSegment={props.onSavePrompt}
                      names={props.characterNames}
                      presets={props.presets}
                      onPresets={props.onPresets}
                    />
                  </div>
                ) : (
                  <div className="p-3">
                    <RefBindingPanel
                      picks={props.refPicks}
                      aliasMode={props.aliasMode}
                      prompt={prompt}
                      available={props.availableRefAssets}
                      onAdd={props.onAddRef}
                      onRemove={props.onRemoveRef}
                      onToggleAlias={props.onToggleAlias}
                      onBind={props.onBindRef}
                      onUnbind={props.onUnbindRef}
                    />
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* ============ 时间轴：工具栏 + 段工具 + 整片拼接轨道（对齐节点包全片总览） ============ */}
          <section className="panel overflow-hidden">
            {shots.length === 0 ? (
              <div className="px-3 py-8 text-center text-[11px] text-slate-600">
                还没有分段 —— 点上方「接一段」或到「剧本与分镜」添加分镜
              </div>
            ) : (
              timeline
            )}
          </section>
        </div>
      )}
    />
  )
}
