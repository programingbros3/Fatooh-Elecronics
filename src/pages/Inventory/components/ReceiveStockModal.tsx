import { useEffect, useState } from 'react'
import type { Item } from '../../../types/inventory'
import Modal from '../../../components/shared/Modal'
import ItemPicker from '../../../components/shared/ItemPicker'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatQuantity } from '../../../utils/format'
import './ReceiveStockModal.css'

interface ReceiveStockModalProps {
  isOpen: boolean
  onClose: () => void
  onReceived: () => void
}

interface FormErrors {
  item?: string
  quantity?: string
}

// استلام بضاعة لصنف موجود مسبقًا - نفس الفورم بالضبط سواء الاستلام من مورد أو من فرد،
// ما في أي حقل مصدر أصلًا. الحقل الوحيد المميز هو الكمية المضافة (تُجمع على الكمية الحالية عبر inventory:receiveStock)
export default function ReceiveStockModal({
  isOpen,
  onClose,
  onReceived
}: ReceiveStockModalProps): JSX.Element {
  const [selectedItem, setSelectedItem] = useState<Item | null>(null)
  const [quantity, setQuantity] = useState('')
  const [errors, setErrors] = useState<FormErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setSelectedItem(null)
    setQuantity('')
    setErrors({})
    setSubmitError(null)
  }, [isOpen])

  function validate(): FormErrors {
    const next: FormErrors = {}
    if (!selectedItem) next.item = 'اختر صنفًا أولًا'

    const addedQuantity = Number(quantity)
    if (quantity.trim() === '' || !Number.isInteger(addedQuantity) || addedQuantity <= 0) {
      next.quantity = 'الكمية المضافة لازم تكون رقم صحيح أكبر من صفر'
    }

    return next
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()

    const nextErrors = validate()
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0 || !selectedItem) return

    setSaving(true)
    setSubmitError(null)

    try {
      unwrapOrThrow(await window.api.inventory.receiveStock(selectedItem.id, Number(quantity)))
      onReceived()
      onClose()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'حدث خطأ أثناء استلام البضاعة')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="استلام بضاعة">
      <form className="receive-stock-modal" onSubmit={handleSubmit} noValidate>
        <div className="receive-stock-modal__field">
          <span className="receive-stock-modal__label-static">الصنف</span>
          <ItemPicker
            onSelect={(item) => {
              setSelectedItem(item)
              setErrors((prev) => ({ ...prev, item: undefined }))
            }}
          />
          {errors.item && <span className="receive-stock-modal__error">{errors.item}</span>}
          {selectedItem && (
            <span className="receive-stock-modal__hint">
              الكمية الحالية: {formatQuantity(selectedItem.quantity)}
            </span>
          )}
        </div>

        <div className="receive-stock-modal__field">
          <label htmlFor="received-quantity">الكمية المضافة</label>
          <input
            id="received-quantity"
            type="number"
            min="1"
            step="1"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          {errors.quantity && <span className="receive-stock-modal__error">{errors.quantity}</span>}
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
