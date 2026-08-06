import type { IpcMainInvokeEvent } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError, registerProtectedIpc } from './helpers'
import { requireAuthenticatedSession } from '../auth/session'
import { runBackup } from '../backup'
import {
  businessDateForInstant,
  getShopTimezone,
  isValidCalendarDate,
  nowUtcIso
} from '../domain/time'
import { fromMinor, toMinor } from '../domain/money'
import { recordAuditEvent } from '../domain/audit'
import {
  MAX_NOTES_LENGTH,
  assertFiniteMoney,
  assertRecord,
  assertStringLength,
  assertValidId,
  normalizeOptionalText
} from '../domain/validation'

// وحدة جلسات الجرد - المستهلك الوحيد لجدول transactions بجهة القراءة.
//
// 🔒 القاعدة الحاكمة لهذا الملف كله: "المتوقع" يُقرأ من جدول transactions حصرًا،
// ولا يُعاد حسابه أبدًا من invoices/returns/maintenance_requests مباشرة. أي مجموع
// يُشتق من الجداول المصدرية بدل الدفتر بينفصل بصمت عن ما سجّلته وحدتا المبيعات
// والصيانة (راجع قسم "The transactions Table" بـ project summery.md). كل استعلامات
// هذا الملف على المبالغ تمر من computeSessionMovement أدناه. الحركة ترتبط بمعرّف
// الجلسة، لا بتاريخ الساعة، لذلك عبور منتصف الليل لا يفتح أو يقفل شيئًا.

export interface CashWithdrawal {
  id: number
  daily_cash_count_id: number
  amount: number
  amount_minor: number
  reason: string | null
  created_by: number | null
  voided_at: string | null
  voided_by: number | null
  void_reason: string | null
  reversal_of_id: number | null
  created_at: string
}

export type DailyCashStatus = 'not_opened' | 'open' | 'closed'

export interface DailyCashCount {
  id: number
  count_date: string
  opening_cash: number
  opening_cash_minor: number
  expected_cash: number | null
  expected_cash_minor: number | null
  actual_cash: number | null
  actual_cash_minor: number | null
  expected_visa: number | null
  expected_visa_minor: number | null
  actual_visa: number | null
  actual_visa_minor: number | null
  difference_cash: number | null
  difference_cash_minor: number | null
  difference_visa: number | null
  difference_visa_minor: number | null
  note: string | null
  opened_by: number | null
  opened_at: string | null
  closed_by: number | null
  closed_at: string | null
  edited_by: number | null
  edited_at: string | null
}

// تفصيل حركة اليوم كما هي بجدول transactions - معروض بالواجهة حتى يشوف الموظف
// من وين جاء رقم "المتوقع" بدل ما يظهر له مجموع واحد بلا مصدر
export interface DailyCashMovement {
  salesCash: number
  returnsCash: number
  maintenanceCash: number
  salesVisa: number
  returnsVisa: number
  maintenanceVisa: number
}

export interface DailyCashSummary {
  date: string // YYYY-MM-DD
  openingCash: number
  movement: DailyCashMovement
  withdrawals: CashWithdrawal[]
  withdrawalsTotal: number
  expectedCash: number
  expectedVisa: number
  status: DailyCashStatus
  activeSessionDate: string | null
  isOpen: boolean
  isClosed: boolean
  // الصف المحفوظ إن وُجد؛ لا يُنشأ إلا من dailyCash:openDay.
  count: DailyCashCount | null
}

export interface CreateWithdrawalData {
  amount: number
  reason?: string | null
}

export interface OpenDailyCashData {
  opening_cash: number
}

export interface CloseDailyCashData {
  opening_cash: number
  actual_cash: number
  actual_visa: number
  note?: string | null
}

