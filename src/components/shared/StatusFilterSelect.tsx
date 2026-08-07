import './StatusFilterSelect.css'

export interface StatusFilterOption<T extends string = string> {
  value: T
  label: string
}

interface StatusFilterSelectProps<T extends string = string> {
  value: T | 'all'
  onChange: (value: T | 'all') => void
  options: StatusFilterOption<T>[]
  allLabel?: string
}

// قائمة منسدلة عامة لفلترة الحالة - بدون أي معرفة بحالة مخزون أو صيانة أو ضمان محددة
// كل وحدة بتمرر options الخاصة فيها (حالة المخزون، حالة الصيانة، حالة الضمان...)
export default function StatusFilterSelect<T extends string>({
  value,
  onChange,
  options,
  allLabel = 'الكل'
}: StatusFilterSelectProps<T>): React.JSX.Element {
  return (
    <select
      className="status-filter-select"
      value={value}
      onChange={(e) => onChange(e.target.value as T | 'all')}
    >
      <option value="all">{allLabel}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}
