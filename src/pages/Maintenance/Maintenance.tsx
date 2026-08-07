import { useState } from 'react'
import NewMaintenanceRequest from './components/NewMaintenanceRequest'
import MaintenanceRequests from './components/MaintenanceRequests'
import { usePersistedState } from '../../hooks/usePersistedState'
import { useAuth } from '../../context/AuthContext'
import './Maintenance.css'

type MaintenanceTab = 'new' | 'requests'

const TABS: { value: MaintenanceTab; label: string }[] = [
  { value: 'new', label: 'استلام جهاز' },
  { value: 'requests', label: 'طلبات الصيانة' }
]

function isMaintenanceTab(value: unknown): value is MaintenanceTab {
  return typeof value === 'string' && TABS.some((item) => item.value === value)
}

// شاشة الصيانة: تبويب لاستلام جهاز جديد، وتبويب لتصفّح الطلبات ومتابعتها لحد التسليم.
// نفس أسلوب شاشة المبيعات (تبويبين بمسار واحد) لأن الراوتر فيه مسار /maintenance واحد.
export default function Maintenance(): React.JSX.Element {
  const { user } = useAuth()
  const [tab, setTab] = usePersistedState<MaintenanceTab>('maintenance:tab', 'requests', {
    namespace: `user:${user?.id ?? 'anonymous'}`,
    version: 1,
    validate: isMaintenanceTab
  })
  // يُزاد بعد كل استلام جهاز جديد لتُحدَّث قائمة الطلبات عند الرجوع لتبويبها
  const [requestsReloadToken, setRequestsReloadToken] = useState(0)

  function handleRequestCreated(): void {
    setRequestsReloadToken((token) => token + 1)
    setTab('requests')
  }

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
    document.getElementById(`maintenance-tab-${nextTab}`)?.focus()
  }

  return (
    <div className="maintenance-page">
      <h1 className="maintenance-page__title">الصيانة</h1>

      <div className="maintenance-page__tabs" role="tablist">
        {TABS.map((item, index) => (
          <button
            key={item.value}
            id={`maintenance-tab-${item.value}`}
            type="button"
            role="tab"
            aria-selected={tab === item.value}
            aria-controls={`maintenance-panel-${item.value}`}
            tabIndex={tab === item.value ? 0 : -1}
            className={`maintenance-page__tab${
              tab === item.value ? ' maintenance-page__tab--active' : ''
            }`}
            onClick={() => setTab(item.value)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'new' ? (
        <div
          id="maintenance-panel-new"
          role="tabpanel"
          aria-labelledby="maintenance-tab-new"
        >
          <NewMaintenanceRequest onRequestCreated={handleRequestCreated} />
        </div>
      ) : (
        <div
          id="maintenance-panel-requests"
          role="tabpanel"
          aria-labelledby="maintenance-tab-requests"
        >
          <MaintenanceRequests reloadToken={requestsReloadToken} />
        </div>
      )}
    </div>
  )
}
