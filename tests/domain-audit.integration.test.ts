import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../electron/main/db/migrate'
import { createInvoice, createReturn } from '../electron/main/ipc/sales.ipc'
import { manuallyAdjustStock } from '../electron/main/ipc/inventory.ipc'
import {
  addMaintenanceOperation,
  createMaintenanceRequest,
  reverseMaintenanceOperation
} from '../electron/main/ipc/maintenance.ipc'
import {
  addDailyCashWithdrawal,
  computeDailyCashSummary,
  updateClosedDailyCashSettlement,
  voidDailyCashWithdrawal
} from '../electron/main/ipc/dailyCash.ipc'

interface Fixture {
  db: Database.Database
  userId: number
  itemId: number
}

const openDatabases: Database.Database[] = []

afterEach(() => {
  while (openDatabases.length > 0) openDatabases.pop()?.close()
})

function fixture(options: { openCash?: boolean; quantity?: number } = {}): Fixture {
  const db = new Database(':memory:')
  openDatabases.push(db)
  db.pragma('foreign_keys = ON')
  runMigrations(db)
  const userId = (db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get() as { id: number }).id
  const categoryId = (
    db.prepare('SELECT id FROM categories ORDER BY id LIMIT 1').get() as { id: number }
  ).id
  const quantity = options.quantity ?? 10
  const timestamp = '2026-08-06T10:00:00.000Z'
  const item = db
    .prepare(
      `INSERT INTO items
         (name, category_id, purchase_price, wholesale_price, retail_price, quantity,
          min_quantity, created_at, updated_at)
       VALUES ('صنف اختبار', ?, 4, 8, 10, ?, 0, ?, ?)`
    )
    .run(categoryId, quantity, timestamp, timestamp)
  const itemId = Number(item.lastInsertRowid)
  if (quantity > 0) {
    db.prepare(
      `INSERT INTO stock_movements
         (item_id, movement_type, quantity_delta, quantity_before, quantity_after,
          source_type, source_id, actor_user_id, created_at)
       VALUES (?, 'initial_stock', ?, 0, ?, 'test_fixture', ?, ?, ?)`
    ).run(itemId, quantity, quantity, itemId, userId, timestamp)
  }
  if (options.openCash !== false) {
    db.prepare(
      `INSERT INTO daily_cash_counts
         (count_date, opening_cash, opening_cash_minor, opened_by, opened_at)
       VALUES ('2026-08-06', 100, 10000, ?, ?)`
    ).run(userId, timestamp)
  }
  return { db, userId, itemId }
}

