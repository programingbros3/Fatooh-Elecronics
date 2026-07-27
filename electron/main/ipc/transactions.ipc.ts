import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc } from './helpers'

export type TransactionType = 'sale' | 'return' | 'maintenance_delivery'
export type TransactionPaymentMethod = 'cash' | 'visa'

export interface Transaction {
  id: number
  type: TransactionType
  amount: number
  payment_method: TransactionPaymentMethod
  reference_id: number | null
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
  db.prepare(
    'INSERT INTO transactions (type, amount, payment_method, reference_id) VALUES (?, ?, ?, ?)'
  ).run(type, amount, paymentMethod, referenceId)
}

export function registerTransactionsIpc(db: Database.Database): void {
  ipcMain.handle(
    'transactions:record',
    (
      _event,
      type: TransactionType,
      amount: number,
      paymentMethod: TransactionPaymentMethod,
      referenceId: number | null
    ) => handleIpc<void>(() => recordTransaction(db, type, amount, paymentMethod, referenceId))
  )

  ipcMain.handle('transactions:getByDateRange', (_event, from: string, to: string) =>
    handleIpc<Transaction[]>(() => {
      return db
        .prepare('SELECT * FROM transactions WHERE created_at BETWEEN ? AND ? ORDER BY created_at')
        .all(from, to) as Transaction[]
    })
  )
}
