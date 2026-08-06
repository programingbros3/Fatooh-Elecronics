import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  businessDateForInstant,
  businessDayUtcBounds,
  parseStoredUtcTimestamp
} from '../electron/main/domain/time'
import { computeWarrantyEndDate } from '../electron/main/utils/warranty'
import {
  toWarranty as toMaintenanceWarranty,
  type WarrantyRecord as MaintenanceWarrantyRecord
} from '../src/types/maintenance'
import {
  toWarranty as toSalesWarranty,
  type WarrantyRecord as SalesWarrantyRecord
} from '../src/types/sales'
import {
  configureDisplaySettings,
  formatDate,
  formatDateTime
} from '../src/utils/format'
import { getWarrantyRemaining, getWarrantyStatus } from '../src/utils/warranty'

describe('UTC storage and business-day boundaries', () => {
  beforeEach(() => {
    configureDisplaySettings({ timezone: 'Asia/Hebron' })
  })

  it('treats legacy SQLite timestamps without Z as UTC in main and renderer', () => {
    const legacy = '2026-08-06 21:01:02.345'

    expect(parseStoredUtcTimestamp(legacy).toISOString()).toBe('2026-08-06T21:01:02.345Z')
    expect(formatDateTime(legacy)).toBe('07/08/2026 00:01')
  })

  it('buckets 23:59 and 00:01 by the shop local date', () => {
    expect(businessDateForInstant(new Date('2026-08-06T20:59:00Z'), 'Asia/Hebron')).toBe(
      '2026-08-06'
    )
    expect(businessDateForInstant(new Date('2026-08-06T21:01:00Z'), 'Asia/Hebron')).toBe(
      '2026-08-07'
    )
  })

  it('returns half-open business-day bounds at the exact boundary', () => {
    const bounds = businessDayUtcBounds('2026-08-06', 'Asia/Hebron')

    expect(bounds).toEqual({
      startUtc: '2026-08-05T21:00:00.000Z',
      endUtcExclusive: '2026-08-06T21:00:00.000Z'
    })
    expect(
      businessDateForInstant(new Date(Date.parse(bounds.endUtcExclusive) - 1), 'Asia/Hebron')
    ).toBe('2026-08-06')
    expect(
      businessDateForInstant(new Date(bounds.endUtcExclusive), 'Asia/Hebron')
    ).toBe('2026-08-07')
  })

  it('accounts for both 23-hour and 25-hour DST business days', () => {
    const spring = businessDayUtcBounds('2026-03-29', 'Europe/Berlin')
    const autumn = businessDayUtcBounds('2026-10-25', 'Europe/Berlin')

    expect(Date.parse(spring.endUtcExclusive) - Date.parse(spring.startUtc)).toBe(
      23 * 60 * 60 * 1000
    )
    expect(Date.parse(autumn.endUtcExclusive) - Date.parse(autumn.startUtc)).toBe(
      25 * 60 * 60 * 1000
    )
  })
})

describe('persisted warranty calendar policy in the renderer', () => {
  beforeEach(() => {
    configureDisplaySettings({ timezone: 'Asia/Hebron' })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('clamps end-of-month and leap-year warranty arithmetic', () => {
    expect(computeWarrantyEndDate('2025-01-31', { durationValue: 1, durationUnit: 'month' })).toBe(
      '2025-02-28'
    )
    expect(computeWarrantyEndDate('2024-01-31', { durationValue: 1, durationUnit: 'month' })).toBe(
      '2024-02-29'
    )
    expect(computeWarrantyEndDate('2024-02-29', { durationValue: 1, durationUnit: 'year' })).toBe(
      '2025-02-28'
    )
  })

  it('maps the persisted end_date for both sales and maintenance without recomputing it', () => {
    const persisted = {
      id: 1,
      source_type: 'sale',
      invoice_item_id: 11,
      maintenance_operation_id: null,
      maintenance_request_id: null,
      duration_value: 1,
      duration_unit: 'year',
      start_date: '2026-01-01',
      // Intentionally differs from start + duration: persisted main-process data is authoritative.
      end_date: '2026-01-03'
    } satisfies SalesWarrantyRecord
    const maintenancePersisted = {
      ...persisted,
      source_type: 'maintenance',
      invoice_item_id: null,
      maintenance_request_id: 22
    } satisfies MaintenanceWarrantyRecord

    expect(toSalesWarranty(persisted).endDate).toBe('2026-01-03')
    expect(toMaintenanceWarranty(maintenancePersisted).endDate).toBe('2026-01-03')
    expect(formatDate(toSalesWarranty(persisted).endDate)).toBe('03/01/2026')
  })

  it('keeps a warranty active through its final local day and expires it the next day', () => {
    const warranty = toSalesWarranty({
      id: 2,
      source_type: 'sale',
      invoice_item_id: 12,
      maintenance_operation_id: null,
      maintenance_request_id: null,
      duration_value: 1,
      duration_unit: 'year',
      start_date: '2026-01-01',
      end_date: '2026-01-03'
    })

    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-03T21:59:00Z')) // 23:59 on endDate in Asia/Hebron.
    expect(getWarrantyStatus(warranty)).toBe('active')
    expect(getWarrantyRemaining(warranty)).toBe('ينتهي اليوم')

    vi.setSystemTime(new Date('2026-01-03T22:01:00Z')) // 00:01 on the following local day.
    expect(getWarrantyStatus(warranty)).toBe('expired')
    expect(getWarrantyRemaining(warranty)).toBe('منتهي')
  })
})
