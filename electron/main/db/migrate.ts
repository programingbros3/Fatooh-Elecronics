import bcrypt from 'bcrypt'
import type Database from 'better-sqlite3'
import schemaSql from './schema.sql?raw'
import { allocateDiscountMinor, toMinor } from '../domain/money'

const SEED_PASSWORD = 'admin123'
const SEED_FULL_NAME = 'مدير النظام'

// ينشئ كل الجداول (لو مش موجودة) ويضيف مستخدم تجريبي أول تشغيل فقط
export function runMigrations(db: Database.Database): void {
  db.exec(schemaSql)
  applyVersionedMigrations(db)
  seedDefaultUser(db)
  seedDefaultCategories(db)
}

export const LATEST_SCHEMA_VERSION = 5

interface Migration {
  version: number
  name: string
  up: (db: Database.Database) => void
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'adopt_legacy_schema_and_daily_cash_sessions',
    up(db) {
      addMissingColumns(db)
      migrateDailyCashSessions(db)
    }
  },
  {
    version: 2,
    name: 'historical_minor_unit_sales',
    up: migrateHistoricalMinorUnits
  },
  {
    version: 3,
    name: 'normalize_utc_timestamps_and_business_timezone',
    up: migrateUtcTimestamps
  },
  {
    version: 4,
    name: 'immutable_stock_movement_journal',
    up: migrateStockMovementJournal
  },
  {
    version: 5,
    name: 'auditable_corrections_and_strict_domain_invariants',
    up: migrateAuditableCorrections
  }
]

function applyVersionedMigrations(db: Database.Database): void {
  const current = db.pragma('user_version', { simple: true }) as number
  if (current > LATEST_SCHEMA_VERSION) {
    throw new Error(`Database schema version ${current} is newer than supported version ${LATEST_SCHEMA_VERSION}`)
  }

  let expected = current
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue
    if (migration.version !== expected + 1) throw new Error('Migration sequence is not contiguous')
    db.transaction(() => {
      migration.up(db)
      db.pragma(`user_version = ${migration.version}`)
    })()
    expected = migration.version
  }
}

// أعمدة انضافت على جداول موجودة أصلًا.
// schema.sql كله CREATE TABLE IF NOT EXISTS، يعني قاعدة بيانات قديمة عندها الجدول
// بتتخطى تعريفه الجديد بالكامل - فالأعمدة الجديدة لازم تنضاف يدويًا هون.
// الشرط: كل عمود هون لازم يكون إضافة آمنة (nullable أو NOT NULL مع DEFAULT)،
// لأن ALTER TABLE ADD COLUMN بـ SQLite ما بيقدر يغيّر CHECK أو UNIQUE على جدول موجود.
const ADDED_COLUMNS: { table: string; column: string; definition: string }[] = [
  // وحدة الصيانة: وصف العطل + نوع السعر + الحد الأدنى المتفق عليه وقت الاستلام
  { table: 'maintenance_requests', column: 'issue_description', definition: 'TEXT' },
  {
    table: 'maintenance_requests',
    column: 'price_type',
    definition: "TEXT NOT NULL DEFAULT 'retail'"
  },
  { table: 'maintenance_requests', column: 'min_price', definition: 'REAL NOT NULL DEFAULT 0' },
  // ربط الضمان بطلب الصيانة ككل (مسار الصيانة)، بموازاة invoice_item_id لمسار البيع
  {
    table: 'warranties',
    column: 'maintenance_request_id',
    definition: 'INTEGER REFERENCES maintenance_requests(id)'
  },
  // نظام النسخ الاحتياطي: مسار ملف النسخة عند النجاح، ورسالة الفشل عند الفشل.
  // كلاهما nullable عمدًا - كل صف بيحمل واحدًا منهما فقط حسب حالته.
  { table: 'backups_log', column: 'file_path', definition: 'TEXT' },
  { table: 'backups_log', column: 'error_message', definition: 'TEXT' },
  // جلسة الجرد اليدوية + أثر تعديل الجرد التاريخي
  { table: 'daily_cash_counts', column: 'opened_by', definition: 'INTEGER REFERENCES users(id)' },
  { table: 'daily_cash_counts', column: 'opened_at', definition: 'TEXT' },
  { table: 'daily_cash_counts', column: 'edited_by', definition: 'INTEGER REFERENCES users(id)' },
  { table: 'daily_cash_counts', column: 'edited_at', definition: 'TEXT' },
  {
    table: 'transactions',
    column: 'daily_cash_count_id',
    definition: 'INTEGER REFERENCES daily_cash_counts(id)'
  }
]

