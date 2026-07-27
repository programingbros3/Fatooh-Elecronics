import type Database from 'better-sqlite3'
import { registerAuthIpc } from './auth.ipc'
import { registerSettingsIpc } from './settings.ipc'
import { registerTransactionsIpc } from './transactions.ipc'
import { registerInventoryIpc } from './inventory.ipc'

// نقطة تجميع كل الـ IPC handlers - كل عضو بالفريق بيضيف هون سطر تسجيل خاص بوحدته
// (مثال: registerSalesIpc(db), registerMaintenanceIpc(db))
export function registerIpcHandlers(db: Database.Database): void {
  registerAuthIpc()
  registerSettingsIpc(db)
  registerTransactionsIpc(db)
  registerInventoryIpc(db)
}
