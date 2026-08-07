import { useEffect, useState } from 'react'
import { usePersistedState } from '../../../hooks/usePersistedState'
import type { UnifiedInvoiceRow } from '../../../types/invoices'
import type { PaymentMethod } from '../../../types/shared'
import Badge from '../../../components/shared/Badge'
import SearchInput from '../../../components/shared/SearchInput'
import PageSizeSelect, { PAGE_SIZE_OPTIONS } from '../../../components/shared/PageSizeSelect'
import Pagination from '../../../components/shared/Pagination'
import InvoiceDetailsModal from '../../Sales/components/InvoiceDetailsModal'
import MaintenanceRequestDetailsModal from '../../Maintenance/components/MaintenanceRequestDetailsModal'
import { useToast } from '../../../context/ToastContext'
import { useAuth } from '../../../context/AuthContext'
import { useLatestRequest } from '../../../hooks/useLatestRequest'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDateTime } from '../../../utils/format'
import './InvoicesTable.css'

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'كاش',
  visa: 'فيزا'
}

function isCalendarDateOrEmpty(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value))
}

function isPageSize(value: unknown): value is number {
  return PAGE_SIZE_OPTIONS.includes(value as (typeof PAGE_SIZE_OPTIONS)[number])
}

interface InvoicesTableProps {
  // يُزاد من شاشة الفواتير بعد كل فاتورة بيع أو صيانة جديدة لإعادة تحميل الجدول
  reloadToken: number
}

// جدول موحّد لكل الفواتير: فواتير البيع كلها + طلبات الصيانة المُسلَّمة فقط (هي وحدها
// يلي عندها مبلغ نهائي وطريقة دفع فعلية - طلب لسا قيد التنفيذ مش فاتورة بعد)
export default function InvoicesTable({ reloadToken }: InvoicesTableProps): React.JSX.Element {
  const { showSuccess } = useToast()
  const { user } = useAuth()
  const namespace = `user:${user?.id ?? 'anonymous'}`
  const [search, setSearch] = usePersistedState('invoices:table:search', '', {
    namespace,
    version: 1,
    validate: (value): value is string => typeof value === 'string' && value.length <= 200
  })
  const [from, setFrom] = usePersistedState('invoices:table:from', '', {
    namespace,
    version: 1,
    validate: isCalendarDateOrEmpty
  })
  const [to, setTo] = usePersistedState('invoices:table:to', '', {
    namespace,
    version: 1,
    validate: isCalendarDateOrEmpty
  })
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null)
  const [selectedMaintenanceId, setSelectedMaintenanceId] = useState<number | null>(null)
  const [localReloadToken, setLocalReloadToken] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = usePersistedState('invoices:table:pageSize', 50, {
    version: 1,
    validate: isPageSize
  })

  useEffect(() => {
    setPage(1)
  }, [search, from, to, pageSize])

  const listQuery = { search, from, to, page, pageSize }
  const listQueryKey = `${search}|${from}|${to}|${page}|${pageSize}|${reloadToken}|${localReloadToken}`
  const {
    data: listData,
    error: loadError,
    loading,
    retry
  } = useLatestRequest(
    listQueryKey,
    listQuery,
    async (query) =>
      unwrapOrThrow(
        await window.api.invoices.getUnified({
          search: query.search.trim() || undefined,
          from: query.from || undefined,
          to: query.to || undefined,
          limit: query.pageSize,
          offset: (query.page - 1) * query.pageSize
        })
      ),
    'تعذّر تحميل الفواتير'
  )
  const rows: UnifiedInvoiceRow[] = listData?.rows ?? []
  const total = listData?.total ?? 0

  // الإرجاع (فواتير البيع) أو أي تعديل بطلب الصيانة (متابعة من مودال التفاصيل) بيغيّر
  // المبالغ المعروضة، فبنعيد تحميل الجدول بعده
  const handleSaleReturned = (): void => {
    setLocalReloadToken((token) => token + 1)
    showSuccess('تم تنفيذ الإرجاع بنجاح')
  }

  const handleMaintenanceChanged = (): void => {
    setLocalReloadToken((token) => token + 1)
  }

  const openRow = (row: UnifiedInvoiceRow): void => {
    if (row.type === 'sale') setSelectedSaleId(row.id)
    else setSelectedMaintenanceId(row.id)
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

        <PageSizeSelect value={pageSize} onChange={setPageSize} />
      </div>

      {loading ? (
        <div className="invoices-table__state">جارٍ التحميل...</div>
      ) : loadError ? (
        <div className="invoices-table__state invoices-table__state--error" role="alert">
          <span>{loadError}</span>
          <button type="button" onClick={retry}>
            إعادة المحاولة
          </button>
        </div>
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
              const paymentMethod: PaymentMethod | null = row.payment_method
              return (
                <tr
                  key={`${row.type}-${row.id}`}
                  className="invoices-table__row"
                  role="button"
                  tabIndex={0}
                  aria-label={`فتح تفاصيل ${row.type === 'sale' ? 'فاتورة البيع' : 'فاتورة الصيانة'} ${row.reference}`}
                  onClick={() => openRow(row)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openRow(row)
                    }
                  }}
                >
                  <td>
                    <Badge
                      label={row.type === 'sale' ? 'بيع' : 'صيانة'}
                      variant={row.type === 'sale' ? 'success' : 'warning'}
                    />
                  </td>
                  <td>{row.reference}</td>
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
                  <td>{formatCurrency(row.total_amount)}</td>
                  <td>
                    <button
                      type="button"
                      className="invoices-table__details"
                      onClick={(event) => {
                        event.stopPropagation()
                        openRow(row)
                      }}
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

      <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />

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
