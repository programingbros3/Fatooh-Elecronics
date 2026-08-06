import { useEffect, useState } from 'react'
import type { Item } from '../../../types/inventory'
import Modal from '../../../components/shared/Modal'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatQuantity } from '../../../utils/format'
import './ReceiveStockModal.css'

interface ReceiveStockModalProps {
  isOpen: boolean
  item: Item | null
  onClose: () => void
  onReceived: () => void
}

// استلام بضاعة لصنف محدد مسبقًا من جدول الأصناف - نفس الفورم بالضبط سواء الاستلام
// من مورد أو من فرد، ما في أي حقل مصدر أصلًا. الحقل الوحيد هو الكمية المضافة
// (تُجمع على الكمية الحالية عبر inventory:receiveStock)
export default function ReceiveStockModal({
  isOpen,
  item,
  onClose,
  onReceived
}: ReceiveStockModalProps): React.JSX.Element {
  const [quantity, setQuantity] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setQuantity('')
    setError(null)
    setSubmitError(null)
  }, [isOpen])

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!item) return

    const addedQuantity = Number(quantity)
    if (quantity.trim() === '' || !Number.isInteger(addedQuantity) || addedQuantity <= 0) {
      setError('الكمية المضافة لازم تكون رقم صحيح أكبر من صفر')
      return
    }

    setSaving(true)
    setSubmitError(null)

    try {
      unwrapOrThrow(await window.api.inventory.receiveStock(item.id, addedQuantity))
      onReceived()
      onClose()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'حدث خطأ أثناء استلام البضاعة')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={item ? `استلام بضاعة: ${item.name}` : 'استلام بضاعة'}>
      <form className="receive-stock-modal" onSubmit={handleSubmit} noValidate>
        {item && (
          <span className="receive-stock-modal__hint">
            الكمية الحالية: {formatQuantity(item.quantity)}
          </span>
        )}

        <div className="receive-stock-modal__field">
          <label htmlFor="received-quantity">الكمية المضافة</label>
          <input
            id="received-quantity"
            type="number"
            min="1"
            step="1"
            value={quantity}
            onChange={(e) => {
              setQuantity(e.target.value)
              setError(null)
            }}
            autoFocus
          />
          {error && <span className="receive-stock-modal__error">{error}</span>}
        </div>

        {submitError && <div className="receive-stock-modal__submit-error">{submitError}</div>}

        <div className="receive-stock-modal__actions">
          <button type="button" className="receive-stock-modal__cancel" onClick={onClose}>
            إلغاء
          </button>
          <button type="submit" className="receive-stock-modal__save" disabled={saving}>
            {saving ? 'جارٍ الحفظ...' : 'تأكيد'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
