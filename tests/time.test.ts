import { describe, expect, it } from 'vitest'
import {
  businessDateForInstant,
  businessDayUtcBounds,
  isValidCalendarDate,
  parseStoredUtcTimestamp
} from '../electron/main/domain/time'

describe('business time policy', () => {
  it('buckets instants around local midnight in Asia/Hebron', () => {
    expect(businessDateForInstant(new Date('2026-08-05T20:59:00Z'), 'Asia/Hebron')).toBe('2026-08-05')
    expect(businessDateForInstant(new Date('2026-08-05T21:01:00Z'), 'Asia/Hebron')).toBe('2026-08-06')
  })

  it('returns half-open UTC bounds', () => {
    const bounds = businessDayUtcBounds('2026-08-06', 'Asia/Hebron')
    expect(bounds.startUtc).toBe('2026-08-05T21:00:00.000Z')
    expect(bounds.endUtcExclusive).toBe('2026-08-06T21:00:00.000Z')
  })

  it('handles a DST transition with a 23-hour business day', () => {
    const bounds = businessDayUtcBounds('2026-03-29', 'Europe/Berlin')
    expect(Date.parse(bounds.endUtcExclusive) - Date.parse(bounds.startUtc)).toBe(23 * 60 * 60 * 1000)
  })

  it('parses legacy SQLite UTC timestamps without Z', () => {
    expect(parseStoredUtcTimestamp('2026-08-06 12:34:56').toISOString()).toBe(
      '2026-08-06T12:34:56.000Z'
    )
  })

  it('rejects impossible calendar dates', () => {
    expect(isValidCalendarDate('2024-02-29')).toBe(true)
    expect(isValidCalendarDate('2025-02-29')).toBe(false)
  })
})
