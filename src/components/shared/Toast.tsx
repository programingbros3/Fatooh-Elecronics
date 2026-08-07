import { createPortal } from 'react-dom'
import './Toast.css'

export type ToastVariant = 'success' | 'error'

export interface ToastItem {
  id: number
  message: string
  variant: ToastVariant
}

interface ToastProps {
  toasts: ToastItem[]
  onDismiss: (id: number) => void
}

// عرض قائمة الإشعارات النشطة بزاوية الشاشة - مُدار بالكامل من ToastContext
export default function Toast({ toasts, onDismiss }: ToastProps): React.JSX.Element | null {
  if (toasts.length === 0) return null

  return createPortal(
    <div className="toast-container" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast toast--${toast.variant}`}
          role={toast.variant === 'error' ? 'alert' : 'status'}
        >
          <span>{toast.message}</span>
          <button type="button" onClick={() => onDismiss(toast.id)} aria-label="إغلاق الإشعار">
            ×
          </button>
        </div>
      ))}
    </div>,
    document.body
  )
}
