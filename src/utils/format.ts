// مرجع العرض الوحيد للعملة والتاريخ والوقت في الـ renderer. تُحدّث القيم من إعدادات
// المتجر بعد تسجيل الدخول؛ وتبقى القيم الافتراضية صالحة أثناء التحميل أو عند فشل القراءة.

export const DEFAULT_CURRENCY_SYMBOL = '₪'
export const DEFAULT_SHOP_TIMEZONE = 'Asia/Hebron'

let currencySymbol = DEFAULT_CURRENCY_SYMBOL
let shopTimezone = DEFAULT_SHOP_TIMEZONE

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const LEGACY_UTC_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/

const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر'
]

interface DateParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

export interface DisplaySettings {
  currencySymbol: string
  timezone: string
}

function pad(value: number): string {
  return value.toString().padStart(2, '0')
}

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(0)
    return true
  } catch {
    return false
  }
}

export function configureDisplaySettings(settings: Partial<DisplaySettings>): void {
  const nextSymbol = settings.currencySymbol?.trim()
  if (nextSymbol && nextSymbol.length <= 5) currencySymbol = nextSymbol
  if (settings.timezone && isValidTimezone(settings.timezone)) shopTimezone = settings.timezone
}

export function getConfiguredShopTimezone(): string {
  return shopTimezone
}

function calendarParts(value: string): DateParts | null {
  const match = CALENDAR_DATE.exec(value)
  if (!match) return null
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: 0,
    minute: 0
  }
}

// القيم القديمة المخزنة بصيغة SQLite بلا لاحقة منطقة زمنية هي UTC، وليست وقت الجهاز.
function parseStoredInstant(value: string | Date): Date {
  if (value instanceof Date) return value
  const legacy = LEGACY_UTC_TIMESTAMP.exec(value)
  const normalized = legacy ? `${legacy[1]}T${legacy[2]}Z` : value
  return new Date(normalized)
}

function zonedParts(value: string | Date): DateParts {
  if (typeof value === 'string') {
    const plainDate = calendarParts(value)
    if (plainDate) return plainDate
  }

  const instant = parseStoredInstant(value)
  if (Number.isNaN(instant.getTime())) {
    return { year: 0, month: 1, day: 1, hour: 0, minute: 0 }
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: shopTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0)
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute')
  }
}

export function businessDateForDisplay(instant: Date = new Date()): string {
  const parts = zonedParts(instant)
  return `${String(parts.year).padStart(4, '0')}-${pad(parts.month)}-${pad(parts.day)}`
}

function withThousandsSeparators(integerDigits: string): string {
  const negative = integerDigits.startsWith('-')
  const digits = negative ? integerDigits.slice(1) : integerDigits
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return negative ? `-${grouped}` : grouped
}

export function formatCurrency(amount: number): string {
  const trimmed = amount.toFixed(2).replace(/\.?0+$/, '')
  const [integerPart, decimalPart] = trimmed.split('.')
  const formatted = decimalPart
    ? `${withThousandsSeparators(integerPart)}.${decimalPart}`
    : withThousandsSeparators(integerPart)
  return `${formatted} ${currencySymbol}`
}

export function formatDate(date: string | Date, format: 'short' | 'long' = 'short'): string {
  const { day, month, year } = zonedParts(date)
  if (year === 0) return '—'
  if (format === 'long') return `${day} ${ARABIC_MONTHS[month - 1]} ${year}`
  return `${pad(day)}/${pad(month)}/${year}`
}

export function formatDateTime(date: string | Date): string {
  const parts = zonedParts(date)
  if (parts.year === 0) return '—'
  return `${pad(parts.day)}/${pad(parts.month)}/${parts.year} ${pad(parts.hour)}:${pad(parts.minute)}`
}

export function formatQuantity(qty: number): string {
  return withThousandsSeparators(Math.round(qty).toString())
}
