import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { useShopSettings } from '../context/ShopSettingsContext'
import { formatDateTime } from '../utils/format'
import {
  DashboardIcon,
  InventoryIcon,
  SalesIcon,
  MaintenanceIcon,
  InvoicesIcon,
  ReportsIcon,
  DailyCashIcon,
  SettingsIcon,
  LogoutIcon,
  SunIcon,
  MoonIcon,
  UserIcon
} from '../components/shared/icons'
import './MainLayout.css'

const NAV_ITEMS = [
  { to: '/dashboard', label: 'الرئيسية', Icon: DashboardIcon },
  { to: '/inventory', label: 'المخزون', Icon: InventoryIcon },
  { to: '/sales', label: 'المبيعات', Icon: SalesIcon },
  { to: '/maintenance', label: 'الصيانة', Icon: MaintenanceIcon },
  { to: '/invoices', label: 'الفواتير', Icon: InvoicesIcon },
  { to: '/reports', label: 'التقارير', Icon: ReportsIcon },
  { to: '/daily-cash', label: 'الجرد اليومي', Icon: DailyCashIcon },
  { to: '/settings', label: 'الإعدادات', Icon: SettingsIcon }
]

export default function MainLayout(): React.JSX.Element {
  const { user, logout } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const { shopName } = useShopSettings()
  const [now, setNow] = useState(new Date())

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000 * 30)
    return () => clearInterval(timer)
  }, [])

  const handleLogout = (): void => {
    logout()
    navigate('/login')
  }

  return (
    <div className="layout">
      <aside className="rail">
        <div className="rail__brand" title={shopName}>
          {shopName.charAt(0)}
        </div>
        <nav className="rail__nav">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              title={item.label}
              className={({ isActive }) => `rail__link${isActive ? ' active' : ''}`}
            >
              <item.Icon className="rail__icon" />
              <span className="rail__label">{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <button className="rail__logout" onClick={handleLogout} title="تسجيل خروج">
          <LogoutIcon />
        </button>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar__page">
            <h1 className="topbar__title">{shopName}</h1>
          </div>
          <div className="topbar__meta">
            <span className="topbar__clock">
              {formatDateTime(now)}
            </span>
            <button
              type="button"
              className="topbar__theme-toggle"
              onClick={toggleTheme}
              title={theme === 'light' ? 'الوضع الداكن' : 'الوضع الفاتح'}
              aria-label="تبديل المظهر"
            >
              {theme === 'light' ? <MoonIcon /> : <SunIcon />}
            </button>
            <div className="topbar__user">
              <span className="topbar__user-icon">
                <UserIcon />
              </span>
              <span className="topbar__user-name">{user?.full_name}</span>
            </div>
          </div>
        </header>
        <main className="content">
          {/* Suspense هون بمستوى المحتوى بس، لا بمستوى App.tsx كله - حتى تبقى
              الشريط الجانبي والهيدر ثابتين أثناء تحميل حزمة الصفحة الجديدة (React.lazy)
              بدل ما يختفي التخطيط كامل مع كل تنقّل */}
          <Suspense fallback={<div className="route-fallback">جارٍ التحميل...</div>}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}
