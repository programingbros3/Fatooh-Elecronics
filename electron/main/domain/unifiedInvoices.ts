import type Database from 'better-sqlite3'
import { BusinessError } from '../ipc/errors'
import {
  assertCalendarDate,
  assertPagination,
  assertRecord,
  assertStringLength
} from './validation'
import { businessDayUtcBounds, getShopTimezone } from './time'

export type UnifiedInvoiceType = 'sale' | 'maintenance'

export interface UnifiedInvoiceRow {
  type: UnifiedInvoiceType
  id: number
  reference: string
  date: string
  payment_method: 'cash' | 'visa' | null
  total_amount: number
}

export interface UnifiedInvoiceFilters {
  search?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface UnifiedInvoicesResult {
  rows: UnifiedInvoiceRow[]
  total: number
}

const UNIFIED_INVOICES_CTE = `
  WITH unified_invoices AS (
    SELECT
      'sale' AS type,
      id,
      invoice_number AS reference,
      created_at AS date,
      payment_method,
      total_amount,
      invoice_number AS search_text,
      0 AS source_order
    FROM invoices
    UNION ALL
    SELECT
      'maintenance' AS type,
      id,
      device_name AS reference,
      delivered_at AS date,
      payment_method,
      total_amount,
      COALESCE(customer_name, '') || ' ' || COALESCE(customer_phone, '') || ' ' || device_name
        AS search_text,
      1 AS source_order
    FROM maintenance_requests
    WHERE status = 'delivered' AND delivered_at IS NOT NULL
  )`

function normalizeFilters(value: unknown): UnifiedInvoiceFilters {
  assertRecord(value, 'فلاتر الفواتير')
  assertPagination(value.limit, value.offset)
  if (value.limit === undefined || value.offset === undefined || (value.limit as number) > 250) {
    throw new BusinessError('عدد صفوف الصفحة غير صالح')
  }
  const search =
    value.search === undefined
      ? undefined
      : assertStringLength(value.search, 'قيمة البحث', { max: 200 })
  if (value.from !== undefined) assertCalendarDate(value.from, 'تاريخ البداية')
  if (value.to !== undefined) assertCalendarDate(value.to, 'تاريخ النهاية')
  const from = value.from as string | undefined
  const to = value.to as string | undefined
  if (from && to && from > to) {
    throw new BusinessError('تاريخ البداية يجب ألا يكون بعد تاريخ النهاية')
  }

  return {
    search,
    from,
    to,
    limit: value.limit as number,
    offset: value.offset as number
  }
}

function buildUnifiedWhere(
  db: Database.Database,
  filters: UnifiedInvoiceFilters
): { where: string; params: unknown[] } {
  const conditions: string[] = []
  const params: unknown[] = []
  const timezone = getShopTimezone(db)

  if (filters.from) {
    conditions.push('date >= ?')
    params.push(businessDayUtcBounds(filters.from, timezone).startUtc)
  }
  if (filters.to) {
    conditions.push('date < ?')
    params.push(businessDayUtcBounds(filters.to, timezone).endUtcExclusive)
  }
  if (filters.search?.trim()) {
    conditions.push('search_text LIKE ?')
    params.push(`%${filters.search.trim()}%`)
  }

  return {
    where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params
  }
}

export function getUnifiedInvoices(
  db: Database.Database,
  rawFilters: unknown
): UnifiedInvoicesResult {
  const filters = normalizeFilters(rawFilters)
  const { where, params } = buildUnifiedWhere(db, filters)
  const count = db
    .prepare(`${UNIFIED_INVOICES_CTE} SELECT COUNT(*) AS count FROM unified_invoices ${where}`)
    .get(...params) as { count: number }
  const rows = db
    .prepare(
      `${UNIFIED_INVOICES_CTE}
       SELECT type, id, reference, date, payment_method, total_amount
       FROM unified_invoices
       ${where}
       ORDER BY date DESC, source_order ASC, id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, filters.limit, filters.offset) as UnifiedInvoiceRow[]

  return { rows, total: count.count }
}
