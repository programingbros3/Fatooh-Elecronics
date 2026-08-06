import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import Badge from '../../components/shared/Badge'
import ConfirmDialog from '../../components/shared/ConfirmDialog'
import ChangePasswordModal from './components/ChangePasswordModal'
import { useAuth } from '../../context/AuthContext'
import { useShopSettings } from '../../context/ShopSettingsContext'
import { useToast } from '../../context/ToastContext'
import { unwrapOrThrow } from '../../utils/ipcResult'
import { formatDateTime } from '../../utils/format'
import type { BackupDestination, BackupHistory, BackupPathsConfig } from '../../types/backup'
import './Settings.css'

// شاشة الإعدادات: الحساب (تسجيل خروج + تغيير كلمة السر الخاصة) والنسخ الاحتياطي
// (سجل + نسخ فوري + مواقع الحفظ) بمكان واحد بدل ما يبقى النسخ الاحتياطي مودالاً منفصلاً
// من الشريط الجانبي بلا شاشة إعدادات تجمعه مع بقية إعدادات النظام - راجع BackupModal
// القديم (مُزال) لتاريخ هذا القرار بمشروع سابق.
//
// أسماء أصناف CSS الخاصة بقسم النسخ الاحتياطي (`backup__*`) أُبقيت كما كانت بالمودال
// القديم عمدًا - نفس التنسيق البصري، وبلا حاجة لتحديث كل مكان بالمشروع (منها سكربت
// backup-verify.cjs) كان يعتمد عليها.

const HISTORY_LIMIT = 10

const DESTINATION_LABELS: Record<BackupDestination, string> = {
  local: 'محلي',
  onedrive: 'مجلد المزامنة / الوجهة الثانوية'
}

const TYPE_LABELS: Record<'auto' | 'manual', string> = {
  auto: 'تلقائي',
  manual: 'يدوي'
}

const DESTINATIONS: BackupDestination[] = ['local', 'onedrive']

