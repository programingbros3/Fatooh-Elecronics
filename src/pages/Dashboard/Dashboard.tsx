import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Badge from '../../components/shared/Badge'
import { useToast } from '../../context/ToastContext'
import { unwrapOrThrow } from '../../utils/ipcResult'
import { formatCurrency, formatDate } from '../../utils/format'
import type { DailyCashMovement } from '../../types/dailyCash'
import './Dashboard.css'

// تاريخ اليوم بصيغة YYYY-MM-DD بالتوقيت المحلي (مش toISOString اللي بيحوّل لـ UTC
// فبينزاح اليوم بالمناطق الزمنية السالبة) - نفس البناء اليدوي الموجود بـ DailyCash.tsx
function todayLocal(): string {
  const now = new Date()
  const pad = (n: number): string => n.toString().padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

// كل ما تعرضه الشاشة بمكان واحد: تفصيل حركة اليوم وحالة إقفال الجرد من dailyCash:getSummary،
// وأربعة أعداد كل واحد منها طول قائمة راجعة من قناة موجودة أصلًا
interface DashboardOverview {
  movement: DailyCashMovement
  isClosed: boolean
  lowCount: number
  outCount: number
  repairedCount: number
  inProgressCount: number
}

// الصفحة الرئيسية: نظرة سريعة على يوم العمل الحالي فقط - بلا أي حساب خاص فيها.
//
// 🔒 ما في أي قناة IPC ولا جدول جديد لهذه الشاشة: كل الأرقام تجي من قنوات قائمة
// (dailyCash:getSummary للمبيعات وحالة الإقفال، inventory:getItems و maintenance:getRequests
// بفلاتر الحالة الموجودة أصلًا، وعدد الأصناف/الطلبات هو طول القائمة الراجعة). ومبيعات اليوم
// معروضة كما بترجع بـ movement بلا أي جمع أو طرح هون - معادلة "المتوقع" تبقى بوحدة الجرد
// اليومي وحدها كما ينص قسم Daily Cash Module بالسمري.
export default function Dashboard(): JSX.Element {
  const navigate = useNavigate()
  const { showError } = useToast()

  const [today] = useState<string>(todayLocal)
  const [overview, setOverview] = useState<DashboardOverview | null>(null)
  const [loading, setLoading] = useState(true)

  // الخمس استدعاءات بالتوازي بحالة تحميل واحدة: ما في اعتماد بين أي اثنين منها،
  // فتشغيلها بالتتابع كان بيضاعف زمن فتح الشاشة بلا فايدة
  useEffect(() => {
    let cancelled = false
    setLoading(true)

    Promise.all([
      window.api.dailyCash.getSummary(today),
      window.api.inventory.getItems({ status: 'low' }),
      window.api.inventory.getItems({ status: 'out' }),
      window.api.maintenance.getRequests({ status: 'repaired' }),
      window.api.maintenance.getRequests({ status: 'in_progress' })
    ])
      .then(([summaryResult, lowResult, outResult, repairedResult, inProgressResult]) => {
        if (cancelled) return
        const summary = unwrapOrThrow(summaryResult)
        setOverview({
          movement: summary.movement,
          isClosed: summary.isClosed,
          lowCount: unwrapOrThrow(lowResult).length,
          outCount: unwrapOrThrow(outResult).length,
          repairedCount: unwrapOrThrow(repairedResult).length,
          inProgressCount: unwrapOrThrow(inProgressResult).length
        })
      })
      .catch((err) => {
        if (cancelled) return
        setOverview(null)
        showError(err instanceof Error ? err.message : 'تعذّر تحميل نظرة اليوم')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [today, showError])

  const hasStockAlerts = (overview?.lowCount ?? 0) > 0 || (overview?.outCount ?? 0) > 0
  const hasReadyForPickup = (overview?.repairedCount ?? 0) > 0

  return (
    <div className="dashboard">
      <h1 className="dashboard__title">الرئيسية</h1>
      <p className="dashboard__subtitle">نظرة سريعة على يوم {formatDate(today, 'long')}</p>

      {loading ? (
        <div className="dashboard__state">جارٍ التحميل...</div>
      ) : !overview ? (
        <div className="dashboard__state">لا يوجد نتائج</div>
      ) : (
        <>
          {/* ---- مبيعات اليوم ---- */}
          <section className="dashboard__section">
            <h2 className="dashboard__section-title">مبيعات اليوم</h2>
            <div className="dashboard__cards">
              <div className="dashboard__card dashboard__card--cash">
                <span className="dashboard__card-label">مبيعات كاش</span>
                <span className="dashboard__card-value" id="dashboard-sales-cash">
                  {formatCurrency(overview.movement.salesCash)}
                </span>
              </div>
              <div className="dashboard__card dashboard__card--visa">
                <span className="dashboard__card-label">مبيعات فيزا</span>
                <span className="dashboard__card-value" id="dashboard-sales-visa">
                  {formatCurrency(overview.movement.salesVisa)}
                </span>
              </div>
            </div>
          </section>

          {/* ---- حالة الجرد ---- */}
          <section className="dashboard__section">
            <h2 className="dashboard__section-title">حالة الجرد</h2>
            <div className="dashboard__row">
              <div className="dashboard__status">
                <span className="dashboard__card-label">جرد اليوم</span>
                <Badge
                  label={overview.isClosed ? 'مُقفل' : 'مفتوح'}
                  variant={overview.isClosed ? 'success' : 'warning'}
                />
              </div>
              <button
                type="button"
                className="dashboard__link-btn"
                onClick={() => navigate('/daily-cash')}
              >
                الذهاب للجرد اليومي
              </button>
            </div>
          </section>

          {/* ---- تنبيهات المخزون ---- */}
          <section className="dashboard__section">
            <h2 className="dashboard__section-title">تنبيهات المخزون</h2>
            {hasStockAlerts ? (
              <div className="dashboard__cards">
                <div className="dashboard__count-card dashboard__count-card--warning">
                  <span className="dashboard__count-value" id="dashboard-low-count">
                    {overview.lowCount}
                  </span>
                  <span className="dashboard__count-label">أصناف قاربت على الانتهاء</span>
                </div>
                <div className="dashboard__count-card dashboard__count-card--danger">
                  <span className="dashboard__count-value" id="dashboard-out-count">
                    {overview.outCount}
                  </span>
                  <span className="dashboard__count-label">أصناف منتهية</span>
                </div>
              </div>
            ) : (
              // بطاقتان بصفرين ما بتقولان شي، فبدالهما رسالة واحدة واضحة إن المخزون تمام
              <div className="dashboard__ok" id="dashboard-stock-ok">
                المخزون تمام - ما في صنف قارب على الانتهاء ولا صنف منتهي.
              </div>
            )}
            <div className="dashboard__actions">
              <button
                type="button"
                className="dashboard__link-btn"
                onClick={() => navigate('/inventory')}
              >
                عرض المخزون
              </button>
            </div>
          </section>

          {/* ---- تنبيهات الصيانة ---- */}
          <section className="dashboard__section">
            <h2 className="dashboard__section-title">تنبيهات الصيانة</h2>
            <div className="dashboard__cards">
              {/* "جاهزة للتسليم" أهم تنبيه بالشاشة: الزبون مستني جهازه، فتُبرَز بصريًا
                  بحدّ وخلفية بلون النجاح بس لما يكون فيها طلب فعلًا */}
              <div
                className={`dashboard__count-card dashboard__count-card--success${
                  hasReadyForPickup ? ' dashboard__count-card--highlight' : ''
                }`}
              >
                <span className="dashboard__count-value" id="dashboard-repaired-count">
                  {overview.repairedCount}
                </span>
                <span className="dashboard__count-label">طلبات جاهزة للتسليم</span>
              </div>
              <div className="dashboard__count-card">
                <span className="dashboard__count-value" id="dashboard-in-progress-count">
                  {overview.inProgressCount}
                </span>
                <span className="dashboard__count-label">طلبات قيد التصليح</span>
              </div>
            </div>
            {hasReadyForPickup && (
              <p className="dashboard__hint">
                في أجهزة جاهزة والزبون مستني - راجع طلبات الصيانة وسلّمها.
              </p>
            )}
            <div className="dashboard__actions">
              <button
                type="button"
                className="dashboard__link-btn"
                onClick={() => navigate('/maintenance')}
              >
                عرض طلبات الصيانة
              </button>
            </div>
          </section>

          {/* ---- اختصارات سريعة ---- */}
          <section className="dashboard__section">
            <h2 className="dashboard__section-title">اختصارات سريعة</h2>
            <div className="dashboard__shortcuts">
              <button
                type="button"
                className="dashboard__shortcut"
                onClick={() => navigate('/sales')}
              >
                بيع جديد
              </button>
              <button
                type="button"
                className="dashboard__shortcut"
                onClick={() => navigate('/maintenance')}
              >
                استلام جهاز صيانة
              </button>
              <button
                type="button"
                className="dashboard__shortcut"
                onClick={() => navigate('/daily-cash')}
              >
                الجرد اليومي
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
