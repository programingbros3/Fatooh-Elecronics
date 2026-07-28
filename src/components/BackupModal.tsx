import { useCallback, useEffect, useState } from 'react'
import Modal from './shared/Modal'
import Badge from './shared/Badge'
import { useToast } from '../context/ToastContext'
import { unwrapOrThrow } from '../utils/ipcResult'
import { formatDateTime } from '../utils/format'
import type { BackupHistory, BackupLogEntry } from '../types/backup'
import './BackupModal.css'

// شاشة النسخ الاحتياطي - مودال من الشريط الجانبي لا صفحة بمسار خاص.
//
// 🧭 سبب المكان: ما في شاشة إعدادات بالمشروع أصلاً، والنسخ الاحتياطي عملية صيانة على
// مستوى النظام كله مش وحدة وظيفية متل المخزون أو المبيعات - فحطّه كبند تنقّل سادس
// بيحطّه بمرتبة الوحدات وهو مش منها. بالشريط الجانبي بيوصله الموظف من أي شاشة بضغطة،
// بلا مسار جديد ولا Route ولا تغيير على بنية الصفحات. مبني كامل فوق Modal و Badge
// المشتركين، بلا أي مكوّن جديد يكرر موجودًا.

const HISTORY_LIMIT = 10

interface BackupModalProps {
  isOpen: boolean
  onClose: () => void
}

const DESTINATION_LABELS: Record<BackupLogEntry['location'], string> = {
  local: 'محلي',
  onedrive: 'OneDrive'
}

const TYPE_LABELS: Record<BackupLogEntry['backup_type'], string> = {
  auto: 'تلقائي',
  manual: 'يدوي'
}

export default function BackupModal({ isOpen, onClose }: BackupModalProps): JSX.Element {
  const { showSuccess, showError } = useToast()
  const [history, setHistory] = useState<BackupHistory | null>(null)
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadHistory = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      setHistory(unwrapOrThrow(await window.api.backup.getHistory(HISTORY_LIMIT)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل سجل النسخ الاحتياطي')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isOpen) return
    void loadHistory()
  }, [isOpen, loadHistory])

  // ⚠️ نجاح القناة ما بيعني نجاح المقصدين: كل مقصد إله حالته المستقلة بالنتيجة، فالتوست
  // بينبني من `local.status` و`onedrive.status` كل واحد لحاله - نسخة محلية ناجحة مع فشل
  // OneDrive بتعطي توست نجاح وتوست خطأ معًا، لا رسالة فشل واحدة تخفي نجاح المحلي.
  async function handleRunNow(): Promise<void> {
    setRunning(true)
    setError(null)
    try {
      const result = unwrapOrThrow(await window.api.backup.runNow())
      setHistory(result.history)

      if (result.local.status === 'success') {
        showSuccess('تمت النسخة الاحتياطية المحلية')
      } else {
        showError(result.local.errorMessage ?? 'فشلت النسخة الاحتياطية المحلية')
      }

      if (result.onedrive.status === 'success') {
        showSuccess('تمت نسخة OneDrive')
      } else {
        showError(result.onedrive.errorMessage ?? 'فشلت نسخة OneDrive')
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذّر تشغيل النسخ الاحتياطي'
      setError(message)
      showError(message)
    } finally {
      setRunning(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="النسخ الاحتياطي">
      <div className="backup">
        <div className="backup__cards">
          <div className="backup__card">
            <span className="backup__card-label">آخر نسخة محلية ناجحة</span>
            <span className="backup__card-value" id="backup-last-local">
              {history?.lastLocalSuccessAt ? formatDateTime(history.lastLocalSuccessAt) : '—'}
            </span>
          </div>
          <div className="backup__card">
            <span className="backup__card-label">آخر نسخة OneDrive ناجحة</span>
            <span className="backup__card-value" id="backup-last-onedrive">
              {history?.lastOneDriveSuccessAt
                ? formatDateTime(history.lastOneDriveSuccessAt)
                : '—'}
            </span>
          </div>
        </div>

        <div className="backup__actions">
          <button
            type="button"
            className="backup__run-btn"
            onClick={handleRunNow}
            disabled={running}
          >
            {running ? 'جارٍ النسخ...' : 'نسخ الآن'}
          </button>
          <p className="backup__hint">
            بينعمل نسخة تلقائية وحدة كل يوم عند تشغيل البرنامج. النسخة المحلية والنسخة على
            OneDrive مستقلتان - فشل وحدة ما بيلغي نجاح التانية.
          </p>
        </div>

        {error && <div className="backup__error">{error}</div>}

        <h3 className="backup__section-title">آخر {HISTORY_LIMIT} محاولات</h3>

        {loading ? (
          <div className="backup__state">جارٍ التحميل...</div>
        ) : !history || history.entries.length === 0 ? (
          <div className="backup__state">ما في أي نسخة احتياطية مسجَّلة بعد</div>
        ) : (
          <table className="backup__table">
            <thead>
              <tr>
                <th>التاريخ والوقت</th>
                <th>النوع</th>
                <th>الوجهة</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {history.entries.map((entry) => [
                // مسار ملف النسخة الناجحة بالـ title لا بعمود خامس: اسم الملف طويل
                // وبيضغط بقية الأعمدة، والمستخدم بيحتاجه نادرًا
                <tr className="backup__row" key={entry.id} title={entry.file_path ?? undefined}>
                  <td>{formatDateTime(entry.created_at)}</td>
                  <td>{TYPE_LABELS[entry.backup_type]}</td>
                  <td>{DESTINATION_LABELS[entry.location]}</td>
                  <td>
                    <Badge
                      label={entry.status === 'success' ? 'ناجحة' : 'فاشلة'}
                      variant={entry.status === 'success' ? 'success' : 'danger'}
                    />
                  </td>
                </tr>,
                // سبب الفشل بسطر بعرض الجدول كله تحت صفه - هو الشي الوحيد اللي
                // المستخدم لازم يقراه كامل، فما بينضغط بعمود ضيق
                entry.status === 'failed' && entry.error_message ? (
                  <tr className="backup__error-row" key={`${entry.id}-error`}>
                    <td colSpan={4}>{entry.error_message}</td>
                  </tr>
                ) : null
              ])}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  )
}
