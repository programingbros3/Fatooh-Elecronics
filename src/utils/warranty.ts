import type { Warranty, WarrantyUnit } from '../types/shared'
import { businessDateForDisplay } from './format'

const MS_PER_DAY = 1000 * 60 * 60 * 24

const UNIT_DAYS: Record<WarrantyUnit, number> = {
  day: 1,
  week: 7,
  month: 30,
  year: 365
}

type PluralForms = { one: string; two: string; few: string; many: string }

const UNIT_LABELS: Record<WarrantyUnit, PluralForms> = {
  day: { one: 'يوم', two: 'يومين', few: 'أيام', many: 'يومًا' },
  week: { one: 'أسبوع', two: 'أسبوعين', few: 'أسابيع', many: 'أسبوعًا' },
  month: { one: 'شهر', two: 'شهرين', few: 'أشهر', many: 'شهرًا' },
  year: { one: 'سنة', two: 'سنتين', few: 'سنوات', many: 'عامًا' }
}

function calendarDayNumber(value: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return Number.NaN
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / MS_PER_DAY
}

function pluralize(count: number, forms: PluralForms): string {
  if (count === 1) return forms.one
  if (count === 2) return forms.two
  if (count >= 3 && count <= 10) return `${count} ${forms.few}`
  return `${count} ${forms.many}`
}

function pickDisplayUnit(daysRemaining: number): WarrantyUnit {
  if (daysRemaining >= UNIT_DAYS.year) return 'year'
  if (daysRemaining >= UNIT_DAYS.month) return 'month'
  if (daysRemaining >= UNIT_DAYS.week) return 'week'
  return 'day'
}

function remainingCalendarDays(warranty: Warranty, now: Date): number {
  return calendarDayNumber(warranty.endDate) - calendarDayNumber(businessDateForDisplay(now))
}

// الضمان ساري طوال يوم end_date في منطقة المتجر، ولا يعاد حساب النهاية في الواجهة.
export function getWarrantyStatus(
  warranty: Warranty,
  now: Date = new Date()
): 'active' | 'expired' {
  const remaining = remainingCalendarDays(warranty, now)
  return Number.isFinite(remaining) && remaining >= 0 ? 'active' : 'expired'
}

export function getWarrantyRemaining(warranty: Warranty, now: Date = new Date()): string {
  const daysRemaining = remainingCalendarDays(warranty, now)
  if (!Number.isFinite(daysRemaining) || daysRemaining < 0) return 'منتهي'
  if (daysRemaining === 0) return 'ينتهي اليوم'

  const unit = pickDisplayUnit(daysRemaining)
  const count = Math.max(1, Math.round(daysRemaining / UNIT_DAYS[unit]))
  return `باقي ${pluralize(count, UNIT_LABELS[unit])}`
}
