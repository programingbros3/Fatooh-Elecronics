import './PageSizeSelect.css'

// خيارات ثابتة بكل شاشات القوائم الطويلة (مخزون، فواتير، صيانة) - نفس القيم بكل مكان
// حتى ما يتفاجأ المستخدم بخيارات مختلفة من شاشة لأخرى
export const PAGE_SIZE_OPTIONS = [10, 50, 100, 250] as const

interface PageSizeSelectProps {
  value: number
  onChange: (value: number) => void
}

export default function PageSizeSelect({ value, onChange }: PageSizeSelectProps): React.JSX.Element {
  return (
    <div className="page-size-select">
      <label htmlFor="page-size-select">عدد الصفوف</label>
      <select
        id="page-size-select"
        className="page-size-select__control"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {PAGE_SIZE_OPTIONS.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </select>
    </div>
  )
}
