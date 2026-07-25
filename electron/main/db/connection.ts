import path from 'node:path'
import { app } from 'electron'
import Database from 'better-sqlite3'

let db: Database.Database | null = null

export function getDb(): Database.Database {
  if (db) return db

  const dbPath = app.isPackaged
    ? path.join(app.getPath('userData'), 'shop.db')
    : path.join(app.getAppPath(), 'shop.db')

  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  return db
}