describe('auditable stock and return domain flows', () => {
  it('rolls invoice, stock journal, ledger and audit back together', () => {
    const { db, userId, itemId } = fixture({ openCash: false })

    expect(() =>
      createInvoice(
        db,
        {
          items: [{ item_id: itemId, quantity: 2, price_type: 'retail' }],
          default_price_type: 'retail',
          payment_method: 'cash'
        },
        userId
      )
    ).toThrow('لا يوجد جرد مفتوح')

    expect((db.prepare('SELECT quantity FROM items WHERE id = ?').get(itemId) as { quantity: number }).quantity).toBe(10)
    expect((db.prepare('SELECT COUNT(*) AS count FROM invoices').get() as { count: number }).count).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS count FROM stock_movements').get() as { count: number }).count).toBe(1)
    expect((db.prepare('SELECT COUNT(*) AS count FROM audit_events').get() as { count: number }).count).toBe(0)
  })

  it('keeps a damaged return out of stock and links an immutable batch to its ledger row', () => {
    const { db, userId, itemId } = fixture()
    const invoice = createInvoice(
      db,
      {
        items: [{ item_id: itemId, quantity: 2, price_type: 'retail' }],
        default_price_type: 'retail',
        payment_method: 'cash',
        discount_amount: 1
      },
      userId
    )
    createReturn(
      db,
      invoice.invoice.id,
      [{ item_id: itemId, quantity: 1, reason: 'القطعة تالفة', restock: false }],
      userId
    )

    const returned = db.prepare('SELECT * FROM returns').get() as {
      return_batch_id: string
      restock: number
      amount_minor: number
    }
    const batch = db.prepare('SELECT * FROM return_batches WHERE id = ?').get(returned.return_batch_id) as {
      ledger_transaction_id: number
      total_amount_minor: number
    }
    expect(returned.restock).toBe(0)
    expect(batch.total_amount_minor).toBe(returned.amount_minor)
    expect(
      (db.prepare('SELECT type FROM transactions WHERE id = ?').get(batch.ledger_transaction_id) as { type: string }).type
    ).toBe('return')
    expect((db.prepare('SELECT quantity FROM items WHERE id = ?').get(itemId) as { quantity: number }).quantity).toBe(8)
    expect(
      (db.prepare("SELECT COUNT(*) AS count FROM stock_movements WHERE movement_type = 'sale_return'").get() as { count: number }).count
    ).toBe(0)
    expect(() => db.prepare('UPDATE return_batches SET reason = ? WHERE id = ?').run('تغيير', returned.return_batch_id)).toThrow()
  })

  it('records a reasoned manual shrinkage and rejects invalid direct quantities', () => {
    const { db, userId, itemId } = fixture()
    const item = manuallyAdjustStock(
      db,
      itemId,
      { delta: -2, movement_type: 'shrinkage', reason: 'فاقد بعد الجرد' },
      userId
    )
    expect(item.quantity).toBe(8)
    expect(
      (db.prepare("SELECT reason FROM stock_movements WHERE movement_type = 'shrinkage'").get() as { reason: string }).reason
    ).toBe('فاقد بعد الجرد')
    expect(
      (db.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE action = 'shrinkage'").get() as { count: number }).count
    ).toBe(1)
    expect(() => db.prepare('UPDATE items SET quantity = -1 WHERE id = ?').run(itemId)).toThrow()
    expect(() =>
      db.prepare(
        `INSERT INTO stock_movements
           (item_id, movement_type, quantity_delta, quantity_before, quantity_after,
            actor_user_id, created_at)
         VALUES (?, 'correction', 1, 8, 11, ?, ?)`
      ).run(itemId, userId, new Date().toISOString())
    ).toThrow()
  })
})

describe('maintenance operation reversals', () => {
  it('restores the exact part quantity and prevents a second reversal', () => {
    const { db, userId, itemId } = fixture()
    const request = createMaintenanceRequest(db, { device_name: 'هاتف' }, userId)
    const withOperation = addMaintenanceOperation(
      db,
      request.request.id,
      {
        description: 'تبديل قطعة',
        linked_item_id: itemId,
        linked_item_quantity: 2
      },
      userId
    )
    const operation = withOperation.operations[0]
    expect(operation.historical_part_cost_minor).toBe(800)
    expect((db.prepare('SELECT quantity FROM items WHERE id = ?').get(itemId) as { quantity: number }).quantity).toBe(8)

    reverseMaintenanceOperation(db, operation.id, { reason: 'تم تسجيل القطعة بالخطأ' }, userId)
    expect((db.prepare('SELECT quantity FROM items WHERE id = ?').get(itemId) as { quantity: number }).quantity).toBe(10)
    const reversal = db
      .prepare("SELECT * FROM stock_movements WHERE movement_type = 'maintenance_reversal'")
      .get() as { reversal_of_id: number }
    expect(reversal.reversal_of_id).toBeTruthy()
    expect(
      (db.prepare('SELECT COUNT(*) AS count FROM maintenance_operation_reversals').get() as { count: number }).count
    ).toBe(1)
    expect(() =>
      reverseMaintenanceOperation(db, operation.id, { reason: 'محاولة ثانية' }, userId)
    ).toThrow('سابقًا')
  })
})

describe('daily cash non-destructive corrections', () => {
  it('voids a withdrawal without deleting it and removes it from operative totals', () => {
    const { db, userId } = fixture()
    const afterAdd = addDailyCashWithdrawal(db, '2026-08-06', { amount: 20, reason: 'مصروف' }, userId)
    expect(afterAdd.expectedCash).toBe(80)
    const withdrawalId = afterAdd.withdrawals[0].id
    const afterVoid = voidDailyCashWithdrawal(db, '2026-08-06', withdrawalId, userId, 'تسجيل مكرر')
    expect(afterVoid.expectedCash).toBe(100)
    expect(afterVoid.withdrawals).toHaveLength(0)
    const stored = db.prepare('SELECT voided_at, void_reason FROM cash_withdrawals WHERE id = ?').get(withdrawalId) as {
      voided_at: string
      void_reason: string
    }
    expect(stored.voided_at).toMatch(/Z$/)
    expect(stored.void_reason).toBe('تسجيل مكرر')
    expect(() => db.prepare('DELETE FROM cash_withdrawals WHERE id = ?').run(withdrawalId)).toThrow()
  })

  it('keeps immutable before/after revisions for each historical settlement edit', () => {
    const { db, userId } = fixture({ openCash: false })
    db.prepare(
      `INSERT INTO daily_cash_counts
         (count_date, opening_cash, opening_cash_minor,
          expected_cash, expected_cash_minor, actual_cash, actual_cash_minor,
          expected_visa, expected_visa_minor, actual_visa, actual_visa_minor,
          difference_cash, difference_cash_minor, difference_visa, difference_visa_minor,
          note, opened_by, opened_at, closed_by, closed_at)
       VALUES ('2026-08-05', 100, 10000, 100, 10000, 100, 10000,
               0, 0, 0, 0, 0, 0, 0, 0, NULL, ?, ?, ?, ?)`
    ).run(userId, '2026-08-05T08:00:00.000Z', userId, '2026-08-05T16:00:00.000Z')

    updateClosedDailyCashSettlement(
      db,
      '2026-08-05',
      { opening_cash: 100, actual_cash: 95, actual_visa: 0, note: 'نقص', revision_reason: 'تصحيح العد' },
      userId
    )
    updateClosedDailyCashSettlement(
      db,
      '2026-08-05',
      { opening_cash: 100, actual_cash: 96, actual_visa: 0, note: 'نقص', revision_reason: 'مراجعة ثانية' },
      userId
    )

    const revisions = db.prepare('SELECT * FROM daily_cash_revisions ORDER BY id').all() as {
      id: number
      before_snapshot: string
      after_snapshot: string
    }[]
    expect(revisions).toHaveLength(2)
    expect(JSON.parse(revisions[0].before_snapshot).actual_cash_minor).toBe(10000)
    expect(JSON.parse(revisions[0].after_snapshot).actual_cash_minor).toBe(9500)
    expect(JSON.parse(revisions[1].before_snapshot).actual_cash_minor).toBe(9500)
    expect(JSON.parse(revisions[1].after_snapshot).actual_cash_minor).toBe(9600)
    expect(() => db.prepare('UPDATE daily_cash_revisions SET reason = ? WHERE id = ?').run('تغيير', revisions[0].id)).toThrow()
    expect(computeDailyCashSummary(db, '2026-08-05').count?.actual_cash_minor).toBe(9600)
  })
})
