import type Database from 'better-sqlite3'
import { handleIpc, BusinessError, registerProtectedIpc } from './helpers'
import { toMinor } from '../domain/money'
import { businessDateRangeUtcBounds, getShopTimezone, nowUtcIso } from '../domain/time'

export type TransactionType = 'sale' | 'return' | 'maintenance_delivery'
export type TransactionPaymentMethod = 'cash' | 'visa'

export interface Transaction {
  id: number
  type: TransactionType
  amount: number
  payment_method: TransactionPaymentMethod
  reference_id: number | null
  daily_cash_count_id: number | null
  created_at: string
}

// نقطة الإدراج الوحيدة بجدول transactions - وحدات المبيعات والصيانة بتستدعيها مباشرة
// (بتنفّذ ضمن نفس معاملة قاعدة البيانات تبعتها) بدل ما كل وحدة تكتب INSERT خاص فيها
// أو تحسب مجاميع الكاش لحالها فتنفصل عن الجرد اليومي
// ملاحظة: amount دايمًا موجب - type هو اللي بيحدد إشارتها وقت الحساب
export function recordTransaction(
  db: Database.Database,
  type: TransactionType,
  amount: number,
  paymentMethod: TransactionPaymentMethod,
  referenceId: number | null
): void {
  const activeSession = db
    .prepare(
      `SELECT id FROM daily_cash_counts
       WHERE opened_at IS NOT NULL AND closed_at IS NULL
       ORDER BY opened_at DESC, id DESC
       LIMIT 1`
    )
    .get() as { id: number } | undefined

  if (!activeSession) {
    throw new BusinessError('لا يوجد جرد مفتوح - افتح الجرد قبل تسجيل أي حركة مالية')
  }

  db.prepare(
    `INSERT INTO transactions
       (type, amount, amount_minor, payment_method, reference_id, daily_cash_count_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(type, amount, toMinor(amount), paymentMethod, referenceId, activeSession.id, nowUtcIso())
}

export function registerTransactionsIpc(db: Database.Database): void {
  registerProtectedIpc('transactions:getByDateRange', (_event, from: string, to: string) =>
    handleIpc<Transaction[]>(() => {
      const { startUtc, endUtcExclusive } = businessDateRangeUtcBounds(
        from,
        to,
        getShopTimezone(db)
      )
      return db
        .prepare(
          'SELECT * FROM transactions WHERE created_at >= ? AND created_at < ? ORDER BY created_at'
        )
        .all(startUtc, endUtcExclusive) as Transaction[]
    })
  )
}
