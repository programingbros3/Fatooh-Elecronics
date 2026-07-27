import Modal from './Modal'
import './ConfirmDialog.css'

interface ConfirmDialogProps {
  isOpen: boolean
  message: string
  onConfirm: () => void
  onCancel: () => void
}

// مودال تأكيد بسيط فوق Modal.tsx - للاستخدام بأي عملية حذف أو إجراء لا يمكن التراجع عنه
// onClose مربوطة بـ onCancel قصدًا: الإغلاق بـ Escape أو خارج المحتوى لازم يعني "إلغاء" دايمًا
// مش يشغّل onConfirm بالغلط
export default function ConfirmDialog({
  isOpen,
  message,
  onConfirm,
  onCancel
}: ConfirmDialogProps): JSX.Element {
  return (
    <Modal isOpen={isOpen} onClose={onCancel} title="تأكيد">
      <p className="confirm-dialog__message">{message}</p>
      <div className="confirm-dialog__actions">
        <button className="confirm-dialog__cancel" onClick={onCancel}>
          إلغاء
        </button>
        <button className="confirm-dialog__confirm" onClick={onConfirm}>
          نعم
        </button>
      </div>
    </Modal>
  )
}
