import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Item, ItemStatus } from '../../../types/inventory'
import type { CreateInvoiceData } from '../../../types/sales'
import type { PriceType, PaymentMethod, WarrantyUnit } from '../../../types/shared'
import Badge, { type BadgeVariant } from '../../../components/shared/Badge'
import ItemPicker from '../../../components/shared/ItemPicker'
import { useBarcodeAutoScan } from '../../../hooks/useBarcodeAutoScan'
import { usePersistedState } from '../../../hooks/usePersistedState'
import { useAuth } from '../../../context/AuthContext'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { getItemStatus } from '../../../utils/inventory'
import { formatCurrency, formatQuantity } from '../../../utils/format'
import {
  CART_DRAFT_VERSION,
  cartUnitPrice,
  isCartDraft,
  isPaymentMethod,
  isPriceType,
  inspectCartReferences,
  migrateCartDraft,
  type CartLineDraft
} from '../cartPersistence'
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

interface NewSaleProps {
  onInvoiceCreated?: () => void
}

interface CartValidationSnapshot {
  lines: CartLineDraft[]
  itemsById: Map<number, Item>
}

function priceChanged(snapshot: number, current: number): boolean {
  return Math.round(snapshot * 100) !== Math.round(current * 100)
}

export default function NewSale({ onInvoiceCreated }: NewSaleProps = {}): React.JSX.Element {
  const { user } = useAuth()
  const { showSuccess, showError } = useToast()
  const draftPersistence = useMemo(
    () => ({
      namespace: `user:${user?.id ?? 'anonymous'}`,
      expiresInMs: 24 * 60 * 60 * 1000,
      clearOnLogout: true
    }),
    [user?.id]
  )
  // بسلة الفاتورة محفوظة بـ localStorage (لا useState عادي) عشان ما تنمسح لو المستخدم
  // بدّل شاشة/تبويب قبل ما يخلّص البيع - resetForm() هو يلي بيمسحها فعليًا بعد نجاح
  // العملية أو بضغطة "إلغاء"
  const [lines, setLines] = usePersistedState<CartLineDraft[]>('sales:newSale:lines', [], {
    ...draftPersistence,
    version: CART_DRAFT_VERSION,
    validate: isCartDraft,
    migrate: migrateCartDraft
  })
  const [defaultPriceType, setDefaultPriceType] = usePersistedState<PriceType>(
    'sales:newSale:defaultPriceType',
    'retail',
    { ...draftPersistence, version: 1, validate: isPriceType }
  )
  const [paymentMethod, setPaymentMethod] = usePersistedState<PaymentMethod>(
    'sales:newSale:paymentMethod',
    'cash',
    { ...draftPersistence, version: 1, validate: isPaymentMethod }
  )
  const [discount, setDiscount] = usePersistedState('sales:newSale:discount', '', {
    ...draftPersistence,
    version: 1,
    validate: (value): value is string => typeof value === 'string' && value.length <= 32
  })
  const [itemsById, setItemsById] = useState<Map<number, Item>>(() => new Map())
  const [revalidating, setRevalidating] = useState(false)
  const [revalidationError, setRevalidationError] = useState<string | null>(null)
  const [cartNotice, setCartNotice] = useState<string | null>(null)
  const [barcode, setBarcode] = useState('')
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const linesRef = useRef(lines)
  const validationRequestRef = useRef(0)
  linesRef.current = lines

  const liveLines = lines.flatMap((line) => {
    const item = itemsById.get(line.itemId)
    return item ? [{ ...line, item }] : []
  })

  const subtotal = liveLines.reduce(
    (sum, line) => sum + line.quantity * cartUnitPrice(line.item, line.priceType),
    0
  )
  const discountValue = discount.trim() === '' ? 0 : Number(discount)
  const isDiscountValid = Number.isFinite(discountValue) && discountValue >= 0
  const total = subtotal - (isDiscountValid ? discountValue : 0)

  const revalidateCart = useCallback(
    async (drafts: CartLineDraft[] = linesRef.current): Promise<CartValidationSnapshot | null> => {
      const requestId = ++validationRequestRef.current
      setRevalidating(true)
      setRevalidationError(null)

      if (drafts.length === 0) {
        setItemsById(new Map())
        setCartNotice(null)
        setRevalidating(false)
        return { lines: [], itemsById: new Map() }
      }

      try {
        const currentItems = unwrapOrThrow(
          await window.api.inventory.getItemsByIds(drafts.map((line) => line.itemId))
        )
        if (requestId !== validationRequestRef.current) return null

        const nextItemsById = new Map(currentItems.map((item) => [item.id, item]))
        const inspection = inspectCartReferences(drafts, currentItems)
        const availableDrafts = inspection.availableLines
        const removedCount = inspection.missingItemIds.length
        if (removedCount > 0) {
          linesRef.current = availableDrafts
          setLines(availableDrafts)
          setCartNotice(
            removedCount === 1
              ? 'تم حذف صنف لم يعد موجودًا من مسودة الفاتورة.'
              : `تم حذف ${removedCount} أصناف لم تعد موجودة من مسودة الفاتورة.`
          )
        } else {
          setCartNotice(null)
        }
        setItemsById(nextItemsById)
        return { lines: availableDrafts, itemsById: nextItemsById }
      } catch (err) {
        if (requestId !== validationRequestRef.current) return null
        const message = err instanceof Error ? err.message : 'تعذّر التحقق من أصناف السلة الحالية'
        setRevalidationError(message)
        return null
      } finally {
        if (requestId === validationRequestRef.current) setRevalidating(false)
      }
    },
    [setLines]
  )

  useEffect(() => {
    void revalidateCart(linesRef.current)
  }, [revalidateCart, user?.id])

  useEffect(() => {
    const handleFocus = (): void => {
      void revalidateCart(linesRef.current)
    }
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [revalidateCart])

  function resetForm(): void {
    setLines([])
    linesRef.current = []
    setItemsById(new Map())
    setDiscount('')
    setBarcode('')
    setSubmitError(null)
    setRevalidationError(null)
    setCartNotice(null)
  }

  // صنف واحد = سطر واحد بالفاتورة: إعادة إضافة نفس الصنف بتزيد كميته بدل ما تفتح سطر جديد
  // (الباك اند كمان بيرفض تكرار نفس الصنف بأكثر من سطر حتى يضل ربط المرتجعات بالبند واضح)
  function addItem(item: Item): void {
    if (item.quantity === 0) {
      showError(`"${item.name}" منتهي من المخزون`)
      return
    }

    setItemsById((current) => new Map(current).set(item.id, item))
    const existing = lines.find((line) => line.itemId === item.id)
    if (!existing) {
      setLines((prev) => [
        ...prev,
        {
          itemId: item.id,
          quantity: 1,
          priceType: defaultPriceType,
          hasWarranty: false,
          warrantyDurationValue: '1',
          warrantyDurationUnit: 'month',
          displayedPriceSnapshot: cartUnitPrice(item, defaultPriceType)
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
        line.itemId === item.id ? { ...line, quantity: line.quantity + 1 } : line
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
      prev.map((line) => (line.itemId === itemId ? { ...line, quantity } : line))
    )
  }

  function updateLinePriceType(itemId: number, priceType: PriceType): void {
    const item = itemsById.get(itemId)
    setLines((prev) =>
      prev.map((line) =>
        line.itemId === itemId
          ? {
              ...line,
              priceType,
              displayedPriceSnapshot: item
                ? cartUnitPrice(item, priceType)
                : line.displayedPriceSnapshot
            }
          : line
      )
    )
  }

  function toggleLineWarranty(itemId: number, hasWarranty: boolean): void {
    setLines((prev) =>
      prev.map((line) => (line.itemId === itemId ? { ...line, hasWarranty } : line))
    )
  }

  function updateLineWarrantyDuration(itemId: number, value: string): void {
    setLines((prev) =>
      prev.map((line) =>
        line.itemId === itemId ? { ...line, warrantyDurationValue: value } : line
      )
    )
  }

  function updateLineWarrantyUnit(itemId: number, unit: WarrantyUnit): void {
    setLines((prev) =>
      prev.map((line) =>
        line.itemId === itemId ? { ...line, warrantyDurationUnit: unit } : line
      )
    )
  }

  function removeLine(itemId: number): void {
    setLines((prev) => prev.filter((line) => line.itemId !== itemId))
    setItemsById((current) => {
      const next = new Map(current)
      next.delete(itemId)
      return next
    })
  }

  // تغيير نوع الزبون بيسري على كل السطور الموجودة كمان - وبعدها بيقدر المستخدم
  // يرجع يعدّل سطر معيّن لحاله كاستثناء
  function changeDefaultPriceType(priceType: PriceType): void {
    setDefaultPriceType(priceType)
    setLines((prev) =>
      prev.map((line) => {
        const item = itemsById.get(line.itemId)
        return {
          ...line,
          priceType,
          displayedPriceSnapshot: item
            ? cartUnitPrice(item, priceType)
            : line.displayedPriceSnapshot
        }
      })
    )
  }

  function acknowledgePrice(itemId: number): void {
    const item = itemsById.get(itemId)
    if (!item) return
    setLines((prev) =>
      prev.map((line) =>
        line.itemId === itemId
          ? { ...line, displayedPriceSnapshot: cartUnitPrice(item, line.priceType) }
          : line
      )
    )
  }

  function validate(snapshot: CartValidationSnapshot): string | null {
    if (snapshot.lines.length === 0) return 'أضف صنف واحد عالأقل للفاتورة'

    for (const line of snapshot.lines) {
      const item = snapshot.itemsById.get(line.itemId)
      if (!item) return 'أحد أصناف السلة لم يعد موجودًا'
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        return `كمية "${item.name}" لازم تكون رقم صحيح أكبر من صفر`
      }
      if (line.quantity > item.quantity) {
        return `الكمية المتوفرة من "${item.name}" هي ${formatQuantity(item.quantity)} فقط`
      }
      const currentPrice = cartUnitPrice(item, line.priceType)
      if (priceChanged(line.displayedPriceSnapshot, currentPrice)) {
        return `تغيّر سعر "${item.name}"؛ راجع السعر القديم والجديد واعتمد التغيير أولًا`
      }

      // نفس تحقق الضمان الموجود بـ DeliverRequestModal.tsx بوحدة الصيانة بالضبط
      if (line.hasWarranty) {
        const duration = Number(line.warrantyDurationValue)
        if (!Number.isInteger(duration) || duration <= 0) {
          return `مدة ضمان "${item.name}" لازم تكون رقم صحيح أكبر من صفر`
        }
      }
    }

    if (!isDiscountValid) return 'قيمة الخصم لازم تكون رقم صفر أو أكثر'
    if (discountValue > subtotal) return 'الخصم أكبر من إجمالي الفاتورة'

    return null
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    setSaving(true)
    setSubmitError(null)
    try {
      const currentSnapshot = await revalidateCart(linesRef.current)
      if (!currentSnapshot) {
        setSubmitError('تعذّر التحقق من السعر والمخزون الحاليين؛ أعد المحاولة')
        return
      }
      const error = validate(currentSnapshot)
      setSubmitError(error)
      if (error) return

      const data: CreateInvoiceData = {
        items: currentSnapshot.lines.map((line) => ({
          item_id: line.itemId,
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
        discount_amount: discountValue
      }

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

      {cartNotice && <div className="new-sale__notice">{cartNotice}</div>}
      {revalidationError && <div className="new-sale__submit-error">{revalidationError}</div>}

      {lines.length > 0 && revalidating && liveLines.length === 0 ? (
        <div className="new-sale__empty">جارٍ التحقق من أصناف السلة...</div>
      ) : lines.length === 0 ? (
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
            {liveLines.map((line) => {
              const status = getItemStatus(line.item)
              const unitPrice = cartUnitPrice(line.item, line.priceType)
              const exceedsStock = line.quantity > line.item.quantity
              const hasPriceChange = priceChanged(line.displayedPriceSnapshot, unitPrice)

              return (
                <tr key={line.itemId}>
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
                          onClick={() => updateLinePriceType(line.itemId, priceType)}
                        >
                          {PRICE_TYPE_LABEL[priceType]}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td>
                    {hasPriceChange ? (
                      <div className="new-sale__price-change">
                        <span className="new-sale__price-old">
                          القديم: {formatCurrency(line.displayedPriceSnapshot)}
                        </span>
                        <strong>الجديد: {formatCurrency(unitPrice)}</strong>
                        <button type="button" onClick={() => acknowledgePrice(line.itemId)}>
                          اعتماد السعر الجديد
                        </button>
                      </div>
                    ) : (
                      formatCurrency(unitPrice)
                    )}
                  </td>
                  <td>
                    <input
                      className={`new-sale__qty${exceedsStock ? ' new-sale__qty--invalid' : ''}`}
                      type="number"
                      min="1"
                      step="1"
                      max={line.item.quantity}
                      value={line.quantity === 0 ? '' : line.quantity}
                      onChange={(e) => updateLineQuantity(line.itemId, e.target.value)}
                    />
                  </td>
                  <td>{formatCurrency(line.quantity * unitPrice)}</td>
                  <td>
                    <label className="new-sale__warranty-checkbox">
                      <input
                        type="checkbox"
                        checked={line.hasWarranty}
                        onChange={(e) => toggleLineWarranty(line.itemId, e.target.checked)}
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
                            updateLineWarrantyDuration(line.itemId, e.target.value)
                          }
                          aria-label="مدة الضمان"
                        />
                        <select
                          className="new-sale__warranty-unit"
                          value={line.warrantyDurationUnit}
                          onChange={(e) =>
                            updateLineWarrantyUnit(line.itemId, e.target.value as WarrantyUnit)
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
                      onClick={() => removeLine(line.itemId)}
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
          disabled={saving || revalidating || lines.length === 0}
        >
          إلغاء الفاتورة
        </button>
        <button
          type="submit"
          className="new-sale__submit"
          disabled={saving || revalidating || lines.length === 0 || revalidationError !== null}
        >
          {saving || revalidating ? 'جارٍ التحقق والحفظ...' : 'إتمام البيع'}
        </button>
      </div>
    </form>
  )
}
