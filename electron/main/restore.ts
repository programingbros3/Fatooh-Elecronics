import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { app, dialog } from 'electron'
import Database from 'better-sqlite3'
import { BusinessError } from './ipc/helpers'
import { closeDb, getDb, getDbPath } from './db/connection'
import { executeBackup } from './backup'
import { LATEST_SCHEMA_VERSION } from './db/migrate'
import { runDatabaseOperation } from './operationCoordinator'

const REQUIRED_COLUMNS: Record<string, string[]> = {
  users: ['id', 'password_hash', 'full_name', 'is_active'],
  items: [
    'id',
    'name',
    'category_id',
    'purchase_price',
    'wholesale_price',
    'retail_price',
    'quantity',
    'min_quantity'
  ],
  categories: ['id', 'name'],
  invoices: [
    'id',
    'invoice_number',
    'payment_method',
    'discount_amount_minor',
    'total_amount_minor',
    'created_by',
    'created_at'
  ],
  invoice_items: [
    'id',
    'invoice_id',
    'item_id',
    'quantity',
    'purchase_price_at_sale_minor',
    'allocated_invoice_discount_minor',
    'net_line_revenue_minor',
    'historical_cogs_minor'
  ],
  returns: [
    'id',
    'original_invoice_id',
    'invoice_item_id',
    'return_batch_id',
    'quantity',
    'amount_minor',
    'returned_cogs_minor',
    'restock',
    'created_by'
  ],
  maintenance_requests: [
    'id',
    'device_name',
    'status',
    'payment_method',
    'received_at',
    'delivered_at',
    'created_by'
  ],
  maintenance_operations: [
    'id',
    'maintenance_request_id',
    'description',
    'linked_item_id',
    'linked_item_quantity',
    'created_at'
  ],
  warranties: [
    'id',
    'source_type',
    'invoice_item_id',
    'maintenance_request_id',
    'start_date',
    'end_date'
  ],
  daily_cash_counts: [
    'id',
    'count_date',
    'opening_cash',
    'opened_by',
    'opened_at',
    'closed_by',
    'closed_at'
  ],
  cash_withdrawals: ['id', 'daily_cash_count_id', 'amount', 'reason', 'created_at'],
  backups_log: ['id', 'backup_type', 'location', 'status', 'created_at'],
  settings: ['key', 'value'],
  transactions: [
    'id',
    'type',
    'amount_minor',
    'payment_method',
    'reference_id',
    'daily_cash_count_id',
    'created_at'
  ],
  stock_movements: [
    'id',
    'item_id',
    'movement_type',
    'quantity_delta',
    'quantity_before',
    'quantity_after',
    'actor_user_id',
    'created_at'
  ]
}

const REQUIRED_TRIGGERS = [
  'stock_movements_immutable_update',
  'stock_movements_immutable_delete'
]

function canonical(filePath: string): string {
  const resolved = path.resolve(filePath)
  try {
    return fs.realpathSync.native(resolved)
  } catch {
    return resolved
  }
}

function validateOpenDatabase(check: Database.Database): void {
  const integrity = check.pragma('integrity_check', { simple: true })
  if (integrity !== 'ok') throw new BusinessError('ملف قاعدة البيانات المختار تالف')

  const foreignKeyProblems = check.pragma('foreign_key_check') as unknown[]
  if (foreignKeyProblems.length > 0) {
    throw new BusinessError('ملف قاعدة البيانات يحتوي روابط بيانات غير سليمة')
  }

  const version = check.pragma('user_version', { simple: true }) as number
  if (version > LATEST_SCHEMA_VERSION) {
    throw new BusinessError('ملف قاعدة البيانات صادر من نسخة أحدث وغير مدعومة')
  }
  if (version < LATEST_SCHEMA_VERSION) {
    throw new BusinessError('ملف قاعدة البيانات قديم ويجب ترقيته بالتطبيق الأصلي أولًا')
  }

  const tables = new Set(
    (check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map((row) => row.name)
  )
  for (const [table, required] of Object.entries(REQUIRED_COLUMNS)) {
    if (!tables.has(table)) throw new BusinessError('ملف قاعدة البيانات ناقص وغير قابل للاستيراد')
    const columns = new Set(
      (check.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name)
    )
    if (required.some((column) => !columns.has(column))) {
      throw new BusinessError('مخطط ملف قاعدة البيانات غير متوافق مع هذه النسخة')
    }
  }

  const triggers = new Set(
    (check.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as { name: string }[])
      .map((row) => row.name)
  )
  if (REQUIRED_TRIGGERS.some((trigger) => !triggers.has(trigger))) {
    throw new BusinessError('ملف قاعدة البيانات يفتقد قواعد حماية بيانات مطلوبة')
  }
}

function assertValidDatabaseFile(filePath: string): void {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new BusinessError('الملف المختار غير موجود')
  }
  let check: Database.Database
  try {
    check = new Database(filePath, { fileMustExist: true, readonly: true })
  } catch {
    throw new BusinessError('الملف المختار ليس ملف قاعدة بيانات SQLite صالحًا')
  }
  try {
    validateOpenDatabase(check)
  } finally {
    check.close()
  }
}

