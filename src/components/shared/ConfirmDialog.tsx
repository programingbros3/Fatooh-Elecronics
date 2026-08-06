import Modal from './Modal'
import type { ReactNode } from 'react'
import './ConfirmDialog.css'

interface ConfirmDialogProps {
  isOpen: boolean
  message: string
  onConfirm: () => void
  onCancel: () => void
  children?: ReactNode
  confirmDisabled?: boolean
  confirmLabel?: string
}

// مودال تأكيد بسيط فوق Modal.tsx - للاستخدام بأي عملية حذف أو إجراء لا يمكن التراجع عنه
// onClose مربوطة بـ onCancel قصدًا: الإغلاق بـ Escape أو خارج المحتوى لازم يعني "إلغاء" دايمًا
// مش يشغّل onConfirm بالغلط
export default function ConfirmDialog({
  isOpen,
  message,
  onConfirm,
  onCancel,
  children,
  confirmDisabled = false,
  confirmLabel = 'نعم'
}: ConfirmDialogProps): React.JSX.Element {
  return (
    <Modal isOpen={isOpen} onClose={onCancel} title="تأكيد">
      <p className="confirm-dialog__message">{message}</p>
      {children}
      <div className="confirm-dialog__actions">
        <button type="button" className="confirm-dialog__cancel" onClick={onCancel}>
          إلغاء
        </button>
        <button
          type="button"
          className="confirm-dialog__confirm"
          onClick={onConfirm}
          disabled={confirmDisabled}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
