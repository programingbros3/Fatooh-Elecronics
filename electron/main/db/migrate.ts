import bcrypt from 'bcrypt'
import type Database from 'better-sqlite3'
import schemaSql from './schema.sql?raw'

const SEED_PASSWORD = 'admin123'
const SEED_FULL_NAME = 'مدير النظام'

// ينشئ كل الجداول (لو مش موجودة) ويضيف مستخدم تجريبي أول تشغيل فقط
export function runMigrations(db: Database.Database): void {
  db.exec(schemaSql)
  addMissingColumns(db)
  seedDefaultUser(db)
  seedDefaultCategories(db)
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
  { table: 'backups_log', column: 'error_message', definition: 'TEXT' }
]

function addMissingColumns(db: Database.Database): void {
  for (const { table, column, definition } of ADDED_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (columns.some((existing) => existing.name === column)) continue

    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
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
