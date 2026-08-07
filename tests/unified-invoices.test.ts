import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getUnifiedInvoices } from '../electron/main/domain/unifiedInvoices'

describe('unified invoice query', () => {
  let db: Database.Database

  beforeEach(() => {
    db = new Database(':memory:')
    db.exec(`
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO settings (key, value) VALUES ('shop_timezone', 'Asia/Hebron');
      CREATE TABLE invoices (
        id INTEGER PRIMARY KEY,
        invoice_number TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        total_amount REAL NOT NULL
      );
      CREATE TABLE maintenance_requests (
        id INTEGER PRIMARY KEY,
        customer_name TEXT,
        customer_phone TEXT,
        device_name TEXT NOT NULL,
        status TEXT NOT NULL,
        delivered_at TEXT,
        payment_method TEXT,
        total_amount REAL NOT NULL
      );
      INSERT INTO invoices VALUES
        (1, 'INV-1', '2026-08-01T10:00:00.000Z', 'cash', 10),
        (2, 'INV-2', '2026-08-03T10:00:00.000Z', 'visa', 20),
        (3, 'INV-3', '2026-08-03T10:00:00.000Z', 'cash', 30);
      INSERT INTO maintenance_requests VALUES
        (1, 'ليان', '0599000000', 'هاتف', 'delivered', '2026-08-02T10:00:00.000Z', 'cash', 40),
        (2, 'سليم', '0566000000', 'لابتوب', 'delivered', '2026-08-03T10:00:00.000Z', 'visa', 50),
        (3, 'غير مسلّم', NULL, 'تابلت', 'repaired', NULL, NULL, 0);
    `)
  })

  afterEach(() => db.close())

  it('paginates and counts the mixed result entirely in SQLite with stable ties', () => {
    const first = getUnifiedInvoices(db, { limit: 2, offset: 0 })
    const second = getUnifiedInvoices(db, { limit: 2, offset: 2 })

    expect(first.total).toBe(5)
    expect(first.rows.map((row) => `${row.type}:${row.id}`)).toEqual(['sale:3', 'sale:2'])
    expect(second.rows.map((row) => `${row.type}:${row.id}`)).toEqual([
      'maintenance:2',
      'maintenance:1'
    ])
  })

  it('applies search and half-open business-date filters before count and pagination', () => {
    const byCustomer = getUnifiedInvoices(db, { search: 'ليان', limit: 10, offset: 0 })
    expect(byCustomer.total).toBe(1)
    expect(byCustomer.rows[0]).toMatchObject({ type: 'maintenance', reference: 'هاتف' })

    const oneDay = getUnifiedInvoices(db, {
      from: '2026-08-03',
      to: '2026-08-03',
      limit: 10,
      offset: 0
    })
    expect(oneDay.total).toBe(3)
  })

  it('rejects renderer-controlled invalid pagination', () => {
    expect(() => getUnifiedInvoices(db, { limit: 10_000, offset: 0 })).toThrow(
      'حجم الصفحة غير صالح'
    )
    expect(() => getUnifiedInvoices(db, { limit: 10, offset: -1 })).toThrow()
  })
})
