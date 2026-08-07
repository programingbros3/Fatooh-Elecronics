import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { LATEST_SCHEMA_VERSION, runMigrations } from '../electron/main/db/migrate'

describe('versioned database migrations', () => {
  it('creates the latest schema and is safe on a second startup', () => {
    const db = new Database(':memory:')
    try {
      runMigrations(db)
      expect(db.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION)
      expect(
        (db.prepare('PRAGMA table_info(invoice_items)').all() as { name: string }[]).map(
          (column) => column.name
        )
      ).toContain('purchase_price_at_sale_minor')
      expect(
        db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='stock_movements'").get()
      ).toBeTruthy()
      for (const table of [
        'audit_events',
        'return_batches',
        'daily_cash_revisions',
        'maintenance_operation_reversals'
      ]) {
        expect(
          db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(table)
        ).toBeTruthy()
      }
      expect(
        (db.prepare('PRAGMA table_info(cash_withdrawals)').all() as { name: string }[]).map(
          (column) => column.name
        )
      ).toEqual(expect.arrayContaining(['amount_minor', 'created_by', 'voided_at', 'voided_by', 'void_reason']))
      expect(
        db.prepare("SELECT value FROM settings WHERE key = 'shop_name'").get()
      ).toEqual({ value: 'فتوح للإلكترونيات' })
      expect(() => runMigrations(db)).not.toThrow()
    } finally {
      db.close()
    }
  })

  it('enforces immutable stock movements', () => {
    const db = new Database(':memory:')
    try {
      runMigrations(db)
      const category = db.prepare("INSERT INTO categories(name) VALUES ('اختبار')").run()
      const item = db
        .prepare(
          `INSERT INTO items(name, category_id, quantity, created_at, updated_at)
           VALUES ('صنف', ?, 1, ?, ?)`
        )
        .run(category.lastInsertRowid, new Date().toISOString(), new Date().toISOString())
      const movement = db
        .prepare(
          `INSERT INTO stock_movements
             (item_id, movement_type, quantity_delta, quantity_before, quantity_after, created_at)
           VALUES (?, 'initial_stock', 1, 0, 1, ?)`
        )
        .run(item.lastInsertRowid, new Date().toISOString())
      expect(() =>
        db.prepare('DELETE FROM stock_movements WHERE id = ?').run(movement.lastInsertRowid)
      ).toThrow()
    } finally {
      db.close()
    }
  })

  it('does not advance user_version or retain v5 backfills when a migration step fails', () => {
    const db = new Database(':memory:')
    try {
      runMigrations(db)
      const userId = (db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id
      db.prepare(
        `INSERT INTO daily_cash_counts
           (count_date, opening_cash, opening_cash_minor, opened_by, opened_at)
         VALUES ('2026-08-06', 10, 1000, ?, ?)`
      ).run(userId, new Date().toISOString())
      db.exec('DROP TRIGGER daily_cash_counts_validate_update_v5')
      db.prepare('UPDATE daily_cash_counts SET opening_cash_minor = 999 WHERE count_date = ?').run('2026-08-06')
      const request = db.prepare(
        `INSERT INTO maintenance_requests (device_name, created_by, received_at)
         VALUES ('جهاز', ?, ?)`
      ).run(userId, new Date().toISOString())
      db.prepare(
        `INSERT INTO maintenance_operations
           (maintenance_request_id, description, price, linked_item_id, linked_item_quantity,
            historical_part_cost_minor, part_cost_estimated, created_by, created_at)
         VALUES (?, 'فحص', 0, NULL, NULL, NULL, 0, ?, ?)`
      ).run(request.lastInsertRowid, userId, new Date().toISOString())
      db.exec(
        `CREATE TRIGGER force_v5_failure
         BEFORE UPDATE ON maintenance_operations
         BEGIN SELECT RAISE(ABORT, 'forced v5 failure'); END;`
      )
      db.pragma('user_version = 4')

      expect(() => runMigrations(db)).toThrow('forced v5 failure')
      expect(db.pragma('user_version', { simple: true })).toBe(4)
      expect(
        (db.prepare('SELECT opening_cash_minor FROM daily_cash_counts').get() as { opening_cash_minor: number })
          .opening_cash_minor
      ).toBe(999)

      db.exec('DROP TRIGGER force_v5_failure')
      expect(() => runMigrations(db)).not.toThrow()
      expect(db.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION)
      expect(
        (db.prepare('SELECT opening_cash_minor FROM daily_cash_counts').get() as { opening_cash_minor: number })
          .opening_cash_minor
      ).toBe(1000)
    } finally {
      db.close()
    }
  })
})
