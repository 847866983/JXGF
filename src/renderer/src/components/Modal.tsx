import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

const SIZE_CLASS: Record<'md' | 'lg' | 'xl' | 'wide', string> = {
  md: 'max-w-2xl',
  lg: 'max-w-4xl',
  xl: 'max-w-6xl',
  wide: 'max-w-[1400px]'
}

/** 可聚焦元素选择器：用于焦点捕获时的 Tab 循环 */
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * 弹窗栈：同屏可能叠多个弹窗（如向导里再开生成对话框），
 * Esc / Tab 捕获只对「最上层」生效，避免一次按键关掉好几层。
 */
const modalStack: symbol[] = []

export function Modal({
  title,
  onClose,
  children,
  footer,
  size = 'md'
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  /** 弹窗宽度档位，默认 md */
  size?: 'md' | 'lg' | 'xl' | 'wide'
}): React.JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  // onClose 每次渲染都可能是新函数，用 ref 存住，键盘监听只挂一次。
  // 【不能在渲染期直接赋值 ref】——React 19 的 react-hooks/refs 规则会报
  // 「Cannot access refs during render」，且并发渲染下可能读到未提交的 ref。
  // 改到 effect 里同步：监听挂载与 onClose 变化都只更新 ref，不重挂监听。
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const token = Symbol('modal')
    modalStack.push(token)
    const isTop = (): boolean => modalStack[modalStack.length - 1] === token

    // 1) 焦点移进弹窗：若内容里已有 autofocus 元素（如输入框）则尊重它，不抢焦点
    const panel = panelRef.current
    const prevActive = document.activeElement as HTMLElement | null
    if (panel && !panel.contains(document.activeElement)) {
      const first = panel.querySelector<HTMLElement>(FOCUSABLE)
      ;(first ?? panel).focus({ preventScroll: true })
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (!isTop() || !panel) return

      if (e.key === 'Escape') {
        // 内层控件（如下拉菜单）先处理并 preventDefault 时，不关闭弹窗
        if (e.defaultPrevented) return
        e.stopPropagation()
        onCloseRef.current()
        return
      }

      if (e.key !== 'Tab') return
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.getClientRects().length > 0
      )
      if (nodes.length === 0) {
        // 弹窗里没有可聚焦元素：把焦点留在弹窗自身，防止 Tab 跑到背后页面
        e.preventDefault()
        panel.focus({ preventScroll: true })
        return
      }
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      const active = document.activeElement as HTMLElement | null
      const inside = !!active && panel.contains(active)
      if (e.shiftKey) {
        if (!inside || active === first) {
          e.preventDefault()
          last.focus({ preventScroll: true })
        }
      } else if (!inside || active === last) {
        e.preventDefault()
        first.focus({ preventScroll: true })
      }
    }

    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      const i = modalStack.indexOf(token)
      if (i >= 0) modalStack.splice(i, 1)
      // 2) 关闭后把焦点还给打开前的元素（元素可能已被卸载，判空即可）
      if (prevActive && document.contains(prevActive)) {
        try {
          prevActive.focus({ preventScroll: true })
        } catch {
          /* 某些元素（如已禁用按钮）聚焦会抛错，忽略 */
        }
      }
    }
  }, [])

  // 渲染到 body：页面容器 .page-enter 的 fadeSlide 动画会留下 transform，
  // 而 transform 会成为 position:fixed 的包含块——弹窗会被锚在页面顶部，
  // 资产一多、往下滚动时就被卡片盖住甚至看不到。挂到 body 后始终相对视口定位。
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-6" onMouseDown={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`panel flex max-h-[92vh] w-full ${SIZE_CLASS[size]} flex-col overflow-hidden outline-none`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-3.5">
          <div id={titleId} className="text-sm font-semibold text-white">
            {title}
          </div>
          <button
            className="text-slate-400 transition-colors hover:text-white"
            onClick={onClose}
            aria-label="关闭"
            title="关闭"
          >
            <X size={17} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-white/5 px-5 py-3">{footer}</div>
        )}
      </div>
    </div>,
    document.body
  )
}
