import { describe, expect, it } from 'vitest'
import { computeWarrantyEndDate } from '../electron/main/utils/warranty'

describe('warranty calendar arithmetic', () => {
  it('clamps January 31 to the last valid day of February', () => {
    expect(computeWarrantyEndDate('2025-01-31', { durationValue: 1, durationUnit: 'month' })).toBe('2025-02-28')
    expect(computeWarrantyEndDate('2024-01-31', { durationValue: 1, durationUnit: 'month' })).toBe('2024-02-29')
  })

  it('clamps leap day when adding a year', () => {
    expect(computeWarrantyEndDate('2024-02-29', { durationValue: 1, durationUnit: 'year' })).toBe('2025-02-28')
  })
})
