import { useMemo, useState } from 'react'
import type { CreateMaintenanceRequestData } from '../../../types/maintenance'
import type { PriceType } from '../../../types/shared'
import { useToast } from '../../../context/ToastContext'
import { usePersistedState } from '../../../hooks/usePersistedState'
import { useAuth } from '../../../context/AuthContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { PRICE_TYPE_LABEL } from '../status'
import './NewMaintenanceRequest.css'

interface NewMaintenanceRequestProps {
  onRequestCreated: () => void
}

// نموذج استلام جهاز للصيانة.
// ملاحظة مهمة: هون ما بينكتب ولا صف بجدول transactions - الاستلام مش عملية مالية،
// السجل الموحّد بينكتب فقط لحظة "تم التسليم".
export default function NewMaintenanceRequest({
  onRequestCreated
}: NewMaintenanceRequestProps): React.JSX.Element {
  const { user } = useAuth()
  const { showSuccess } = useToast()
  const draftPersistence = useMemo(
    () => ({
      namespace: `user:${user?.id ?? 'anonymous'}`,
      expiresInMs: 24 * 60 * 60 * 1000,
      clearOnLogout: true,
      version: 1
    }),
    [user?.id]
  )
  // نموذج استلام الجهاز محفوظ بـ localStorage حتى ما ينمسح لو المستخدم بدّل شاشة/تبويب
  // قبل ما يخلّص - resetForm() هو يلي بيمسحه فعليًا بعد نجاح العملية أو ضغطة "تفريغ"
  const [customerName, setCustomerName] = usePersistedState(
    'maintenance:newRequest:customerName',
    '',
    {
      ...draftPersistence,
      validate: (value): value is string => typeof value === 'string' && value.length <= 200
    }
  )
  const [customerPhone, setCustomerPhone] = usePersistedState(
    'maintenance:newRequest:customerPhone',
    '',
    {
      ...draftPersistence,
      validate: (value): value is string => typeof value === 'string' && value.length <= 200
    }
  )
  const [deviceName, setDeviceName] = usePersistedState('maintenance:newRequest:deviceName', '', {
    ...draftPersistence,
    validate: (value): value is string => typeof value === 'string' && value.length <= 500
  })
  const [issueDescription, setIssueDescription] = usePersistedState(
    'maintenance:newRequest:issueDescription',
    '',
    {
      ...draftPersistence,
      validate: (value): value is string => typeof value === 'string' && value.length <= 4_000
    }
  )
  const [minPrice, setMinPrice] = usePersistedState('maintenance:newRequest:minPrice', '', {
    ...draftPersistence,
    validate: (value): value is string => typeof value === 'string' && value.length <= 32
  })
  const [priceType, setPriceType] = usePersistedState<PriceType>(
    'maintenance:newRequest:priceType',
    'retail',
    {
      ...draftPersistence,
      validate: (value): value is PriceType => value === 'retail' || value === 'wholesale'
    }
  )
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  function resetForm(): void {
    setCustomerName('')
    setCustomerPhone('')
    setDeviceName('')
    setIssueDescription('')
    setMinPrice('')
    setPriceType('retail')
    setFieldErrors({})
    setSubmitError(null)
  }

  // نفس قواعد الباك اند بالضبط، حتى يشوفها المستخدم بدون رحلة ذهاب وإياب
  function validate(): Record<string, string> {
    const errors: Record<string, string> = {}

    if (!deviceName.trim()) errors.deviceName = 'اسم الجهاز إلزامي'

    if (minPrice.trim() !== '') {
      const value = Number(minPrice)
      if (!Number.isFinite(value) || value < 0) {
        errors.minPrice = 'الحد الأدنى للسعر لازم يكون رقم صفر أو أكثر'
      }
    }

    return errors
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()

    const errors = validate()
    setFieldErrors(errors)
    setSubmitError(null)
    if (Object.keys(errors).length > 0) return

    const data: CreateMaintenanceRequestData = {
      customer_name: customerName.trim() || null,
      customer_phone: customerPhone.trim() || null,
      device_name: deviceName.trim(),
      issue_description: issueDescription.trim() || null,
      min_price: minPrice.trim() === '' ? 0 : Number(minPrice),
      price_type: priceType,
    }

    setSaving(true)
    try {
      const details = unwrapOrThrow(await window.api.maintenance.createRequest(data))
      showSuccess(`تم استلام "${details.request.device_name}" وفتح طلب صيانة`)
      resetForm()
      onRequestCreated()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'تعذّر تسجيل طلب الصيانة')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="new-request" onSubmit={handleSubmit} noValidate>
      <div className="new-request__grid">
        <div className="new-request__field">
          <label htmlFor="request-customer-name">اسم الزبون</label>
          <input
            id="request-customer-name"
            type="text"
            value={customerName}
            maxLength={200}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="اختياري"
          />
        </div>

        <div className="new-request__field">
          <label htmlFor="request-customer-phone">رقم الهاتف</label>
          <input
            id="request-customer-phone"
            type="text"
            value={customerPhone}
            maxLength={200}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="اختياري"
          />
        </div>

        <div className="new-request__field">
          <label htmlFor="request-device-name">الجهاز</label>
          <input
            id="request-device-name"
            type="text"
            value={deviceName}
            maxLength={500}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder="مثال: لابتوب Dell 5520"
            autoFocus
          />
          {fieldErrors.deviceName && (
            <span className="new-request__error">{fieldErrors.deviceName}</span>
          )}
        </div>

        <div className="new-request__field">
          <label htmlFor="request-min-price">الحد الأدنى للسعر</label>
          <input
            id="request-min-price"
            type="number"
            min="0"
            step="0.01"
            value={minPrice}
            onChange={(e) => setMinPrice(e.target.value)}
            placeholder="اختياري"
          />
          <span className="new-request__hint">
            المبلغ النهائي وقت التسليم ما بينزل تحت هالرقم
          </span>
          {fieldErrors.minPrice && <span className="new-request__error">{fieldErrors.minPrice}</span>}
        </div>

        <div className="new-request__field">
          <span className="new-request__label">نوع السعر</span>
          <div className="new-request__toggle">
            {(Object.keys(PRICE_TYPE_LABEL) as PriceType[]).map((type) => (
              <button
                key={type}
                type="button"
                className={`new-request__toggle-btn${
                  priceType === type ? ' new-request__toggle-btn--active' : ''
                }`}
                onClick={() => setPriceType(type)}
              >
                {PRICE_TYPE_LABEL[type]}
              </button>
            ))}
          </div>
          <span className="new-request__hint">
            بيحدد من أي سعر تُحسب تكلفة قطع الغيار المستخدمة بالتصليح
          </span>
        </div>

        <div className="new-request__field new-request__field--wide">
          <label htmlFor="request-issue">وصف العطل</label>
          <textarea
            id="request-issue"
            rows={3}
            value={issueDescription}
            maxLength={4000}
            onChange={(e) => setIssueDescription(e.target.value)}
            placeholder="مثال: ما بيشحن، وبيطفي فجأة"
          />
        </div>
      </div>

      {submitError && <div className="new-request__submit-error">{submitError}</div>}

      <div className="new-request__actions">
        <button
          type="button"
          className="new-request__cancel"
          onClick={resetForm}
          disabled={saving}
        >
          مسح الحقول
        </button>
        <button type="submit" className="new-request__submit" disabled={saving}>
          {saving ? 'جارٍ الحفظ...' : 'استلام الجهاز'}
        </button>
      </div>
    </form>
  )
}
