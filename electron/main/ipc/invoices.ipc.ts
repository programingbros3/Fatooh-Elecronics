import type Database from 'better-sqlite3'
import { getUnifiedInvoices, type UnifiedInvoicesResult } from '../domain/unifiedInvoices'
import { handleIpc, registerProtectedIpc } from './helpers'

export type {
  UnifiedInvoiceFilters,
  UnifiedInvoiceRow,
  UnifiedInvoicesResult,
  UnifiedInvoiceType
} from '../domain/unifiedInvoices'

export function registerInvoicesIpc(db: Database.Database): void {
  registerProtectedIpc('invoices:getUnified', (_event, filters: unknown) =>
    handleIpc<UnifiedInvoicesResult>(() => getUnifiedInvoices(db, filters))
  )
}
