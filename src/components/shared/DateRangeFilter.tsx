import { useEffect, useState } from 'react'
import './DateRangeFilter.css'

export interface DateRange {
  from: string
  to: string
}

type FilterMode = 'day' | 'month' | 'year' | 'custom'

const MODE_LABEL: Record<FilterMode, string> = {
  day: 'يوم',
  month: 'شهر',
  year: 'سنة',
  custom: 'مخصص'
}

const MODES = Object.keys(MODE_LABEL) as FilterMode[]

// عدد السنوات الماضية المعروضة بقائمة اختيار السنة، إضافة للسنة الحالية
const PAST_YEARS_COUNT = 10

function pad(value: number): string {
  return value.toString().padStart(2, '0')
}

function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function monthBounds(year: number, month: number): DateRange {
  return {
    from: `${year}-${pad(month)}-01`,
    to: toIsoDate(new Date(year, month, 0))
  }
}

function yearBounds(year: number): DateRange {
  return { from: `${year}-01-01`, to: `${year}-12-31` }
}

interface DateRangeFilterProps {
  value: DateRange | null
  onChange: (range: DateRange) => void
}

// فلتر الفترة الموحّد لكل شاشات التقارير - أربعة أوضاع، لكن الخرج دايمًا نفس الشكل
// { from, to } بصيغة YYYY-MM-DD بغض النظر عن الوضع، فكل تقرير بيستهلك نفس القيمة بدون
// ما يعرف أصلًا كيف اختارها المستخدم (يوم/شهر/سنة/فترة حرة)
export default function DateRangeFilter({ value, onChange }: DateRangeFilterProps): JSX.Element {
  const today = new Date()

  const [mode, setMode] = useState<FilterMode>('month')
  const [day, setDay] = useState(() => toIsoDate(today))
  const [month, setMonth] = useState(() => today.getMonth() + 1)
  const [year, setYear] = useState(() => today.getFullYear())
  const [customFrom, setCustomFrom] = useState(() => monthBounds(today.getFullYear(), today.getMonth() + 1).from)
  const [customTo, setCustomTo] = useState(() => monthBounds(today.getFullYear(), today.getMonth() + 1).to)

  // من السنة الحالية للخلف - المستخدم يكبس على السنة بدل ما يكتبها. لو "year" الحالية
  // (مثلاً جاية من اختيار شهر بسنة قديمة) مش ضمن المدى الافتراضي، منضيفها حتى تبقى القائمة
  // متسقة مع القيمة المختارة فعليًا
  const yearOptions = Array.from(
    new Set([year, ...Array.from({ length: PAST_YEARS_COUNT + 1 }, (_, i) => today.getFullYear() - i)])
  ).sort((a, b) => b - a)

  // لو الأب لسا ما عنده قيمة (أول ظهور)، الافتراضي الشهر الحالي - بدل ما كل تقرير
  // يحسب "الشهر الحالي" بنفسه
  useEffect(() => {
    if (value === null) {
      onChange(monthBounds(today.getFullYear(), today.getMonth() + 1))
    }
    // يُنفَّذ مرة واحدة فقط عند التركيب، بغض النظر عن تغيّر value/onChange لاحقًا
  }, [])

  function handleModeChange(nextMode: FilterMode): void {
    setMode(nextMode)
    if (nextMode === 'day') onChange({ from: day, to: day })
    else if (nextMode === 'month') onChange(monthBounds(year, month))
    else if (nextMode === 'year') onChange(yearBounds(year))
    else onChange({ from: customFrom, to: customTo })
  }

  function handleDayChange(nextDay: string): void {
    setDay(nextDay)
    if (nextDay) onChange({ from: nextDay, to: nextDay })
  }

  function handleMonthInputChange(monthValue: string): void {
    const match = /^(\d{4})-(\d{2})$/.exec(monthValue)
    if (!match) return
    const nextYear = Number(match[1])
    const nextMonth = Number(match[2])
    setYear(nextYear)
    setMonth(nextMonth)
    onChange(monthBounds(nextYear, nextMonth))
  }

  function handleYearChange(yearValue: string): void {
    const nextYear = Number(yearValue)
    if (!Number.isInteger(nextYear)) return
    setYear(nextYear)
    onChange(yearBounds(nextYear))
  }

  function handleCustomFromChange(nextFrom: string): void {
    setCustomFrom(nextFrom)
    onChange({ from: nextFrom, to: customTo })
  }

  function handleCustomToChange(nextTo: string): void {
    setCustomTo(nextTo)
    onChange({ from: customFrom, to: nextTo })
  }

  return (
    <div className="date-range-filter">
      <div className="date-range-filter__modes" role="tablist">
        {MODES.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={mode === item}
            className={`date-range-filter__mode-btn${
              mode === item ? ' date-range-filter__mode-btn--active' : ''
            }`}
            onClick={() => handleModeChange(item)}
          >
            {MODE_LABEL[item]}
          </button>
        ))}
      </div>

      <div className="date-range-filter__field">
        {mode === 'day' && (
          <input
            type="date"
            value={day}
            onChange={(e) => handleDayChange(e.target.value)}
            aria-label="اليوم"
          />
        )}

        {mode === 'month' && (
          <input
            type="month"
            value={`${year}-${pad(month)}`}
            onChange={(e) => handleMonthInputChange(e.target.value)}
            aria-label="الشهر"
          />
        )}

        {mode === 'year' && (
          <select value={year} onChange={(e) => handleYearChange(e.target.value)} aria-label="السنة">
            {yearOptions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        )}

        {mode === 'custom' && (
          <>
            <div className="date-range-filter__date-field">
              <label htmlFor="date-range-from">من تاريخ</label>
              <input
                id="date-range-from"
                type="date"
                value={customFrom}
                onChange={(e) => handleCustomFromChange(e.target.value)}
              />
            </div>
            <div className="date-range-filter__date-field">
              <label htmlFor="date-range-to">إلى تاريخ</label>
              <input
                id="date-range-to"
                type="date"
                value={customTo}
                onChange={(e) => handleCustomToChange(e.target.value)}
              />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
