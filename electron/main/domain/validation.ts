import { BusinessError } from '../ipc/errors'
import { assertValidDateRange, isValidCalendarDate } from './time'

export const DEFAULT_TEXT_LIMIT = 500
export const MAX_NOTES_LENGTH = 4_000
export const MAX_BATCH_ITEMS = 500

export function assertRecord<T extends object>(value: T, label?: string): void
export function assertRecord(value: unknown, label?: string): asserts value is Record<string, unknown>
export function assertRecord(value: unknown, label = 'البيانات'): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new BusinessError(`${label} غير صالحة`)
  }
}

export function assertValidId(value: unknown, label = 'المعرّف'): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new BusinessError(`${label} غير صالح`)
  }
}

export function assertPositiveInteger(value: unknown, label: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new BusinessError(`${label} لازم يكون رقم صحيح أكبر من صفر`)
  }
}

export function assertNonNegativeInteger(value: unknown, label: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new BusinessError(`${label} لازم يكون رقم صحيح صفر أو أكثر`)
  }
}

export function assertFiniteMoney(
  value: unknown,
  label: string,
  options: { positive?: boolean; allowNegative?: boolean } = {}
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BusinessError(`${label} غير صالح`)
  }
  if (!options.allowNegative && value < 0) {
    throw new BusinessError(`${label} لازم يكون صفر أو أكثر`)
  }
  const rounded = Math.round(value * 100) / 100
  if (!Number.isSafeInteger(Math.round(value * 100))) {
    throw new BusinessError(`${label} أكبر من الحد المسموح`)
  }
  if (options.positive && rounded <= 0) {
    throw new BusinessError(`${label} لازم يكون أكبر من صفر`)
  }
  return rounded
}

export function assertStringLength(
  value: unknown,
  label: string,
  options: { min?: number; max?: number; trim?: boolean } = {}
): string {
  if (typeof value !== 'string') throw new BusinessError(`${label} غير صالح`)
  const normalized = options.trim === false ? value : value.trim()
  const min = options.min ?? 0
  const max = options.max ?? DEFAULT_TEXT_LIMIT
  if (normalized.length < min) throw new BusinessError(`${label} إلزامي`)
  if (normalized.length > max) {
    throw new BusinessError(`${label} أطول من الحد المسموح (${max} حرف)`)
  }
  return normalized
}

export function normalizeOptionalText(
  value: unknown,
  label: string,
  max = DEFAULT_TEXT_LIMIT
): string | null {
  if (value === undefined || value === null || value === '') return null
  const normalized = assertStringLength(value, label, { max })
  return normalized || null
}

export function normalizeOptionalBarcode(value: unknown): string | null {
  return normalizeOptionalText(value, 'الباركود', 128)
}

export function assertEnumValue<const T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string
): asserts value is T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new BusinessError(`${label} غير صالح`)
  }
}

export function assertBoolean(value: unknown, label: string): asserts value is boolean {
  if (typeof value !== 'boolean') throw new BusinessError(`${label} غير صالح`)
}

export function assertArraySize(value: unknown, label: string, max = MAX_BATCH_ITEMS): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length === 0) throw new BusinessError(`${label} فارغة`)
  if (value.length > max) throw new BusinessError(`${label} تحتوي على عناصر أكثر من الحد المسموح`)
}

export function assertPagination(limit: unknown, offset: unknown): void {
  if (limit !== undefined && (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 500)) {
    throw new BusinessError('حجم الصفحة غير صالح')
  }
  if (offset !== undefined && (!Number.isSafeInteger(offset) || (offset as number) < 0)) {
    throw new BusinessError('إزاحة الصفحة غير صالحة')
  }
  if (limit === undefined && offset !== undefined && offset !== 0) {
    throw new BusinessError('لا يمكن إرسال إزاحة بدون حجم صفحة')
  }
}

export function assertCalendarDate(value: unknown, label = 'التاريخ'): asserts value is string {
  if (typeof value !== 'string' || !isValidCalendarDate(value)) {
    throw new BusinessError(`${label} غير صالح`)
  }
}

export function assertDateRange(from: unknown, to: unknown): asserts from is string {
  assertCalendarDate(from, 'تاريخ البداية')
  assertCalendarDate(to, 'تاريخ النهاية')
  assertValidDateRange(from, to as string)
}
