import { useEffect, useState } from 'react'
import type { MaintenanceRequest, MaintenanceFilters, MaintenanceStatus } from '../../../types/maintenance'
import Badge from '../../../components/shared/Badge'
import SearchInput from '../../../components/shared/SearchInput'
import StatusFilterSelect from '../../../components/shared/StatusFilterSelect'
import MaintenanceRequestDetailsModal from './MaintenanceRequestDetailsModal'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDateTime } from '../../../utils/format'
import { STATUS_LABEL, STATUS_VARIANT, STATUS_OPTIONS, PAYMENT_METHOD_LABEL } from '../status'
import './MaintenanceRequests.css'

interface MaintenanceRequestsProps {
  // يُزاد من شاشة الصيانة بعد كل استلام جهاز جديد لإعادة تحميل القائمة
  reloadToken: number
}

export default function MaintenanceRequests({ reloadToken }: MaintenanceRequestsProps): JSX.Element {
  const { showError } = useToast()
  const [requests, setRequests] = useState<MaintenanceRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<MaintenanceStatus | 'all'>('all')
  const [selectedRequestId, setSelectedRequestId] = useState<number | null>(null)
  // يُزاد بعد أي تعديل من مودال التفاصيل (عملية جديدة، تغيير حالة، تسليم)
  const [localReloadToken, setLocalReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    // الفلترة كلها SQL-side بالـ handler، ما في أي فلترة بالمكوّن
    const filters: MaintenanceFilters = {}
    if (search.trim()) filters.search = search.trim()
    if (status !== 'all') filters.status = status

    window.api.maintenance
      .getRequests(filters)
      .then((result) => {
        if (cancelled) return
        setRequests(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        showError(err instanceof Error ? err.message : 'تعذّر تحميل طلبات الصيانة')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [search, status, reloadToken, localReloadToken, showError])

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
      </div>

      {loading ? (
        <div className="requests-list__state">جارٍ التحميل...</div>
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
              <tr key={request.id} className="requests-list__row">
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
                    onClick={() => setSelectedRequestId(request.id)}
                  >
                    تفاصيل
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <MaintenanceRequestDetailsModal
        requestId={selectedRequestId}
        onClose={() => setSelectedRequestId(null)}
        onChanged={() => setLocalReloadToken((token) => token + 1)}
      />
    </div>
  )
}
