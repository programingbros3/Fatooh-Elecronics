import type Database from 'better-sqlite3'
import { registerAuthIpc } from './auth.ipc'
import { registerSettingsIpc } from './settings.ipc'
import { registerTransactionsIpc } from './transactions.ipc'
import { registerInventoryIpc } from './inventory.ipc'
import { registerSalesIpc } from './sales.ipc'
import { registerMaintenanceIpc } from './maintenance.ipc'
import { registerReportsIpc } from './reports.ipc'
import { registerDailyCashIpc } from './dailyCash.ipc'
import { registerBackupIpc } from './backup.ipc'
import { registerPrintIpc } from './print.ipc'
import { registerDiagnosticsIpc } from './diagnostics.ipc'
import { registerInvoicesIpc } from './invoices.ipc'

// نقطة تجميع كل الـ IPC handlers - كل عضو بالفريق بيضيف هون سطر تسجيل خاص بوحدته
export function registerIpcHandlers(db: Database.Database): void {
  registerAuthIpc(db)
  registerSettingsIpc(db)
  registerTransactionsIpc(db)
  registerInventoryIpc(db)
  registerSalesIpc(db)
  registerMaintenanceIpc(db)
  registerInvoicesIpc(db)
  registerReportsIpc(db)
  registerDailyCashIpc(db)
  registerBackupIpc(db)
  registerPrintIpc()
  registerDiagnosticsIpc()
}
