import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Circle, Rocket, X } from 'lucide-react'
import { useApp } from '../store/app'

const STORAGE_KEY = 'jxgf:onboarding:v1'

interface Step {
  key: string
  title: string
  desc: string
  to: string
  done: boolean
}

/**
 * 首次启动检查清单：把「配置 ComfyUI → 打开工程 → 准备资产 → 写分镜 → 完成一次生成」
 * 这条主线显式化，每步可直达对应页面；关闭后不再自动显示，可在设置页重置。
 */
export function OnboardingChecklist(): React.JSX.Element {
  const project = useApp((s) => s.project)
  const comfy = useApp((s) => s.comfy)
  const jobs = useApp((s) => s.jobs)
  const [hidden, setHidden] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })

  const dismiss = (): void => {
    try {
      window.localStorage.setItem(STORAGE_KEY, '1')
    } catch {
      // 忽略本地存储不可用
    }
    setHidden(true)
  }

  if (hidden) return <></>

  const steps: Step[] = [
    {
      key: 'comfy',
      title: '连接 ComfyUI',
      desc: '确认本机 ComfyUI 已启动并在设置页测试连接成功',
      to: '/settings',
      done: Boolean(comfy?.online)
    },
    {
      key: 'project',
      title: '打开或新建工程',
      desc: '每个工程有独立的剧本、分镜、资产与记忆库',
      to: '/dashboard',
      done: Boolean(project)
    },
    {
      key: 'asset',
      title: '准备资产',
      desc: '导入本地图片，或生成第一个角色 / 场景设定图',
      to: '/assets',
      done: (project?.assets.length ?? 0) > 0
    },
    {
      key: 'shot',
      title: '写第一个分镜',
      desc: '在「剧本与分镜」里创建剧集、场次与分镜',
      to: '/director?tab=storyboard',
      done: (project?.shots.length ?? 0) > 0
    },
    {
      key: 'generate',
      title: '完成一次生成',
      desc: '在导演台提交任务，完成后成片会回写到分镜',
      to: '/queue',
      done: jobs.some((j) => j.status === 'done')
    }
  ]
  const doneCount = steps.filter((s) => s.done).length
  const allDone = doneCount === steps.length

  return (
    <section
      className="mx-8 mb-4 rounded-xl border border-accent-500/20 bg-accent-600/[0.06] p-4"
      aria-label="新手引导"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Rocket size={16} className="text-accent-400" aria-hidden="true" />
          <span className="text-sm font-semibold text-white">{allDone ? '新手引导已完成' : '新手引导'}</span>
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-slate-400">
            {doneCount}/{steps.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {allDone && <span className="text-xs text-emerald-300">整条创作链路已经走通，可以开始正式创作了。</span>}
          <button
            type="button"
            className="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-white"
            onClick={dismiss}
            title="关闭新手引导（可在设置页重新显示）"
            aria-label="关闭新手引导"
          >
            <X size={14} />
          </button>
        </div>
      </div>
      <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-white/10">
        <div
          className="h-full rounded-full bg-accent-500 transition-all"
          style={{ width: `${Math.round((doneCount / steps.length) * 100)}%` }}
        />
      </div>
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
        {steps.map((s, i) => (
          <div
            key={s.key}
            className={`rounded-lg border px-3 py-2.5 ${
              s.done ? 'border-emerald-500/20 bg-emerald-500/[0.06]' : 'border-white/5 bg-white/[0.02]'
            }`}
          >
            <div className="flex items-center gap-1.5">
              {s.done ? (
                <CheckCircle2 size={14} className="shrink-0 text-emerald-400" aria-hidden="true" />
              ) : (
                <Circle size={14} className="shrink-0 text-slate-600" aria-hidden="true" />
              )}
              <span className="text-[11px] text-slate-500">第 {i + 1} 步</span>
              <span
                className={`ml-auto truncate text-xs font-medium ${s.done ? 'text-emerald-300' : 'text-slate-200'}`}
              >
                {s.title}
              </span>
            </div>
            <div className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{s.desc}</div>
            {!s.done && (
              <Link
                to={s.to}
                className="mt-2 inline-flex text-[11px] font-medium text-accent-400 hover:text-accent-300"
              >
                去完成 →
              </Link>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
