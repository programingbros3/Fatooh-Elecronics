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
//
// شريط التبويبات بينمرّر لكل مكوّن تقرير كـ prop (tabs) بدل ما يترسم هون مباشرة - المطلوب
// إن الفلتر وأزرار PDF/Excel (جوّا كل مكوّن تقرير) يطلعوا أول شي تحت العنوان، وبعدهم شريط
// التبويبات، فكل مكوّن هو اللي بيقرر مكان التبويبات ضمن ترتيبه الداخلي (توولبار ثابت فوق ثم
// التبويبات ثم المحتوى).
export default function Reports(): JSX.Element {
  const [tab, setTab] = useState<ReportsTab>('sales')

  const tabsBar = (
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
  )

  return (
    <div className="reports-page">
      <h1 className="reports-page__title">التقارير</h1>

      {tab === 'sales' && <SalesReport tabs={tabsBar} />}
      {tab === 'profit' && <ProfitReport tabs={tabsBar} />}
      {tab === 'topProducts' && <TopProductsReport tabs={tabsBar} />}
      {tab === 'inventoryStatus' && <InventoryStatusReport tabs={tabsBar} />}
      {tab === 'maintenance' && <MaintenanceReport tabs={tabsBar} />}
    </div>
  )
}
