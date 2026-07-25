import bcrypt from 'bcrypt'
import type Database from 'better-sqlite3'
import schemaSql from './schema.sql?raw'

const SEED_USERNAME = 'admin'
const SEED_PASSWORD = 'admin123'
const SEED_FULL_NAME = 'مدير النظام'

// ينشئ كل الجداول (لو مش موجودة) ويضيف مستخدم تجريبي أول تشغيل فقط
export function runMigrations(db: Database.Database): void {
  db.exec(schemaSql)
  seedDefaultUser(db)
}

function seedDefaultUser(db: Database.Database): void {
  const existing = db
    .prepare('SELECT COUNT(*) as count FROM users')
    .get() as { count: number }

  if (existing.count > 0) return

  const passwordHash = bcrypt.hashSync(SEED_PASSWORD, 10)

  db.prepare(
    'INSERT INTO users (username, password_hash, full_name) VALUES (?, ?, ?)'
  ).run(SEED_USERNAME, passwordHash, SEED_FULL_NAME)
}
