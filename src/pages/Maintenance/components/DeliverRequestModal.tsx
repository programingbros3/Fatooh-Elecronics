import { useEffect, useState } from 'react'
import type {
  MaintenanceRequest,
  MaintenanceRequestDetails,
  DeliverMaintenanceData
} from '../../../types/maintenance'
import type { PaymentMethod, WarrantyUnit } from '../../../types/shared'
import Modal from '../../../components/shared/Modal'
import ConfirmDialog from '../../../components/shared/ConfirmDialog'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency } from '../../../utils/format'
import { PAYMENT_METHOD_LABEL, WARRANTY_UNIT_LABEL } from '../status'
import './DeliverRequestModal.css'

interface DeliverRequestModalProps {
  isOpen: boolean
  request: MaintenanceRequest | null
  // مجموع تكاليف العمليات المسجّلة - بيتعبّى كقيمة مقترحة للمبلغ النهائي
  operationsTotal: number
  onClose: () => void
  onDelivered: (details: MaintenanceRequestDetails) => void
}

// مودال التسليم: هون بس بينكتب صف transactions من نوع 'maintenance_delivery'
// (عبر maintenance:markDelivered بالباك اند). عملية لا رجعة فيها، فقبل التنفيذ في ConfirmDialog.
export default function DeliverRequestModal({
  isOpen,
  request,
  operationsTotal,
  onClose,
  onDelivered
}: DeliverRequestModalProps): JSX.Element {
  const [finalAmount, setFinalAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
  const [hasWarranty, setHasWarranty] = useState(false)
  const [durationValue, setDurationValue] = useState('1')
  const [durationUnit, setDurationUnit] = useState<WarrantyUnit>('month')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // القيمة المقترحة: مجموع العمليات، وما بتنزل تحت الحد الأدنى المتفق عليه وقت الاستلام
  const suggestedAmount = request ? Math.max(operationsTotal, request.min_price) : 0

  useEffect(() => {
    if (!isOpen) return
    setFinalAmount(suggestedAmount > 0 ? String(suggestedAmount) : '')
    setPaymentMethod('cash')
    setHasWarranty(false)
    setDurationValue('1')
    setDurationUnit('month')
    setConfirmOpen(false)
    setSubmitError(null)
    // القيمة المقترحة تُقرأ مرة وحدة وقت فتح المودال فقط (isOpen لحاله بالاعتماديات)،
    // حتى ما تدوس على مبلغ كتبه المستخدم لو تغيّرت التفاصيل ورا الخلفية
  }, [isOpen])

  function validate(): string | null {
    if (!request) return null

    if (finalAmount.trim() === '') return 'المبلغ النهائي إلزامي'

    const amount = Number(finalAmount)
    if (!Number.isFinite(amount) || amount < 0) return 'المبلغ النهائي لازم يكون رقم صفر أو أكثر'

    // نفس استثناء الباك اند: الطلب المتعذّر تصليحه بيرجع للزبون بدون التزام بالحد الأدنى
    if (request.status !== 'failed' && amount < request.min_price) {
      return `المبلغ النهائي أقل من الحد الأدنى المتفق عليه (${formatCurrency(request.min_price)})`
    }

    if (hasWarranty) {
      const duration = Number(durationValue)
      if (!Number.isInteger(duration) || duration <= 0) {
        return 'مدة الضمان لازم تكون رقم صحيح أكبر من صفر'
      }
    }

    return null
  }

  function handleDeliverClick(): void {
    const error = validate()
    setSubmitError(error)
    if (error) return
    setConfirmOpen(true)
  }

  async function handleConfirmDeliver(): Promise<void> {
    if (!request) return

    setConfirmOpen(false)
    setSubmitting(true)
    setSubmitError(null)

    const data: DeliverMaintenanceData = {
      final_amount: Number(finalAmount),
      payment_method: paymentMethod,
      warranty: hasWarranty
        ? { durationValue: Number(durationValue), durationUnit }
        : null
    }

    try {
      const details = unwrapOrThrow(await window.api.maintenance.markDelivered(request.id, data))
      onDelivered(details)
      onClose()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'تعذّر تنفيذ التسليم')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} title="تسليم الجهاز">
        <div className="deliver-request">
          {request && (
            <div className="deliver-request__meta">
              <div className="deliver-request__meta-row">
                <span>الجهاز</span>
                <span>{request.device_name}</span>
              </div>
              <div className="deliver-request__meta-row">
                <span>مجموع العمليات</span>
                <span>{formatCurrency(operationsTotal)}</span>
              </div>
              <div className="deliver-request__meta-row">
                <span>الحد الأدنى المتفق عليه</span>
                <span>{formatCurrency(request.min_price)}</span>
              </div>
            </div>
          )}

          <div className="deliver-request__field">
            <label htmlFor="deliver-amount">المبلغ النهائي</label>
            <input
              id="deliver-amount"
              type="number"
              min="0"
              step="0.01"
              value={finalAmount}
              onChange={(e) => setFinalAmount(e.target.value)}
            />
          </div>

          <div className="deliver-request__field">
            <span className="deliver-request__label">طريقة الدفع</span>
            <div className="deliver-request__toggle">
              {(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).map((method) => (
                <button
                  key={method}
                  type="button"
                  className={`deliver-request__toggle-btn${
                    paymentMethod === method ? ' deliver-request__toggle-btn--active' : ''
                  }`}
                  onClick={() => setPaymentMethod(method)}
                >
                  {PAYMENT_METHOD_LABEL[method]}
                </button>
              ))}
            </div>
          </div>

          <div className="deliver-request__field">
            <label className="deliver-request__checkbox">
              <input
                type="checkbox"
                checked={hasWarranty}
                onChange={(e) => setHasWarranty(e.target.checked)}
              />
              <span>إعطاء ضمان على التصليح</span>
            </label>

            {hasWarranty && (
              <div className="deliver-request__warranty">
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={durationValue}
                  onChange={(e) => setDurationValue(e.target.value)}
                  aria-label="مدة الضمان"
                />
                <select
                  value={durationUnit}
                  onChange={(e) => setDurationUnit(e.target.value as WarrantyUnit)}
                  aria-label="وحدة مدة الضمان"
                >
                  {(Object.keys(WARRANTY_UNIT_LABEL) as WarrantyUnit[]).map((unit) => (
                    <option key={unit} value={unit}>
                      {WARRANTY_UNIT_LABEL[unit]}
                    </option>
                  ))}
                </select>
                <span className="deliver-request__hint">يبدأ من تاريخ التسليم</span>
              </div>
            )}
          </div>

          {submitError && <div className="deliver-request__submit-error">{submitError}</div>}

          <div className="deliver-request__actions">
            <button
              type="button"
              className="deliver-request__cancel"
              onClick={onClose}
              disabled={submitting}
            >
              إلغاء
            </button>
            <button
              type="button"
              className="deliver-request__submit"
              onClick={handleDeliverClick}
              disabled={submitting}
            >
              {submitting ? 'جارٍ التنفيذ...' : 'تم التسليم'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={confirmOpen}
        message={`رح يتسجّل تسليم الجهاز بمبلغ ${formatCurrency(
          Number(finalAmount) || 0
        )} (${PAYMENT_METHOD_LABEL[paymentMethod]}) وتنقفل حالة الطلب نهائيًا. متأكد؟`}
        onConfirm={handleConfirmDeliver}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}
