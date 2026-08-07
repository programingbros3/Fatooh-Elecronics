import { useCallback, useEffect, useState } from 'react'
import { usePersistedState } from '../../hooks/usePersistedState'
import Badge from '../../components/shared/Badge'
import ConfirmDialog from '../../components/shared/ConfirmDialog'
import { useToast } from '../../context/ToastContext'
import { unwrapOrThrow } from '../../utils/ipcResult'
import { formatCurrency, formatDate, formatDateTime } from '../../utils/format'
import type { DailyCashSummary } from '../../types/dailyCash'
import './DailyCash.css'

function todayLocal(): string {
  const now = new Date()
  const pad = (n: number): string => n.toString().padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function differenceText(value: number): string {
  if (value === 0) return `${formatCurrency(0)} (مطابق)`
  return `${value > 0 ? '+' : ''}${formatCurrency(value)} (${value > 0 ? 'زيادة' : 'نقص'})`
}

function differenceClass(value: number | null): string {
  if (value === null || value === 0) return 'daily-cash__card--balanced'
  return value > 0 ? 'daily-cash__card--surplus' : 'daily-cash__card--shortage'
}

export default function DailyCash(): React.JSX.Element {
  const { showSuccess, showError } = useToast()

  const [date, setDate] = usePersistedState<string>('dailyCash:date', todayLocal())
  const [summary, setSummary] = useState<DailyCashSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [openingCash, setOpeningCash] = useState('')
  const [openingError, setOpeningError] = useState<string | null>(null)
  const [savingOpening, setSavingOpening] = useState(false)
  const [openingDay, setOpeningDay] = useState(false)
  const [withdrawalAmount, setWithdrawalAmount] = useState('')
  const [withdrawalReason, setWithdrawalReason] = useState('')
  const [withdrawalError, setWithdrawalError] = useState<string | null>(null)
  const [addingWithdrawal, setAddingWithdrawal] = useState(false)
  const [actualCash, setActualCash] = useState('')
  const [actualVisa, setActualVisa] = useState('')
  const [note, setNote] = useState('')
  const [revisionReason, setRevisionReason] = useState('')
  const [settlementError, setSettlementError] = useState<string | null>(null)
  const [editingClosed, setEditingClosed] = useState(false)
  const [confirmAction, setConfirmAction] = useState<'close' | 'update' | 'void-withdrawal' | null>(null)
  const [withdrawalToVoid, setWithdrawalToVoid] = useState<number | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [savingSettlement, setSavingSettlement] = useState(false)

  const hydrateForm = useCallback((data: DailyCashSummary) => {
    setSummary(data)
    setOpeningCash(data.count ? String(data.openingCash) : '')
    setActualCash(data.count?.actual_cash != null ? String(data.count.actual_cash) : '')
    setActualVisa(data.count?.actual_visa != null ? String(data.count.actual_visa) : '')
    setNote(data.count?.note ?? '')
    setOpeningError(null)
    setWithdrawalError(null)
    setSettlementError(null)
    setRevisionReason('')
  }, [date, setDate])

  // عند دخول الشاشة نعرض الجلسة المفتوحة حتى لو كان اسمها تاريخ أمس.
  useEffect(() => {
    let cancelled = false
    window.api.dailyCash
      .getActiveSummary()
      .then((result) => {
        const active = unwrapOrThrow(result)
        if (!cancelled && active && active.date !== date) setDate(active.date)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!date) return
    let cancelled = false
    setLoading(true)
    setEditingClosed(false)
    setWithdrawalAmount('')
    setWithdrawalReason('')

    window.api.dailyCash
      .getSummary(date)
      .then((result) => {
        if (!cancelled) hydrateForm(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        setSummary(null)
        showError(err instanceof Error ? err.message : 'تعذّر تحميل الجرد')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [date, hydrateForm, showError])

  function validOpeningCash(): number | null {
    const value = Number(openingCash)
    if (openingCash.trim() === '' || !Number.isFinite(value) || value < 0) {
      setOpeningError('الكاش الافتتاحي لازم يكون رقم صفر أو أكثر')
      return null
    }
    return value
  }

  async function handleOpenDay(): Promise<void> {
    const value = validOpeningCash()
    if (value === null) return
    setOpeningDay(true)
    try {
      hydrateForm(
        unwrapOrThrow(
          await window.api.dailyCash.openDay(date, {
            opening_cash: value,
          })
        )
      )
      showSuccess(`تم فتح جرد ${formatDate(date, 'long')}`)
    } catch (err) {
      setOpeningError(err instanceof Error ? err.message : 'تعذّر فتح الجرد')
    } finally {
      setOpeningDay(false)
    }
  }

  async function handleSaveOpening(): Promise<void> {
    const value = validOpeningCash()
    if (value === null) return
    setSavingOpening(true)
    try {
      hydrateForm(unwrapOrThrow(await window.api.dailyCash.setOpeningCash(date, value)))
      showSuccess('تم تحديث الكاش الافتتاحي')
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
      hydrateForm(
        unwrapOrThrow(
          await window.api.dailyCash.addWithdrawal(date, {
            amount: value,
            reason: withdrawalReason.trim() || null
          })
        )
      )
      setWithdrawalAmount('')
      setWithdrawalReason('')
      showSuccess(`تم تسجيل سحب ${formatCurrency(value)}`)
    } catch (err) {
      setWithdrawalError(err instanceof Error ? err.message : 'تعذّر تسجيل السحب')
    } finally {
      setAddingWithdrawal(false)
    }
  }

  const enteredOpening = Number(openingCash)
  const expectedCashForForm = summary
    ? roundMoney(
        summary.expectedCash -
          summary.openingCash +
          (openingCash.trim() !== '' && Number.isFinite(enteredOpening)
            ? enteredOpening
            : summary.openingCash)
      )
    : 0
  const expectedVisaForForm = summary?.expectedVisa ?? 0
  const cashDifference =
    actualCash.trim() === '' || !Number.isFinite(Number(actualCash))
      ? null
      : roundMoney(Number(actualCash) - expectedCashForForm)
  const visaDifference =
    actualVisa.trim() === '' || !Number.isFinite(Number(actualVisa))
      ? null
      : roundMoney(Number(actualVisa) - expectedVisaForForm)
  const hasDifference = (cashDifference ?? 0) !== 0 || (visaDifference ?? 0) !== 0

  function validateSettlement(): string | null {
    if (validOpeningCash() === null) return 'راجع قيمة الكاش الافتتاحي'
    if (actualCash.trim() === '') return 'الكاش الفعلي إلزامي'
    if (!Number.isFinite(Number(actualCash)) || Number(actualCash) < 0) {
      return 'الكاش الفعلي لازم يكون رقم صفر أو أكثر'
    }
    if (actualVisa.trim() === '') return 'الفيزا الفعلية إلزامية'
    if (!Number.isFinite(Number(actualVisa)) || Number(actualVisa) < 0) {
      return 'الفيزا الفعلية لازم تكون رقم صفر أو أكثر'
    }
    if (hasDifference && note.trim() === '') {
      return 'في فرق بالجرد - لازم تكتب ملاحظة تفسّر الفرق قبل الحفظ'
    }
    return null
  }

  function requestSettlement(action: 'close' | 'update'): void {
    const error =
      action === 'update' && revisionReason.trim().length === 0
        ? 'سبب تعديل التسوية التاريخية إلزامي'
        : validateSettlement()
    setSettlementError(error)
    if (!error) setConfirmAction(action)
  }

  async function handleConfirmSettlement(): Promise<void> {
    const action = confirmAction
    if (!action) return
    setConfirmAction(null)
    setSavingSettlement(true)
    setSettlementError(null)
    try {
      if (action === 'void-withdrawal') {
        if (withdrawalToVoid === null) return
        hydrateForm(
          unwrapOrThrow(
            await window.api.dailyCash.voidWithdrawal(
              date,
              withdrawalToVoid,
              voidReason.trim()
            )
          )
        )
        setWithdrawalToVoid(null)
        setVoidReason('')
        showSuccess('تم إلغاء السحبة مع إبقائها في سجل التدقيق')
        return
      }

      const payload = {
        opening_cash: Number(openingCash),
        actual_cash: Number(actualCash),
        actual_visa: Number(actualVisa),
        note: note.trim() || null
      }
      const data =
        action === 'close'
          ? unwrapOrThrow(
              await window.api.dailyCash.closeDay(date, payload)
            )
          : unwrapOrThrow(
              await window.api.dailyCash.updateClosedDay(date, {
                ...payload,
                revision_reason: revisionReason.trim()
              })
            )
      hydrateForm(data)
      setEditingClosed(false)
      showSuccess(action === 'close' ? 'تم إقفال الجرد' : 'تم تحديث الجرد التاريخي')
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذّر حفظ الجرد'
      if (action === 'void-withdrawal') setWithdrawalError(message)
      else setSettlementError(message)
    } finally {
      if (action === 'void-withdrawal') setWithdrawalToVoid(null)
      setSavingSettlement(false)
    }
  }

  const isOpen = summary?.status === 'open'
  const isClosed = summary?.status === 'closed'
  const canEditOpening = isOpen || editingClosed

  return (
    <div className="daily-cash">
      <h1 className="daily-cash__title">الجرد</h1>

      <div className="daily-cash__toolbar">
        <label className="daily-cash__date">
          <span>اسم الجرد (تاريخ الفتح)</span>
          <input
            id="daily-cash-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>

        {summary?.status === 'open' && summary.count?.opened_at && (
          <Badge label={`مفتوح منذ ${formatDateTime(summary.count.opened_at)}`} variant="success" />
        )}
        {isClosed && summary?.count?.closed_at && (
          <Badge label={`مُقفل ${formatDateTime(summary.count.closed_at)}`} variant="neutral" />
        )}
        {summary?.status === 'not_opened' && <Badge label="غير مفتوح" variant="warning" />}

        {summary?.activeSessionDate && summary.activeSessionDate !== date && (
          <button
            type="button"
            className="daily-cash__link-btn"
            onClick={() => setDate(summary.activeSessionDate as string)}
          >
            عرض الجرد المفتوح ({formatDate(summary.activeSessionDate)})
          </button>
        )}
      </div>

      {loading ? (
        <div className="daily-cash__state">جارٍ التحميل...</div>
      ) : !summary ? (
        <div className="daily-cash__state">تعذّر تحميل الجرد</div>
      ) : summary.status === 'not_opened' ? (
        <section className="daily-cash__section daily-cash__start-section">
          <h2 className="daily-cash__section-title">
            {date === todayLocal() ? 'فتح جرد جديد' : 'لا يوجد جرد بهذا التاريخ'}
          </h2>
          {date !== todayLocal() ? (
            <>
              <p className="daily-cash__hint daily-cash__hint--prominent">
                يمكنك تعديل أي جرد تاريخي محفوظ باختياره من الأعلى. هذا التاريخ لا يحتوي على
                جرد محفوظ، وفتح الجرد الجديد يكون باسم تاريخ اليوم فقط.
              </p>
              <button type="button" className="daily-cash__link-btn" onClick={() => setDate(todayLocal())}>
                الانتقال إلى اليوم
              </button>
            </>
          ) : summary.activeSessionDate ? (
            <div className="daily-cash__warning">
              يوجد جرد مفتوح باسم {formatDate(summary.activeSessionDate, 'long')}. يجب إقفاله قبل
              فتح جرد جديد.
            </div>
          ) : (
            <>
              <p className="daily-cash__hint daily-cash__hint--prominent">
                بعد الفتح ستُربط كل المبيعات والمرتجعات وتحصيلات الصيانة بهذه الجلسة، حتى لو
                استمرت بعد منتصف الليل. لن تُقفل إلا بكبسة المستخدم.
              </p>
              <div className="daily-cash__inline-form">
                <div className="daily-cash__field">
                  <label htmlFor="daily-cash-opening">الكاش الموجود بالدرج عند الفتح</label>
                  <input
                    id="daily-cash-opening"
                    type="number"
                    min="0"
                    step="0.01"
                    value={openingCash}
                    onChange={(e) => setOpeningCash(e.target.value)}
                    autoFocus
                  />
                </div>
                <button
                  type="button"
                  className="daily-cash__open-btn"
                  onClick={handleOpenDay}
                  disabled={openingDay}
                >
                  {openingDay ? 'جارٍ الفتح...' : 'فتح الجرد الآن'}
                </button>
              </div>
            </>
          )}
          {openingError && <div className="daily-cash__error">{openingError}</div>}
        </section>
      ) : (
        <>
          <section className="daily-cash__section">
            <div className="daily-cash__section-heading">
              <h2 className="daily-cash__section-title">الكاش الافتتاحي</h2>
              {isClosed && !editingClosed && (
                <button
                  type="button"
                  className="daily-cash__edit-btn"
                  onClick={() => {
                    setRevisionReason('')
                    setEditingClosed(true)
                  }}
                >
                  تعديل هذا الجرد
                </button>
              )}
            </div>
            {canEditOpening ? (
              <div className="daily-cash__inline-form">
                <div className="daily-cash__field">
                  <label htmlFor="daily-cash-opening">المبلغ الموجود بالدرج عند الفتح</label>
                  <input
                    id="daily-cash-opening"
                    type="number"
                    min="0"
                    step="0.01"
                    value={openingCash}
                    onChange={(e) => setOpeningCash(e.target.value)}
                  />
                </div>
                {isOpen && (
                  <button
                    type="button"
                    className="daily-cash__save-btn"
                    onClick={handleSaveOpening}
                    disabled={savingOpening}
                  >
                    {savingOpening ? 'جارٍ الحفظ...' : 'تحديث الكاش الافتتاحي'}
                  </button>
                )}
              </div>
            ) : (
              <div className="daily-cash__readonly">
                <span>الكاش الافتتاحي المسجّل</span>
                <strong>{formatCurrency(summary.openingCash)}</strong>
              </div>
            )}
            {openingError && <div className="daily-cash__error">{openingError}</div>}
          </section>

          <section className="daily-cash__section">
            <h2 className="daily-cash__section-title">الحركة والمتوقع</h2>
            <div className="daily-cash__cards">
              <div className="daily-cash__card daily-cash__card--cash">
                <span className="daily-cash__card-label">كاش متوقع بالدرج</span>
                <span className="daily-cash__card-value" id="expected-cash">
                  {formatCurrency(editingClosed ? expectedCashForForm : summary.expectedCash)}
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
                <tr><th>البند</th><th>كاش</th><th>فيزا</th></tr>
              </thead>
              <tbody>
                <tr><td>الكاش الافتتاحي</td><td>{formatCurrency(editingClosed && Number.isFinite(enteredOpening) ? enteredOpening : summary.openingCash)}</td><td>—</td></tr>
                <tr><td>مبيعات</td><td>{formatCurrency(summary.movement.salesCash)}</td><td>{formatCurrency(summary.movement.salesVisa)}</td></tr>
                <tr><td>مرتجعات (تُطرح)</td><td className="daily-cash__negative">{formatCurrency(-summary.movement.returnsCash)}</td><td className="daily-cash__negative">{formatCurrency(-summary.movement.returnsVisa)}</td></tr>
                <tr><td>تسليمات صيانة</td><td>{formatCurrency(summary.movement.maintenanceCash)}</td><td>{formatCurrency(summary.movement.maintenanceVisa)}</td></tr>
                <tr><td>سحوبات الكاش (تُطرح)</td><td className="daily-cash__negative">{formatCurrency(-summary.withdrawalsTotal)}</td><td>—</td></tr>
              </tbody>
            </table>
            <p className="daily-cash__hint">
              الحركات مرتبطة بجلسة جرد {formatDate(date, 'long')} نفسها، وليست بتاريخ الساعة.
            </p>
          </section>

          <section className="daily-cash__section">
            <h2 className="daily-cash__section-title">سحوبات الكاش</h2>
            {isOpen && (
              <div className="daily-cash__inline-form">
                <div className="daily-cash__field">
                  <label htmlFor="withdrawal-amount">المبلغ</label>
                  <input id="withdrawal-amount" type="number" min="0" step="0.01" value={withdrawalAmount} onChange={(e) => setWithdrawalAmount(e.target.value)} />
                </div>
                <div className="daily-cash__field daily-cash__field--grow">
                  <label htmlFor="withdrawal-reason">الملاحظة (اختيارية)</label>
                  <input id="withdrawal-reason" type="text" value={withdrawalReason} onChange={(e) => setWithdrawalReason(e.target.value)} placeholder="مثال: دفع فاتورة كهرباء" />
                </div>
                <button type="button" className="daily-cash__save-btn" onClick={handleAddWithdrawal} disabled={addingWithdrawal}>
                  {addingWithdrawal ? 'جارٍ التسجيل...' : 'تسجيل سحب'}
                </button>
              </div>
            )}
            {withdrawalError && <div className="daily-cash__error">{withdrawalError}</div>}
            {summary.withdrawals.length === 0 ? (
              <div className="daily-cash__empty">لا توجد سحوبات مسجّلة</div>
            ) : (
              <table className="daily-cash__table">
                <thead><tr><th>الوقت</th><th>المبلغ</th><th>الملاحظة</th>{isOpen && <th>إجراء</th>}</tr></thead>
                <tbody>
                  {summary.withdrawals.map((withdrawal) => (
                    <tr key={withdrawal.id}>
                      <td>{formatDateTime(withdrawal.created_at)}</td>
                      <td>{formatCurrency(withdrawal.amount)}</td>
                      <td>{withdrawal.reason ?? '—'}</td>
                      {isOpen && (
                        <td>
                          <button
                            type="button"
                            className="daily-cash__void-btn"
                            onClick={() => {
                              setWithdrawalToVoid(withdrawal.id)
                              setVoidReason('')
                              setConfirmAction('void-withdrawal')
                            }}
                          >
                            إلغاء
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  <tr className="daily-cash__table-total"><td>المجموع</td><td>{formatCurrency(summary.withdrawalsTotal)}</td><td>—</td>{isOpen && <td>—</td>}</tr>
                </tbody>
              </table>
            )}
          </section>

          <section className="daily-cash__section">
            <h2 className="daily-cash__section-title">
              {editingClosed ? 'تعديل تسوية الجرد التاريخي' : isClosed ? 'نتيجة الجرد' : 'إقفال الجرد'}
            </h2>

            {isClosed && !editingClosed && summary.count ? (
              <div className="daily-cash__closed-summary">
                <div className="daily-cash__readonly"><span>كاش متوقع</span><strong>{formatCurrency(summary.count.expected_cash ?? 0)}</strong></div>
                <div className="daily-cash__readonly"><span>كاش فعلي</span><strong>{formatCurrency(summary.count.actual_cash ?? 0)}</strong></div>
                <div className={`daily-cash__readonly ${differenceClass(summary.count.difference_cash)}`}><span>فرق الكاش</span><strong>{differenceText(summary.count.difference_cash ?? 0)}</strong></div>
                <div className="daily-cash__readonly"><span>فيزا متوقعة</span><strong>{formatCurrency(summary.count.expected_visa ?? 0)}</strong></div>
                <div className="daily-cash__readonly"><span>فيزا فعلية</span><strong>{formatCurrency(summary.count.actual_visa ?? 0)}</strong></div>
                <div className={`daily-cash__readonly ${differenceClass(summary.count.difference_visa)}`}><span>فرق الفيزا</span><strong>{differenceText(summary.count.difference_visa ?? 0)}</strong></div>
                {summary.count.note && <div className="daily-cash__closed-note"><span>الملاحظة</span><p>{summary.count.note}</p></div>}
                {summary.count.edited_at && <p className="daily-cash__audit">آخر تعديل: {formatDateTime(summary.count.edited_at)}</p>}
              </div>
            ) : (
              <>
                <div className="daily-cash__inline-form">
                  <div className="daily-cash__field">
                    <label htmlFor="actual-cash">الكاش الفعلي (العدّ اليدوي)</label>
                    <input id="actual-cash" type="number" min="0" step="0.01" value={actualCash} onChange={(e) => setActualCash(e.target.value)} />
                  </div>
                  <div className="daily-cash__field">
                    <label htmlFor="actual-visa">الفيزا الفعلية (كشف الجهاز)</label>
                    <input id="actual-visa" type="number" min="0" step="0.01" value={actualVisa} onChange={(e) => setActualVisa(e.target.value)} />
                  </div>
                </div>

                <div className="daily-cash__cards daily-cash__difference-cards">
                  <div className={`daily-cash__card daily-cash__card--diff ${differenceClass(cashDifference)}`}>
                    <span className="daily-cash__card-label">فرق الكاش (الفعلي − المتوقع)</span>
                    <span className="daily-cash__card-value" id="difference-cash">{cashDifference === null ? '—' : differenceText(cashDifference)}</span>
                  </div>
                  <div className={`daily-cash__card daily-cash__card--diff ${differenceClass(visaDifference)}`}>
                    <span className="daily-cash__card-label">فرق الفيزا (الفعلي − المتوقع)</span>
                    <span className="daily-cash__card-value" id="difference-visa">{visaDifference === null ? '—' : differenceText(visaDifference)}</span>
                  </div>
                </div>

                {hasDifference && <div className="daily-cash__warning" id="difference-warning">يوجد فرق؛ الزيادة موجبة باللون الأخضر، والنقص سالب باللون الأحمر. اكتب سبب الفرق قبل الحفظ.</div>}
                {editingClosed && (
                  <div className="daily-cash__field daily-cash__field--grow">
                    <label htmlFor="daily-cash-revision-reason">
                      سبب تعديل التسوية <span className="daily-cash__required">(إلزامي)</span>
                    </label>
                    <textarea
                      id="daily-cash-revision-reason"
                      rows={2}
                      value={revisionReason}
                      onChange={(event) => setRevisionReason(event.target.value)}
                      maxLength={1000}
                      required
                      placeholder="مثال: تصحيح نتيجة عدّ مراجع"
                    />
                  </div>
                )}
                <div className="daily-cash__field daily-cash__field--grow">
                  <label htmlFor="daily-cash-note">ملاحظة الفرق <span className={hasDifference ? 'daily-cash__required' : 'daily-cash__optional'}>{hasDifference ? '(إلزامية)' : '(اختيارية)'}</span></label>
                  <textarea id="daily-cash-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} className={hasDifference ? 'daily-cash__textarea--required' : undefined} placeholder={hasDifference ? 'اشرح سبب الزيادة أو النقص' : 'أي ملاحظة على الجرد'} />
                </div>
                {settlementError && <div className="daily-cash__error">{settlementError}</div>}
                <div className="daily-cash__actions">
                  {editingClosed && <button type="button" className="daily-cash__cancel-btn" onClick={() => { setEditingClosed(false); setRevisionReason(''); hydrateForm(summary) }}>إلغاء التعديل</button>}
                  <button type="button" className={editingClosed ? 'daily-cash__save-btn' : 'daily-cash__close-btn'} onClick={() => requestSettlement(editingClosed ? 'update' : 'close')} disabled={savingSettlement}>
                    {savingSettlement ? 'جارٍ الحفظ...' : editingClosed ? 'حفظ التعديلات' : 'إقفال الجرد يدويًا'}
                  </button>
                </div>
              </>
            )}
          </section>
        </>
      )}

      <ConfirmDialog
        isOpen={confirmAction !== null}
        message={
          confirmAction === 'update'
            ? `سيتم تحديث جرد ${formatDate(date, 'long')} وإعادة حساب الفروقات. متأكد؟`
            : confirmAction === 'void-withdrawal'
              ? 'ستُلغى السحبة من الحساب التشغيلي وتبقى محفوظة في سجل التدقيق.'
            : `سيتم إقفال جرد ${formatDate(date, 'long')} يدويًا. لن تستقبل الجلسة أي مبيعات جديدة بعد الإقفال. متأكد؟`
        }
        onConfirm={handleConfirmSettlement}
        onCancel={() => {
          setConfirmAction(null)
          setWithdrawalToVoid(null)
          setVoidReason('')
        }}
        confirmDisabled={
          confirmAction === 'void-withdrawal' && voidReason.trim().length === 0
        }
        confirmLabel={confirmAction === 'void-withdrawal' ? 'إلغاء السحبة' : 'نعم'}
      >
        {confirmAction === 'void-withdrawal' && (
          <label className="daily-cash__void-reason">
            <span>سبب الإلغاء</span>
            <textarea
              value={voidReason}
              onChange={(event) => setVoidReason(event.target.value)}
              maxLength={1000}
              rows={3}
              required
              autoFocus
            />
          </label>
        )}
      </ConfirmDialog>
    </div>
  )
}
