import { useEffect, useState } from 'react'
import { usePersistedState } from '../../../hooks/usePersistedState'
import type { MaintenanceRequest, MaintenanceFilters, MaintenanceStatus } from '../../../types/maintenance'
import Badge from '../../../components/shared/Badge'
import SearchInput from '../../../components/shared/SearchInput'
import StatusFilterSelect from '../../../components/shared/StatusFilterSelect'
import PageSizeSelect, { PAGE_SIZE_OPTIONS } from '../../../components/shared/PageSizeSelect'
import Pagination from '../../../components/shared/Pagination'
import MaintenanceRequestDetailsModal from './MaintenanceRequestDetailsModal'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDateTime } from '../../../utils/format'
import { STATUS_LABEL, STATUS_VARIANT, STATUS_OPTIONS, PAYMENT_METHOD_LABEL } from '../status'
import { useLatestRequest } from '../../../hooks/useLatestRequest'
import { useAuth } from '../../../context/AuthContext'
import './MaintenanceRequests.css'

interface MaintenanceRequestsProps {
  // يُزاد من شاشة الصيانة بعد كل استلام جهاز جديد لإعادة تحميل القائمة
  reloadToken: number
}

export default function MaintenanceRequests({ reloadToken }: MaintenanceRequestsProps): React.JSX.Element {
  const { user } = useAuth()
  const namespace = `user:${user?.id ?? 'anonymous'}`
  const [search, setSearch] = usePersistedState('maintenance:requests:search', '', {
    namespace,
    version: 1,
    validate: (value): value is string => typeof value === 'string' && value.length <= 200
  })
  const [status, setStatus] = usePersistedState<MaintenanceStatus | 'all'>(
    'maintenance:requests:status',
    'all',
    {
      namespace,
      version: 1,
      validate: (value): value is MaintenanceStatus | 'all' =>
        value === 'all' ||
        (typeof value === 'string' && Object.prototype.hasOwnProperty.call(STATUS_LABEL, value))
    }
  )
  const [selectedRequestId, setSelectedRequestId] = useState<number | null>(null)
  // يُزاد بعد أي تعديل من مودال التفاصيل (عملية جديدة، تغيير حالة، تسليم)
  const [localReloadToken, setLocalReloadToken] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = usePersistedState('maintenance:requests:pageSize', 50, {
    version: 1,
    validate: (value): value is number =>
      PAGE_SIZE_OPTIONS.includes(value as (typeof PAGE_SIZE_OPTIONS)[number])
  })

  useEffect(() => {
    setPage(1)
  }, [search, status, pageSize])

  const listQuery = { search, status, page, pageSize }
  const listQueryKey = `${search}|${status}|${page}|${pageSize}|${reloadToken}|${localReloadToken}`
  const {
    data: listData,
    error: loadError,
    loading,
    retry
  } = useLatestRequest(
    listQueryKey,
    listQuery,
    async (query) => {
      const filters: MaintenanceFilters = {}
      if (query.search.trim()) filters.search = query.search.trim()
      if (query.status !== 'all') filters.status = query.status
      const pagedFilters: MaintenanceFilters = {
        ...filters,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize
      }
      const [requestsResult, countResult] = await Promise.all([
        window.api.maintenance.getRequests(pagedFilters),
        window.api.maintenance.getRequestsCount(filters)
      ])
      return { requests: unwrapOrThrow(requestsResult), total: unwrapOrThrow(countResult) }
    },
    'تعذّر تحميل طلبات الصيانة'
  )
  const requests: MaintenanceRequest[] = listData?.requests ?? []
  const total = listData?.total ?? 0

  return (
    <div className="requests-list">
      <div className="requests-list__toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="بحث باسم الزبون أو رقمه أو الجهاز..."
        />
        <StatusFilterSelect
          value={status}
          onChange={setStatus}
          options={STATUS_OPTIONS}
          allLabel="كل الحالات"
        />
        <PageSizeSelect value={pageSize} onChange={setPageSize} />
      </div>

      {loading ? (
        <div className="requests-list__state">جارٍ التحميل...</div>
      ) : loadError ? (
        <div className="requests-list__state requests-list__state--error" role="alert">
          <span>{loadError}</span>
          <button type="button" onClick={retry}>إعادة المحاولة</button>
        </div>
      ) : requests.length === 0 ? (
        <div className="requests-list__state">لا يوجد نتائج</div>
      ) : (
        <table className="requests-list__table">
          <thead>
            <tr>
              <th>الجهاز</th>
              <th>الزبون</th>
              <th>الهاتف</th>
              <th>تاريخ الاستلام</th>
              <th>الحالة</th>
              <th>المبلغ</th>
              <th>طريقة الدفع</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => (
              <tr
                key={request.id}
                className="requests-list__row"
                role="button"
                tabIndex={0}
                aria-label={`فتح تفاصيل طلب صيانة ${request.device_name}`}
                onClick={() => setSelectedRequestId(request.id)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    setSelectedRequestId(request.id)
                  }
                }}
              >
                <td>{request.device_name}</td>
                <td>{request.customer_name ?? 'غير معروف'}</td>
                <td>{request.customer_phone ?? '—'}</td>
                <td>{formatDateTime(request.received_at)}</td>
                <td>
                  <Badge
                    label={STATUS_LABEL[request.status]}
                    variant={STATUS_VARIANT[request.status]}
                  />
                </td>
                <td>
                  {request.status === 'delivered' ? formatCurrency(request.total_amount) : '—'}
                </td>
                <td>
                  {request.payment_method ? PAYMENT_METHOD_LABEL[request.payment_method] : '—'}
                </td>
                <td>
                  <button
                    type="button"
                    className="requests-list__details"
                    onClick={(event) => {
                      event.stopPropagation()
                      setSelectedRequestId(request.id)
                    }}
                  >
                    تفاصيل
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />

      <MaintenanceRequestDetailsModal
        requestId={selectedRequestId}
        onClose={() => setSelectedRequestId(null)}
        onChanged={() => setLocalReloadToken((token) => token + 1)}
      />
    </div>
  )
}
