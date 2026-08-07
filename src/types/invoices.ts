import type { PaymentMethod } from './shared'

export type UnifiedInvoiceType = 'sale' | 'maintenance'

export interface UnifiedInvoiceRow {
  type: UnifiedInvoiceType
  id: number
  reference: string
  date: string
  payment_method: PaymentMethod | null
  total_amount: number
}

export interface UnifiedInvoiceFilters {
  search?: string
  from?: string
  to?: string
  limit: number
  offset: number
}

export interface UnifiedInvoicesResult {
  rows: UnifiedInvoiceRow[]
  total: number
}
