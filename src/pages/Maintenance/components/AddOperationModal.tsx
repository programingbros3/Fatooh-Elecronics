import { useEffect, useState } from 'react'
import type { Item, ItemStatus } from '../../../types/inventory'
import type { CreateMaintenanceOperationData, MaintenanceRequestDetails } from '../../../types/maintenance'
import type { PriceType } from '../../../types/shared'
import Modal from '../../../components/shared/Modal'
import Badge, { type BadgeVariant } from '../../../components/shared/Badge'
import ItemPicker from '../../../components/shared/ItemPicker'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { getItemStatus } from '../../../utils/inventory'
import { formatCurrency, formatQuantity } from '../../../utils/format'
import { PRICE_TYPE_LABEL } from '../status'
import './AddOperationModal.css'

const STATUS_LABEL: Record<ItemStatus, string> = {
  available: 'متوفر',
  low: 'قارب على الانتهاء',
  out: 'منتهي'
}

const STATUS_VARIANT: Record<ItemStatus, BadgeVariant> = {
  available: 'success',
  low: 'warning',
  out: 'danger'
}

interface AddOperationModalProps {
  isOpen: boolean
  requestId: number | null
  // نوع سعر الطلب: بيحدد من أي سعر بصف الصنف تُشتق تكلفة قطعة الغيار
  priceType: PriceType
  onClose: () => void
  onAdded: (details: MaintenanceRequestDetails) => void
}

function unitPriceOf(item: Item, priceType: PriceType): number {
  return priceType === 'wholesale' ? item.wholesale_price : item.retail_price
}

// إضافة إجراء/عملية على طلب صيانة، مع ربط اختياري بقطعة غيار من المخزون.
// ربط قطعة بيخصم كميتها من items عبر adjustItemQuantity بالباك اند - مش من هون.
export default function AddOperationModal({
  isOpen,
  requestId,
  priceType,
  onClose,
  onAdded
}: AddOperationModalProps): React.JSX.Element {
  const [description, setDescription] = useState('')
  const [cost, setCost] = useState('')
  const [notes, setNotes] = useState('')
  const [item, setItem] = useState<Item | null>(null)
  const [quantity, setQuantity] = useState('1')
  // بيمنع الكتابة فوق تكلفة كتبها المستخدم يدويًا لما تتغير الكمية أو القطعة
  const [costEdited, setCostEdited] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setDescription('')
    setCost('')
    setNotes('')
    setItem(null)
    setQuantity('1')
    setCostEdited(false)
    setSubmitError(null)
  }, [isOpen])

  const quantityValue = quantity.trim() === '' ? 0 : Number(quantity)

  // التكلفة المشتقّة من سعر القطعة حسب نوع سعر الطلب - نفس اللي بيحسبه الباك اند
  const derivedCost =
    item && Number.isInteger(quantityValue) && quantityValue > 0
      ? unitPriceOf(item, priceType) * quantityValue
      : null

  function selectItem(selected: Item): void {
    setItem(selected)
    if (!costEdited) {
      const qty = Number.isInteger(quantityValue) && quantityValue > 0 ? quantityValue : 1
      setCost(String(unitPriceOf(selected, priceType) * qty))
    }
  }

  function changeQuantity(value: string): void {
    setQuantity(value)
    const qty = value.trim() === '' ? 0 : Number(value)
    if (item && !costEdited && Number.isInteger(qty) && qty > 0) {
      setCost(String(unitPriceOf(item, priceType) * qty))
    }
  }

  function clearItem(): void {
    setItem(null)
    if (!costEdited) setCost('')
  }

  function validate(): string | null {
    if (!description.trim()) return 'وصف العملية إلزامي'

    if (item) {
      if (!Number.isInteger(quantityValue) || quantityValue <= 0) {
        return 'كمية قطعة الغيار لازم تكون رقم صحيح أكبر من صفر'
      }
      if (quantityValue > item.quantity) {
        return `الكمية المتوفرة من "${item.name}" هي ${formatQuantity(item.quantity)} فقط`
      }
    } else if (cost.trim() === '') {
      return 'تكلفة العملية إلزامية لما ما يكون فيها قطعة غيار'
    }

    if (cost.trim() !== '') {
      const value = Number(cost)
      if (!Number.isFinite(value) || value < 0) return 'تكلفة العملية لازم تكون رقم صفر أو أكثر'
    }

    return null
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (requestId === null) return

    const error = validate()
    setSubmitError(error)
    if (error) return

    const data: CreateMaintenanceOperationData = {
      description: description.trim(),
      notes: notes.trim() || null,
      linked_item_id: item ? item.id : null,
      linked_item_quantity: item ? quantityValue : null
    }

    // تكلفة فاضية مع قطعة غيار = خلّي الباك اند يشتقها من صف الصنف
    if (cost.trim() !== '') data.price = Number(cost)

    setSaving(true)
    try {
      const details = unwrapOrThrow(await window.api.maintenance.addOperation(requestId, data))
      onAdded(details)
      onClose()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'تعذّر إضافة العملية')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="إضافة عملية صيانة">
      <form className="add-operation" onSubmit={handleSubmit} noValidate>
        <div className="add-operation__field">
          <label htmlFor="operation-description">وصف العملية</label>
          <input
            id="operation-description"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="مثال: تغيير شاشة"
          />
        </div>

        <div className="add-operation__field">
          <span className="add-operation__label">قطعة غيار (اختياري)</span>
          <ItemPicker onSelect={selectItem} placeholder="ابحث عن قطعة بالاسم..." />

          {item && (
            <div className="add-operation__item">
              <div className="add-operation__item-head">
                <span className="add-operation__item-name">{item.name}</span>
                <Badge
                  label={STATUS_LABEL[getItemStatus(item)]}
                  variant={STATUS_VARIANT[getItemStatus(item)]}
                />
                <button type="button" className="add-operation__item-clear" onClick={clearItem}>
                  إزالة
                </button>
              </div>

              <div className="add-operation__item-meta">
                المتوفر: {formatQuantity(item.quantity)} · سعر {PRICE_TYPE_LABEL[priceType]}:{' '}
                {formatCurrency(unitPriceOf(item, priceType))}
              </div>

              <div className="add-operation__item-qty">
                <label htmlFor="operation-quantity">الكمية المستخدمة</label>
                <input
                  id="operation-quantity"
                  type="number"
                  min="1"
                  step="1"
                  max={item.quantity}
                  value={quantity}
                  onChange={(e) => changeQuantity(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        <div className="add-operation__field">
          <label htmlFor="operation-cost">التكلفة</label>
          <input
            id="operation-cost"
            type="number"
            min="0"
            step="0.01"
            value={cost}
            onChange={(e) => {
              setCost(e.target.value)
              setCostEdited(true)
            }}
            placeholder={item ? 'تُحسب تلقائيًا من سعر القطعة' : '0'}
          />
          {derivedCost !== null && (
            <span className="add-operation__hint">
              التكلفة المشتقّة من سعر القطعة: {formatCurrency(derivedCost)}
            </span>
          )}
        </div>

        <div className="add-operation__field">
          <label htmlFor="operation-notes">ملاحظات</label>
          <textarea
            id="operation-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="اختياري"
          />
        </div>

        {submitError && <div className="add-operation__submit-error">{submitError}</div>}

        <div className="add-operation__actions">
          <button type="button" className="add-operation__cancel" onClick={onClose} disabled={saving}>
            إلغاء
          </button>
          <button type="submit" className="add-operation__submit" disabled={saving}>
            {saving ? 'جارٍ الحفظ...' : 'إضافة'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