export interface UpdateClosedDailyCashData {
  opening_cash: number
  actual_cash: number
  actual_visa: number
  note?: string | null
  revision_reason?: string | null
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function assertValidDate(date: string): void {
  if (typeof date !== 'string' || !DATE_PATTERN.test(date) || !isValidCalendarDate(date)) {
    throw new BusinessError('تاريخ الجرد غير صالح')
  }
}

function assertMoney(value: number, label: string): number {
  return assertFiniteMoney(value, label)
}

function computeSessionMovement(
  db: Database.Database,
  date: string,
  count: DailyCashCount | null
): DailyCashMovement {
  // fallback التاريخي يظهر الحركات القديمة التي سبقت نظام الجلسات ولم يكن لها صف جرد.
  // كل حركة جديدة تحمل daily_cash_count_id ولا تمر من هذا المسار.
  const where = count
    ? 'daily_cash_count_id = ?'
    : 'daily_cash_count_id IS NULL AND date(created_at) = ?'
  const rows = db
    .prepare(
      `SELECT type, payment_method, SUM(amount_minor) AS total
       FROM transactions
       WHERE ${where}
       GROUP BY type, payment_method`
    )
    .all(count?.id ?? date) as { type: string; payment_method: string; total: number }[]

  const movement: DailyCashMovement = {
    salesCash: 0,
    returnsCash: 0,
    maintenanceCash: 0,
    salesVisa: 0,
    returnsVisa: 0,
    maintenanceVisa: 0
  }

  for (const row of rows) {
    const isCash = row.payment_method === 'cash'
    const total = fromMinor(row.total)
    if (row.type === 'sale') {
      if (isCash) movement.salesCash = total
      else movement.salesVisa = total
    } else if (row.type === 'return') {
      if (isCash) movement.returnsCash = total
      else movement.returnsVisa = total
    } else if (row.type === 'maintenance_delivery') {
      if (isCash) movement.maintenanceCash = total
      else movement.maintenanceVisa = total
    }
  }

  return movement
}

function getCountRow(db: Database.Database, date: string): DailyCashCount | null {
  return (db.prepare('SELECT * FROM daily_cash_counts WHERE count_date = ?').get(date) ??
    null) as DailyCashCount | null
}

function getActiveCount(db: Database.Database): DailyCashCount | null {
  return (db
    .prepare(
      `SELECT * FROM daily_cash_counts
       WHERE opened_at IS NOT NULL AND closed_at IS NULL
       ORDER BY opened_at DESC, id DESC
       LIMIT 1`
    )
    .get() ?? null) as DailyCashCount | null
}

function getWithdrawals(db: Database.Database, countId: number): CashWithdrawal[] {
  return db
    .prepare(
      `SELECT * FROM cash_withdrawals
       WHERE daily_cash_count_id = ? AND voided_at IS NULL
       ORDER BY created_at, id`
    )
    .all(countId) as CashWithdrawal[]
}

// دالة واحدة مغلَّفة وقابلة للاختبار بمعزل عن ipcMain (نفس نمط compute*Report بـ reports.ipc.ts).
// هي المكان الوحيد بالمشروع الذي تُحسب فيه معادلة "المتوقع":
//   كاش متوقع بالدرج = الكاش الافتتاحي + (مبيعات كاش - مرتجعات كاش + تسليمات صيانة كاش) - مجموع السحوبات
//   فيزا متوقعة     = مبيعات فيزا - مرتجعات فيزا + تسليمات صيانة فيزا      (بلا خصم سحوبات)
//
// ⚠️ إشارة تسليمات الصيانة موجبة عمدًا: صف transactions من نوع 'maintenance_delivery'
// يُكتب لحظة قبض الزبون للمبلغ عند التسليم (راجع maintenance:markDelivered)، فهو دخل
// داخل للدرج تمامًا مثل البيع، ونقيضه الوحيد بالدفتر هو 'return'. القاعدة العامة بالمشروع
// أن amount دايمًا موجب و type هو الذي يحدد الإشارة، والنوع الوحيد الذي يطرح هو 'return'.
//
// السحوبات تُخصم من الكاش وحده لأنها سحب فعلي من درج النقد؛ الفيزا لا تُسحب من درج
// فما إلها علاقة بجدول cash_withdrawals إطلاقًا.
export function computeDailyCashSummary(db: Database.Database, date: string): DailyCashSummary {
  assertValidDate(date)

  const count = getCountRow(db, date)
  const openingCashMinor = count?.opening_cash_minor ?? 0
  const openingCash = fromMinor(openingCashMinor)
  const movement = computeSessionMovement(db, date, count)
  const withdrawals = count ? getWithdrawals(db, count.id) : []
  const withdrawalsTotalMinor = withdrawals.reduce((sum, withdrawal) => sum + withdrawal.amount_minor, 0)
  const withdrawalsTotal = fromMinor(withdrawalsTotalMinor)

  const cashMovementMinor =
    toMinor(movement.salesCash) - toMinor(movement.returnsCash) + toMinor(movement.maintenanceCash)
  const visaMovementMinor =
    toMinor(movement.salesVisa) - toMinor(movement.returnsVisa) + toMinor(movement.maintenanceVisa)

  const status: DailyCashStatus = !count ? 'not_opened' : count.closed_at ? 'closed' : 'open'
  const activeSession = getActiveCount(db)

  return {
    date,
    openingCash,
    movement,
    withdrawals,
    withdrawalsTotal,
    expectedCash: fromMinor(openingCashMinor + cashMovementMinor - withdrawalsTotalMinor),
    expectedVisa: fromMinor(visaMovementMinor),
    status,
    activeSessionDate: activeSession?.count_date ?? null,
    isOpen: status === 'open',
    isClosed: status === 'closed',
    count
  }
}

function assertOpen(count: DailyCashCount | null): asserts count is DailyCashCount {
  if (!count?.opened_at) {
    throw new BusinessError('الجرد غير مفتوح - افتحه أولًا')
  }
  if (count.closed_at != null) {
    throw new BusinessError('هذا الجرد مُقفل')
  }
}

function assertClosed(count: DailyCashCount | null): asserts count is DailyCashCount {
  if (!count?.closed_at) {
    throw new BusinessError('لا يمكن تعديل جرد غير مُقفل')
  }
}

function validateDifferenceNote(differenceCash: number, differenceVisa: number, note: string | null): void {
  if ((differenceCash !== 0 || differenceVisa !== 0) && note === null) {
    throw new BusinessError('في فرق بالجرد - لازم تكتب ملاحظة تفسّر الفرق قبل الحفظ')
  }
}

function settlementSnapshot(count: DailyCashCount): Record<string, unknown> {
  return {
    opening_cash_minor: count.opening_cash_minor,
    expected_cash_minor: count.expected_cash_minor,
    actual_cash_minor: count.actual_cash_minor,
    expected_visa_minor: count.expected_visa_minor,
    actual_visa_minor: count.actual_visa_minor,
    difference_cash_minor: count.difference_cash_minor,
    difference_visa_minor: count.difference_visa_minor,
    note: count.note,
    closed_by: count.closed_by,
    closed_at: count.closed_at,
    edited_by: count.edited_by,
    edited_at: count.edited_at
  }
}

function insertDailyCashRevision(
  db: Database.Database,
  countId: number,
  revisionType: 'close' | 'edit',
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
  reason: string | null,
  actorUserId: number,
  createdAt: string
): void {
  db.prepare(
    `INSERT INTO daily_cash_revisions
       (daily_cash_count_id, revision_type, before_snapshot, after_snapshot, reason,
        actor_user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    countId,
    revisionType,
    before === null ? null : JSON.stringify(before),
    JSON.stringify(after),
    reason,
    actorUserId,
    createdAt
  )
}

export function addDailyCashWithdrawal(
  db: Database.Database,
  date: string,
  data: CreateWithdrawalData,
  actorUserId: number
): DailyCashSummary {
  assertValidDate(date)
  assertValidId(actorUserId, 'معرّف المستخد')
  assertRecord(data, 'بيانات السحبة')
  const amount = assertFiniteMoney(data.amount, 'مبلغ السحب', { positive: true })
  const amountMinor = toMinor(amount, 'مبلغ السحب')
  const reason = normalizeOptionalText(data.reason, 'ملاحظة السحبة', 1_000)

  return db.transaction(() => {
    const count = getCountRow(db, date)
    assertOpen(count)
    const beforeWithdrawal = computeDailyCashSummary(db, date)
    if (amountMinor > toMinor(beforeWithdrawal.expectedCash)) {
      throw new BusinessError('مبلغ السحب أكبر من الكاش المتوقع الموجود بالدرج')
    }
    const timestamp = nowUtcIso()
    const result = db.prepare(
      `INSERT INTO cash_withdrawals
         (daily_cash_count_id, amount, amount_minor, reason, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(count.id, amount, amountMinor, reason, actorUserId, timestamp)
    const withdrawalId = Number(result.lastInsertRowid)
    recordAuditEvent(db, {
      entityType: 'cash_withdrawal',
      entityId: withdrawalId,
      action: 'create',
      after: { daily_cash_count_id: count.id, amount_minor: amountMinor },
      reason,
      actorUserId,
      createdAt: timestamp
    })
    return computeDailyCashSummary(db, date)
  })()
}

export function voidDailyCashWithdrawal(
  db: Database.Database,
  date: string,
  withdrawalId: number,
  actorUserId: number,
  reason = 'إلغاء سحبة من جلسة الجرد المفتوحة'
): DailyCashSummary {
  assertValidDate(date)
  assertValidId(withdrawalId, 'معرّف السحبة')
  assertValidId(actorUserId, 'معرّف المستخد')
  const voidReason = assertStringLength(reason, 'سبب إلغاء السحبة', { min: 1, max: 1_000 })

  return db.transaction(() => {
    const count = getCountRow(db, date)
    assertOpen(count)
    const withdrawal = db
      .prepare('SELECT * FROM cash_withdrawals WHERE id = ? AND daily_cash_count_id = ?')
      .get(withdrawalId, count.id) as CashWithdrawal | undefined
    if (!withdrawal) throw new BusinessError('السحبة غير موجودة في هذا الجرد')
    if (withdrawal.voided_at !== null) throw new BusinessError('تم إلغاء السحبة سابقًا')
    const timestamp = nowUtcIso()
    const result = db
      .prepare(
        `UPDATE cash_withdrawals
         SET voided_at = ?, voided_by = ?, void_reason = ?
         WHERE id = ? AND daily_cash_count_id = ? AND voided_at IS NULL`
      )
      .run(timestamp, actorUserId, voidReason, withdrawalId, count.id)
    if (result.changes !== 1) throw new BusinessError('تم إلغاء السحبة سابقًا')
    recordAuditEvent(db, {
      entityType: 'cash_withdrawal',
      entityId: withdrawalId,
      action: 'void',
      before: { voided_at: null, amount_minor: withdrawal.amount_minor },
      after: { voided_at: timestamp, voided_by: actorUserId },
      reason: voidReason,
      actorUserId,
      createdAt: timestamp
    })
    return computeDailyCashSummary(db, date)
  })()
}

export function updateClosedDailyCashSettlement(
  db: Database.Database,
  date: string,
  data: UpdateClosedDailyCashData,
  actorUserId: number
): DailyCashSummary {
  assertValidDate(date)
  assertValidId(actorUserId, 'معرّف المستخد')
  assertRecord(data, 'بيانات تعديل الجرد')
  const openingCash = assertMoney(data.opening_cash, 'الكاش الافتتاحي')
  const actualCash = assertMoney(data.actual_cash, 'الكاش الفعلي')
  const actualVisa = assertMoney(data.actual_visa, 'الفيزا الفعلية')
  const note = normalizeOptionalText(data.note, 'ملاحظة الجرد', MAX_NOTES_LENGTH)
  const suppliedRevisionReason = normalizeOptionalText(data.revision_reason, 'سبب تعديل الجرد', 1_000)

  return db.transaction(() => {
    const count = getCountRow(db, date)
    assertClosed(count)
    const before = settlementSnapshot(count)
    const openingCashMinor = toMinor(openingCash)
    db.prepare(
      'UPDATE daily_cash_counts SET opening_cash = ?, opening_cash_minor = ? WHERE id = ?'
    ).run(openingCash, openingCashMinor, count.id)
    const summary = computeDailyCashSummary(db, date)
    const expectedCashMinor = toMinor(summary.expectedCash)
    const expectedVisaMinor = toMinor(summary.expectedVisa)
    const actualCashMinor = toMinor(actualCash)
    const actualVisaMinor = toMinor(actualVisa)
    const differenceCashMinor = actualCashMinor - expectedCashMinor
    const differenceVisaMinor = actualVisaMinor - expectedVisaMinor
    const differenceCash = fromMinor(differenceCashMinor)
    const differenceVisa = fromMinor(differenceVisaMinor)
    validateDifferenceNote(differenceCash, differenceVisa, note)

    const timestamp = nowUtcIso()
    db.prepare(
      `UPDATE daily_cash_counts
       SET expected_cash = ?, expected_cash_minor = ?, actual_cash = ?, actual_cash_minor = ?,
           expected_visa = ?, expected_visa_minor = ?, actual_visa = ?, actual_visa_minor = ?,
           difference_cash = ?, difference_cash_minor = ?,
           difference_visa = ?, difference_visa_minor = ?, note = ?,
           edited_by = ?, edited_at = ?
       WHERE id = ?`
    ).run(
      summary.expectedCash,
      expectedCashMinor,
      actualCash,
      actualCashMinor,
      summary.expectedVisa,
      expectedVisaMinor,
      actualVisa,
      actualVisaMinor,
      differenceCash,
      differenceCashMinor,
      differenceVisa,
      differenceVisaMinor,
      note,
      actorUserId,
      timestamp,
      count.id
    )
    const updated = getCountRow(db, date) as DailyCashCount
    const after = settlementSnapshot(updated)
    const revisionReason = suppliedRevisionReason ?? note ?? 'تعديل تسوية الجرد التاريخي'
    insertDailyCashRevision(db, count.id, 'edit', before, after, revisionReason, actorUserId, timestamp)
    recordAuditEvent(db, {
      entityType: 'daily_cash_count',
      entityId: count.id,
      action: 'settlement_edit',
      before,
      after,
      reason: revisionReason,
      actorUserId,
      createdAt: timestamp
    })
    return computeDailyCashSummary(db, date)
  })()
}

export function registerDailyCashIpc(db: Database.Database): void {
  // ملخص اليوم: التاريخ، الكاش الافتتاحي المحفوظ، المتوقع (كاش/فيزا) محسوبًا لحظيًا من
  // transactions، قائمة السحوبات، والصف المحفوظ بفروقه إن كان اليوم مُقفلًا. قراءة صرفة:
  // ما بتنشئ ولا بتعدّل أي صف، فعرض يوم قديم ما بيولّد له صفًا فارغًا بقاعدة البيانات.
  registerProtectedIpc('dailyCash:getSummary', (_event, date: string) =>
    handleIpc<DailyCashSummary>(() => computeDailyCashSummary(db, date))
  )

  registerProtectedIpc('dailyCash:getActiveSummary', () =>
    handleIpc<DailyCashSummary | null>(() => {
      const active = getActiveCount(db)
      return active ? computeDailyCashSummary(db, active.count_date) : null
    })
  )

  registerProtectedIpc('dailyCash:getLatestSummary', () =>
    handleIpc<DailyCashSummary | null>(() => {
      const latest = db
        .prepare('SELECT count_date FROM daily_cash_counts ORDER BY opened_at DESC, id DESC LIMIT 1')
        .get() as { count_date: string } | undefined
      return latest ? computeDailyCashSummary(db, latest.count_date) : null
    })
  )

  registerProtectedIpc('dailyCash:openDay', (event: IpcMainInvokeEvent, date: string, data: OpenDailyCashData) =>
    handleIpc<DailyCashSummary>(() =>
      db.transaction(() => {
        assertValidDate(date)
        assertRecord(data, 'بيانات فتح الجرد')
        if (date !== businessDateForInstant(new Date(), getShopTimezone(db))) {
          throw new BusinessError('الجرد الجديد لازم يُفتح باسم تاريخ اليوم')
        }
        const openingCash = assertMoney(data?.opening_cash, 'الكاش الافتتاحي')
        const openingCashMinor = toMinor(openingCash)
        const actorUserId = requireAuthenticatedSession(event).userId
        const active = getActiveCount(db)
        if (active) {
          throw new BusinessError(`يوجد جرد مفتوح بتاريخ ${active.count_date} - أقفله أولًا`)
        }
        if (getCountRow(db, date)) {
          throw new BusinessError('يوجد جرد محفوظ بهذا التاريخ، اختر تاريخًا آخر')
        }

        const result = db
          .prepare(
            `INSERT INTO daily_cash_counts
               (count_date, opening_cash, opening_cash_minor, opened_by, opened_at)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(date, openingCash, openingCashMinor, actorUserId, nowUtcIso())

        // يضم أي حركات قديمة غير مرتبطة من نفس التاريخ عند ترقية قاعدة موجودة.
        db.prepare(
          `UPDATE transactions SET daily_cash_count_id = ?
           WHERE daily_cash_count_id IS NULL AND date(created_at) = ?`
        ).run(result.lastInsertRowid, date)

        recordAuditEvent(db, {
          entityType: 'daily_cash_count',
          entityId: Number(result.lastInsertRowid),
          action: 'open',
          after: { count_date: date, opening_cash_minor: openingCashMinor },
          actorUserId
        })

        return computeDailyCashSummary(db, date)
      })()
    )
  )

  // يمكن تصحيح الكاش الافتتاحي أثناء بقاء الجلسة مفتوحة، دون فتح صف آخر.
  registerProtectedIpc('dailyCash:setOpeningCash', (event: IpcMainInvokeEvent, date: string, openingCash: number) =>
    handleIpc<DailyCashSummary>(() =>
      db.transaction(() => {
        assertValidDate(date)
        const count = getCountRow(db, date)
        assertOpen(count)
        const amount = assertMoney(openingCash, 'الكاش الافتتاحي')
        const amountMinor = toMinor(amount)
        const actorUserId = requireAuthenticatedSession(event).userId

        db.prepare(
          `UPDATE daily_cash_counts SET opening_cash = ?, opening_cash_minor = ? WHERE id = ?`
        ).run(amount, amountMinor, count.id)

        recordAuditEvent(db, {
          entityType: 'daily_cash_count',
          entityId: count.id,
          action: 'opening_cash_edit',
          before: { opening_cash_minor: count.opening_cash_minor },
          after: { opening_cash_minor: amountMinor },
          reason: 'تعديل الكاش الافتتاحي أثناء فتح الجرد',
          actorUserId
        })

        return computeDailyCashSummary(db, date)
      })()
    )
  )

  // كل سحبة صف مستقل تابع للجلسة المفتوحة، ولا يجوز أن تتجاوز الكاش المتوقع بالدرج.
  registerProtectedIpc('dailyCash:addWithdrawal', (event: IpcMainInvokeEvent, date: string, data: CreateWithdrawalData) =>
    handleIpc<DailyCashSummary>(() =>
      addDailyCashWithdrawal(db, date, data, requireAuthenticatedSession(event).userId)
    )
  )

  registerProtectedIpc(
    'dailyCash:voidWithdrawal',
    (event: IpcMainInvokeEvent, date: string, withdrawalId: number, reason: string) =>
      handleIpc<DailyCashSummary>(() =>
        voidDailyCashWithdrawal(
          db,
          date,
          withdrawalId,
          requireAuthenticatedSession(event).userId,
          reason
        )
      )
  )

  // إقفال جرد اليوم: يثبّت الكاش الافتتاحي والفعلي والمتوقع والفرق بصف واحد.
  // 🔒 الفرق ≠ صفر بلا ملاحظة مكتوبة مرفوض هون بالباك اند، مش بالواجهة وحدها -
  // الواجهة بتخلّي الحقل مطلوبًا بصريًا، وهذا الفحص هو الحارس الفعلي الذي يمنع
  // حفظ فرق بلا تفسير حتى لو نودي على القناة مباشرة.
  registerProtectedIpc('dailyCash:closeDay', (event: IpcMainInvokeEvent, date: string, data: CloseDailyCashData) =>
    handleIpc<DailyCashSummary>(() => {
      const summary = db.transaction(() => {
        assertValidDate(date)
        assertRecord(data, 'بيانات إقفال الجرد')
        const count = getCountRow(db, date)
        assertOpen(count)
        const before = settlementSnapshot(count)
        const actorUserId = requireAuthenticatedSession(event).userId

        const openingCash = assertMoney(data?.opening_cash, 'الكاش الافتتاحي')
        const actualCash = assertMoney(data?.actual_cash, 'الكاش الفعلي')
        const actualVisa = assertMoney(data?.actual_visa, 'الفيزا الفعلية')
        const openingCashMinor = toMinor(openingCash)
        const actualCashMinor = toMinor(actualCash)
        const actualVisaMinor = toMinor(actualVisa)

        // الكاش الافتتاحي يُثبَّت أولاً حتى يدخل بحساب المتوقع أدناه من نفس المصدر
        // المحفوظ، لا من قيمة مررتها الواجهة بحساب موازٍ
        db.prepare('UPDATE daily_cash_counts SET opening_cash = ?, opening_cash_minor = ? WHERE id = ?').run(
          openingCash,
          openingCashMinor,
          count.id
        )

        const summary = computeDailyCashSummary(db, date)
        const expectedCashMinor = toMinor(summary.expectedCash)
        const expectedVisaMinor = toMinor(summary.expectedVisa)
        const differenceCashMinor = actualCashMinor - expectedCashMinor
        const differenceVisaMinor = actualVisaMinor - expectedVisaMinor
        const differenceCash = fromMinor(differenceCashMinor)
        const differenceVisa = fromMinor(differenceVisaMinor)

        const note = normalizeOptionalText(data.note, 'ملاحظة الجرد', MAX_NOTES_LENGTH)
        validateDifferenceNote(differenceCash, differenceVisa, note)

        const timestamp = nowUtcIso()
        db.prepare(
          `UPDATE daily_cash_counts
           SET expected_cash = ?, expected_cash_minor = ?, actual_cash = ?, actual_cash_minor = ?,
               expected_visa = ?, expected_visa_minor = ?, actual_visa = ?, actual_visa_minor = ?,
               difference_cash = ?, difference_cash_minor = ?,
               difference_visa = ?, difference_visa_minor = ?, note = ?,
               closed_by = ?, closed_at = ?
           WHERE id = ?`
        ).run(
          summary.expectedCash,
          expectedCashMinor,
          actualCash,
          actualCashMinor,
          summary.expectedVisa,
          expectedVisaMinor,
          actualVisa,
          actualVisaMinor,
          differenceCash,
          differenceCashMinor,
          differenceVisa,
          differenceVisaMinor,
          note,
          actorUserId,
          timestamp,
          count.id
        )

        const closed = getCountRow(db, date) as DailyCashCount
        const after = settlementSnapshot(closed)
        insertDailyCashRevision(db, count.id, 'close', before, after, note, actorUserId, timestamp)
        recordAuditEvent(db, {
          entityType: 'daily_cash_count',
          entityId: count.id,
          action: 'close',
          before,
          after,
          reason: note,
          actorUserId,
          createdAt: timestamp
        })

        return computeDailyCashSummary(db, date)
      })()

      // نسخة احتياطية تلقائية فور إقفال جرد اليوم - تلتقط بيانات اليوم كاملة لحظة إقفاله
      // فعليًا، بعكس النسخة التلقائية عند الإقلاع (runAutoBackupIfNeeded بـ index.ts) اللي
      // بتصير صباحًا قبل أي حركة بيع/صيانة. لا تُقيَّد بـ hasSuccessfulAutoBackupToday
      // عمدًا: إقفال الجلسة نفسها لا يتكرر (assertOpen يمنع إعادة إقفال جلسة مُقفلة)،
      // فهذا الاستدعاء يصير مرة واحدة بالضبط لكل يوم يُقفل، وبلا await وبأخطاء مبلوعة
      // بالكامل - فشل النسخة الاحتياطية لا يجوز أن يفشّل عملية الإقفال نفسها.
      void runBackup(db, 'auto').catch((error) => {
        console.error('[dailyCash] auto backup after close failed:', error)
      })

      return summary
    })
  )

  // تعديل تسوية جلسة تاريخية لا يعيد فتحها ولا ينقل حركات بينها. يُعاد حساب المتوقع
  // والفرق في نفس المعاملة، ويُحفظ أثر آخر تعديل للمراجعة.
  registerProtectedIpc(
    'dailyCash:updateClosedDay',
    (event: IpcMainInvokeEvent, date: string, data: UpdateClosedDailyCashData) =>
      handleIpc<DailyCashSummary>(() =>
        updateClosedDailyCashSettlement(db, date, data, requireAuthenticatedSession(event).userId)
      )
  )
}
