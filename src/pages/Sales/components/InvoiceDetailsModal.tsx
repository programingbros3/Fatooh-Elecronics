import { useEffect, useState } from 'react'
import type { InvoiceDetails, CreateReturnItemData } from '../../../types/sales'
import { toWarranty } from '../../../types/sales'
import type { PriceType, PaymentMethod } from '../../../types/shared'
import Modal from '../../../components/shared/Modal'
import Badge from '../../../components/shared/Badge'
import ConfirmDialog from '../../../components/shared/ConfirmDialog'
import { useAuth } from '../../../context/AuthContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate, formatDateTime, formatQuantity } from '../../../utils/format'
import { getWarrantyStatus, getWarrantyRemaining } from '../../../utils/warranty'
import './InvoiceDetailsModal.css'

const PRICE_TYPE_LABEL: Record<PriceType, string> = {
  wholesale: 'جملة',
  retail: 'مفرد'
}

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'كاش',
  visa: 'فيزا'
}

interface InvoiceDetailsModalProps {
  // null = المودال مسكّر
  invoiceId: number | null
  onClose: () => void
  onReturned: () => void
}

// تفاصيل فاتورة واحدة + تنفيذ إرجاع لبنود منها.
// الإرجاع بيمر عبر sales:createReturn اللي بيرجّع الكمية للمخزون ويدرج صف transactions
// من نوع 'return' - ما في أي حساب مجاميع كاش هون.
export default function InvoiceDetailsModal({
  invoiceId,
  onClose,
  onReturned
}: InvoiceDetailsModalProps): JSX.Element {
  const { user } = useAuth()
  const [details, setDetails] = useState<InvoiceDetails | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  // كميات الإرجاع المدخلة، مفتاحها item_id (صنف واحد = بند واحد بالفاتورة)
  const [returnQuantities, setReturnQuantities] = useState<Record<number, string>>({})
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (invoiceId === null) return

    let cancelled = false
    setLoading(true)
    setDetails(null)
    setLoadError(null)
    setReturnQuantities({})
    setSubmitError(null)

    window.api.sales
      .getInvoiceById(invoiceId)
      .then((result) => {
        if (cancelled) return
        setDetails(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        setLoadError(err instanceof Error ? err.message : 'تعذّر تحميل تفاصيل الفاتورة')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [invoiceId])

  const returnItems: CreateReturnItemData[] = (details?.items ?? [])
    .map((line) => ({
      item_id: line.item_id,
      quantity: Number(returnQuantities[line.item_id] ?? '')
    }))
    .filter((line) => Number.isInteger(line.quantity) && line.quantity > 0)

  function remainingOf(soldQuantity: number, returnedQuantity: number): number {
    return soldQuantity - returnedQuantity
  }

  function validate(): string | null {
    if (!details) return null
    if (returnItems.length === 0) return 'حدد كمية إرجاع لصنف واحد عالأقل'

    for (const line of details.items) {
      const raw = returnQuantities[line.item_id]
      if (!raw || raw.trim() === '') continue

      const quantity = Number(raw)
      if (!Number.isInteger(quantity) || quantity <= 0) {
        return `كمية إرجاع "${line.item_name}" لازم تكون رقم صحيح أكبر من صفر`
      }

      const remaining = remainingOf(line.quantity, line.returned_quantity)
      if (quantity > remaining) {
        return `الكمية المتبقية للإرجاع من "${line.item_name}" هي ${formatQuantity(remaining)} فقط`
      }
    }

    return null
  }

  function handleReturnClick(): void {
    const error = validate()
    setSubmitError(error)
    if (error) return
    setConfirmOpen(true)
  }

  async function handleConfirmReturn(): Promise<void> {
    if (invoiceId === null) return

    setConfirmOpen(false)
    setSubmitting(true)
    setSubmitError(null)

    try {
      const updated = unwrapOrThrow(
        await window.api.sales.createReturn(invoiceId, returnItems, user?.id)
      )
      setDetails(updated)
      setReturnQuantities({})
      onReturned()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'تعذّر تنفيذ الإرجاع')
    } finally {
      setSubmitting(false)
    }
  }

  const invoice = details?.invoice

  return (
    <>
      <Modal
        isOpen={invoiceId !== null}
        onClose={onClose}
        title={invoice ? `فاتورة ${invoice.invoice_number}` : 'تفاصيل الفاتورة'}
      >
        {loading ? (
          <div className="invoice-details__state">جارٍ التحميل...</div>
        ) : loadError ? (
          <div className="invoice-details__submit-error">{loadError}</div>
        ) : details && invoice ? (
          <div className="invoice-details">
            <div className="invoice-details__meta">
              <div className="invoice-details__meta-row">
                <span>التاريخ</span>
                <span>{formatDateTime(invoice.created_at)}</span>
              </div>
              <div className="invoice-details__meta-row">
                <span>نوع السعر</span>
                <span>{PRICE_TYPE_LABEL[invoice.default_price_type]}</span>
              </div>
              <div className="invoice-details__meta-row">
                <span>طريقة الدفع</span>
                <Badge
                  label={PAYMENT_METHOD_LABEL[invoice.payment_method]}
                  variant={invoice.payment_method === 'cash' ? 'success' : 'neutral'}
                />
              </div>
              <div className="invoice-details__meta-row">
                <span>الخصم</span>
                <span>{formatCurrency(invoice.discount_amount)}</span>
              </div>
              <div className="invoice-details__meta-row invoice-details__meta-row--total">
                <span>الإجمالي</span>
                <span>{formatCurrency(invoice.total_amount)}</span>
              </div>
            </div>

            <div className="invoice-details__section-title">بنود الفاتورة</div>

            <div className="invoice-details__lines">
              {details.items.map((line) => {
                const remaining = remainingOf(line.quantity, line.returned_quantity)
                return (
                  <div key={line.id} className="invoice-details__line">
                    <div className="invoice-details__line-head">
                      <span className="invoice-details__line-name">{line.item_name}</span>
                      <span className="invoice-details__line-total">
                        {formatCurrency(line.line_total)}
                      </span>
                    </div>

                    <div className="invoice-details__line-meta">
                      {formatQuantity(line.quantity)} × {formatCurrency(line.unit_price)} ·{' '}
                      {PRICE_TYPE_LABEL[line.price_type]}
                      {line.returned_quantity > 0 &&
                        ` · مرتجع: ${formatQuantity(line.returned_quantity)}`}
                    </div>

                    {/* ضمان هذا البند لحاله (invoice_item_id) - مستقل تمامًا عن ضمان الصيانة
                        اللي مربوط بـ maintenance_request_id، انظر "الفصل بين المسارين" بالسمري */}
                    {line.warranty && (
                      <div className="invoice-details__warranty">
                        <Badge
                          label={
                            getWarrantyStatus(toWarranty(line.warranty)) === 'active'
                              ? 'ضمان ساري'
                              : 'ضمان منتهي'
                          }
                          variant={
                            getWarrantyStatus(toWarranty(line.warranty)) === 'active'
                              ? 'success'
                              : 'danger'
                          }
                        />
                        <span className="invoice-details__warranty-remaining">
                          {getWarrantyRemaining(toWarranty(line.warranty))}
                        </span>
                        <span className="invoice-details__warranty-dates">
                          {formatDate(line.warranty.start_date)} —{' '}
                          {formatDate(line.warranty.end_date)}
                        </span>
                      </div>
                    )}

                    <div className="invoice-details__line-return">
                      <label htmlFor={`return-qty-${line.item_id}`}>كمية الإرجاع</label>
                      <input
                        id={`return-qty-${line.item_id}`}
                        type="number"
                        min="0"
                        step="1"
                        max={remaining}
                        disabled={remaining === 0 || submitting}
                        value={returnQuantities[line.item_id] ?? ''}
                        onChange={(e) =>
                          setReturnQuantities((prev) => ({
                            ...prev,
                            [line.item_id]: e.target.value
                          }))
                        }
                      />
                      <span className="invoice-details__line-remaining">
                        {remaining === 0
                          ? 'تم إرجاع كامل الكمية'
                          : `المتبقي: ${formatQuantity(remaining)}`}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>

            {details.returns.length > 0 && (
              <>
                <div className="invoice-details__section-title">المرتجعات</div>
                <div className="invoice-details__returns">
                  {details.returns.map((returnRecord) => (
                    <div key={returnRecord.id} className="invoice-details__return-row">
                      <span>
                        {returnRecord.item_name} × {formatQuantity(returnRecord.quantity)}
                      </span>
                      <span className="invoice-details__return-meta">
                        {formatCurrency(returnRecord.amount)} ·{' '}
                        {formatDateTime(returnRecord.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {submitError && <div className="invoice-details__submit-error">{submitError}</div>}

            <div className="invoice-details__actions">
              <button type="button" className="invoice-details__close" onClick={onClose}>
                إغلاق
              </button>
              <button
                type="button"
                className="invoice-details__return-btn"
                onClick={handleReturnClick}
                disabled={submitting}
              >
                {submitting ? 'جارٍ التنفيذ...' : 'إرجاع'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        isOpen={confirmOpen}
        message={`رح يتم إرجاع ${returnItems.length} صنف للمخزون وتسجيل عملية إرجاع على الفاتورة. متأكد؟`}
        onConfirm={handleConfirmReturn}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}
