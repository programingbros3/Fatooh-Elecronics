import { useEffect, useState } from 'react'
import { SearchIcon } from './icons'
import './SearchInput.css'

interface SearchInputProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  debounceMs?: number
}

// خانة بحث عامة بـ debounce مدمج - onChange ينعاد استدعاؤه بس بعد ما يهدأ الكتابة
// بدون أي مكتبة خارجية (ما في lodash بالمشروع)
// Enter بيفلش القيمة فورًا بدون انتظار الـ debounce
export default function SearchInput({
  value,
  onChange,
  placeholder,
  debounceMs = 300
}: SearchInputProps): React.JSX.Element {
  const [localValue, setLocalValue] = useState(value)

  useEffect(() => {
    setLocalValue(value)
  }, [value])

  useEffect(() => {
    const timer = setTimeout(() => onChange(localValue), debounceMs)
    return () => clearTimeout(timer)
  }, [localValue, debounceMs, onChange])

  return (
    <div className="search-input-wrap">
      <SearchIcon className="search-input__icon" />
      <input
        type="text"
        className="search-input"
        value={localValue}
        onChange={(e) => setLocalValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onChange(localValue)
        }}
        placeholder={placeholder}
      />
    </div>
  )
}
