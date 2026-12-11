import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

const SIZE_CLASS: Record<'md' | 'lg' | 'xl' | 'wide', string> = {
  md: 'max-w-2xl',
  lg: 'max-w-4xl',
  xl: 'max-w-6xl',
  wide: 'max-w-[1400px]'
}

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
  // 渲染到 body：页面容器 .page-enter 的 fadeSlide 动画会留下 transform，
  // 而 transform 会成为 position:fixed 的包含块——弹窗会被锚在页面顶部，
  // 资产一多、往下滚动时就被卡片盖住甚至看不到。挂到 body 后始终相对视口定位。
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-6" onMouseDown={onClose}>
      <div
        className={`panel flex max-h-[92vh] w-full ${SIZE_CLASS[size]} flex-col overflow-hidden`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-3.5">
          <div className="text-sm font-semibold text-white">{title}</div>
          <button className="text-slate-400 transition-colors hover:text-white" onClick={onClose}>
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
