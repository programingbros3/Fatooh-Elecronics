import { describe, expect, it } from 'vitest'
import { allocateDiscountMinor, proportionalPartialMinor } from '../electron/main/domain/money'

describe('minor-unit allocation', () => {
  it('allocates a non-divisible discount deterministically', () => {
    const allocated = allocateDiscountMinor([100, 100, 100], 100)
    expect(allocated).toEqual([34, 33, 33])
    expect(allocated.reduce((sum, value) => sum + value, 0)).toBe(100)
  })

  it('preserves invoice invariants with unequal lines', () => {
    const gross = [199, 301, 500]
    const allocated = allocateDiscountMinor(gross, 137)
    const net = gross.map((value, index) => value - allocated[index])
    expect(allocated.reduce((sum, value) => sum + value, 0)).toBe(137)
    expect(net.reduce((sum, value) => sum + value, 0)).toBe(863)
  })

  it('supports zero-total invoices and full discounts', () => {
    expect(allocateDiscountMinor([0, 0], 0)).toEqual([0, 0])
    expect(allocateDiscountMinor([50, 50], 100)).toEqual([50, 50])
  })

  it('returns the exact residual cent on a final partial return', () => {
    const first = proportionalPartialMinor(100, 3, 1, 0, 0)
    const second = proportionalPartialMinor(100, 3, 1, 1, first)
    const final = proportionalPartialMinor(100, 3, 1, 2, first + second)
    expect([first, second, final]).toEqual([33, 33, 34])
    expect(first + second + final).toBe(100)
  })

  it('rejects a quantity or refund overflow', () => {
    expect(() => proportionalPartialMinor(100, 3, 2, 2, 66)).toThrow()
    expect(() => proportionalPartialMinor(100, 3, 1, 0, 101)).toThrow()
  })
})
