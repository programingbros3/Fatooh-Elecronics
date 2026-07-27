import { useState } from 'react'
import NewMaintenanceRequest from './components/NewMaintenanceRequest'
import MaintenanceRequests from './components/MaintenanceRequests'
import './Maintenance.css'

type MaintenanceTab = 'new' | 'requests'

const TABS: { value: MaintenanceTab; label: string }[] = [
  { value: 'new', label: 'استلام جهاز' },
  { value: 'requests', label: 'طلبات الصيانة' }
]

// شاشة الصيانة: تبويب لاستلام جهاز جديد، وتبويب لتصفّح الطلبات ومتابعتها لحد التسليم.
// نفس أسلوب شاشة المبيعات (تبويبين بمسار واحد) لأن الراوتر فيه مسار /maintenance واحد.
export default function Maintenance(): JSX.Element {
  const [tab, setTab] = useState<MaintenanceTab>('requests')
  // يُزاد بعد كل استلام جهاز جديد لتُحدَّث قائمة الطلبات عند الرجوع لتبويبها
  const [requestsReloadToken, setRequestsReloadToken] = useState(0)

  function handleRequestCreated(): void {
    setRequestsReloadToken((token) => token + 1)
    setTab('requests')
  }

  return (
    <div className="maintenance-page">
      <h1 className="maintenance-page__title">الصيانة</h1>

      <div className="maintenance-page__tabs" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.value}
            role="tab"
            aria-selected={tab === item.value}
            className={`maintenance-page__tab${
              tab === item.value ? ' maintenance-page__tab--active' : ''
            }`}
            onClick={() => setTab(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'new' ? (
        <NewMaintenanceRequest onRequestCreated={handleRequestCreated} />
      ) : (
        <MaintenanceRequests reloadToken={requestsReloadToken} />
      )}
    </div>
  )
}