async function executeDatabaseExport(db: Database.Database, destPath: string): Promise<void> {
  if (canonical(destPath) === canonical(getDbPath())) {
    throw new BusinessError('لا يمكن التصدير فوق قاعدة البيانات الحية')
  }
  const parent = path.dirname(path.resolve(destPath))
  if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
    throw new BusinessError('مجلد التصدير غير موجود')
  }
  const partial = `${destPath}.partial`
  fs.rmSync(partial, { force: true })
  try {
    await db.backup(partial)
    const copy = new Database(partial, { fileMustExist: true })
    try {
      copy.pragma('journal_mode = DELETE')
      validateOpenDatabase(copy)
    } finally {
      copy.close()
    }
    fs.chmodSync(partial, 0o600)
    fs.renameSync(partial, destPath)
  } catch (error) {
    fs.rmSync(partial, { force: true })
    throw error
  }
}

export function exportDatabaseTo(db: Database.Database, destPath: string): Promise<void> {
  return runDatabaseOperation('exporting', () => executeDatabaseExport(db, destPath))
}

export function cleanupOrphanImportFiles(): void {
  const dbPath = getDbPath()
  const dir = path.dirname(dbPath)
  if (!fs.existsSync(dir)) return
  const prefix = `${path.basename(dbPath)}.import-`
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(prefix) && (name.endsWith('.staging') || name.endsWith('.partial'))) {
      fs.rmSync(path.join(dir, name), { force: true })
    }
  }
}

async function executeDatabaseImport(db: Database.Database, sourcePath: string): Promise<void> {
  const dbPath = getDbPath()
  if (canonical(sourcePath) === canonical(dbPath)) {
    throw new BusinessError('لا يمكن استيراد قاعدة البيانات الحية نفسها')
  }
  assertValidDatabaseFile(sourcePath)

  // العملية كلها ممسوكة بقفل الاستيراد؛ ننفّذ نسخة الأمان داخله مباشرة حتى لا توجد
  // نافذة زمنية بين اكتمال النسخة وبدء الاستبدال تسمح بعملية متعارضة أخرى.
  const safety = await executeBackup(db, 'manual')
  const verifiedSafetyPath = [safety.local, safety.onedrive]
    .find((attempt) => attempt.status === 'success' && attempt.filePath && fs.existsSync(attempt.filePath))
    ?.filePath
  if (!verifiedSafetyPath) {
    throw new BusinessError('توقف الاستيراد لأن إنشاء نسخة الأمان فشل في كل الوجهات')
  }
  assertValidDatabaseFile(verifiedSafetyPath)

  const token = randomUUID()
  const stagingPartial = `${dbPath}.import-${token}.partial`
  const staging = `${dbPath}.import-${token}.staging`
  const rollback = `${dbPath}.rollback-${token}`
  const rollbackSidecars: string[] = []
  let liveDatabaseWasClosed = false

  try {
    fs.copyFileSync(sourcePath, stagingPartial)
    fs.chmodSync(stagingPartial, 0o600)
    fs.renameSync(stagingPartial, staging)
    assertValidDatabaseFile(staging)

    db.pragma('wal_checkpoint(TRUNCATE)')
    closeDb()
    liveDatabaseWasClosed = true
    fs.renameSync(dbPath, rollback)
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${dbPath}${suffix}`
      if (fs.existsSync(sidecar)) {
        const rollbackSidecar = `${rollback}${suffix}`
        fs.renameSync(sidecar, rollbackSidecar)
        rollbackSidecars.push(rollbackSidecar)
      }
    }
    fs.renameSync(staging, dbPath)

    const replacement = new Database(dbPath, { fileMustExist: true })
    try {
      replacement.pragma('foreign_keys = ON')
      validateOpenDatabase(replacement)
    } finally {
      replacement.close()
    }

    fs.rmSync(rollback, { force: true })
    rollbackSidecars.forEach((file) => fs.rmSync(file, { force: true }))
    app.relaunch()
    app.exit(0)
  } catch (error) {
    fs.rmSync(stagingPartial, { force: true })
    fs.rmSync(staging, { force: true })
    let rollbackRecovered = false
    if (fs.existsSync(rollback)) {
      fs.rmSync(dbPath, { force: true })
      fs.renameSync(rollback, dbPath)
      for (const rollbackSidecar of rollbackSidecars) {
        const suffix = rollbackSidecar.endsWith('-wal') ? '-wal' : '-shm'
        if (fs.existsSync(rollbackSidecar)) fs.renameSync(rollbackSidecar, `${dbPath}${suffix}`)
      }
      try {
        const restored = getDb()
        rollbackRecovered = restored.pragma('integrity_check', { simple: true }) === 'ok'
      } catch {
        rollbackRecovered = false
      }
    }
    if (liveDatabaseWasClosed) {
      dialog.showErrorBox(
        'فشل استيراد قاعدة البيانات',
        rollbackRecovered
          ? 'تمت استعادة قاعدة البيانات القديمة. سيُعاد تشغيل التطبيق الآن للتأكد من استخدام الاتصال السليم.'
          : 'تعذرت استعادة اتصال قاعدة البيانات القديمة بأمان. سيُعاد تشغيل التطبيق؛ لا تُدخل بيانات جديدة قبل مراجعة النسخة الاحتياطية.'
      )
      app.relaunch()
      app.exit(1)
      return
    }
    throw error
  }
}

export function importDatabaseFrom(db: Database.Database, sourcePath: string): Promise<void> {
  return runDatabaseOperation('importing', () => executeDatabaseImport(db, sourcePath))
}
