import { useState } from 'react'
import NewSale from './components/NewSale'
import InvoicesList from './components/InvoicesList'
import './Sales.css'

type SalesTab = 'new' | 'invoices'

const TABS: { value: SalesTab; label: string }[] = [
  { value: 'new', label: 'بيع جديد' },
  { value: 'invoices', label: 'الفواتير' }
]

// شاشة المبيعات: تبويب لإنشاء فاتورة بيع، وتبويب لتصفّح الفواتير السابقة وإرجاع بنود منها.
// التبويبين بنفس المسار /sales لأن الراوتر بالتطبيق فيه مسار واحد للمبيعات.
export default function Sales(): JSX.Element {
  const [tab, setTab] = useState<SalesTab>('new')
  // يُزاد بعد كل عملية بيع ناجحة لتُحدَّث قائمة الفواتير عند الرجوع لتبويبها
  const [invoicesReloadToken, setInvoicesReloadToken] = useState(0)

  return (
    <div className="sales-page">
      <h1 className="sales-page__title">المبيعات</h1>

      <div className="sales-page__tabs" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.value}
            role="tab"
            aria-selected={tab === item.value}
            className={`sales-page__tab${tab === item.value ? ' sales-page__tab--active' : ''}`}
            onClick={() => setTab(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'new' ? (
        <NewSale onInvoiceCreated={() => setInvoicesReloadToken((token) => token + 1)} />
      ) : (
        <InvoicesList reloadToken={invoicesReloadToken} />
      )}
    </div>
  )
}
