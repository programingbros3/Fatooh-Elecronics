import { useState } from 'react'
import SalesReport from './components/SalesReport'
import ProfitReport from './components/ProfitReport'
import TopProductsReport from './components/TopProductsReport'
import InventoryStatusReport from './components/InventoryStatusReport'
import MaintenanceReport from './components/MaintenanceReport'
import './Reports.css'

type ReportsTab = 'sales' | 'profit' | 'topProducts' | 'inventoryStatus' | 'maintenance'

const TABS: { value: ReportsTab; label: string }[] = [
  { value: 'sales', label: 'المبيعات' },
  { value: 'profit', label: 'الأرباح' },
  { value: 'topProducts', label: 'أفضل/أسوأ المنتجات' },
  { value: 'inventoryStatus', label: 'حالة المخزون' },
  { value: 'maintenance', label: 'الصيانة' }
]

// شاشة التقارير: خمس تبويبات فوق مكوّنات فرعية مستقلة، نفس بنية Sales.tsx وMaintenance.tsx
// بالضبط - لأن الراوتر يعرّف مسار /reports واحد فقط. كل تبويب يحمل فترته الخاصة عبر
// DateRangeFilter المشترك (لا فترة موحّدة بين التبويبات، فالمستخدم قد يريد مبيعات هالشهر
// وأرباح السنة كلها بنفس الجلسة).
export default function Reports(): JSX.Element {
  const [tab, setTab] = useState<ReportsTab>('sales')

  return (
    <div className="reports-page">
      <h1 className="reports-page__title">التقارير</h1>

      <div className="reports-page__tabs" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.value}
            role="tab"
            aria-selected={tab === item.value}
            className={`reports-page__tab${tab === item.value ? ' reports-page__tab--active' : ''}`}
            onClick={() => setTab(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'sales' && <SalesReport />}
      {tab === 'profit' && <ProfitReport />}
      {tab === 'topProducts' && <TopProductsReport />}
      {tab === 'inventoryStatus' && <InventoryStatusReport />}
      {tab === 'maintenance' && <MaintenanceReport />}
    </div>
  )
}