const FINANCIAL_COLUMNS: { table: string; column: string; definition: string }[] = [
  { table: 'invoices', column: 'discount_amount_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'invoices', column: 'total_amount_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'invoice_items', column: 'unit_price_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'invoice_items', column: 'purchase_price_at_sale_minor', definition: 'INTEGER' },
  { table: 'invoice_items', column: 'gross_line_total_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'invoice_items', column: 'allocated_invoice_discount_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'invoice_items', column: 'net_line_revenue_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'invoice_items', column: 'historical_cogs_minor', definition: 'INTEGER' },
  { table: 'invoice_items', column: 'cost_basis_estimated', definition: 'INTEGER NOT NULL DEFAULT 1' },
  { table: 'returns', column: 'invoice_item_id', definition: 'INTEGER REFERENCES invoice_items(id)' },
  { table: 'returns', column: 'return_batch_id', definition: 'TEXT' },
  { table: 'returns', column: 'amount_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'returns', column: 'returned_cogs_minor', definition: 'INTEGER' },
  { table: 'returns', column: 'reason', definition: 'TEXT' },
  { table: 'returns', column: 'restock', definition: 'INTEGER NOT NULL DEFAULT 1' },
  { table: 'transactions', column: 'amount_minor', definition: 'INTEGER NOT NULL DEFAULT 0' }
]

function addMissingColumns(db: Database.Database): void {
  for (const { table, column, definition } of ADDED_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (columns.some((existing) => existing.name === column)) continue

    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

function addColumns(db: Database.Database, columns: typeof FINANCIAL_COLUMNS): void {
  for (const { table, column, definition } of columns) {
    const existing = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (!existing.some((entry) => entry.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }
}

function migrateHistoricalMinorUnits(db: Database.Database): void {
  addColumns(db, FINANCIAL_COLUMNS)

  const invoices = db
    .prepare('SELECT id, discount_amount, total_amount FROM invoices ORDER BY id')
    .all() as { id: number; discount_amount: number; total_amount: number }[]

  const updateInvoice = db.prepare(
    'UPDATE invoices SET discount_amount_minor = ?, total_amount_minor = ? WHERE id = ?'
  )
  const updateLine = db.prepare(
    `UPDATE invoice_items SET unit_price_minor = ?, purchase_price_at_sale_minor = ?,
       gross_line_total_minor = ?, allocated_invoice_discount_minor = ?,
       net_line_revenue_minor = ?, historical_cogs_minor = ?, cost_basis_estimated = 1
     WHERE id = ?`
  )

  for (const invoice of invoices) {
    const lines = db
      .prepare(
        `SELECT ii.id, ii.quantity, ii.unit_price, ii.line_total, i.purchase_price
         FROM invoice_items ii JOIN items i ON i.id = ii.item_id
         WHERE ii.invoice_id = ? ORDER BY ii.id`
      )
      .all(invoice.id) as {
      id: number
      quantity: number
      unit_price: number
      line_total: number
      purchase_price: number
    }[]
    const gross = lines.map((line) => toMinor(line.line_total))
    const discountMinor = Math.min(toMinor(invoice.discount_amount), gross.reduce((a, b) => a + b, 0))
    const allocations = allocateDiscountMinor(gross, discountMinor)
    updateInvoice.run(discountMinor, toMinor(invoice.total_amount), invoice.id)
    lines.forEach((line, index) => {
      const purchaseMinor = toMinor(line.purchase_price)
      updateLine.run(
        toMinor(line.unit_price),
        purchaseMinor,
        gross[index],
        allocations[index],
        gross[index] - allocations[index],
        purchaseMinor * line.quantity,
        line.id
      )
    })
  }

  db.prepare(
    `UPDATE returns SET
       invoice_item_id = (SELECT ii.id FROM invoice_items ii
         WHERE ii.invoice_id = returns.original_invoice_id AND ii.item_id = returns.item_id LIMIT 1),
       amount_minor = CAST(ROUND(amount * 100) AS INTEGER),
       returned_cogs_minor = (SELECT ii.purchase_price_at_sale_minor * returns.quantity
         FROM invoice_items ii
         WHERE ii.invoice_id = returns.original_invoice_id AND ii.item_id = returns.item_id LIMIT 1),
       return_batch_id = COALESCE(return_batch_id, 'legacy-' || id)`
  ).run()
  db.prepare('UPDATE transactions SET amount_minor = CAST(ROUND(amount * 100) AS INTEGER)').run()
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_returns_invoice_item ON returns(invoice_item_id);
     CREATE INDEX IF NOT EXISTS idx_returns_date ON returns(created_at);
     CREATE INDEX IF NOT EXISTS idx_maintenance_received_date ON maintenance_requests(received_at);
     CREATE INDEX IF NOT EXISTS idx_maintenance_delivered_date ON maintenance_requests(delivered_at);`
  )
}

function migrateUtcTimestamps(db: Database.Database): void {
  const timestampColumns: Record<string, string[]> = {
    users: ['created_at'],
    items: ['created_at', 'updated_at'],
    invoices: ['created_at'],
    returns: ['created_at'],
    maintenance_requests: ['received_at', 'delivered_at'],
    maintenance_operations: ['created_at'],
    daily_cash_counts: ['opened_at', 'closed_at', 'edited_at'],
    cash_withdrawals: ['created_at'],
    backups_log: ['created_at'],
    transactions: ['created_at']
  }
  for (const [table, columns] of Object.entries(timestampColumns)) {
    for (const column of columns) {
      db.prepare(
        `UPDATE ${table} SET ${column} = replace(${column}, ' ', 'T') || 'Z'
         WHERE ${column} GLOB '????-??-?? ??:??:??*'`
      ).run()
    }
  }
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('shop_timezone', 'Asia/Hebron')
     ON CONFLICT(key) DO NOTHING`
  ).run()
}

function migrateStockMovementJournal(db: Database.Database): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS stock_movements (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       item_id INTEGER NOT NULL REFERENCES items(id),
       movement_type TEXT NOT NULL CHECK(movement_type IN
         ('initial_stock','receive','sale','sale_return','maintenance_consumption',
          'maintenance_reversal','manual_adjustment','shrinkage','correction')),
       quantity_delta INTEGER NOT NULL,
       quantity_before INTEGER NOT NULL CHECK(quantity_before >= 0),
       quantity_after INTEGER NOT NULL CHECK(quantity_after >= 0),
       source_type TEXT,
       source_id INTEGER,
       batch_id TEXT,
       reason TEXT,
       actor_user_id INTEGER REFERENCES users(id),
       reversal_of_id INTEGER REFERENCES stock_movements(id),
       created_at TEXT NOT NULL
     );
     CREATE INDEX IF NOT EXISTS idx_stock_movements_item_date
       ON stock_movements(item_id, created_at);`
  )
  db.prepare(
    `INSERT INTO stock_movements
       (item_id, movement_type, quantity_delta, quantity_before, quantity_after,
        source_type, reason, actor_user_id, created_at)
     SELECT i.id, 'initial_stock', i.quantity, 0, i.quantity,
            'migration', 'رصيد افتتاحي مُرحّل', NULL, ?
     FROM items i
     WHERE NOT EXISTS (SELECT 1 FROM stock_movements sm WHERE sm.item_id = i.id)`
  ).run(new Date().toISOString())
  db.exec(
    `CREATE TRIGGER IF NOT EXISTS stock_movements_immutable_update
       BEFORE UPDATE ON stock_movements BEGIN
         SELECT RAISE(ABORT, 'stock_movements are immutable');
       END;
     CREATE TRIGGER IF NOT EXISTS stock_movements_immutable_delete
       BEFORE DELETE ON stock_movements BEGIN
         SELECT RAISE(ABORT, 'stock_movements are immutable');
       END;`
  )
}

const AUDIT_COLUMNS: { table: string; column: string; definition: string }[] = [
  { table: 'cash_withdrawals', column: 'amount_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'cash_withdrawals', column: 'created_by', definition: 'INTEGER REFERENCES users(id)' },
  { table: 'cash_withdrawals', column: 'voided_at', definition: 'TEXT' },
  { table: 'cash_withdrawals', column: 'voided_by', definition: 'INTEGER REFERENCES users(id)' },
  { table: 'cash_withdrawals', column: 'void_reason', definition: 'TEXT' },
  {
    table: 'cash_withdrawals',
    column: 'reversal_of_id',
    definition: 'INTEGER REFERENCES cash_withdrawals(id)'
  },
  { table: 'daily_cash_counts', column: 'opening_cash_minor', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'daily_cash_counts', column: 'expected_cash_minor', definition: 'INTEGER' },
  { table: 'daily_cash_counts', column: 'actual_cash_minor', definition: 'INTEGER' },
  { table: 'daily_cash_counts', column: 'expected_visa_minor', definition: 'INTEGER' },
  { table: 'daily_cash_counts', column: 'actual_visa_minor', definition: 'INTEGER' },
  { table: 'daily_cash_counts', column: 'difference_cash_minor', definition: 'INTEGER' },
  { table: 'daily_cash_counts', column: 'difference_visa_minor', definition: 'INTEGER' },
  {
    table: 'maintenance_operations',
    column: 'historical_part_cost_minor',
    definition: 'INTEGER'
  },
  {
    table: 'maintenance_operations',
    column: 'part_cost_estimated',
    definition: 'INTEGER NOT NULL DEFAULT 0'
  },
  {
    table: 'maintenance_operations',
    column: 'created_by',
    definition: 'INTEGER REFERENCES users(id)'
  },
  { table: 'maintenance_operations', column: 'reversed_at', definition: 'TEXT' },
  {
    table: 'maintenance_operations',
    column: 'reversed_by',
    definition: 'INTEGER REFERENCES users(id)'
  },
  { table: 'maintenance_operations', column: 'reversal_reason', definition: 'TEXT' },
  {
    table: 'maintenance_operations',
    column: 'reversal_stock_movement_id',
    definition: 'INTEGER REFERENCES stock_movements(id)'
  }
]

function migrateAuditableCorrections(db: Database.Database): void {
  for (const column of AUDIT_COLUMNS) addColumnIfMissing(db, column)

  db.exec(
    `CREATE TABLE IF NOT EXISTS return_batches (
       id TEXT PRIMARY KEY,
       original_invoice_id INTEGER REFERENCES invoices(id),
       payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','visa')),
       total_amount_minor INTEGER NOT NULL CHECK(total_amount_minor >= 0),
       reason TEXT,
       ledger_transaction_id INTEGER REFERENCES transactions(id),
       created_by INTEGER REFERENCES users(id),
       created_at TEXT NOT NULL
     );
     CREATE TABLE IF NOT EXISTS audit_events (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       entity_type TEXT NOT NULL,
       entity_id TEXT,
       action TEXT NOT NULL,
       before_snapshot TEXT,
       after_snapshot TEXT,
       reason TEXT,
       actor_user_id INTEGER NOT NULL REFERENCES users(id),
       created_at TEXT NOT NULL
     );
     CREATE TABLE IF NOT EXISTS daily_cash_revisions (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       daily_cash_count_id INTEGER NOT NULL REFERENCES daily_cash_counts(id),
       revision_type TEXT NOT NULL CHECK(revision_type IN ('close','edit')),
       before_snapshot TEXT,
       after_snapshot TEXT NOT NULL,
       reason TEXT,
       actor_user_id INTEGER NOT NULL REFERENCES users(id),
       created_at TEXT NOT NULL
     );
     CREATE TABLE IF NOT EXISTS maintenance_operation_reversals (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       maintenance_operation_id INTEGER NOT NULL UNIQUE REFERENCES maintenance_operations(id),
       stock_movement_id INTEGER NOT NULL UNIQUE REFERENCES stock_movements(id),
       reason TEXT NOT NULL,
       actor_user_id INTEGER NOT NULL REFERENCES users(id),
       created_at TEXT NOT NULL
     );`
  )

  db.prepare(
    `UPDATE cash_withdrawals
     SET amount_minor = CAST(ROUND(amount * 100) AS INTEGER)
     WHERE amount_minor = 0 AND amount <> 0`
  ).run()
  db.prepare(
    `UPDATE cash_withdrawals
     SET created_by = (
       SELECT COALESCE(d.opened_by, d.closed_by, d.edited_by)
       FROM daily_cash_counts d WHERE d.id = cash_withdrawals.daily_cash_count_id
     )
     WHERE created_by IS NULL`
  ).run()

  db.prepare(
    `UPDATE daily_cash_counts SET
       opening_cash_minor = CAST(ROUND(opening_cash * 100) AS INTEGER),
       expected_cash_minor = CASE WHEN expected_cash IS NULL THEN NULL ELSE CAST(ROUND(expected_cash * 100) AS INTEGER) END,
       actual_cash_minor = CASE WHEN actual_cash IS NULL THEN NULL ELSE CAST(ROUND(actual_cash * 100) AS INTEGER) END,
       expected_visa_minor = CASE WHEN expected_visa IS NULL THEN NULL ELSE CAST(ROUND(expected_visa * 100) AS INTEGER) END,
       actual_visa_minor = CASE WHEN actual_visa IS NULL THEN NULL ELSE CAST(ROUND(actual_visa * 100) AS INTEGER) END,
       difference_cash_minor = CASE WHEN difference_cash IS NULL THEN NULL ELSE CAST(ROUND(difference_cash * 100) AS INTEGER) END,
       difference_visa_minor = CASE WHEN difference_visa IS NULL THEN NULL ELSE CAST(ROUND(difference_visa * 100) AS INTEGER) END`
  ).run()

  db.prepare(
    `UPDATE maintenance_operations SET
       historical_part_cost_minor = CASE
         WHEN linked_item_id IS NULL THEN NULL
         ELSE CAST(ROUND((SELECT purchase_price FROM items WHERE id = linked_item_id) * 100) AS INTEGER)
              * linked_item_quantity
       END,
       part_cost_estimated = CASE WHEN linked_item_id IS NULL THEN 0 ELSE 1 END,
       created_by = COALESCE(created_by, (
         SELECT created_by FROM maintenance_requests mr WHERE mr.id = maintenance_request_id
       ))
     WHERE historical_part_cost_minor IS NULL OR created_by IS NULL`
  ).run()

  db.prepare(
    `INSERT OR IGNORE INTO return_batches
       (id, original_invoice_id, payment_method, total_amount_minor, reason, ledger_transaction_id,
        created_by, created_at)
     SELECT r.return_batch_id,
            MIN(r.original_invoice_id),
            COALESCE(MAX(inv.payment_method), 'cash'),
            SUM(r.amount_minor),
            CASE WHEN COUNT(DISTINCT COALESCE(r.reason, '')) = 1 THEN MAX(r.reason) ELSE NULL END,
            NULL,
            MIN(r.created_by),
            MIN(r.created_at)
     FROM returns r
     LEFT JOIN invoices inv ON inv.id = r.original_invoice_id
     WHERE r.return_batch_id IS NOT NULL
     GROUP BY r.return_batch_id`
  ).run()

  const insertSettingDefault = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`
  )
  insertSettingDefault.run('shop_name', 'فتوح للإلكترونيات')
  insertSettingDefault.run('currency_symbol', '₪')
  insertSettingDefault.run('shop_timezone', 'Asia/Hebron')

  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_return_batches_invoice_date
       ON return_batches(original_invoice_id, created_at);
     CREATE INDEX IF NOT EXISTS idx_return_batches_ledger
       ON return_batches(ledger_transaction_id);
     CREATE INDEX IF NOT EXISTS idx_returns_batch ON returns(return_batch_id);
     CREATE INDEX IF NOT EXISTS idx_audit_events_entity_date
       ON audit_events(entity_type, entity_id, created_at);
     CREATE INDEX IF NOT EXISTS idx_daily_cash_revisions_count_date
       ON daily_cash_revisions(daily_cash_count_id, created_at);
     CREATE INDEX IF NOT EXISTS idx_cash_withdrawals_active
       ON cash_withdrawals(daily_cash_count_id, created_at) WHERE voided_at IS NULL;
     CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_movements_one_reversal
       ON stock_movements(reversal_of_id) WHERE reversal_of_id IS NOT NULL;
     CREATE UNIQUE INDEX IF NOT EXISTS idx_warranties_one_invoice_line
       ON warranties(invoice_item_id) WHERE invoice_item_id IS NOT NULL;
     CREATE UNIQUE INDEX IF NOT EXISTS idx_warranties_one_maintenance_request
       ON warranties(maintenance_request_id) WHERE maintenance_request_id IS NOT NULL;
     CREATE UNIQUE INDEX IF NOT EXISTS idx_warranties_one_maintenance_operation
       ON warranties(maintenance_operation_id) WHERE maintenance_operation_id IS NOT NULL;`
  )

  createStrictInvariantTriggers(db)
  createImmutableAuditTriggers(db)
}

function addColumnIfMissing(
  db: Database.Database,
  column: { table: string; column: string; definition: string }
): void {
  const columns = db.prepare(`PRAGMA table_info(${column.table})`).all() as { name: string }[]
  if (!columns.some((existing) => existing.name === column.column)) {
    db.exec(`ALTER TABLE ${column.table} ADD COLUMN ${column.column} ${column.definition}`)
  }
}

function createImmutableAuditTriggers(db: Database.Database): void {
  db.exec(
    `CREATE TRIGGER IF NOT EXISTS return_batches_immutable_update
       BEFORE UPDATE ON return_batches BEGIN SELECT RAISE(ABORT, 'return_batches are immutable'); END;
     CREATE TRIGGER IF NOT EXISTS return_batches_immutable_delete
       BEFORE DELETE ON return_batches BEGIN SELECT RAISE(ABORT, 'return_batches are immutable'); END;
     CREATE TRIGGER IF NOT EXISTS audit_events_immutable_update
       BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events are immutable'); END;
     CREATE TRIGGER IF NOT EXISTS audit_events_immutable_delete
       BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events are immutable'); END;
     CREATE TRIGGER IF NOT EXISTS daily_cash_revisions_immutable_update
       BEFORE UPDATE ON daily_cash_revisions BEGIN SELECT RAISE(ABORT, 'daily cash revisions are immutable'); END;
     CREATE TRIGGER IF NOT EXISTS daily_cash_revisions_immutable_delete
       BEFORE DELETE ON daily_cash_revisions BEGIN SELECT RAISE(ABORT, 'daily cash revisions are immutable'); END;
     CREATE TRIGGER IF NOT EXISTS maintenance_operation_reversals_immutable_update
       BEFORE UPDATE ON maintenance_operation_reversals BEGIN SELECT RAISE(ABORT, 'maintenance reversals are immutable'); END;
     CREATE TRIGGER IF NOT EXISTS maintenance_operation_reversals_immutable_delete
       BEFORE DELETE ON maintenance_operation_reversals BEGIN SELECT RAISE(ABORT, 'maintenance reversals are immutable'); END;
     CREATE TRIGGER IF NOT EXISTS cash_withdrawals_no_delete
       BEFORE DELETE ON cash_withdrawals BEGIN SELECT RAISE(ABORT, 'cash withdrawals must be voided'); END;
     CREATE TRIGGER IF NOT EXISTS maintenance_operations_no_delete
       BEFORE DELETE ON maintenance_operations BEGIN SELECT RAISE(ABORT, 'maintenance operations must be reversed'); END;`
  )
}

function createStrictInvariantTriggers(db: Database.Database): void {
  db.exec(
    `CREATE TRIGGER IF NOT EXISTS items_validate_insert_v5
       BEFORE INSERT ON items WHEN
         typeof(NEW.quantity) <> 'integer' OR NEW.quantity < 0 OR
         typeof(NEW.min_quantity) <> 'integer' OR NEW.min_quantity < 0 OR
         NEW.purchase_price < 0 OR NEW.wholesale_price < 0 OR NEW.retail_price < 0
       BEGIN SELECT RAISE(ABORT, 'invalid item invariants'); END;
     CREATE TRIGGER IF NOT EXISTS items_validate_update_v5
       BEFORE UPDATE OF quantity, min_quantity, purchase_price, wholesale_price, retail_price ON items WHEN
         typeof(NEW.quantity) <> 'integer' OR NEW.quantity < 0 OR
         typeof(NEW.min_quantity) <> 'integer' OR NEW.min_quantity < 0 OR
         NEW.purchase_price < 0 OR NEW.wholesale_price < 0 OR NEW.retail_price < 0
       BEGIN SELECT RAISE(ABORT, 'invalid item invariants'); END;
     CREATE TRIGGER IF NOT EXISTS stock_movements_validate_insert_v5
       BEFORE INSERT ON stock_movements WHEN
         typeof(NEW.quantity_delta) <> 'integer' OR NEW.quantity_delta = 0 OR
         typeof(NEW.quantity_before) <> 'integer' OR typeof(NEW.quantity_after) <> 'integer' OR
         NEW.quantity_before < 0 OR NEW.quantity_after < 0 OR
         NEW.quantity_after <> NEW.quantity_before + NEW.quantity_delta OR
         (NEW.reversal_of_id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM stock_movements original WHERE original.id = NEW.reversal_of_id
         ))
       BEGIN SELECT RAISE(ABORT, 'invalid stock movement invariants'); END;
     CREATE TRIGGER IF NOT EXISTS returns_validate_insert_v5
       BEFORE INSERT ON returns WHEN
         typeof(NEW.quantity) <> 'integer' OR NEW.quantity <= 0 OR
         typeof(NEW.amount_minor) <> 'integer' OR NEW.amount_minor < 0 OR
         (NEW.returned_cogs_minor IS NOT NULL AND
          (typeof(NEW.returned_cogs_minor) <> 'integer' OR NEW.returned_cogs_minor < 0)) OR
         NEW.restock NOT IN (0, 1) OR NEW.return_batch_id IS NULL OR NEW.invoice_item_id IS NULL OR
         NOT EXISTS (
           SELECT 1 FROM return_batches rb
           WHERE rb.id = NEW.return_batch_id AND rb.original_invoice_id IS NEW.original_invoice_id
         ) OR NOT EXISTS (
           SELECT 1 FROM invoice_items ii
           WHERE ii.id = NEW.invoice_item_id AND ii.invoice_id = NEW.original_invoice_id
             AND ii.item_id = NEW.item_id
         )
       BEGIN SELECT RAISE(ABORT, 'invalid return invariants'); END;
     CREATE TRIGGER IF NOT EXISTS warranties_validate_insert_v5
       BEFORE INSERT ON warranties WHEN
         typeof(NEW.duration_value) <> 'integer' OR NEW.duration_value <= 0 OR
         NOT (
           (NEW.source_type = 'sale' AND NEW.invoice_item_id IS NOT NULL
            AND NEW.maintenance_operation_id IS NULL AND NEW.maintenance_request_id IS NULL)
           OR
           (NEW.source_type = 'maintenance' AND NEW.invoice_item_id IS NULL AND
             ((NEW.maintenance_operation_id IS NOT NULL AND NEW.maintenance_request_id IS NULL)
              OR (NEW.maintenance_operation_id IS NULL AND NEW.maintenance_request_id IS NOT NULL)))
         )
       BEGIN SELECT RAISE(ABORT, 'invalid warranty source'); END;
     CREATE TRIGGER IF NOT EXISTS maintenance_operations_validate_insert_v5
       BEFORE INSERT ON maintenance_operations WHEN
         NEW.price < 0 OR NEW.created_by IS NULL OR
         NOT (
           (NEW.linked_item_id IS NULL AND NEW.linked_item_quantity IS NULL
            AND NEW.historical_part_cost_minor IS NULL AND NEW.part_cost_estimated = 0)
           OR
           (NEW.linked_item_id IS NOT NULL AND typeof(NEW.linked_item_quantity) = 'integer'
            AND NEW.linked_item_quantity > 0 AND NEW.historical_part_cost_minor IS NOT NULL
            AND typeof(NEW.historical_part_cost_minor) = 'integer'
            AND NEW.historical_part_cost_minor >= 0 AND NEW.part_cost_estimated IN (0, 1))
         )
       BEGIN SELECT RAISE(ABORT, 'invalid maintenance operation invariants'); END;
     CREATE TRIGGER IF NOT EXISTS maintenance_operations_reversal_guard_v5
       BEFORE UPDATE ON maintenance_operations WHEN
         NEW.id <> OLD.id OR NEW.maintenance_request_id <> OLD.maintenance_request_id OR
         NEW.description <> OLD.description OR NEW.price <> OLD.price OR NEW.notes IS NOT OLD.notes OR
         NEW.linked_item_id IS NOT OLD.linked_item_id OR
         NEW.linked_item_quantity IS NOT OLD.linked_item_quantity OR
         NEW.historical_part_cost_minor IS NOT OLD.historical_part_cost_minor OR
         NEW.part_cost_estimated <> OLD.part_cost_estimated OR NEW.created_by IS NOT OLD.created_by OR
         NEW.created_at <> OLD.created_at OR OLD.reversed_at IS NOT NULL OR
         NEW.reversed_at IS NULL OR NEW.reversed_by IS NULL OR
         NEW.reversal_reason IS NULL OR length(trim(NEW.reversal_reason)) = 0 OR
         NEW.reversal_stock_movement_id IS NULL
       BEGIN SELECT RAISE(ABORT, 'invalid maintenance reversal'); END;
     CREATE TRIGGER IF NOT EXISTS cash_withdrawals_validate_insert_v5
       BEFORE INSERT ON cash_withdrawals WHEN
         NEW.amount <= 0 OR typeof(NEW.amount_minor) <> 'integer' OR NEW.amount_minor <= 0 OR
         NEW.amount_minor <> CAST(ROUND(NEW.amount * 100) AS INTEGER) OR NEW.created_by IS NULL OR
         NEW.voided_at IS NOT NULL OR NEW.voided_by IS NOT NULL OR NEW.void_reason IS NOT NULL
       BEGIN SELECT RAISE(ABORT, 'invalid cash withdrawal'); END;
     CREATE TRIGGER IF NOT EXISTS cash_withdrawals_void_guard_v5
       BEFORE UPDATE ON cash_withdrawals WHEN
         NEW.id <> OLD.id OR NEW.daily_cash_count_id <> OLD.daily_cash_count_id OR
         NEW.amount <> OLD.amount OR NEW.amount_minor <> OLD.amount_minor OR
         NEW.reason IS NOT OLD.reason OR NEW.created_by IS NOT OLD.created_by OR
         NEW.created_at <> OLD.created_at OR NEW.reversal_of_id IS NOT OLD.reversal_of_id OR
         OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL OR NEW.voided_by IS NULL OR
         NEW.void_reason IS NULL OR length(trim(NEW.void_reason)) = 0
       BEGIN SELECT RAISE(ABORT, 'invalid cash withdrawal void'); END;
     CREATE TRIGGER IF NOT EXISTS daily_cash_counts_validate_insert_v5
       BEFORE INSERT ON daily_cash_counts WHEN
         NEW.opening_cash < 0 OR NEW.opening_cash_minor < 0 OR
         NEW.opening_cash_minor <> CAST(ROUND(NEW.opening_cash * 100) AS INTEGER) OR
         (NEW.actual_cash IS NULL) <> (NEW.actual_cash_minor IS NULL) OR
         (NEW.actual_cash IS NOT NULL AND (NEW.actual_cash_minor < 0 OR
          NEW.actual_cash_minor <> CAST(ROUND(NEW.actual_cash * 100) AS INTEGER))) OR
         (NEW.actual_visa IS NULL) <> (NEW.actual_visa_minor IS NULL) OR
         (NEW.actual_visa IS NOT NULL AND (NEW.actual_visa_minor < 0 OR
          NEW.actual_visa_minor <> CAST(ROUND(NEW.actual_visa * 100) AS INTEGER)))
       BEGIN SELECT RAISE(ABORT, 'invalid daily cash money'); END;
     CREATE TRIGGER IF NOT EXISTS daily_cash_counts_validate_update_v5
       BEFORE UPDATE ON daily_cash_counts WHEN
         NEW.opening_cash < 0 OR NEW.opening_cash_minor < 0 OR
         NEW.opening_cash_minor <> CAST(ROUND(NEW.opening_cash * 100) AS INTEGER) OR
         (NEW.expected_cash IS NULL) <> (NEW.expected_cash_minor IS NULL) OR
         (NEW.expected_cash IS NOT NULL AND NEW.expected_cash_minor <>
          CAST(ROUND(NEW.expected_cash * 100) AS INTEGER)) OR
         (NEW.actual_cash IS NULL) <> (NEW.actual_cash_minor IS NULL) OR
         (NEW.actual_cash IS NOT NULL AND (NEW.actual_cash_minor < 0 OR
          NEW.actual_cash_minor <> CAST(ROUND(NEW.actual_cash * 100) AS INTEGER))) OR
         (NEW.expected_visa IS NULL) <> (NEW.expected_visa_minor IS NULL) OR
         (NEW.expected_visa IS NOT NULL AND NEW.expected_visa_minor <>
          CAST(ROUND(NEW.expected_visa * 100) AS INTEGER)) OR
         (NEW.actual_visa IS NULL) <> (NEW.actual_visa_minor IS NULL) OR
         (NEW.actual_visa IS NOT NULL AND (NEW.actual_visa_minor < 0 OR
          NEW.actual_visa_minor <> CAST(ROUND(NEW.actual_visa * 100) AS INTEGER))) OR
         (NEW.difference_cash IS NULL) <> (NEW.difference_cash_minor IS NULL) OR
         (NEW.difference_cash IS NOT NULL AND NEW.difference_cash_minor <>
          CAST(ROUND(NEW.difference_cash * 100) AS INTEGER)) OR
         (NEW.difference_visa IS NULL) <> (NEW.difference_visa_minor IS NULL) OR
         (NEW.difference_visa IS NOT NULL AND NEW.difference_visa_minor <>
          CAST(ROUND(NEW.difference_visa * 100) AS INTEGER))
       BEGIN SELECT RAISE(ABORT, 'invalid daily cash money'); END;`
  )
}

// ترحيل الجرد القديم المبني على التاريخ إلى جلسات. نربط الحركات القديمة بصف اليوم
// الموجود إن وُجد، ونعتبر أحدث صف غير مقفل هو الجلسة المفتوحة الوحيدة. أي صفوف أقدم
// تُقفل كأرشيف متوازن حتى لا تظهر لاحقًا كجلسات نشطة متداخلة.
function migrateDailyCashSessions(db: Database.Database): void {
  db.transaction(() => {
    db.prepare(
      `UPDATE daily_cash_counts
       SET opened_at = count_date || ' 00:00:00'
       WHERE opened_at IS NULL`
    ).run()

    db.prepare(
      `UPDATE transactions
       SET daily_cash_count_id = (
         SELECT id FROM daily_cash_counts
         WHERE count_date = date(transactions.created_at)
       )
       WHERE daily_cash_count_id IS NULL
         AND EXISTS (
           SELECT 1 FROM daily_cash_counts
           WHERE count_date = date(transactions.created_at)
         )`
    ).run()

    const openRows = db
      .prepare(
        `SELECT id, count_date, opening_cash, actual_cash, actual_visa
         FROM daily_cash_counts
         WHERE opened_at IS NOT NULL AND closed_at IS NULL
         ORDER BY count_date DESC, id DESC`
      )
      .all() as {
        id: number
        count_date: string
        opening_cash: number
        actual_cash: number | null
        actual_visa: number | null
      }[]

    for (const row of openRows.slice(1)) {
      const movement = db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN payment_method = 'cash'
               THEN CASE WHEN type = 'return' THEN -amount ELSE amount END ELSE 0 END), 0) AS cash,
             COALESCE(SUM(CASE WHEN payment_method = 'visa'
               THEN CASE WHEN type = 'return' THEN -amount ELSE amount END ELSE 0 END), 0) AS visa
           FROM transactions WHERE daily_cash_count_id = ?`
        )
        .get(row.id) as { cash: number; visa: number }
      const withdrawals = db
        .prepare(
          'SELECT COALESCE(SUM(amount), 0) AS total FROM cash_withdrawals WHERE daily_cash_count_id = ?'
        )
        .get(row.id) as { total: number }
      const expectedCash =
        Math.round((row.opening_cash + movement.cash - withdrawals.total) * 100) / 100
      const expectedVisa = Math.round(movement.visa * 100) / 100
      const actualCash = row.actual_cash ?? expectedCash
      const actualVisa = row.actual_visa ?? expectedVisa

      db.prepare(
        `UPDATE daily_cash_counts
         SET expected_cash = ?, actual_cash = ?, expected_visa = ?, actual_visa = ?,
             difference_cash = ?, difference_visa = ?,
             closed_at = count_date || ' 23:59:59'
         WHERE id = ?`
      ).run(
        expectedCash,
        actualCash,
        expectedVisa,
        actualVisa,
        Math.round((actualCash - expectedCash) * 100) / 100,
        Math.round((actualVisa - expectedVisa) * 100) / 100,
        row.id
      )
    }

    db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_cash_one_open
       ON daily_cash_counts ((1))
       WHERE opened_at IS NOT NULL AND closed_at IS NULL;
       CREATE INDEX IF NOT EXISTS idx_transactions_cash_session
       ON transactions (daily_cash_count_id);`
    )
  })()
}

const DEFAULT_CATEGORIES = [
  'اكسسوارات كمبيوتر',
  'أسلاك وكوابل',
  'بطاريات ومحولات',
  'عدة تصليح',
]

function seedDefaultCategories(db: Database.Database): void {
  const existing = db
    .prepare('SELECT COUNT(*) as count FROM categories')
    .get() as { count: number }

  if (existing.count > 0) return

  const insert = db.prepare('INSERT INTO categories (name) VALUES (?)')
  for (const name of DEFAULT_CATEGORIES) {
    insert.run(name)
  }
}

function seedDefaultUser(db: Database.Database): void {
  const existing = db
    .prepare('SELECT COUNT(*) as count FROM users')
    .get() as { count: number }

  if (existing.count > 0) return

  const passwordHash = bcrypt.hashSync(SEED_PASSWORD, 10)

  db.prepare(
    'INSERT INTO users (password_hash, full_name) VALUES (?, ?)'
  ).run(passwordHash, SEED_FULL_NAME)
}
