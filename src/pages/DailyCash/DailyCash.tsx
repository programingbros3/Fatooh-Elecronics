import { useCallback, useEffect, useState } from 'react'
import Badge from '../../components/shared/Badge'
import ConfirmDialog from '../../components/shared/ConfirmDialog'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { unwrapOrThrow } from '../../utils/ipcResult'
import { formatCurrency, formatDate, formatDateTime } from '../../utils/format'
import type { DailyCashSummary } from '../../types/dailyCash'
import './DailyCash.css'

// تاريخ اليوم بصيغة YYYY-MM-DD بالتوقيت المحلي (مش toISOString اللي بيحوّل لـ UTC
// فبينزاح اليوم بالمناطق الزمنية السالبة) - نفس المرجع اللي بتبني فيه DateRangeFilter
// قيمها بشاشات التقارير
function todayLocal(): string {
  const now = new Date()
  const pad = (n: number): string => n.toString().padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

// شاشة الجرد اليومي - المستهلك الوحيد لجدول transactions بجهة القراءة.
//
// 🔒 ما في أي حساب لـ"المتوقع" بهذا الملف: كل الأرقام (المتوقع كاش/فيزا، تفصيل الحركة،
// مجموع السحوبات) بتيجي جاهزة من dailyCash:getSummary اللي بيحسبها من transactions
// حصرًا بالباك اند. المكوّن بيعرض بس، وبعد كل عملية كتابة بيستبدل حالته بالـ summary
// الراجعة من نفس القناة - فالمعروض دايمًا هو المحسوب بالسيرفر لا نسخة موازية.
export default function DailyCash(): JSX.Element {
  const { user } = useAuth()
  const { showSuccess, showError } = useToast()

  const [date, setDate] = useState<string>(todayLocal)
  const [summary, setSummary] = useState<DailyCashSummary | null>(null)
  const [loading, setLoading] = useState(false)

  // الكاش الافتتاحي
  const [openingCash, setOpeningCash] = useState('')
  const [openingError, setOpeningError] = useState<string | null>(null)
  const [savingOpening, setSavingOpening] = useState(false)

  // سحب كاش
  const [withdrawalAmount, setWithdrawalAmount] = useState('')
  const [withdrawalReason, setWithdrawalReason] = useState('')
  const [withdrawalError, setWithdrawalError] = useState<string | null>(null)
  const [addingWithdrawal, setAddingWithdrawal] = useState(false)

  // الإقفال
  const [actualCash, setActualCash] = useState('')
  const [actualVisa, setActualVisa] = useState('')
  const [note, setNote] = useState('')
  const [closeError, setCloseError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [closing, setClosing] = useState(false)

  // كل تغيير تاريخ يعيد ضبط الشاشة بالكامل: القيم المكتوبة تخص يومًا واحدًا بعينه
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setOpeningError(null)
    setWithdrawalError(null)
    setCloseError(null)
    setWithdrawalAmount('')
    setWithdrawalReason('')

    window.api.dailyCash
      .getSummary(date)
      .then((result) => {
        if (cancelled) return
        const data = unwrapOrThrow(result)
        setSummary(data)
        setOpeningCash(data.openingCash > 0 ? String(data.openingCash) : '')
        setActualCash(data.count?.actual_cash != null ? String(data.count.actual_cash) : '')
        setActualVisa(data.count?.actual_visa != null ? String(data.count.actual_visa) : '')
        setNote(data.count?.note ?? '')
      })
      .catch((err) => {
        if (cancelled) return
        setSummary(null)
        showError(err instanceof Error ? err.message : 'تعذّر تحميل جرد اليوم')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [date, showError])

  // كل عملية كتابة ناجحة تستبدل حالة الشاشة بالـ summary العائدة من الباك اند (نفس نمط
  // مودالات الصيانة والمبيعات)، وتمسح أخطاء المحاولات السابقة حتى ما يضل شريط خطأ قديم
  // معلّقًا بعد نجاح العملية أو بعد الإقفال
  const applySummary = useCallback((data: DailyCashSummary) => {
    setSummary(data)
    setOpeningCash(data.openingCash > 0 ? String(data.openingCash) : '')
    setOpeningError(null)
    setWithdrawalError(null)
    setCloseError(null)
  }, [])

  async function handleSaveOpening(): Promise<void> {
    const value = Number(openingCash)
    if (openingCash.trim() === '' || !Number.isFinite(value) || value < 0) {
      setOpeningError('الكاش الافتتاحي لازم يكون رقم صفر أو أكثر')
      return
    }

    setOpeningError(null)
    setSavingOpening(true)
    try {
      applySummary(unwrapOrThrow(await window.api.dailyCash.setOpeningCash(date, value)))
      showSuccess('تم حفظ الكاش الافتتاحي')
    } catch (err) {
      setOpeningError(err instanceof Error ? err.message : 'تعذّر حفظ الكاش الافتتاحي')
    } finally {
      setSavingOpening(false)
    }
  }

  async function handleAddWithdrawal(): Promise<void> {
    const value = Number(withdrawalAmount)
    if (withdrawalAmount.trim() === '' || !Number.isFinite(value) || value <= 0) {
      setWithdrawalError('مبلغ السحب لازم يكون رقم أكبر من صفر')
      return
    }

    setWithdrawalError(null)
    setAddingWithdrawal(true)
    try {
      const data = unwrapOrThrow(
        await window.api.dailyCash.addWithdrawal(date, {
          amount: value,
          reason: withdrawalReason.trim() || null
        })
      )
      applySummary(data)
      setWithdrawalAmount('')
      setWithdrawalReason('')
      showSuccess(`تم تسجيل سحب ${formatCurrency(value)}`)
    } catch (err) {
      setWithdrawalError(err instanceof Error ? err.message : 'تعذّر تسجيل السحب')
    } finally {
      setAddingWithdrawal(false)
    }
  }

  // نفس فحوصات الباك اند حرفيًا، فالمستخدم بيشوفها بدون رحلة للسيرفر - لكن الحارس
  // الفعلي لإلزامية الملاحظة يبقى بـ dailyCash:closeDay لا هون
  function validateClose(): string | null {
    if (!summary) return null

    if (actualCash.trim() === '') return 'الكاش الفعلي إلزامي'
    const cash = Number(actualCash)
    if (!Number.isFinite(cash) || cash < 0) return 'الكاش الفعلي لازم يكون رقم صفر أو أكثر'

    if (actualVisa.trim() === '') return 'الفيزا الفعلية إلزامية'
    const visa = Number(actualVisa)
    if (!Number.isFinite(visa) || visa < 0) return 'الفيزا الفعلية لازم تكون رقم صفر أو أكثر'

    if (hasDifference && note.trim() === '') {
      return 'في فرق بالجرد - لازم تكتب ملاحظة تفسّر الفرق قبل الحفظ'
    }

    return null
  }

  function handleCloseClick(): void {
    const error = validateClose()
    setCloseError(error)
    if (error) return
    setConfirmOpen(true)
  }

  async function handleConfirmClose(): Promise<void> {
    setConfirmOpen(false)
    setClosing(true)
    setCloseError(null)

    try {
      const data = unwrapOrThrow(
        await window.api.dailyCash.closeDay(date, {
          opening_cash: Number(openingCash) || 0,
          actual_cash: Number(actualCash),
          actual_visa: Number(actualVisa),
          note: note.trim() || null,
          closed_by: user?.id
        })
      )
      applySummary(data)
      showSuccess('تم إقفال جرد اليوم')
    } catch (err) {
      setCloseError(err instanceof Error ? err.message : 'تعذّر إقفال الجرد')
    } finally {
      setClosing(false)
    }
  }

  const isClosed = summary?.isClosed ?? false
  const expectedCash = summary?.expectedCash ?? 0
  const expectedVisa = summary?.expectedVisa ?? 0

  // الفرق المعروض قبل الحفظ يُحسب من "المتوقع" القادم من الباك اند ناقص ما كتبه المستخدم -
  // هذا طرح بسيط للعرض فقط، والقيمة المخزَّنة بقاعدة البيانات يحسبها الباك اند من جديد
  const cashDifference =
    actualCash.trim() === '' || !Number.isFinite(Number(actualCash))
      ? null
      : Math.round((Number(actualCash) - expectedCash) * 100) / 100
  const visaDifference =
    actualVisa.trim() === '' || !Number.isFinite(Number(actualVisa))
      ? null
      : Math.round((Number(actualVisa) - expectedVisa) * 100) / 100
  const hasDifference = (cashDifference ?? 0) !== 0 || (visaDifference ?? 0) !== 0

  return (
    <div className="daily-cash">
      <h1 className="daily-cash__title">الجرد اليومي</h1>

      <div className="daily-cash__toolbar">
        <label className="daily-cash__date">
          <span>تاريخ الجرد</span>
          <input
            id="daily-cash-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        {isClosed && summary?.count?.closed_at && (
          <Badge label={`مُقفل - ${formatDateTime(summary.count.closed_at)}`} variant="neutral" />
        )}
      </div>

      {loading ? (
        <div className="daily-cash__state">جارٍ التحميل...</div>
      ) : !summary ? (
        <div className="daily-cash__state">لا يوجد نتائج</div>
      ) : (
        <>
          {/* ---- الكاش الافتتاحي ---- */}
          <section className="daily-cash__section">
            <h2 className="daily-cash__section-title">الكاش الافتتاحي</h2>
            {isClosed ? (
              <div className="daily-cash__readonly">
                <span>الكاش الافتتاحي المسجَّل</span>
                <strong>{formatCurrency(summary.openingCash)}</strong>
              </div>
            ) : (
              <div className="daily-cash__inline-form">
                <div className="daily-cash__field">
                  <label htmlFor="daily-cash-opening">المبلغ الموجود بالدرج أول اليوم</label>
                  <input
                    id="daily-cash-opening"
                    type="number"
                    min="0"
                    step="0.01"
                    value={openingCash}
                    onChange={(e) => setOpeningCash(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="daily-cash__save-btn"
                  onClick={handleSaveOpening}
                  disabled={savingOpening}
                >
                  {savingOpening ? 'جارٍ الحفظ...' : 'حفظ الكاش الافتتاحي'}
                </button>
              </div>
            )}
            <p className="daily-cash__hint">
              بينضاف للكاش المتوقع بالدرج، وبينقفل عن التعديل بعد إقفال جرد اليوم.
            </p>
            {openingError && <div className="daily-cash__error">{openingError}</div>}
          </section>

          {/* ---- المتوقع ---- */}
          <section className="daily-cash__section">
            <h2 className="daily-cash__section-title">المتوقع</h2>
            <div className="daily-cash__cards">
              <div className="daily-cash__card daily-cash__card--cash">
                <span className="daily-cash__card-label">كاش متوقع بالدرج</span>
                <span className="daily-cash__card-value" id="expected-cash">
                  {formatCurrency(summary.expectedCash)}
                </span>
              </div>
              <div className="daily-cash__card daily-cash__card--visa">
                <span className="daily-cash__card-label">فيزا متوقعة</span>
                <span className="daily-cash__card-value" id="expected-visa">
                  {formatCurrency(summary.expectedVisa)}
                </span>
              </div>
            </div>

            <table className="daily-cash__breakdown">
              <thead>
                <tr>
                  <th>البند</th>
                  <th>كاش</th>
                  <th>فيزا</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>الكاش الافتتاحي</td>
                  <td>{formatCurrency(summary.openingCash)}</td>
                  <td>—</td>
                </tr>
                <tr>
                  <td>مبيعات</td>
                  <td>{formatCurrency(summary.movement.salesCash)}</td>
                  <td>{formatCurrency(summary.movement.salesVisa)}</td>
                </tr>
                <tr>
                  <td>مرتجعات (تُطرح)</td>
                  <td className="daily-cash__negative">
                    {formatCurrency(-summary.movement.returnsCash)}
                  </td>
                  <td className="daily-cash__negative">
                    {formatCurrency(-summary.movement.returnsVisa)}
                  </td>
                </tr>
                <tr>
                  <td>تسليمات صيانة</td>
                  <td>{formatCurrency(summary.movement.maintenanceCash)}</td>
                  <td>{formatCurrency(summary.movement.maintenanceVisa)}</td>
                </tr>
                <tr>
                  <td>سحوبات الكاش (تُطرح)</td>
                  <td className="daily-cash__negative">
                    {formatCurrency(-summary.withdrawalsTotal)}
                  </td>
                  <td>—</td>
                </tr>
              </tbody>
            </table>
            <p className="daily-cash__hint">
              كل هذه الأرقام محسوبة من سجل الحركات (`transactions`) لتاريخ{' '}
              {formatDate(date, 'long')} - المرتجعات وحدها هي اللي بتُطرح، والفيزا ما بتنسحب
              من الدرج فما بتتأثر بالسحوبات.
            </p>
          </section>

          {/* ---- سحوبات الكاش ---- */}
          <section className="daily-cash__section">
            <h2 className="daily-cash__section-title">سحوبات الكاش</h2>

            {!isClosed && (
              <div className="daily-cash__inline-form">
                <div className="daily-cash__field">
                  <label htmlFor="withdrawal-amount">المبلغ</label>
                  <input
                    id="withdrawal-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={withdrawalAmount}
                    onChange={(e) => setWithdrawalAmount(e.target.value)}
                  />
                </div>
                <div className="daily-cash__field daily-cash__field--grow">
                  <label htmlFor="withdrawal-reason">الملاحظة (اختيارية)</label>
                  <input
                    id="withdrawal-reason"
                    type="text"
                    value={withdrawalReason}
                    onChange={(e) => setWithdrawalReason(e.target.value)}
                    placeholder="مثال: دفع فاتورة كهرباء"
                  />
                </div>
                <button
                  type="button"
                  className="daily-cash__save-btn"
                  onClick={handleAddWithdrawal}
                  disabled={addingWithdrawal}
                >
                  {addingWithdrawal ? 'جارٍ التسجيل...' : 'تسجيل سحب'}
                </button>
              </div>
            )}

            {withdrawalError && <div className="daily-cash__error">{withdrawalError}</div>}

            {summary.withdrawals.length === 0 ? (
              <div className="daily-cash__empty">ما في سحوبات مسجّلة لهذا اليوم</div>
            ) : (
              <table className="daily-cash__table">
                <thead>
                  <tr>
                    <th>الوقت</th>
                    <th>المبلغ</th>
                    <th>الملاحظة</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.withdrawals.map((withdrawal) => (
                    <tr key={withdrawal.id}>
                      <td>{formatDateTime(withdrawal.created_at)}</td>
                      <td>{formatCurrency(withdrawal.amount)}</td>
                      <td>{withdrawal.reason ?? '—'}</td>
                    </tr>
                  ))}
                  <tr className="daily-cash__table-total">
                    <td>المجموع</td>
                    <td>{formatCurrency(summary.withdrawalsTotal)}</td>
                    <td>—</td>
                  </tr>
                </tbody>
              </table>
            )}
          </section>

          {/* ---- الإقفال ---- */}
          <section className="daily-cash__section">
            <h2 className="daily-cash__section-title">إقفال الجرد</h2>

            {isClosed && summary.count ? (
              <div className="daily-cash__closed-summary">
                <div className="daily-cash__readonly">
                  <span>كاش متوقع</span>
                  <strong>{formatCurrency(summary.count.expected_cash ?? 0)}</strong>
                </div>
                <div className="daily-cash__readonly">
                  <span>كاش فعلي</span>
                  <strong>{formatCurrency(summary.count.actual_cash ?? 0)}</strong>
                </div>
                <div
                  className={`daily-cash__readonly${
                    (summary.count.difference_cash ?? 0) !== 0 ? ' daily-cash__readonly--diff' : ''
                  }`}
                >
                  <span>فرق الكاش</span>
                  <strong>{formatCurrency(summary.count.difference_cash ?? 0)}</strong>
                </div>
                <div className="daily-cash__readonly">
                  <span>فيزا متوقعة</span>
                  <strong>{formatCurrency(summary.count.expected_visa ?? 0)}</strong>
                </div>
                <div className="daily-cash__readonly">
                  <span>فيزا فعلية</span>
                  <strong>{formatCurrency(summary.count.actual_visa ?? 0)}</strong>
                </div>
                <div
                  className={`daily-cash__readonly${
                    (summary.count.difference_visa ?? 0) !== 0 ? ' daily-cash__readonly--diff' : ''
                  }`}
                >
                  <span>فرق الفيزا</span>
                  <strong>{formatCurrency(summary.count.difference_visa ?? 0)}</strong>
                </div>
                {summary.count.note && (
                  <div className="daily-cash__closed-note">
                    <span>ملاحظة الفرق</span>
                    <p>{summary.count.note}</p>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="daily-cash__inline-form">
                  <div className="daily-cash__field">
                    <label htmlFor="actual-cash">الكاش الفعلي (العدّ اليدوي)</label>
                    <input
                      id="actual-cash"
                      type="number"
                      min="0"
                      step="0.01"
                      value={actualCash}
                      onChange={(e) => setActualCash(e.target.value)}
                    />
                  </div>
                  <div className="daily-cash__field">
                    <label htmlFor="actual-visa">الفيزا الفعلية (كشف الجهاز)</label>
                    <input
                      id="actual-visa"
                      type="number"
                      min="0"
                      step="0.01"
                      value={actualVisa}
                      onChange={(e) => setActualVisa(e.target.value)}
                    />
                  </div>
                </div>

                <div className="daily-cash__cards">
                  <div
                    className={`daily-cash__card daily-cash__card--diff${
                      (cashDifference ?? 0) !== 0 ? ' daily-cash__card--danger' : ''
                    }`}
                  >
                    <span className="daily-cash__card-label">فرق الكاش (الفعلي − المتوقع)</span>
                    <span className="daily-cash__card-value" id="difference-cash">
                      {cashDifference === null ? '—' : formatCurrency(cashDifference)}
                    </span>
                  </div>
                  <div
                    className={`daily-cash__card daily-cash__card--diff${
                      (visaDifference ?? 0) !== 0 ? ' daily-cash__card--danger' : ''
                    }`}
                  >
                    <span className="daily-cash__card-label">فرق الفيزا (الفعلي − المتوقع)</span>
                    <span className="daily-cash__card-value" id="difference-visa">
                      {visaDifference === null ? '—' : formatCurrency(visaDifference)}
                    </span>
                  </div>
                </div>

                {hasDifference && (
                  <div className="daily-cash__warning" id="difference-warning">
                    في فرق بين الفعلي والمتوقع - لازم تكتب ملاحظة تفسّره قبل ما تقدر تحفظ.
                  </div>
                )}

                <div className="daily-cash__field daily-cash__field--grow">
                  <label htmlFor="daily-cash-note">
                    ملاحظة الفرق
                    {hasDifference ? (
                      <span className="daily-cash__required"> (إلزامية)</span>
                    ) : (
                      <span className="daily-cash__optional"> (اختيارية)</span>
                    )}
                  </label>
                  <textarea
                    id="daily-cash-note"
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className={hasDifference ? 'daily-cash__textarea--required' : undefined}
                    placeholder={
                      hasDifference ? 'اشرح سبب الفرق' : 'أي ملاحظة على جرد اليوم (اختياري)'
                    }
                  />
                </div>

                {closeError && <div className="daily-cash__error">{closeError}</div>}

                <div className="daily-cash__actions">
                  <button
                    type="button"
                    className="daily-cash__close-btn"
                    onClick={handleCloseClick}
                    disabled={closing}
                  >
                    {closing ? 'جارٍ الحفظ...' : 'حفظ وإقفال الجرد'}
                  </button>
                </div>
              </>
            )}
          </section>
        </>
      )}

      <ConfirmDialog
        isOpen={confirmOpen}
        message={`رح ينقفل جرد ${formatDate(date, 'long')} نهائيًا: كاش فعلي ${formatCurrency(
          Number(actualCash) || 0
        )} (فرق ${formatCurrency(cashDifference ?? 0)}) وفيزا فعلية ${formatCurrency(
          Number(actualVisa) || 0
        )} (فرق ${formatCurrency(
          visaDifference ?? 0
        )}). ما بينعدّل بعدها ولا بينضاف عليه سحوبات. متأكد؟`}
        onConfirm={handleConfirmClose}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  )
}
