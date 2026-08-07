import { BusinessError } from '../ipc/errors'
import type Database from 'better-sqlite3'

export const DEFAULT_SHOP_TIMEZONE = 'Asia/Hebron'
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

export function nowUtcIso(clock: () => Date = () => new Date()): string {
  return clock().toISOString()
}

export function parseStoredUtcTimestamp(value: string): Date {
  if (typeof value !== 'string') throw new BusinessError('التاريخ المخزن غير صالح')
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value
  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) throw new BusinessError('التاريخ المخزن غير صالح')
  return parsed
}

export function isValidCalendarDate(value: string): boolean {
  const match = CALENDAR_DATE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function assertValidDateRange(from: string, to: string): void {
  if (!isValidCalendarDate(from) || !isValidCalendarDate(to)) {
    throw new BusinessError('نطاق التاريخ غير صالح')
  }
  if (from > to) throw new BusinessError('تاريخ البداية يجب ألا يكون بعد تاريخ النهاية')
}

function calendarParts(date: Date, timezone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date)
  return Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)])
  )
}

export function zonedDateTimeParts(
  instant: Date,
  timezone: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  assertValidTimezone(timezone)
  const parts = calendarParts(instant, timezone)
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second
  }
}

export function assertValidTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone }).format(0)
  } catch {
    throw new BusinessError('المنطقة الزمنية غير صالحة')
  }
}

export function businessDateForInstant(instant: Date, timezone: string): string {
  const parts = zonedDateTimeParts(instant, timezone)
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

function startOfBusinessDateUtc(date: string, timezone: string): Date {
  if (!isValidCalendarDate(date)) throw new BusinessError('التاريخ غير صالح')
  assertValidTimezone(timezone)
  const [year, month, day] = date.split('-').map(Number)
  const targetAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0)
  let candidate = new Date(targetAsUtc)
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const observed = calendarParts(candidate, timezone)
    const observedAsUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second
    )
    const adjustment = targetAsUtc - observedAsUtc
    if (adjustment === 0) return candidate
    candidate = new Date(candidate.getTime() + adjustment)
  }
  return candidate
}

function nextCalendarDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

export function businessDayUtcBounds(
  date: string,
  timezone: string
): { startUtc: string; endUtcExclusive: string } {
  return {
    startUtc: startOfBusinessDateUtc(date, timezone).toISOString(),
    endUtcExclusive: startOfBusinessDateUtc(nextCalendarDate(date), timezone).toISOString()
  }
}

export function businessDateRangeUtcBounds(
  from: string,
  to: string,
  timezone: string
): { startUtc: string; endUtcExclusive: string } {
  assertValidDateRange(from, to)
  return {
    startUtc: businessDayUtcBounds(from, timezone).startUtc,
    endUtcExclusive: businessDayUtcBounds(to, timezone).endUtcExclusive
  }
}

export function getShopTimezone(db: Database.Database): string {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'shop_timezone'").get() as
    | { value: string }
    | undefined
  const timezone = row?.value || DEFAULT_SHOP_TIMEZONE
  assertValidTimezone(timezone)
  return timezone
}
