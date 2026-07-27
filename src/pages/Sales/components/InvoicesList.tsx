import { useEffect, useState } from 'react'
import type { Invoice, InvoiceFilters } from '../../../types/sales'
import type { PriceType, PaymentMethod } from '../../../types/shared'
import Badge from '../../../components/shared/Badge'
import SearchInput from '../../../components/shared/SearchInput'
import InvoiceDetailsModal from './InvoiceDetailsModal'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDateTime } from '../../../utils/format'
import './InvoicesList.css'

const PRICE_TYPE_LABEL: Record<PriceType, string> = {
  wholesale: 'جملة',
  retail: 'مفرد'
}

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'كاش',
  visa: 'فيزا'
}

interface InvoicesListProps {
  // يُزاد من شاشة المبيعات بعد كل بيع جديد لإعادة تحميل القائمة
  reloadToken: number
}

export default function InvoicesList({ reloadToken }: InvoicesListProps): JSX.Element {
  const { showError, showSuccess } = useToast()
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<number | null>(null)
  const [localReloadToken, setLocalReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    const filters: InvoiceFilters = {}
    if (search.trim()) filters.search = search.trim()
    if (from) filters.from = from
    if (to) filters.to = to

    window.api.sales
      .getInvoices(filters)
      .then((result) => {
        if (cancelled) return
        setInvoices(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        showError(err instanceof Error ? err.message : 'تعذّر تحميل الفواتير')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [search, from, to, reloadToken, localReloadToken, showError])

  // الإرجاع بيغيّر إجماليات اليوم وكميات المخزون، فبنعيد تحميل القائمة بعده
  const handleReturned = (): void => {
    setLocalReloadToken((token) => token + 1)
    showSuccess('تم تنفيذ الإرجاع بنجاح')
  }

  return (
    <div className="invoices-list">
      <div className="invoices-list__toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="بحث برقم الفاتورة..." />

        <div className="invoices-list__date-field">
          <label htmlFor="invoices-from">من تاريخ</label>
          <input
            id="invoices-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>

        <div className="invoices-list__date-field">
          <label htmlFor="invoices-to">إلى تاريخ</label>
          <input id="invoices-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>

        <button
          type="button"
          className="invoices-list__clear"
          onClick={() => {
            setFrom('')
            setTo('')
          }}
          disabled={!from && !to}
        >
          مسح التاريخ
        </button>
      </div>

      {loading ? (
        <div className="invoices-list__state">جارٍ التحميل...</div>
      ) : invoices.length === 0 ? (
        <div className="invoices-list__state">لا يوجد نتائج</div>
      ) : (
        <table className="invoices-list__table">
          <thead>
            <tr>
              <th>رقم الفاتورة</th>
              <th>التاريخ</th>
              <th>نوع السعر</th>
              <th>طريقة الدفع</th>
              <th>الخصم</th>
              <th>الإجمالي</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((invoice) => (
              <tr key={invoice.id} className="invoices-list__row">
                <td>{invoice.invoice_number}</td>
                <td>{formatDateTime(invoice.created_at)}</td>
                <td>{PRICE_TYPE_LABEL[invoice.default_price_type]}</td>
                <td>
                  <Badge
                    label={PAYMENT_METHOD_LABEL[invoice.payment_method]}
                    variant={invoice.payment_method === 'cash' ? 'success' : 'neutral'}
                  />
                </td>
                <td>{formatCurrency(invoice.discount_amount)}</td>
                <td>{formatCurrency(invoice.total_amount)}</td>
                <td>
                  <button
                    type="button"
                    className="invoices-list__details"
                    onClick={() => setSelectedInvoiceId(invoice.id)}
                  >
                    تفاصيل
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <InvoiceDetailsModal
        invoiceId={selectedInvoiceId}
        onClose={() => setSelectedInvoiceId(null)}
        onReturned={handleReturned}
      />
    </div>
  )
}
