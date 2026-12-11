import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, Check, Copy, RotateCcw } from 'lucide-react'

interface Props {
  children: ReactNode
  /** 出现错误时展示的标题，可用于区分是哪一块渲染失败 */
  label?: string
}

interface State {
  error: Error | null
  /** componentDidCatch 捕获到的组件栈，用于复制完整错误信息 */
  componentStack: string
  copied: boolean
}

/**
 * 渲染错误兜底：任一子组件渲染抛错时显示错误摘要 + 「重试 / 复制错误信息」，
 * 而不是整个窗口白屏。必须是 class component（React 至今没有 hook 版错误边界）。
 */
export default class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, componentStack: '', copied: false }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error, copied: false }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? '' })
    // 留一份到控制台，方便开发时排查
    console.error('[ErrorBoundary] 渲染出错：', error, info.componentStack)
  }

  /** 复制完整错误信息（含组件栈），失败时降级为 execCommand */
  private copyError = async (): Promise<void> => {
    const { error, componentStack } = this.state
    if (!error) return
    const text = [
      `错误：${error.name}: ${error.message}`,
      error.stack ? `\n调用栈：\n${error.stack}` : '',
      componentStack ? `\n组件栈：${componentStack}` : ''
    ]
      .filter(Boolean)
      .join('\n')

    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Electron 某些上下文 clipboard API 不可用时，用旧接口兜底
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    this.setState({ copied: true })
    setTimeout(() => this.setState({ copied: false }), 1800)
  }

  private retry = (): void => {
    this.setState({ error: null, componentStack: '', copied: false })
  }

  override render(): ReactNode {
    const { error, copied } = this.state
    if (!error) return this.props.children

    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="panel w-full max-w-xl p-6">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 shrink-0 text-rose-400">
              <AlertTriangle size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-white">
                {this.props.label ? `${this.props.label}渲染出错` : '页面渲染出错'}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                这通常是该页面的某个组件在渲染时抛出了异常，其他页面不受影响。可以先点「重试」重新挂载该页面。
              </p>

              <div className="field mt-3 max-h-56 select-text overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-rose-300">
                {error.name}: {error.message}
                {error.stack ? `\n\n${error.stack}` : ''}
              </div>

              <div className="mt-4 flex items-center gap-2">
                <button className="btn-primary" onClick={this.retry}>
                  <RotateCcw size={14} />
                  重试
                </button>
                <button className="btn-ghost" onClick={() => void this.copyError()}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? '已复制' : '复制错误信息'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }
}
