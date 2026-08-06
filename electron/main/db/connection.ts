import path from 'node:path'
import { app } from 'electron'
import Database from 'better-sqlite3'

let db: Database.Database | null = null

export function getDbPath(): string {
  return app.isPackaged
    ? path.join(app.getPath('userData'), 'shop.db')
    : path.join(app.getAppPath(), 'shop.db')
}

export function getDb(): Database.Database {
  if (db) return db

  db = new Database(getDbPath())
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  return db
}

// تُستخدم فقط قبل استبدال ملف shop.db باستيراد كامل (راجع restore.ts) - تقفل الاتصال
// الحالي حتى يصير الملف حرًا للاستبدال، بلا محاولة إعادة فتحه بنفس الـ process
// (المسار الآمن الوحيد بعدها هو app.relaunch() الكامل، لا إعادة استخدام هذا الموديول)
export function closeDb(): void {
  db?.close()
  db = null
}
