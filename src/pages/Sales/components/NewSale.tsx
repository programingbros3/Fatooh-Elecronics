import { useState } from 'react'
import type { Item, ItemStatus } from '../../../types/inventory'
import type { CreateInvoiceData } from '../../../types/sales'
import type { PriceType, PaymentMethod, WarrantyUnit } from '../../../types/shared'
import Badge, { type BadgeVariant } from '../../../components/shared/Badge'
import ItemPicker from '../../../components/shared/ItemPicker'
import { useBarcodeAutoScan } from '../../../hooks/useBarcodeAutoScan'
import { useAuth } from '../../../context/AuthContext'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { getItemStatus } from '../../../utils/inventory'
import { formatCurrency, formatQuantity } from '../../../utils/format'
import './NewSale.css'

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

const PRICE_TYPE_LABEL: Record<PriceType, string> = {
  wholesale: 'جملة',
  retail: 'مفرد'
}

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'كاش',
  visa: 'فيزا'
}

const WARRANTY_UNIT_LABEL: Record<WarrantyUnit, string> = {
  day: 'يوم',
  week: 'أسبوع',
  month: 'شهر',
  year: 'سنة'
}

// سطر بسلة البيع - صنف واحد بكمية ونوع سعر خاصين فيه، وضمان اختياري خاص فيه هو كمان
// (نوع السعر بيورث من نوع الزبون وقت الإضافة، وبينعدل يدويًا كاستثناء لهالسطر لحاله.
// الضمان دايمًا بمستوى السطر - مافي "ضمان الفاتورة ككل"، لأن الجدول مربوط بـ invoice_item_id)
interface CartLine {
  item: Item
  quantity: number
  priceType: PriceType
  hasWarranty: boolean
  warrantyDurationValue: string
  warrantyDurationUnit: WarrantyUnit
}

function unitPriceOf(item: Item, priceType: PriceType): number {
  return priceType === 'wholesale' ? item.wholesale_price : item.retail_price
}

interface NewSaleProps {
  onInvoiceCreated?: () => void
}

