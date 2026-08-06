import { usePersistedState } from '../../hooks/usePersistedState'
import { useAuth } from '../../context/AuthContext'
import SalesReport from './components/SalesReport'
import ProfitReport from './components/ProfitReport'
import TopProductsReport from './components/TopProductsReport'
import InventoryStatusReport from './components/InventoryStatusReport'
import MaintenanceReport from './components/MaintenanceReport'
import './Reports.css'

type ReportsTab = 'sales' | 'profit' | 'topProducts' | 'inventoryStatus' | 'maintenance'

const TABS: { value: ReportsTab; label: string }[] = [
  { value: 'sales', label: 'المبيعات' },
  { value: 'profit', label: 'ربح البضائع' },
  { value: 'topProducts', label: 'أفضل/أسوأ المنتجات' },
  { value: 'inventoryStatus', label: 'لقطة المخزون الحالية' },
  { value: 'maintenance', label: 'الصيانة' }
]

function isReportsTab(value: unknown): value is ReportsTab {
  return typeof value === 'string' && TABS.some((item) => item.value === value)
}

// شاشة التقارير: خمس تبويبات فوق مكوّنات فرعية مستقلة، نفس بنية Sales.tsx وMaintenance.tsx
// بالضبط - لأن الراوتر يعرّف مسار /reports واحد فقط. كل تبويب يحمل فترته الخاصة عبر
// DateRangeFilter المشترك (لا فترة موحّدة بين التبويبات، فالمستخدم قد يريد مبيعات هالشهر
// وأرباح السنة كلها بنفس الجلسة).
//
// شريط التبويبات بينمرّر لكل مكوّن تقرير كـ prop (tabs) بدل ما يترسم هون مباشرة - المطلوب
// إن الفلتر وأزرار PDF/Excel (جوّا كل مكوّن تقرير) يطلعوا أول شي تحت العنوان، وبعدهم شريط
// التبويبات، فكل مكوّن هو اللي بيقرر مكان التبويبات ضمن ترتيبه الداخلي (توولبار ثابت فوق ثم
// التبويبات ثم المحتوى).
export default function Reports(): React.JSX.Element {
  const { user } = useAuth()
  const [tab, setTab] = usePersistedState<ReportsTab>('reports:tab', 'sales', {
    namespace: `user:${user?.id ?? 'anonymous'}`,
    version: 1,
    validate: isReportsTab
  })

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number): void {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % TABS.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + TABS.length) % TABS.length
    } else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = TABS.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextTab = TABS[nextIndex].value
    setTab(nextTab)
    document.getElementById(`reports-tab-${nextTab}`)?.focus()
  }

  const tabsBar = (
    <div className="reports-page__tabs" role="tablist">
      {TABS.map((item, index) => (
        <button
          key={item.value}
          id={`reports-tab-${item.value}`}
          type="button"
          role="tab"
          aria-selected={tab === item.value}
          aria-controls={`reports-panel-${item.value}`}
          tabIndex={tab === item.value ? 0 : -1}
          className={`reports-page__tab${tab === item.value ? ' reports-page__tab--active' : ''}`}
          onClick={() => setTab(item.value)}
          onKeyDown={(event) => handleTabKeyDown(event, index)}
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
