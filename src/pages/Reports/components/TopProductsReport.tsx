import { useState } from 'react'
import DateRangeFilter, { type DateRange } from '../../../components/shared/DateRangeFilter'

// placeholder فاضٍ - منطق تقرير أفضل/أسوأ المنتجات الفعلي يُبنى ببرومبت منفصل
export default function TopProductsReport(): JSX.Element {
  const [range, setRange] = useState<DateRange | null>(null)

  return (
    <div>
      <DateRangeFilter value={range} onChange={setRange} />
      <p style={{ color: 'var(--color-text-muted)', marginTop: 20 }}>
        تقرير أفضل/أسوأ المنتجات قيد الإنشاء.
      </p>
    </div>
  )
}
