import { useEffect } from 'react'
import { usePersistedState } from '../../hooks/usePersistedState'
import { useAuth } from '../../context/AuthContext'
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

function isFilterMode(value: unknown): value is FilterMode {
  return typeof value === 'string' && MODES.includes(value as FilterMode)
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.toISOString().slice(0, 10) === value
}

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
  // مفتاح تخزين اختيار المستخدم (الوضع/اليوم/الشهر/السنة/الفترة المخصصة) بـ localStorage،
  // حتى يرجع نفس الاختيار لما يبدّل تبويب/شاشة ويرجع بدل ما يرجع دايمًا للشهر الحالي.
  // لازم يكون مختلف لكل موضع استخدام مستقل (كل تقرير له فترته الخاصة)
  storageKey: string
}

// فلتر الفترة الموحّد لكل شاشات التقارير - أربعة أوضاع، لكن الخرج دايمًا نفس الشكل
// { from, to } بصيغة YYYY-MM-DD بغض النظر عن الوضع، فكل تقرير بيستهلك نفس القيمة بدون
// ما يعرف أصلًا كيف اختارها المستخدم (يوم/شهر/سنة/فترة حرة)
export default function DateRangeFilter({ value, onChange, storageKey }: DateRangeFilterProps): React.JSX.Element {
  const { user } = useAuth()
  const today = new Date()
  const namespace = `user:${user?.id ?? 'anonymous'}`
  const tabIdPrefix = storageKey.replace(/[^a-zA-Z0-9_-]/g, '-')

  const [mode, setMode] = usePersistedState<FilterMode>(`${storageKey}:mode`, 'month', {
    namespace,
    version: 1,
    validate: isFilterMode
  })
  const [day, setDay] = usePersistedState(`${storageKey}:day`, toIsoDate(today), {
    namespace,
    version: 1,
    validate: isIsoDate
  })
  const [month, setMonth] = usePersistedState(`${storageKey}:month`, today.getMonth() + 1, {
    namespace,
    version: 1,
    validate: (stored): stored is number =>
      Number.isInteger(stored) && typeof stored === 'number' && stored >= 1 && stored <= 12
  })
  const [year, setYear] = usePersistedState(`${storageKey}:year`, today.getFullYear(), {
    namespace,
    version: 1,
    validate: (stored): stored is number =>
      Number.isInteger(stored) && typeof stored === 'number' && stored >= 1900 && stored <= 3000
  })
  const [customFrom, setCustomFrom] = usePersistedState(
    `${storageKey}:customFrom`,
    monthBounds(today.getFullYear(), today.getMonth() + 1).from,
    { namespace, version: 1, validate: isIsoDate }
  )
  const [customTo, setCustomTo] = usePersistedState(
    `${storageKey}:customTo`,
    monthBounds(today.getFullYear(), today.getMonth() + 1).to,
    { namespace, version: 1, validate: isIsoDate }
  )

  // من السنة الحالية للخلف - المستخدم يكبس على السنة بدل ما يكتبها. لو "year" الحالية
  // (مثلاً جاية من اختيار شهر بسنة قديمة) مش ضمن المدى الافتراضي، منضيفها حتى تبقى القائمة
  // متسقة مع القيمة المختارة فعليًا
  const yearOptions = Array.from(
    new Set([year, ...Array.from({ length: PAST_YEARS_COUNT + 1 }, (_, i) => today.getFullYear() - i)])
  ).sort((a, b) => b - a)

  function rangeForMode(m: FilterMode): DateRange {
    if (m === 'day') return { from: day, to: day }
    if (m === 'month') return monthBounds(year, month)
    if (m === 'year') return yearBounds(year)
    return { from: customFrom, to: customTo }
  }

  // لو الأب لسا ما عنده قيمة (أول ظهور)، منحسبها حسب الوضع الحالي (يلي ممكن يكون
  // محفوظ من زيارة سابقة عبر storageKey) بدل ما نرجّع دايمًا للشهر الحالي
  useEffect(() => {
    if (value === null) {
      onChange(rangeForMode(mode))
    }
    // يُنفَّذ مرة واحدة فقط عند التركيب، بغض النظر عن تغيّر value/onChange لاحقًا
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function handleModeChange(nextMode: FilterMode): void {
    setMode(nextMode)
    onChange(rangeForMode(nextMode))
  }

  function handleModeKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number): void {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % MODES.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + MODES.length) % MODES.length
    } else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = MODES.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextMode = MODES[nextIndex]
    handleModeChange(nextMode)
    document.getElementById(`${tabIdPrefix}-mode-${nextMode}`)?.focus()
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
        {MODES.map((item, index) => (
          <button
            key={item}
            id={`${tabIdPrefix}-mode-${item}`}
            type="button"
            role="tab"
            aria-selected={mode === item}
            aria-controls={`${tabIdPrefix}-fields`}
            tabIndex={mode === item ? 0 : -1}
            className={`date-range-filter__mode-btn${
              mode === item ? ' date-range-filter__mode-btn--active' : ''
            }`}
            onClick={() => handleModeChange(item)}
            onKeyDown={(event) => handleModeKeyDown(event, index)}
          >
            {MODE_LABEL[item]}
          </button>
        ))}
      </div>

      <div
        id={`${tabIdPrefix}-fields`}
        className="date-range-filter__field"
        role="tabpanel"
        aria-labelledby={`${tabIdPrefix}-mode-${mode}`}
      >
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
