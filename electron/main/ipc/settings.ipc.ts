import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'

export function registerSettingsIpc(db: Database.Database): void {
  ipcMain.handle('settings:get', (_event, key: string): string | null => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value ?? null
  })

  ipcMain.handle('settings:set', (_event, key: string, value: string): void => {
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, value)
  })
}