export default function NewSale({ onInvoiceCreated }: NewSaleProps = {}): JSX.Element {
  const { user } = useAuth()
  const { showSuccess, showError } = useToast()
  const [lines, setLines] = useState<CartLine[]>([])
  const [defaultPriceType, setDefaultPriceType] = useState<PriceType>('retail')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [discount, setDiscount] = useState('')
  const [barcode, setBarcode] = useState('')
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const subtotal = lines.reduce(
    (sum, line) => sum + line.quantity * unitPriceOf(line.item, line.priceType),
    0
  )
  const discountValue = discount.trim() === '' ? 0 : Number(discount)
  const isDiscountValid = Number.isFinite(discountValue) && discountValue >= 0
  const total = subtotal - (isDiscountValid ? discountValue : 0)

  function resetForm(): void {
    setLines([])
    setDiscount('')
    setBarcode('')
    setSubmitError(null)
  }

  // صنف واحد = سطر واحد بالفاتورة: إعادة إضافة نفس الصنف بتزيد كميته بدل ما تفتح سطر جديد
  // (الباك اند كمان بيرفض تكرار نفس الصنف بأكثر من سطر حتى يضل ربط المرتجعات بالبند واضح)
  function addItem(item: Item): void {
    if (item.quantity === 0) {
      showError(`"${item.name}" منتهي من المخزون`)
      return
    }

    const existing = lines.find((line) => line.item.id === item.id)
    if (!existing) {
      setLines((prev) => [
        ...prev,
        {
          item,
          quantity: 1,
          priceType: defaultPriceType,
          hasWarranty: false,
          warrantyDurationValue: '1',
          warrantyDurationUnit: 'month'
        }
      ])
      return
    }

    if (existing.quantity >= item.quantity) {
      showError(`الكمية المتوفرة من "${item.name}" هي ${formatQuantity(item.quantity)} فقط`)
      return
    }

    setLines((prev) =>
      prev.map((line) =>
        line.item.id === item.id ? { ...line, quantity: line.quantity + 1 } : line
      )
    )
  }

  // مسح باركود: بيتلاقى الصنف وينضاف تلقائيًا لما الكتابة تهدأ - بدون الحاجة لـ Enter،
  // لأنه مش كل قارئ باركود مهيّأ يبعتها. notifyIfMissing بس لما المستخدم يضغط Enter
  // بنفسه (تأكيد صريح إنه خلص الإدخال) حتى ما تظهر رسالة خطأ وهو لسا عم يكتب يدويًا
  async function lookupAndAddByBarcode(code: string, notifyIfMissing: boolean): Promise<void> {
    try {
      const item = unwrapOrThrow(await window.api.inventory.getItemByBarcode(code))
      if (!item) {
        if (notifyIfMissing) showError('ما في صنف بهذا الباركود')
        return
      }
      addItem(item)
      setBarcode('')
    } catch (err) {
      if (notifyIfMissing) showError(err instanceof Error ? err.message : 'تعذّر البحث بالباركود')
    }
  }

  useBarcodeAutoScan(barcode, (code) => void lookupAndAddByBarcode(code, false))

  async function handleBarcodeKeyDown(e: React.KeyboardEvent<HTMLInputElement>): Promise<void> {
    if (e.key !== 'Enter') return
    e.preventDefault()

    const code = barcode.trim()
    if (!code) return
    await lookupAndAddByBarcode(code, true)
  }

  function updateLineQuantity(itemId: number, value: string): void {
    const quantity = value.trim() === '' ? 0 : Number(value)
    setLines((prev) =>
      prev.map((line) => (line.item.id === itemId ? { ...line, quantity } : line))
    )
  }

  function updateLinePriceType(itemId: number, priceType: PriceType): void {
    setLines((prev) =>
      prev.map((line) => (line.item.id === itemId ? { ...line, priceType } : line))
    )
  }

  function toggleLineWarranty(itemId: number, hasWarranty: boolean): void {
    setLines((prev) =>
      prev.map((line) => (line.item.id === itemId ? { ...line, hasWarranty } : line))
    )
  }

  function updateLineWarrantyDuration(itemId: number, value: string): void {
    setLines((prev) =>
      prev.map((line) =>
        line.item.id === itemId ? { ...line, warrantyDurationValue: value } : line
      )
    )
  }

  function updateLineWarrantyUnit(itemId: number, unit: WarrantyUnit): void {
    setLines((prev) =>
      prev.map((line) =>
        line.item.id === itemId ? { ...line, warrantyDurationUnit: unit } : line
      )
    )
  }

  function removeLine(itemId: number): void {
    setLines((prev) => prev.filter((line) => line.item.id !== itemId))
  }

  // تغيير نوع الزبون بيسري على كل السطور الموجودة كمان - وبعدها بيقدر المستخدم
  // يرجع يعدّل سطر معيّن لحاله كاستثناء
  function changeDefaultPriceType(priceType: PriceType): void {
    setDefaultPriceType(priceType)
    setLines((prev) => prev.map((line) => ({ ...line, priceType })))
  }

  function validate(): string | null {
    if (lines.length === 0) return 'أضف صنف واحد عالأقل للفاتورة'

    for (const line of lines) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        return `كمية "${line.item.name}" لازم تكون رقم صحيح أكبر من صفر`
      }
      if (line.quantity > line.item.quantity) {
        return `الكمية المتوفرة من "${line.item.name}" هي ${formatQuantity(line.item.quantity)} فقط`
      }

      // نفس تحقق الضمان الموجود بـ DeliverRequestModal.tsx بوحدة الصيانة بالضبط
      if (line.hasWarranty) {
        const duration = Number(line.warrantyDurationValue)
        if (!Number.isInteger(duration) || duration <= 0) {
          return `مدة ضمان "${line.item.name}" لازم تكون رقم صحيح أكبر من صفر`
        }
      }
    }

    if (!isDiscountValid) return 'قيمة الخصم لازم تكون رقم صفر أو أكثر'
    if (discountValue > subtotal) return 'الخصم أكبر من إجمالي الفاتورة'

    return null
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()

    const error = validate()
    setSubmitError(error)
    if (error) return

    const data: CreateInvoiceData = {
      items: lines.map((line) => ({
        item_id: line.item.id,
        quantity: line.quantity,
        price_type: line.priceType,
        warranty: line.hasWarranty
          ? {
              durationValue: Number(line.warrantyDurationValue),
              durationUnit: line.warrantyDurationUnit
            }
          : undefined
      })),
      payment_method: paymentMethod,
      default_price_type: defaultPriceType,
      discount_amount: discountValue,
      created_by: user?.id
    }

    setSaving(true)
    try {
      const details = unwrapOrThrow(await window.api.sales.createInvoice(data))
      showSuccess(`تم إتمام البيع - فاتورة رقم ${details.invoice.invoice_number}`)
      resetForm()
      onInvoiceCreated?.()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'تعذّر إتمام عملية البيع')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="new-sale" onSubmit={handleSubmit} noValidate>
      <div className="new-sale__pickers">
        <div className="new-sale__picker-field">
          <span className="new-sale__label">إضافة صنف بالبحث</span>
          <ItemPicker onSelect={addItem} placeholder="ابحث عن صنف بالاسم..." />
        </div>

        <div className="new-sale__picker-field">
          <label className="new-sale__label" htmlFor="sale-barcode">
            مسح باركود
          </label>
          <input
            id="sale-barcode"
            className="new-sale__barcode"
            type="text"
            value={barcode}
            onChange={(e) => setBarcode(e.target.value)}
            onKeyDown={handleBarcodeKeyDown}
            placeholder="امسح الباركود"
          />
        </div>

        <div className="new-sale__picker-field">
          <span className="new-sale__label">نوع الزبون</span>
          <div className="new-sale__toggle">
            {(Object.keys(PRICE_TYPE_LABEL) as PriceType[]).map((priceType) => (
              <button
                key={priceType}
                type="button"
                className={`new-sale__toggle-btn${
                  defaultPriceType === priceType ? ' new-sale__toggle-btn--active' : ''
                }`}
                onClick={() => changeDefaultPriceType(priceType)}
              >
                {PRICE_TYPE_LABEL[priceType]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {lines.length === 0 ? (
        <div className="new-sale__empty">ما في أصناف بالفاتورة بعد</div>
      ) : (
        <table className="new-sale__table">
          <thead>
            <tr>
              <th>الصنف</th>
              <th>الحالة</th>
              <th>المتوفر</th>
              <th>نوع السعر</th>
              <th>سعر الوحدة</th>
              <th>الكمية</th>
              <th>الإجمالي</th>
              <th>الضمان</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const status = getItemStatus(line.item)
              const unitPrice = unitPriceOf(line.item, line.priceType)
              const exceedsStock = line.quantity > line.item.quantity

              return (
                <tr key={line.item.id}>
                  <td>{line.item.name}</td>
                  <td>
                    <Badge label={STATUS_LABEL[status]} variant={STATUS_VARIANT[status]} />
                  </td>
                  <td>{formatQuantity(line.item.quantity)}</td>
                  <td>
                    <div className="new-sale__toggle new-sale__toggle--sm">
                      {(Object.keys(PRICE_TYPE_LABEL) as PriceType[]).map((priceType) => (
                        <button
                          key={priceType}
                          type="button"
                          className={`new-sale__toggle-btn${
                            line.priceType === priceType ? ' new-sale__toggle-btn--active' : ''
                          }`}
                          onClick={() => updateLinePriceType(line.item.id, priceType)}
                        >
                          {PRICE_TYPE_LABEL[priceType]}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td>{formatCurrency(unitPrice)}</td>
                  <td>
                    <input
                      className={`new-sale__qty${exceedsStock ? ' new-sale__qty--invalid' : ''}`}
                      type="number"
                      min="1"
                      step="1"
                      max={line.item.quantity}
                      value={line.quantity === 0 ? '' : line.quantity}
                      onChange={(e) => updateLineQuantity(line.item.id, e.target.value)}
                    />
                  </td>
                  <td>{formatCurrency(line.quantity * unitPrice)}</td>
                  <td>
                    <label className="new-sale__warranty-checkbox">
                      <input
                        type="checkbox"
                        checked={line.hasWarranty}
                        onChange={(e) => toggleLineWarranty(line.item.id, e.target.checked)}
                      />
                      <span>ضمان</span>
                    </label>

                    {line.hasWarranty && (
                      <div className="new-sale__warranty">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          className="new-sale__warranty-duration"
                          value={line.warrantyDurationValue}
                          onChange={(e) =>
                            updateLineWarrantyDuration(line.item.id, e.target.value)
                          }
                          aria-label="مدة الضمان"
                        />
                        <select
                          className="new-sale__warranty-unit"
                          value={line.warrantyDurationUnit}
                          onChange={(e) =>
                            updateLineWarrantyUnit(line.item.id, e.target.value as WarrantyUnit)
                          }
                          aria-label="وحدة مدة الضمان"
                        >
                          {(Object.keys(WARRANTY_UNIT_LABEL) as WarrantyUnit[]).map((unit) => (
                            <option key={unit} value={unit}>
                              {WARRANTY_UNIT_LABEL[unit]}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="new-sale__remove"
                      onClick={() => removeLine(line.item.id)}
                    >
                      حذف
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <div className="new-sale__footer">
        <div className="new-sale__payment">
          <span className="new-sale__label">طريقة الدفع</span>
          <div className="new-sale__toggle">
            {(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).map((method) => (
              <button
                key={method}
                type="button"
                className={`new-sale__toggle-btn${
                  paymentMethod === method ? ' new-sale__toggle-btn--active' : ''
                }`}
                onClick={() => setPaymentMethod(method)}
              >
                {PAYMENT_METHOD_LABEL[method]}
              </button>
            ))}
          </div>
        </div>

        <div className="new-sale__totals">
          <div className="new-sale__total-row">
            <span>المجموع</span>
            <span>{formatCurrency(subtotal)}</span>
          </div>
          <div className="new-sale__total-row">
            <label htmlFor="sale-discount">الخصم</label>
            <input
              id="sale-discount"
              className="new-sale__discount"
              type="number"
              min="0"
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              placeholder="0"
            />
          </div>
          <div className="new-sale__total-row new-sale__total-row--final">
            <span>الإجمالي</span>
            <span>{formatCurrency(total > 0 ? total : 0)}</span>
          </div>
        </div>
      </div>

      {submitError && <div className="new-sale__submit-error">{submitError}</div>}

      <div className="new-sale__actions">
        <button
          type="button"
          className="new-sale__cancel"
          onClick={resetForm}
          disabled={saving || lines.length === 0}
        >
          إلغاء الفاتورة
        </button>
        <button type="submit" className="new-sale__submit" disabled={saving || lines.length === 0}>
          {saving ? 'جارٍ الحفظ...' : 'إتمام البيع'}
        </button>
      </div>
    </form>
  )
}
