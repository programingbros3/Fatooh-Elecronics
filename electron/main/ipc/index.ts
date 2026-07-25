import type Database from 'better-sqlite3'
import { registerAuthIpc } from './auth.ipc'
import { registerSettingsIpc } from './settings.ipc'

// نقطة تجميع كل الـ IPC handlers - كل عضو بالفريق بيضيف هون سطر تسجيل خاص بوحدته
// (مثال: registerInventoryIpc(db), registerSalesIpc(db), registerMaintenanceIpc(db))
export function registerIpcHandlers(db: Database.Database): void {
  registerAuthIpc(db)
  registerSettingsIpc(db)
}
