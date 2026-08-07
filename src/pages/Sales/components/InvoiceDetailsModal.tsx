import { useEffect, useState } from 'react'
import type { InvoiceDetails, CreateReturnItemData } from '../../../types/sales'
import { toWarranty } from '../../../types/sales'
import type { PriceType, PaymentMethod } from '../../../types/shared'
import Modal from '../../../components/shared/Modal'
import Badge from '../../../components/shared/Badge'
import ConfirmDialog from '../../../components/shared/ConfirmDialog'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate, formatDateTime, formatQuantity } from '../../../utils/format'
import { getWarrantyStatus, getWarrantyRemaining } from '../../../utils/warranty'
import { printHtml } from '../../../utils/print'
import './InvoiceDetailsModal.css'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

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
}: InvoiceDetailsModalProps): React.JSX.Element {
  const { showError } = useToast()
  const [details, setDetails] = useState<InvoiceDetails | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  // كميات الإرجاع المدخلة، مفتاحها item_id (صنف واحد = بند واحد بالفاتورة)
  const [returnQuantities, setReturnQuantities] = useState<Record<number, string>>({})
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [printing, setPrinting] = useState(false)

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
        await window.api.sales.createReturn(invoiceId, returnItems)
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

  async function handlePrint(): Promise<void> {
    if (!details) return
    setPrinting(true)
    try {
      const { invoice, items, returns } = details
      const rowsHtml = items
        .map(
          (line) => `
        <tr>
          <td>${escapeHtml(line.item_name)}</td>
          <td>${formatQuantity(line.quantity)}</td>
          <td>${formatCurrency(line.unit_price)}</td>
          <td>${PRICE_TYPE_LABEL[line.price_type]}</td>
          <td>${formatCurrency(line.line_total)}</td>
          <td>${line.returned_quantity > 0 ? formatQuantity(line.returned_quantity) : '—'}</td>
        </tr>`
        )
        .join('')

      const returnsHtml =
        returns.length === 0
          ? ''
          : `
          <h2 class="receipt-section-title">المرتجعات</h2>
          <table class="receipt-table receipt-table--muted">
            <thead><tr><th>الصنف</th><th>الكمية</th><th>المبلغ</th><th>التاريخ</th></tr></thead>
            <tbody>
              ${returns
                .map(
                  (r) => `
                <tr>
                  <td>${escapeHtml(r.item_name)}</td>
                  <td>${formatQuantity(r.quantity)}</td>
                  <td>${formatCurrency(r.amount)}</td>
                  <td>${formatDateTime(r.created_at)}</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>`

      const html = `
        <html dir="rtl" lang="ar">
        <head>
          <meta charset="utf-8" />
          <title>فاتورة-${escapeHtml(invoice.invoice_number)}</title>
          <style>
            * { box-sizing: border-box; }
            body {
              font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
              color: #1e293b;
              padding: 32px;
              max-width: 720px;
              margin: 0 auto;
            }
            .receipt-header {
              text-align: center;
              border-bottom: 3px solid #1e293b;
              padding-bottom: 16px;
              margin-bottom: 20px;
            }
            .receipt-header h1 { margin: 0 0 6px; font-size: 22px; letter-spacing: 0.5px; }
            .receipt-header .receipt-number { font-size: 14px; color: #64748b; }
            .receipt-meta {
              display: flex;
              flex-wrap: wrap;
              gap: 8px 28px;
              justify-content: center;
              margin-bottom: 24px;
              font-size: 13px;
              color: #475569;
            }
            .receipt-meta strong { color: #1e293b; }
            .receipt-section-title { font-size: 15px; margin: 24px 0 10px; color: #1e293b; }
            table.receipt-table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 8px;
              font-size: 13px;
            }
            table.receipt-table thead th {
              background: #1e293b;
              color: #fff;
              padding: 10px 8px;
              text-align: right;
              font-weight: 600;
            }
            table.receipt-table tbody td {
              padding: 9px 8px;
              border-bottom: 1px solid #e2e8f0;
            }
            table.receipt-table tbody tr:nth-child(even) { background: #f8fafc; }
            table.receipt-table--muted thead th { background: #64748b; }
            .receipt-totals { margin-inline-start: auto; width: 280px; margin-top: 14px; }
            .receipt-totals .row {
              display: flex;
              justify-content: space-between;
              padding: 6px 0;
              font-size: 13px;
              color: #475569;
            }
            .receipt-totals .row--grand {
              border-top: 2px solid #1e293b;
              margin-top: 6px;
              padding-top: 10px;
              font-size: 17px;
              font-weight: 700;
              color: #1e293b;
            }
            .receipt-footer {
              text-align: center;
              margin-top: 32px;
              padding-top: 16px;
              border-top: 1px dashed #cbd5e1;
              color: #94a3b8;
              font-size: 12px;
            }
          </style>
        </head>
        <body>
          <div class="receipt-header">
            <h1>فاتورة مبيعات</h1>
            <div class="receipt-number">رقم الفاتورة: ${escapeHtml(invoice.invoice_number)}</div>
          </div>
          <div class="receipt-meta">
            <span><strong>التاريخ:</strong> ${formatDateTime(invoice.created_at)}</span>
            <span><strong>نوع السعر:</strong> ${PRICE_TYPE_LABEL[invoice.default_price_type]}</span>
            <span><strong>طريقة الدفع:</strong> ${PAYMENT_METHOD_LABEL[invoice.payment_method]}</span>
          </div>
          <table class="receipt-table">
            <thead>
              <tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>نوع السعر</th><th>الإجمالي</th><th>مرتجع</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <div class="receipt-totals">
            <div class="row"><span>الخصم</span><span>${formatCurrency(invoice.discount_amount)}</span></div>
            <div class="row row--grand"><span>الإجمالي</span><span>${formatCurrency(invoice.total_amount)}</span></div>
          </div>
          ${returnsHtml}
          <div class="receipt-footer">شكراً لتعاملكم معنا</div>
        </body>
        </html>
      `

      await printHtml(html)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر فتح الطباعة')
    } finally {
      setPrinting(false)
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
                className="invoice-details__print-btn"
                onClick={handlePrint}
                disabled={printing}
              >
                {printing ? 'جارٍ الطباعة...' : 'طباعة'}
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
