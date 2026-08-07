import { lazy, Suspense } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router'
import { AuthProvider } from './context/AuthContext'
import { ThemeProvider } from './context/ThemeContext'
import { ToastProvider } from './context/ToastContext'
import { ShopSettingsProvider } from './context/ShopSettingsContext'
import ProtectedRoute from './routes/ProtectedRoute'
import MainLayout from './layouts/MainLayout'
import ErrorBoundary from './components/ErrorBoundary'

// كل صفحة مسار بتحميل كسول (code splitting) بدل تجميعها كلها بحزمة renderer واحدة -
// أثقلها فعليًا صفحة التقارير لأنها بتسحب exceljs معها. المستخدم بيفتح شاشة أو
// اثنتين بالجلسة الواحدة عادةً، فلا داعي يحمّل ويفسّر كود بقية الشاشات كلها
// قبل ما تظهر شاشة الدخول أو الرئيسية.
const Login = lazy(() => import('./pages/Login/Login'))
const Dashboard = lazy(() => import('./pages/Dashboard/Dashboard'))
const Inventory = lazy(() => import('./pages/Inventory/Inventory'))
const Sales = lazy(() => import('./pages/Sales/Sales'))
const Maintenance = lazy(() => import('./pages/Maintenance/Maintenance'))
const Invoices = lazy(() => import('./pages/Invoices/Invoices'))
const Reports = lazy(() => import('./pages/Reports/Reports'))
const DailyCash = lazy(() => import('./pages/DailyCash/DailyCash'))
const Settings = lazy(() => import('./pages/Settings/Settings'))

function RouteFallback(): React.JSX.Element {
  return <div className="route-fallback">جارٍ التحميل...</div>
}

export default function App(): React.JSX.Element {
  return (
    <ErrorBoundary>
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <HashRouter>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/login" element={<Login />} />

                <Route
                  element={
                    <ProtectedRoute>
                      <ShopSettingsProvider>
                        <MainLayout />
                      </ShopSettingsProvider>
                    </ProtectedRoute>
                  }
                >
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/inventory" element={<Inventory />} />
                  <Route path="/sales" element={<Sales />} />
                  <Route path="/maintenance" element={<Maintenance />} />
                  <Route path="/invoices" element={<Invoices />} />
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/daily-cash" element={<DailyCash />} />
                  <Route path="/settings" element={<Settings />} />
                </Route>

                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Routes>
            </Suspense>
          </HashRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
    </ErrorBoundary>
  )
}