export default function Settings(): React.JSX.Element {
  const { user, logout } = useAuth()
  const shopSettings = useShopSettings()
  const navigate = useNavigate()
  const { showSuccess, showError } = useToast()

  const [history, setHistory] = useState<BackupHistory | null>(null)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)

  const [pathsConfig, setPathsConfig] = useState<BackupPathsConfig | null>(null)
  const [pathsLoading, setPathsLoading] = useState(true)
  const [busyDestination, setBusyDestination] = useState<BackupDestination | null>(null)

  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const [shopName, setShopName] = useState(shopSettings.shopName)
  const [currencySymbol, setCurrencySymbol] = useState(shopSettings.currencySymbol)
  const [shopTimezone, setShopTimezone] = useState(shopSettings.timezone)
  const [savingShop, setSavingShop] = useState(false)

  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importConfirmOpen, setImportConfirmOpen] = useState(false)

  const loadHistory = useCallback(async (): Promise<void> => {
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      setHistory(unwrapOrThrow(await window.api.backup.getHistory(HISTORY_LIMIT)))
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'تعذّر تحميل سجل النسخ الاحتياطي')
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  const loadPathsConfig = useCallback(async (): Promise<void> => {
    setPathsLoading(true)
    try {
      setPathsConfig(unwrapOrThrow(await window.api.backup.getPathsConfig()))
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تحميل مواقع الحفظ')
    } finally {
      setPathsLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    void loadHistory()
    void loadPathsConfig()
  }, [loadHistory, loadPathsConfig])

  useEffect(() => {
    if (shopSettings.loading) return
    setShopName(shopSettings.shopName)
    setCurrencySymbol(shopSettings.currencySymbol)
    setShopTimezone(shopSettings.timezone)
  }, [
    shopSettings.currencySymbol,
    shopSettings.loading,
    shopSettings.shopName,
    shopSettings.timezone
  ])

  function handleLogout(): void {
    logout()
    navigate('/login')
  }

  // ⚠️ نجاح القناة ما بيعني نجاح المقصدين: كل مقصد إله حالته المستقلة بالنتيجة، فالتوست
  // بينبني من `local.status` و`onedrive.status` كل واحد لحاله - نفس منطق BackupModal القديم بالحرف
  async function handleRunNow(): Promise<void> {
    setRunning(true)
    setHistoryError(null)
    try {
      const result = unwrapOrThrow(await window.api.backup.runNow())
      setHistory(result.history)

      if (result.local.status === 'success') {
        showSuccess('تمت النسخة الاحتياطية المحلية')
      } else {
        showError(result.local.errorMessage ?? 'فشلت النسخة الاحتياطية المحلية')
      }

      if (result.onedrive.status === 'success') {
        showSuccess('تم النسخ إلى مجلد المزامنة؛ حالة الرفع السحابي غير معروفة')
      } else {
        showError(result.onedrive.errorMessage ?? 'فشل النسخ إلى الوجهة الثانوية')
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذّر تشغيل النسخ الاحتياطي'
      setHistoryError(message)
      showError(message)
    } finally {
      setRunning(false)
    }
  }

  async function handleChooseDir(destination: BackupDestination): Promise<void> {
    setBusyDestination(destination)
    try {
      const config = unwrapOrThrow(await window.api.backup.chooseDestinationDir(destination))
      setPathsConfig(config)
      if (config[destination].customDir) showSuccess('تم تحديث مجلد الحفظ')
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر اختيار المجلد')
    } finally {
      setBusyDestination(null)
    }
  }

  async function handleResetDir(destination: BackupDestination): Promise<void> {
    setBusyDestination(destination)
    try {
      const config = unwrapOrThrow(await window.api.backup.resetDestinationDir(destination))
      setPathsConfig(config)
      showSuccess('تمت إعادة المجلد للوضع الافتراضي')
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر إرجاع الإعداد الافتراضي')
    } finally {
      setBusyDestination(null)
    }
  }

  async function handleExport(): Promise<void> {
    setExporting(true)
    try {
      const result = unwrapOrThrow(await window.api.backup.exportToFile())
      if (!result.canceled) showSuccess('تم تصدير قاعدة البيانات بنجاح')
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير قاعدة البيانات')
    } finally {
      setExporting(false)
    }
  }

  // الاستيراد الفعلي يستبدل القاعدة كاملةً ثم يعيد تشغيل التطبيق من نفسه (main process) -
  // لو نجح، هذا الجزء من الواجهة أصلاً بينهدم قبل ما يوصله رد؛ setImporting(false) بيصير
  // بس بحالتي الإلغاء أو الفشل قبل الاستبدال (ملف غير صالح مثلًا)
  async function handleImportConfirmed(): Promise<void> {
    setImportConfirmOpen(false)
    setImporting(true)
    try {
      const result = unwrapOrThrow(await window.api.backup.importFromFile())
      if (result.canceled) setImporting(false)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر استيراد قاعدة البيانات')
      setImporting(false)
    }
  }

  async function handleOpenDiagnostics(): Promise<void> {
    try {
      unwrapOrThrow(await window.api.diagnostics.openFolder())
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر فتح مجلد التشخيص')
    }
  }

  async function handleSaveShopSettings(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setSavingShop(true)
    try {
      await shopSettings.save({ shopName, currencySymbol, timezone: shopTimezone })
      showSuccess('تم حفظ إعدادات المتجر')
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر حفظ إعدادات المتجر')
    } finally {
      setSavingShop(false)
    }
  }

  return (
    <div className="settings-page">
      <h1 className="settings-page__title">الإعدادات</h1>

      <section className="settings-section">
        <h2 className="settings-section__title">بيانات المتجر والعرض</h2>
        <form className="shop-settings" onSubmit={handleSaveShopSettings}>
          <label className="shop-settings__field">
            <span>اسم المتجر</span>
            <input
              value={shopName}
              onChange={(event) => setShopName(event.target.value)}
              maxLength={100}
              required
              disabled={shopSettings.loading || savingShop}
            />
          </label>
          <label className="shop-settings__field shop-settings__field--currency">
            <span>رمز العملة</span>
            <input
              value={currencySymbol}
              onChange={(event) => setCurrencySymbol(event.target.value)}
              maxLength={5}
              required
              disabled={shopSettings.loading || savingShop}
              aria-describedby="currency-symbol-hint"
            />
            <small id="currency-symbol-hint">مثال: ₪ أو $ أو JD</small>
          </label>
          <label className="shop-settings__field shop-settings__field--timezone">
            <span>المنطقة الزمنية</span>
            <input
              value={shopTimezone}
              onChange={(event) => setShopTimezone(event.target.value)}
              maxLength={100}
              required
              dir="ltr"
              disabled={shopSettings.loading || savingShop}
              aria-describedby="shop-timezone-hint"
            />
            <small id="shop-timezone-hint">IANA — مثل Asia/Hebron</small>
          </label>
          <button
            type="submit"
            className="shop-settings__save"
            disabled={shopSettings.loading || savingShop}
          >
            {savingShop ? 'جارٍ الحفظ...' : 'حفظ إعدادات المتجر'}
          </button>
        </form>
      </section>

      {/* ---- الحساب ---- */}
      <section className="settings-section">
        <h2 className="settings-section__title">الحساب</h2>
        <div className="settings-account">
          <div className="settings-account__info">
            <span>الحساب الحالي</span>
            <strong>{user?.full_name}</strong>
          </div>
          <div className="settings-account__actions">
            <button
              type="button"
              className="settings-account__password-btn"
              onClick={() => setPasswordModalOpen(true)}
            >
              تغيير كلمة السر
            </button>
            <button type="button" className="settings-account__logout-btn" onClick={handleLogout}>
              تسجيل خروج
            </button>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h2 className="settings-section__title">التشخيص والدعم</h2>
        <p className="backup__hint">
          يحتفظ التطبيق بسجل محلي محدود مع حجب كلمات السر والبيانات الحساسة. استخدمه عند طلب
          الدعم فقط.
        </p>
        <button type="button" className="data-transfer__export-btn" onClick={handleOpenDiagnostics}>
          فتح مجلد التشخيص
        </button>
      </section>

      {/* ---- النسخ الاحتياطي ---- */}
      <section className="settings-section">
        <h2 className="settings-section__title">النسخ الاحتياطي</h2>

        <div className="backup__cards">
          <div className="backup__card">
            <span className="backup__card-label">آخر نسخة محلية ناجحة</span>
            <span className="backup__card-value" id="backup-last-local">
              {history?.lastLocalSuccessAt ? formatDateTime(history.lastLocalSuccessAt) : '—'}
            </span>
          </div>
          <div className="backup__card">
            <span className="backup__card-label">آخر نسخ ناجح إلى مجلد المزامنة</span>
            <span className="backup__card-value" id="backup-last-onedrive">
              {history?.lastOneDriveSuccessAt ? formatDateTime(history.lastOneDriveSuccessAt) : '—'}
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
            نسخة تلقائية تصير مرة كل يوم عند تشغيل البرنامج، ونسخة تلقائية ثانية فور إقفال جرد
            اليوم من شاشة "الجرد اليومي". النسخة المحلية والوجهة الثانوية مستقلتان - فشل وحدة ما
            بيلغي نجاح التانية.
          </p>
        </div>

        {historyError && <div className="backup__error">{historyError}</div>}

        <h3 className="backup__section-title">مواقع الحفظ</h3>
        <p className="backup__hint">
          افتراضيًا: مجلد داخلي بجهاز الحاسوب للنسخة المحلية، ومجلد مزامنة مكتشف تلقائيًا
          للنسخة الثانية. بإمكانك اختيار أي مجلد آخر لكل وجهة (Google Drive، قرص خارجي، أي
          مجلد على الشبكة...) بدل الافتراضي.
        </p>
        {pathsLoading ? (
          <div className="backup__state">جارٍ التحميل...</div>
        ) : (
          <div className="backup-paths">
            {DESTINATIONS.map((destination) => {
              const info = pathsConfig?.[destination]
              const busy = busyDestination === destination
              return (
                <div className="backup-paths__row" key={destination}>
                  <div className="backup-paths__heading">
                    <span className="backup-paths__label">{DESTINATION_LABELS[destination]}</span>
                    {info?.customDir && <Badge label="مخصَّص" variant="neutral" />}
                  </div>
                  <div className="backup-paths__value" title={info?.effectiveDir ?? undefined}>
                    {info?.effectiveDir ?? 'غير متاح حاليًا'}
                  </div>
                  {info?.unavailableReason && (
                    <div className="backup-paths__warning">{info.unavailableReason}</div>
                  )}
                  <div className="backup-paths__actions">
                    <button
                      type="button"
                      className="backup-paths__choose-btn"
                      onClick={() => handleChooseDir(destination)}
                      disabled={busy}
                    >
                      اختيار مجلد...
                    </button>
                    {info?.customDir && (
                      <button
                        type="button"
                        className="backup-paths__reset-btn"
                        onClick={() => handleResetDir(destination)}
                        disabled={busy}
                      >
                        إرجاع للافتراضي
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <h3 className="backup__section-title">آخر {HISTORY_LIMIT} محاولات</h3>
        <div className="backup__table-wrap">
          {historyLoading ? (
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
      </section>

      {/* ---- استيراد وتصدير قاعدة البيانات ---- */}
      <section className="settings-section">
        <h2 className="settings-section__title">استيراد وتصدير قاعدة البيانات</h2>
        <p className="backup__hint">
          التصدير يحفظ نسخة كاملة من قاعدة البيانات الحالية بأي مكان تختاره (فلاشة، مجلد
          آخر...). الاستيراد يستبدل <strong>كل</strong> بيانات البرنامج الحالية بمحتوى ملف
          تختاره بالكامل - يُؤخذ نسخة احتياطية تلقائية من البيانات الحالية أولًا، ثم يُعاد
          تشغيل البرنامج فورًا.
        </p>
        <div className="data-transfer__actions">
          <button
            type="button"
            className="data-transfer__export-btn"
            onClick={handleExport}
            disabled={exporting || importing}
          >
            {exporting ? 'جارٍ التصدير...' : 'تصدير قاعدة البيانات'}
          </button>
          <button
            type="button"
            className="data-transfer__import-btn"
            onClick={() => setImportConfirmOpen(true)}
            disabled={exporting || importing}
          >
            {importing ? 'جارٍ الاستيراد...' : 'استيراد قاعدة البيانات'}
          </button>
        </div>
      </section>

      <ConfirmDialog
        isOpen={importConfirmOpen}
        message="سيتم استبدال كل بيانات البرنامج الحالية بالكامل بمحتوى الملف الذي ستختاره. سيُؤخذ نسخة احتياطية تلقائية من البيانات الحالية أولًا، ثم يُعاد تشغيل البرنامج. هل تريد المتابعة؟"
        onConfirm={handleImportConfirmed}
        onCancel={() => setImportConfirmOpen(false)}
      />

      <ChangePasswordModal
        user={passwordModalOpen && user ? user : null}
        onClose={() => setPasswordModalOpen(false)}
        onChanged={() => setPasswordModalOpen(false)}
      />
    </div>
  )
}
