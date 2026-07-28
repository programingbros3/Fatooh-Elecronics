import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError } from './helpers'
import { roundMoney } from './sales.ipc'

// وحدة الجرد اليومي - المستهلك الوحيد لجدول transactions بجهة القراءة.
//
// 🔒 القاعدة الحاكمة لهذا الملف كله: "المتوقع" يُقرأ من جدول transactions حصرًا،
// ولا يُعاد حسابه أبدًا من invoices/returns/maintenance_requests مباشرة. أي مجموع
// يُشتق من الجداول المصدرية بدل الدفتر بينفصل بصمت عن ما سجّلته وحدتا المبيعات
// والصيانة (راجع قسم "The transactions Table" بـ project summery.md). كل استعلامات
// هذا الملف على المبالغ تمر من computeDayMovement أدناه، وهي الاستعلام الوحيد على
// transactions بالوحدة كلها.

export interface CashWithdrawal {
  id: number
  daily_cash_count_id: number
  amount: number
  reason: string | null
  created_at: string
}

// صف daily_cash_counts كما هو بالمخطط (يوم واحد = صف واحد، count_date UNIQUE)
export interface DailyCashCount {
  id: number
  count_date: string
  opening_cash: number
  expected_cash: number | null
  actual_cash: number | null
  expected_visa: number | null
  actual_visa: number | null
  difference_cash: number | null
  difference_visa: number | null
  note: string | null
  closed_by: number | null
  closed_at: string | null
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
  isClosed: boolean
  // الصف المحفوظ إن وُجد - بعد الإقفال بيحمل الفعلي والفرق والملاحظة، وقبله بيحمل
  // الكاش الافتتاحي بس (بينشأ ضمنيًا عند أول سحب أو أول إدخال كاش افتتاحي)
  count: DailyCashCount | null
}

export interface CreateWithdrawalData {
  amount: number
  reason?: string | null
}

export interface CloseDailyCashData {
  opening_cash: number
  actual_cash: number
  actual_visa: number
  note?: string | null
  closed_by?: number
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function assertValidDate(date: string): void {
  if (typeof date !== 'string' || !DATE_PATTERN.test(date)) {
    throw new BusinessError('تاريخ الجرد غير صالح')
  }
}

function assertMoney(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new BusinessError(`${label} لازم يكون رقم صفر أو أكثر`)
  }
  return roundMoney(value)
}

