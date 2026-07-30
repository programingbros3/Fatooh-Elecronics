import { useEffect, useState } from 'react'
import type { Invoice, InvoiceFilters } from '../../../types/sales'
import type { MaintenanceRequest, MaintenanceFilters } from '../../../types/maintenance'
import type { PaymentMethod } from '../../../types/shared'
import Badge from '../../../components/shared/Badge'
import SearchInput from '../../../components/shared/SearchInput'
import InvoiceDetailsModal from '../../Sales/components/InvoiceDetailsModal'
import MaintenanceRequestDetailsModal from '../../Maintenance/components/MaintenanceRequestDetailsModal'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDateTime } from '../../../utils/format'
import './InvoicesTable.css'

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'كاش',
  visa: 'فيزا'
}

// فاتورة بيع أو طلب صيانة مُسلَّم - نفس الشكل الموحّد للعرض بجدول واحد بس، البيانات
// الأصلية (Invoice / MaintenanceRequest) محفوظة كاملة بـ data لفتح مودال التفاصيل الصح
type InvoiceRow =
  | { type: 'sale'; date: string; data: Invoice }
  | { type: 'maintenance'; date: string; data: MaintenanceRequest }

function referenceOf(row: InvoiceRow): string {
  return row.type === 'sale' ? row.data.invoice_number : row.data.device_name
}

function paymentMethodOf(row: InvoiceRow): PaymentMethod | null {
  return row.data.payment_method
}

interface InvoicesTableProps {
  // يُزاد من شاشة الفواتير بعد كل فاتورة بيع أو صيانة جديدة لإعادة تحميل الجدول
  reloadToken: number
}

// جدول موحّد لكل الفواتير: فواتير البيع كلها + طلبات الصيانة المُسلَّمة فقط (هي وحدها
// يلي عندها مبلغ نهائي وطريقة دفع فعلية - طلب لسا قيد التنفيذ مش فاتورة بعد)
export default function InvoicesTable({ reloadToken }: InvoicesTableProps): JSX.Element {
  const { showError, showSuccess } = useToast()
  const [rows, setRows] = useState<InvoiceRow[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null)
  const [selectedMaintenanceId, setSelectedMaintenanceId] = useState<number | null>(null)
  const [localReloadToken, setLocalReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    const saleFilters: InvoiceFilters = {}
    const maintenanceFilters: MaintenanceFilters = { status: 'delivered' }
    if (search.trim()) {
      saleFilters.search = search.trim()
      maintenanceFilters.search = search.trim()
    }
    if (from) {
      saleFilters.from = from
      maintenanceFilters.from = from
    }
    if (to) {
      saleFilters.to = to
      maintenanceFilters.to = to
    }

    Promise.all([
      window.api.sales.getInvoices(saleFilters),
      window.api.maintenance.getRequests(maintenanceFilters)
    ])
      .then(([invoicesResult, requestsResult]) => {
        if (cancelled) return
        const invoices = unwrapOrThrow(invoicesResult)
        const requests = unwrapOrThrow(requestsResult)

        const merged: InvoiceRow[] = [
          ...invoices.map((invoice): InvoiceRow => ({
            type: 'sale',
            date: invoice.created_at,
            data: invoice
          })),
          ...requests.map((request): InvoiceRow => ({
            type: 'maintenance',
            date: request.delivered_at ?? request.received_at,
            data: request
          }))
        ].sort((a, b) => b.date.localeCompare(a.date))

        setRows(merged)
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

  // الإرجاع (فواتير البيع) أو أي تعديل بطلب الصيانة (متابعة من مودال التفاصيل) بيغيّر
  // المبالغ المعروضة، فبنعيد تحميل الجدول بعده
  const handleSaleReturned = (): void => {
    setLocalReloadToken((token) => token + 1)
    showSuccess('تم تنفيذ الإرجاع بنجاح')
  }

  const handleMaintenanceChanged = (): void => {
    setLocalReloadToken((token) => token + 1)
  }

  return (
    <div className="invoices-table">
      <div className="invoices-table__toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="بحث برقم الفاتورة أو اسم الزبون أو الجهاز..."
        />

        <div className="invoices-table__date-field">
          <label htmlFor="invoices-from">من تاريخ</label>
          <input
            id="invoices-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>

        <div className="invoices-table__date-field">
          <label htmlFor="invoices-to">إلى تاريخ</label>
          <input id="invoices-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>

        <button
          type="button"
          className="invoices-table__clear"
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
        <div className="invoices-table__state">جارٍ التحميل...</div>
      ) : rows.length === 0 ? (
        <div className="invoices-table__state">لا يوجد نتائج</div>
      ) : (
        <table className="invoices-table__table">
          <thead>
            <tr>
              <th>النوع</th>
              <th>المرجع</th>
              <th>التاريخ</th>
              <th>طريقة الدفع</th>
              <th>الإجمالي</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const paymentMethod = paymentMethodOf(row)
              return (
                <tr key={`${row.type}-${row.data.id}`} className="invoices-table__row">
                  <td>
                    <Badge
                      label={row.type === 'sale' ? 'بيع' : 'صيانة'}
                      variant={row.type === 'sale' ? 'success' : 'warning'}
                    />
                  </td>
                  <td>{referenceOf(row)}</td>
                  <td>{formatDateTime(row.date)}</td>
                  <td>
                    {paymentMethod ? (
                      <Badge
                        label={PAYMENT_METHOD_LABEL[paymentMethod]}
                        variant={paymentMethod === 'cash' ? 'success' : 'neutral'}
                      />
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{formatCurrency(row.data.total_amount)}</td>
                  <td>
                    <button
                      type="button"
                      className="invoices-table__details"
                      onClick={() =>
                        row.type === 'sale'
                          ? setSelectedSaleId(row.data.id)
                          : setSelectedMaintenanceId(row.data.id)
                      }
                    >
                      تفاصيل
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <InvoiceDetailsModal
        invoiceId={selectedSaleId}
        onClose={() => setSelectedSaleId(null)}
        onReturned={handleSaleReturned}
      />

      <MaintenanceRequestDetailsModal
        requestId={selectedMaintenanceId}
        onClose={() => setSelectedMaintenanceId(null)}
        onChanged={handleMaintenanceChanged}
      />
    </div>
  )
}
