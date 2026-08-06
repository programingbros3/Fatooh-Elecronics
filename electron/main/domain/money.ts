import { BusinessError } from '../ipc/errors'

export const MINOR_FACTOR = 100

export function toMinor(value: number, label = 'المبلغ'): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BusinessError(`${label} غير صالح`)
  }
  const minor = Math.round(value * MINOR_FACTOR)
  if (!Number.isSafeInteger(minor)) throw new BusinessError(`${label} أكبر من الحد المسموح`)
  return minor
}

export function fromMinor(value: number): number {
  if (!Number.isSafeInteger(value)) throw new BusinessError('قيمة مالية داخلية غير صالحة')
  return value / MINOR_FACTOR
}

// Largest-remainder allocation with stable line-order tie breaking.
export function allocateDiscountMinor(grossLines: readonly number[], discountMinor: number): number[] {
  if (!grossLines.every((value) => Number.isSafeInteger(value) && value >= 0)) {
    throw new BusinessError('إجمالي أحد بنود الفاتورة غير صالح')
  }
  if (!Number.isSafeInteger(discountMinor) || discountMinor < 0) {
    throw new BusinessError('قيمة الخصم غير صالحة')
  }

  const subtotal = grossLines.reduce((sum, value) => sum + value, 0)
  if (discountMinor > subtotal) throw new BusinessError('الخصم أكبر من إجمالي الفاتورة')
  if (subtotal === 0) {
    if (discountMinor !== 0) throw new BusinessError('لا يمكن خصم مبلغ من فاتورة قيمتها صفر')
    return grossLines.map(() => 0)
  }

  const allocations = grossLines.map((gross) => Math.floor((discountMinor * gross) / subtotal))
  const remainder = discountMinor - allocations.reduce((sum, value) => sum + value, 0)
  const order = grossLines
    .map((gross, index) => ({ index, remainder: (discountMinor * gross) % subtotal }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index)

  for (let index = 0; index < remainder; index += 1) allocations[order[index].index] += 1
  return allocations
}

export function proportionalPartialMinor(
  originalMinor: number,
  totalQuantity: number,
  returnedNow: number,
  returnedBefore: number,
  refundedBeforeMinor: number
): number {
  const remainingQuantity = totalQuantity - returnedBefore
  if (
    !Number.isSafeInteger(originalMinor) ||
    originalMinor < 0 ||
    !Number.isInteger(totalQuantity) ||
    totalQuantity <= 0 ||
    !Number.isInteger(returnedNow) ||
    returnedNow <= 0 ||
    !Number.isInteger(returnedBefore) ||
    returnedBefore < 0 ||
    returnedNow > remainingQuantity ||
    !Number.isSafeInteger(refundedBeforeMinor) ||
    refundedBeforeMinor < 0 ||
    refundedBeforeMinor > originalMinor
  ) {
    throw new BusinessError('بيانات المرتجع غير صالحة')
  }

  const remainingMinor = originalMinor - refundedBeforeMinor
  if (returnedNow === remainingQuantity) return remainingMinor
  return Math.floor((originalMinor * returnedNow) / totalQuantity)
}
