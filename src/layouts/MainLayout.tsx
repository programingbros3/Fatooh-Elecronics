import { useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { unwrapOrThrow } from '../utils/ipcResult'
import BackupModal from '../components/BackupModal'
import './MainLayout.css'

const NAV_ITEMS = [
  { to: '/dashboard', label: 'الرئيسية' },
  { to: '/inventory', label: 'المخزون' },
  { to: '/sales', label: 'المبيعات' },
  { to: '/maintenance', label: 'الصيانة' },
  { to: '/reports', label: 'التقارير' },
  { to: '/daily-cash', label: 'الجرد اليومي' }
]

const DEFAULT_SHOP_NAME = 'فتوح للإلكترونيات'

export default function MainLayout(): JSX.Element {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [shopName, setShopName] = useState(DEFAULT_SHOP_NAME)
  const [now, setNow] = useState(new Date())
  const [backupOpen, setBackupOpen] = useState(false)

  useEffect(() => {
    window.api.settings
      .get('shop_name')
      .then((result) => {
        const value = unwrapOrThrow(result)
        if (value) setShopName(value)
      })
      .catch(() => {
        // فشل قراءة الإعداد مش حرج هون - نبقى على اسم المحل الافتراضي
      })
  }, [])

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
      <aside className="sidebar">
        <div className="sidebar__title">{shopName}</div>
        <nav className="sidebar__nav">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `sidebar__link${isActive ? ' active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        {/* النسخ الاحتياطي عملية صيانة على مستوى النظام لا وحدة وظيفية، فمكانه أسفل
            الشريط الجانبي مش بند تنقّل سادس بين المخزون والمبيعات - راجع التعليق
            أعلى BackupModal */}
        <button className="sidebar__backup" onClick={() => setBackupOpen(true)}>
          نسخ احتياطي
        </button>
        <button className="sidebar__logout" onClick={handleLogout}>
          تسجيل خروج
        </button>
      </aside>

      <div className="main-area">
        <header className="header">
          <span className="header__shop-name">{shopName}</span>
          <div className="header__meta">
            <span>{user?.full_name}</span>
            <span>
              {now.toLocaleDateString('ar-EG')} - {now.toLocaleTimeString('ar-EG')}
            </span>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>

      <BackupModal isOpen={backupOpen} onClose={() => setBackupOpen(false)} />
    </div>
  )
}