// الاستعلام الوحيد على transactions بهذه الوحدة. مفلتر بـ date(created_at) = ?
// بنفس مرجع بقية المشروع (كل created_at بالمخطط datetime('now')، وتقارير reports.ipc.ts
// بتفلتر بنفس date(created_at) بالضبط) - فما في مرجع تاريخ جديد ينضاف هون.
function computeDayMovement(db: Database.Database, date: string): DailyCashMovement {
  const rows = db
    .prepare(
      `SELECT type, payment_method, SUM(amount) AS total
       FROM transactions
       WHERE date(created_at) = ?
       GROUP BY type, payment_method`
    )
    .all(date) as { type: string; payment_method: string; total: number }[]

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
    const total = roundMoney(row.total)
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

function getWithdrawals(db: Database.Database, countId: number): CashWithdrawal[] {
  return db
    .prepare(
      'SELECT * FROM cash_withdrawals WHERE daily_cash_count_id = ? ORDER BY created_at, id'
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
  const openingCash = roundMoney(count?.opening_cash ?? 0)
  const movement = computeDayMovement(db, date)
  const withdrawals = count ? getWithdrawals(db, count.id) : []
  const withdrawalsTotal = roundMoney(withdrawals.reduce((sum, w) => sum + w.amount, 0))

  const cashMovement = movement.salesCash - movement.returnsCash + movement.maintenanceCash
  const visaMovement = movement.salesVisa - movement.returnsVisa + movement.maintenanceVisa

  return {
    date,
    openingCash,
    movement,
    withdrawals,
    withdrawalsTotal,
    expectedCash: roundMoney(openingCash + cashMovement - withdrawalsTotal),
    expectedVisa: roundMoney(visaMovement),
    isClosed: count?.closed_at != null,
    count
  }
}

// يمنع أي تعديل بعد الإقفال: الإقفال هو اللحظة التي تُثبَّت فيها أرقام اليوم ويُوقَّع عليها
// الفرق بملاحظة، فتغيير الكاش الافتتاحي أو إضافة سحبة بعدها يجعل الصف المحفوظ يكذب على نفسه
function assertNotClosed(count: DailyCashCount | null): void {
  if (count?.closed_at != null) {
    throw new BusinessError('تم إغلاق الجرد لهذا اليوم مسبقًا، ما بينعدّل')
  }
}

// إنشاء صف اليوم إن لم يكن موجودًا دون المساس بـ opening_cash المحفوظ.
// لازم لأن cash_withdrawals.daily_cash_count_id عمود NOT NULL بمفتاح أجنبي - ما في
// سحبة بلا صف يوم يحملها. نفس نمط ON CONFLICT المستخدم بـ settings.ipc.ts.
function ensureDayRow(db: Database.Database, date: string): number {
  db.prepare(
    'INSERT INTO daily_cash_counts (count_date, opening_cash) VALUES (?, 0) ON CONFLICT(count_date) DO NOTHING'
  ).run(date)
  const row = db.prepare('SELECT id FROM daily_cash_counts WHERE count_date = ?').get(date) as {
    id: number
  }
  return row.id
}

export function registerDailyCashIpc(db: Database.Database): void {
  // ملخص اليوم: التاريخ، الكاش الافتتاحي المحفوظ، المتوقع (كاش/فيزا) محسوبًا لحظيًا من
  // transactions، قائمة السحوبات، والصف المحفوظ بفروقه إن كان اليوم مُقفلًا. قراءة صرفة:
  // ما بتنشئ ولا بتعدّل أي صف، فعرض يوم قديم ما بيولّد له صفًا فارغًا بقاعدة البيانات.
  ipcMain.handle('dailyCash:getSummary', (_event, date: string) =>
    handleIpc<DailyCashSummary>(() => computeDailyCashSummary(db, date))
  )

  // الكاش الافتتاحي بقناة مستقلة عن الإقفال لأنه يُدخَل أول اليوم ويؤثر على "المتوقع"
  // المعروض طول اليوم، بينما الإقفال آخر اليوم. upsert بنفس نمط settings.ipc.ts:
  // فتح الجرد وحفظه أكثر من مرة قبل الإقفال النهائي لا ينشئ صفًا ثانيًا لنفس اليوم.
  ipcMain.handle('dailyCash:setOpeningCash', (_event, date: string, openingCash: number) =>
    handleIpc<DailyCashSummary>(() =>
      db.transaction(() => {
        assertValidDate(date)
        assertNotClosed(getCountRow(db, date))
        const amount = assertMoney(openingCash, 'الكاش الافتتاحي')

        db.prepare(
          `INSERT INTO daily_cash_counts (count_date, opening_cash) VALUES (?, ?)
           ON CONFLICT(count_date) DO UPDATE SET opening_cash = excluded.opening_cash`
        ).run(date, amount)

        return computeDailyCashSummary(db, date)
      })()
    )
  )

  // سحب كاش: صف مستقل بكل سحبة. داخل db.transaction لأنها عمليتان على جدولين -
  // إنشاء صف اليوم إن لم يوجد (شرط المفتاح الأجنبي NOT NULL) ثم إدراج السحبة؛ فشل
  // الثانية بعد نجاح الأولى كان بيخلّف صف يوم فاضي لا معنى له. INSERT مباشر وحده
  // ما بيكفي هون تحديدًا لهذا السبب.
  ipcMain.handle('dailyCash:addWithdrawal', (_event, date: string, data: CreateWithdrawalData) =>
    handleIpc<DailyCashSummary>(() =>
      db.transaction(() => {
        assertValidDate(date)
        assertNotClosed(getCountRow(db, date))

        const amount = data?.amount
        if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
          throw new BusinessError('مبلغ السحب لازم يكون رقم أكبر من صفر')
        }

        const reason = data.reason?.trim() ? data.reason.trim() : null
        const countId = ensureDayRow(db, date)

        db.prepare(
          'INSERT INTO cash_withdrawals (daily_cash_count_id, amount, reason) VALUES (?, ?, ?)'
        ).run(countId, roundMoney(amount), reason)

        return computeDailyCashSummary(db, date)
      })()
    )
  )

  // إقفال جرد اليوم: يثبّت الكاش الافتتاحي والفعلي والمتوقع والفرق بصف واحد.
  // 🔒 الفرق ≠ صفر بلا ملاحظة مكتوبة مرفوض هون بالباك اند، مش بالواجهة وحدها -
  // الواجهة بتخلّي الحقل مطلوبًا بصريًا، وهذا الفحص هو الحارس الفعلي الذي يمنع
  // حفظ فرق بلا تفسير حتى لو نودي على القناة مباشرة.
  ipcMain.handle('dailyCash:closeDay', (_event, date: string, data: CloseDailyCashData) =>
    handleIpc<DailyCashSummary>(() =>
      db.transaction(() => {
        assertValidDate(date)
        assertNotClosed(getCountRow(db, date))

        const openingCash = assertMoney(data?.opening_cash, 'الكاش الافتتاحي')
        const actualCash = assertMoney(data?.actual_cash, 'الكاش الفعلي')
        const actualVisa = assertMoney(data?.actual_visa, 'الفيزا الفعلية')

        // الكاش الافتتاحي يُثبَّت أولاً حتى يدخل بحساب المتوقع أدناه من نفس المصدر
        // المحفوظ، لا من قيمة مررتها الواجهة بحساب موازٍ
        db.prepare(
          `INSERT INTO daily_cash_counts (count_date, opening_cash) VALUES (?, ?)
           ON CONFLICT(count_date) DO UPDATE SET opening_cash = excluded.opening_cash`
        ).run(date, openingCash)

        const summary = computeDailyCashSummary(db, date)
        const differenceCash = roundMoney(actualCash - summary.expectedCash)
        const differenceVisa = roundMoney(actualVisa - summary.expectedVisa)

        const note = data.note?.trim() ? data.note.trim() : null
        if ((differenceCash !== 0 || differenceVisa !== 0) && note === null) {
          throw new BusinessError('في فرق بالجرد - لازم تكتب ملاحظة تفسّر الفرق قبل الحفظ')
        }

        db.prepare(
          `UPDATE daily_cash_counts
           SET expected_cash = ?, actual_cash = ?, expected_visa = ?, actual_visa = ?,
               difference_cash = ?, difference_visa = ?, note = ?,
               closed_by = ?, closed_at = datetime('now')
           WHERE count_date = ?`
        ).run(
          summary.expectedCash,
          actualCash,
          summary.expectedVisa,
          actualVisa,
          differenceCash,
          differenceVisa,
          note,
          data.closed_by ?? null,
          date
        )

        return computeDailyCashSummary(db, date)
      })()
    )
  )
}
