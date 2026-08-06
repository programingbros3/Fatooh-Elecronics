import { useEffect, useRef, useState } from 'react'
import type { Item } from '../../types/inventory'
import { unwrapOrThrow } from '../../utils/ipcResult'
import { formatQuantity } from '../../utils/format'
import { useToast } from '../../context/ToastContext'
import './ItemPicker.css'

interface ItemPickerProps {
  onSelect: (item: Item) => void
  placeholder?: string
  debounceMs?: number
}

// خانة بحث/اختيار صنف عامة - قابلة لإعادة الاستخدام بأي مكان محتاج يربط عملية بصنف من المخزون
// (استلام بضاعة، صيانة، مبيعات بدون باركود...) بدون أي منطق خاص بوحدة معيّنة
export default function ItemPicker({
  onSelect,
  placeholder = 'ابحث عن صنف بالاسم...',
  debounceMs = 300
}: ItemPickerProps): React.JSX.Element {
  const { showError } = useToast()
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [results, setResults] = useState<Item[]>([])
  const [loading, setLoading] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), debounceMs)
    return () => clearTimeout(timer)
  }, [query, debounceMs])

  useEffect(() => {
    const trimmed = debouncedQuery.trim()
    if (!trimmed) {
      setResults([])
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)

    window.api.inventory
      .getItems({ search: trimmed })
      .then((result) => {
        if (cancelled) return
        setResults(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        setResults([])
        showError(err instanceof Error ? err.message : 'تعذّر البحث عن الأصناف')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [debouncedQuery, showError])

  // إغلاق القائمة عند الضغط خارج مكوّن البحث بالكامل
  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  function handleSelect(item: Item): void {
    onSelect(item)
    setQuery(item.name)
    setResults([])
    setIsOpen(false)
  }

  return (
    <div className="item-picker" ref={containerRef}>
      <input
        type="text"
        className="item-picker__input"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIsOpen(true)
        }}
        onFocus={() => {
          if (query.trim()) setIsOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setIsOpen(false)
        }}
        placeholder={placeholder}
      />

      {isOpen && query.trim() && (
        <div className="item-picker__dropdown">
          {loading ? (
            <div className="item-picker__state">جارٍ البحث...</div>
          ) : results.length === 0 ? (
            <div className="item-picker__state">لا يوجد نتائج</div>
          ) : (
            results.map((item) => (
              <button
                type="button"
                key={item.id}
                className="item-picker__option"
                onClick={() => handleSelect(item)}
              >
                <span className="item-picker__option-name">{item.name}</span>
                <span className="item-picker__option-meta">
                  {item.barcode ?? 'بدون باركود'} · الكمية: {formatQuantity(item.quantity)}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
