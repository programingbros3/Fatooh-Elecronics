import { useEffect, useState } from 'react'
import type { MaintenanceRequestDetails, MaintenanceStatus } from '../../../types/maintenance'
import { toWarranty } from '../../../types/maintenance'
import Modal from '../../../components/shared/Modal'
import Badge from '../../../components/shared/Badge'
import AddOperationModal from './AddOperationModal'
import DeliverRequestModal from './DeliverRequestModal'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate, formatDateTime, formatQuantity } from '../../../utils/format'
import { getWarrantyStatus, getWarrantyRemaining } from '../../../utils/warranty'
import {
  STATUS_LABEL,
  STATUS_VARIANT,
  MANUAL_STATUS_OPTIONS,
  PRICE_TYPE_LABEL,
  PAYMENT_METHOD_LABEL
} from '../status'
import './MaintenanceRequestDetailsModal.css'

interface MaintenanceRequestDetailsModalProps {
  // null = المودال مسكّر
  requestId: number | null
  onClose: () => void
  onChanged: () => void
}

// تفاصيل طلب صيانة واحد: بياناته، سجل عملياته، ضمانه، وأزرار إضافة عملية والتسليم.
// كل تعديل بيرجّع MaintenanceRequestDetails محدّثة من الباك اند فبتنعرض فورًا بدون طلب تاني.
export default function MaintenanceRequestDetailsModal({
  requestId,
  onClose,
  onChanged
}: MaintenanceRequestDetailsModalProps): JSX.Element {
  const { showSuccess, showError } = useToast()
  const [details, setDetails] = useState<MaintenanceRequestDetails | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [operationModalOpen, setOperationModalOpen] = useState(false)
  const [deliverModalOpen, setDeliverModalOpen] = useState(false)
  const [statusSaving, setStatusSaving] = useState(false)

  useEffect(() => {
    if (requestId === null) return

    let cancelled = false
    setLoading(true)
    setDetails(null)
    setLoadError(null)

    window.api.maintenance
      .getRequestById(requestId)
      .then((result) => {
        if (cancelled) return
        setDetails(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        setLoadError(err instanceof Error ? err.message : 'تعذّر تحميل تفاصيل الطلب')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [requestId])

  const request = details?.request
  const operationsTotal = (details?.operations ?? []).reduce(
    (sum, operation) => sum + operation.price,
    0
  )
  const isDelivered = request?.status === 'delivered'

  async function handleStatusChange(status: MaintenanceStatus): Promise<void> {
    if (!request) return

    setStatusSaving(true)
    try {
      const updated = unwrapOrThrow(
        await window.api.maintenance.updateStatus(request.id, status)
      )
      setDetails(updated)
      onChanged()
      showSuccess(`تم تغيير الحالة إلى "${STATUS_LABEL[status]}"`)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تغيير حالة الطلب')
    } finally {
      setStatusSaving(false)
    }
  }

  function handleOperationAdded(updated: MaintenanceRequestDetails): void {
    setDetails(updated)
    onChanged()
    showSuccess('تمت إضافة العملية')
  }

  function handleDelivered(updated: MaintenanceRequestDetails): void {
    setDetails(updated)
    onChanged()
    showSuccess('تم تسليم الجهاز وتسجيل المبلغ')
  }

  return (
    <>
      <Modal
        isOpen={requestId !== null}
        onClose={onClose}
        title={request ? `طلب صيانة - ${request.device_name}` : 'تفاصيل طلب الصيانة'}
      >
        {loading ? (
          <div className="request-details__state">جارٍ التحميل...</div>
        ) : loadError ? (
          <div className="request-details__submit-error">{loadError}</div>
        ) : details && request ? (
          <div className="request-details">
            <div className="request-details__meta">
              <div className="request-details__meta-row">
                <span>الزبون</span>
                <span>{request.customer_name ?? 'غير معروف'}</span>
              </div>
              <div className="request-details__meta-row">
                <span>الهاتف</span>
                <span>{request.customer_phone ?? '—'}</span>
              </div>
              <div className="request-details__meta-row">
                <span>تاريخ الاستلام</span>
                <span>{formatDateTime(request.received_at)}</span>
              </div>
              <div className="request-details__meta-row">
                <span>الحالة</span>
                <Badge
                  label={STATUS_LABEL[request.status]}
                  variant={STATUS_VARIANT[request.status]}
                />
              </div>
              <div className="request-details__meta-row">
                <span>نوع السعر</span>
                <span>{PRICE_TYPE_LABEL[request.price_type]}</span>
              </div>
              <div className="request-details__meta-row">
                <span>الحد الأدنى للسعر</span>
                <span>{formatCurrency(request.min_price)}</span>
              </div>

              {isDelivered && (
                <>
                  <div className="request-details__meta-row">
                    <span>تاريخ التسليم</span>
                    <span>
                      {request.delivered_at ? formatDateTime(request.delivered_at) : '—'}
                    </span>
                  </div>
                  <div className="request-details__meta-row">
                    <span>طريقة الدفع</span>
                    {request.payment_method ? (
                      <Badge
                        label={PAYMENT_METHOD_LABEL[request.payment_method]}
                        variant={request.payment_method === 'cash' ? 'success' : 'neutral'}
                      />
                    ) : (
                      <span>—</span>
                    )}
                  </div>
                  <div className="request-details__meta-row request-details__meta-row--total">
                    <span>المبلغ المدفوع</span>
                    <span>{formatCurrency(request.total_amount)}</span>
                  </div>
                </>
              )}
            </div>

            {request.issue_description && (
              <>
                <div className="request-details__section-title">وصف العطل</div>
                <p className="request-details__issue">{request.issue_description}</p>
              </>
            )}

            {!isDelivered && (
              <div className="request-details__status-change">
                <span className="request-details__status-label">تغيير الحالة</span>
                <div className="request-details__status-buttons">
                  {MANUAL_STATUS_OPTIONS.map((status) => (
                    <button
                      key={status}
                      type="button"
                      className={`request-details__status-btn${
                        request.status === status ? ' request-details__status-btn--active' : ''
                      }`}
                      onClick={() => handleStatusChange(status)}
                      disabled={statusSaving || request.status === status}
                    >
                      {STATUS_LABEL[status]}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="request-details__section-title">
              سجل العمليات ({formatQuantity(details.operations.length)})
            </div>

            {details.operations.length === 0 ? (
              <div className="request-details__empty">ما في عمليات مسجّلة على الطلب بعد</div>
            ) : (
              <div className="request-details__operations">
                {details.operations.map((operation) => (
                  <div key={operation.id} className="request-details__operation">
                    <div className="request-details__operation-head">
                      <span className="request-details__operation-desc">
                        {operation.description}
                      </span>
                      <span className="request-details__operation-price">
                        {formatCurrency(operation.price)}
                      </span>
                    </div>

                    <div className="request-details__operation-meta">
                      {formatDateTime(operation.created_at)}
                      {operation.item_name &&
                        ` · قطعة: ${operation.item_name} × ${formatQuantity(
                          operation.linked_item_quantity ?? 0
                        )}`}
                    </div>

                    {operation.notes && (
                      <div className="request-details__operation-notes">{operation.notes}</div>
                    )}
                  </div>
                ))}

                <div className="request-details__operations-total">
                  <span>مجموع العمليات</span>
                  <span>{formatCurrency(operationsTotal)}</span>
                </div>
              </div>
            )}

            {/* الضمان هون مستقل تمامًا عن ضمان بنود البيع (invoice_item_id) اللي لسا TODO
                بوحدة المبيعات - هاد ضمان مربوط بطلب الصيانة نفسه */}
            {details.warranty && (
              <>
                <div className="request-details__section-title">الضمان</div>
                <div className="request-details__warranty">
                  <Badge
                    label={
                      getWarrantyStatus(toWarranty(details.warranty)) === 'active'
                        ? 'ضمان ساري'
                        : 'ضمان منتهي'
                    }
                    variant={
                      getWarrantyStatus(toWarranty(details.warranty)) === 'active'
                        ? 'success'
                        : 'danger'
                    }
                  />
                  <span className="request-details__warranty-remaining">
                    {getWarrantyRemaining(toWarranty(details.warranty))}
                  </span>
                  <span className="request-details__warranty-dates">
                    {formatDate(details.warranty.start_date)} —{' '}
                    {formatDate(details.warranty.end_date)}
                  </span>
                </div>
              </>
            )}

            <div className="request-details__actions">
              <button type="button" className="request-details__close" onClick={onClose}>
                إغلاق
              </button>

              {!isDelivered && (
                <>
                  <button
                    type="button"
                    className="request-details__operation-btn"
                    onClick={() => setOperationModalOpen(true)}
                  >
                    إضافة عملية
                  </button>
                  <button
                    type="button"
                    className="request-details__deliver-btn"
                    onClick={() => setDeliverModalOpen(true)}
                  >
                    تم التسليم
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <AddOperationModal
        isOpen={operationModalOpen}
        requestId={requestId}
        priceType={request?.price_type ?? 'retail'}
        onClose={() => setOperationModalOpen(false)}
        onAdded={handleOperationAdded}
      />

      <DeliverRequestModal
        isOpen={deliverModalOpen}
        request={request ?? null}
        operationsTotal={operationsTotal}
        onClose={() => setDeliverModalOpen(false)}
        onDelivered={handleDelivered}
      />
    </>
  )
}
