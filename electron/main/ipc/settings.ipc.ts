import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc } from './helpers'

export function registerSettingsIpc(db: Database.Database): void {
  ipcMain.handle('settings:get', (_event, key: string) =>
    handleIpc<string | null>(() => {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
        | { value: string }
        | undefined
      return row?.value ?? null
    })
  )

  ipcMain.handle('settings:set', (_event, key: string, value: string) =>
    handleIpc<void>(() => {
      db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      ).run(key, value)
    })
  )
}
