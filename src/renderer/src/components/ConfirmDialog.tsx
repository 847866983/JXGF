import { useEffect, useRef, type ReactNode } from 'react'
import { Modal } from './Modal'

/**
 * 确认 / 提示弹窗：用于替换原生 window.confirm / window.alert（原生弹窗会阻塞主进程事件循环，
 * 且在 Electron 里样式与主题不一致）。
 *
 * - 传 `cancelText={null}` 即为 alert 变体，只显示「确定」
 * - `danger` 为 true 时确认按钮为红色（删除 / 覆盖这类不可逆操作）
 *
 * 组件自身不管理可见性，由调用方条件渲染。
 */
export function ConfirmDialog({
  title,
  message,
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
  onConfirm,
  onCancel
}: {
  title: string
  message: ReactNode
  confirmText?: string
  /** 传 null 隐藏取消按钮（alert 变体） */
  cancelText?: string | null
  danger?: boolean
  onConfirm: () => void
  /** alert 变体下可省略，点「确定」只会触发 onConfirm */
  onCancel?: () => void
}): React.JSX.Element {
  const confirmRef = useRef<HTMLButtonElement>(null)

  // 默认把焦点放在确认按钮上（Modal 的焦点捕获会尊重弹窗内已有焦点）
  useEffect(() => {
    confirmRef.current?.focus({ preventScroll: true })
  }, [])

  const close = (): void => onCancel?.()

  return (
    <Modal
      title={title}
      onClose={close}
      size="md"
      footer={
        <>
          {cancelText !== null && (
            <button className="btn-ghost" onClick={close}>
              {cancelText}
            </button>
          )}
          <button
            ref={confirmRef}
            className={
              danger ? 'btn border border-rose-500/40 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30' : 'btn-primary'
            }
            onClick={onConfirm}
          >
            {confirmText}
          </button>
        </>
      }
    >
      <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-300">{message}</div>
    </Modal>
  )
}

export default ConfirmDialog
