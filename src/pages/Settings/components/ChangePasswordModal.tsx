import { useEffect, useState } from 'react'
import Modal from '../../../components/shared/Modal'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { useToast } from '../../../context/ToastContext'
import './ChangePasswordModal.css'

interface ChangePasswordTarget {
  id: number
  full_name: string
}

interface ChangePasswordModalProps {
  user: ChangePasswordTarget | null // null = مغلق
  onClose: () => void
  onChanged: () => void
}

// نفس الحد الأدنى المفروض بالباك اند (auth.ipc.ts:MIN_PASSWORD_LENGTH)
const MIN_PASSWORD_LENGTH = 4

// تغيير كلمة سر الحساب الحالي - بلا طلب كلمة السر القديمة (نفس قرار المشروع منذ البداية:
// لا أدوار/صلاحيات متفاوتة، فمن يصل لشاشة الإعدادات أصلاً مسجَّل دخول للنظام كله)
export default function ChangePasswordModal({
  user,
  onClose,
  onChanged
}: ChangePasswordModalProps): React.JSX.Element {
  const { showSuccess } = useToast()

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirm?: string }>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!user) return
    setPassword('')
    setConfirmPassword('')
    setFieldErrors({})
    setSubmitError(null)
  }, [user])

  function validate(): typeof fieldErrors {
    const errors: typeof fieldErrors = {}
    if (password.length < MIN_PASSWORD_LENGTH) {
      errors.password = `كلمة السر لازم تكون ${MIN_PASSWORD_LENGTH} حروف أو أكثر`
    }
    if (confirmPassword !== password) errors.confirm = 'كلمتا السر غير متطابقتين'
    return errors
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!user) return

    const errors = validate()
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return

    setSaving(true)
    setSubmitError(null)

    try {
      unwrapOrThrow(await window.api.auth.changePassword(password))
      showSuccess('تم تغيير كلمة السر بنجاح')
      onChanged()
      onClose()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'حدث خطأ أثناء تغيير كلمة السر')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen={user !== null} onClose={onClose} title="تغيير كلمة السر">
      <form className="change-password-form" onSubmit={handleSubmit} noValidate>
        <div className="change-password-form__field">
          <label htmlFor="change-password-new">كلمة السر الجديدة</label>
          <input
            id="change-password-new"
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              setFieldErrors((prev) => ({ ...prev, password: undefined, confirm: undefined }))
            }}
            autoFocus
          />
          {fieldErrors.password && <span className="change-password-form__error">{fieldErrors.password}</span>}
        </div>

        <div className="change-password-form__field">
          <label htmlFor="change-password-confirm">تأكيد كلمة السر الجديدة</label>
          <input
            id="change-password-confirm"
            type="password"
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value)
              setFieldErrors((prev) => ({ ...prev, confirm: undefined }))
            }}
          />
          {fieldErrors.confirm && <span className="change-password-form__error">{fieldErrors.confirm}</span>}
        </div>

        {submitError && <div className="change-password-form__submit-error">{submitError}</div>}

        <div className="change-password-form__actions">
          <button type="button" className="change-password-form__cancel" onClick={onClose} disabled={saving}>
            إلغاء
          </button>
          <button type="submit" className="change-password-form__save" disabled={saving}>
            {saving ? 'جارٍ الحفظ...' : 'تغيير'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
