// مرجع موحّد لحساب حالة الضمان والمدة المتبقية منه - يُستخدم بأي مكان
// بيعرض عداد ضمان (شاشة المبيعات وشاشة الصيانة) بدل ما كل شاشة تحسبها لحالها.
import type { Warranty, WarrantyUnit } from '../types/shared'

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

// تفكيك يدوي لسلاسل "YYYY-MM-DD" كتوقيت محلي (نفس منطق src/utils/format.ts)
// لتفادي انزياح اليوم بالمناطق الزمنية السالبة عن UTC
function parseIsoDate(date: string): Date {
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch
    return new Date(Number(year), Number(month) - 1, Number(day))
  }
  return new Date(date)
}

function getWarrantyEndDate(warranty: Warranty): Date {
  const start = parseIsoDate(warranty.startDate)
  const end = new Date(start)

  switch (warranty.durationUnit) {
    case 'day':
      end.setDate(end.getDate() + warranty.durationValue)
      break
    case 'week':
      end.setDate(end.getDate() + warranty.durationValue * 7)
      break
    case 'month':
      end.setMonth(end.getMonth() + warranty.durationValue)
      break
    case 'year':
      end.setFullYear(end.getFullYear() + warranty.durationValue)
      break
  }

  return end
}

function pluralize(count: number, forms: PluralForms): string {
  if (count === 1) return forms.one
  if (count === 2) return forms.two
  if (count >= 3 && count <= 10) return `${count} ${forms.few}`
  return `${count} ${forms.many}`
}

// أكبر وحدة زمنية مناسبة لعرض المدة المتبقية (يوم/أسبوع/شهر/سنة)
// بدون ربطها بالضرورة بوحدة الضمان الأصلية، فمثلًا ضمان سنة ممكن يتبقى منه أسبوع بس
function pickDisplayUnit(daysRemaining: number): WarrantyUnit {
  if (daysRemaining >= UNIT_DAYS.year) return 'year'
  if (daysRemaining >= UNIT_DAYS.month) return 'month'
  if (daysRemaining >= UNIT_DAYS.week) return 'week'
  return 'day'
}

export function getWarrantyStatus(warranty: Warranty): 'active' | 'expired' {
  return getWarrantyEndDate(warranty).getTime() > Date.now() ? 'active' : 'expired'
}

export function getWarrantyRemaining(warranty: Warranty): string {
  const endDate = getWarrantyEndDate(warranty)
  const msRemaining = endDate.getTime() - Date.now()

  if (msRemaining <= 0) return 'منتهي'

  const daysRemaining = Math.ceil(msRemaining / MS_PER_DAY)
  if (daysRemaining < 1) return 'ينتهي اليوم'

  const unit = pickDisplayUnit(daysRemaining)
  const count = Math.max(1, Math.round(daysRemaining / UNIT_DAYS[unit]))

  return `باقي ${pluralize(count, UNIT_LABELS[unit])}`
}
