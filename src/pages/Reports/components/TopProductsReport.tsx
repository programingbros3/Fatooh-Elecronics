import { useState, type ReactNode } from 'react'
import DateRangeFilter, { type DateRange } from '../../../components/shared/DateRangeFilter'
import { usePersistedState } from '../../../hooks/usePersistedState'
import type { TopBottomProductRow } from '../../../types/reports'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate, formatQuantity } from '../../../utils/format'
import { exportToExcel, exportToPdf } from '../../../utils/export'
import { canExportLoadedResult, useLatestRequest } from '../../../hooks/useLatestRequest'
import { useAuth } from '../../../context/AuthContext'
import './TopProductsReport.css'

const LIMIT_OPTIONS = [5, 10, 20]
const DEFAULT_LIMIT = 10

const TOP_TITLE = 'الأكثر مبيعًا'
const BOTTOM_TITLE = 'الأقل مبيعًا'
const QUANTITY_HEADER = 'الكمية المباعة (صافي بعد المرتجعات)'
const TABLE_HEADERS = ['الصنف', 'الفئة', QUANTITY_HEADER, 'صافي الإيراد', 'ربح البضائع']
const CALCULATION_NOTE =
  'الإيراد صافي إيراد السطر بعد توزيع خصم الفاتورة وطرح المرتجعات، والربح يستخدم تكلفة الصنف المثبتة وقت البيع؛ وقد تكون تكلفة البيانات القديمة المرحّلة تقديرية.'
const OVERLAP_NOTE =
  'قد يظهر الصنف في القائمتين عندما يكون عدد الأصناف المتحرّكة أقل من مجموع حجمي القائمتين؛ كل قائمة ترتيب مستقل لنفس المجموعة.'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// تقرير أفضل/أسوأ المنتجات - الترتيب **بالكمية المباعة** (لا بالإيراد)، والإيراد والربح
// معروضان بكل صف كمعلومة مرافقة لا كمعيار ترتيب. الكمية والإيراد والربح كلها صافية بعد
// طرح المرتجعات، والمرتجعات مفلترة بتاريخ صف returns نفسه لا بتاريخ الفاتورة الأصلية -
// نفس قرار computeProfitReport بالحرف.
//
// الإيراد صافي بعد توزيع خصم الفاتورة، والربح يعتمد تكلفة البيع التاريخية. القائمتان قد
// تتقاطعان عمدًا عندما تكون مجموعة الأصناف المتحرّكة صغيرة.
interface TopProductsReportProps {
  tabs: ReactNode
}

export default function TopProductsReport({ tabs }: TopProductsReportProps): React.JSX.Element {
  const { showError } = useToast()
  const { user } = useAuth()
  const [range, setRange] = useState<DateRange | null>(null)
  const [limit, setLimit] = usePersistedState('reports:topProducts:limit', DEFAULT_LIMIT, {
    namespace: `user:${user?.id ?? 'anonymous'}`,
    version: 1,
    validate: (value): value is number =>
      typeof value === 'number' && LIMIT_OPTIONS.includes(value)
  })
  const [exporting, setExporting] = useState(false)
  const query = range ? { ...range, limit } : null
  const queryKey = query ? `${query.from}|${query.to}|${query.limit}` : null
  const {
    data: report,
    error: loadError,
    loading,
    loadedQuery,
    retry
  } = useLatestRequest(
    queryKey,
    query,
    async (loaded) =>
      unwrapOrThrow(
        await window.api.reports.getTopBottomProducts(loaded.from, loaded.to, loaded.limit)
      ),
    'تعذّر تحميل تقرير المنتجات'
  )

  function sheetRows(rows: TopBottomProductRow[]): (string | number)[][] {
    // الأرقام تُصدَّر خامًا لا نصوصًا منسَّقة حتى تبقى صالحة للحساب داخل Excel
    return rows.map((row) => [
      row.name,
      row.category_name,
      row.quantitySold,
      row.revenue,
      row.profit
    ])
  }

  async function handleExportExcel(): Promise<void> {
    if (!loadedQuery || !report || loadError) return
    setExporting(true)
    try {
      await exportToExcel(
        `تقرير-المنتجات_${loadedQuery.from}_الى_${loadedQuery.to}_${loadedQuery.limit}.xlsx`,
        [
        { name: 'ملاحظات', headers: ['توضيح'], rows: [[CALCULATION_NOTE], [OVERLAP_NOTE]] },
        { name: TOP_TITLE, headers: TABLE_HEADERS, rows: sheetRows(report.top) },
        { name: BOTTOM_TITLE, headers: TABLE_HEADERS, rows: sheetRows(report.bottom) }
        ]
      )
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  async function handleExportPdf(): Promise<void> {
    if (!loadedQuery || !report || loadError) return
    setExporting(true)
    try {
      const tableHtml = (title: string, rows: TopBottomProductRow[]): string => `
        <h2 style="font-size: 16px; margin: 18px 0 6px;">${escapeHtml(title)}</h2>
        <table border="1" cellspacing="0" cellpadding="6" style="width: 100%; border-collapse: collapse; font-size: 13px;">
          <thead>
            <tr>${TABLE_HEADERS.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (row) => `
            <tr>
              <td>${escapeHtml(row.name)}</td>
              <td>${escapeHtml(row.category_name)}</td>
              <td>${formatQuantity(row.quantitySold)}</td>
              <td>${formatCurrency(row.revenue)}</td>
              <td>${formatCurrency(row.profit)}</td>
            </tr>`
              )
              .join('')}
          </tbody>
        </table>
      `

      const html = `
        <html dir="rtl" lang="ar">
        <head><meta charset="utf-8" /></head>
        <body style="font-family: sans-serif; padding: 24px; color: #1e293b;">
          <h1 style="font-size: 20px; margin-bottom: 4px;">تقرير أفضل/أسوأ المنتجات</h1>
          <p style="color: #64748b;">الفترة: ${formatDate(loadedQuery.from, 'long')} - ${formatDate(loadedQuery.to, 'long')}</p>
          <p style="color: #64748b;">
            عدد الأصناف المتحرّكة بالفترة: ${report.totalProducts} &nbsp;·&nbsp;
            عدد الأصناف المعروضة بكل قائمة: ${report.limit}
          </p>
          <p style="color: #64748b; font-size: 12px;">
            ${CALCULATION_NOTE}<br />${OVERLAP_NOTE}
          </p>
          ${tableHtml(TOP_TITLE, report.top)}
          ${tableHtml(BOTTOM_TITLE, report.bottom)}
        </body>
        </html>
      `

      await exportToPdf(
        `تقرير-المنتجات_${loadedQuery.from}_الى_${loadedQuery.to}_${loadedQuery.limit}.pdf`,
        html
      )
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  const exportDisabled =
    exporting || !canExportLoadedResult(report, loadedQuery, loading, loadError)

  function renderTable(title: string, rows: TopBottomProductRow[]): React.JSX.Element {
    return (
      <div className="top-products-report__block">
        <span className="top-products-report__block-title">{title}</span>
        {rows.length === 0 ? (
          <div className="top-products-report__state">لا يوجد نتائج</div>
        ) : (
          <table className="top-products-report__table">
            <thead>
              <tr>
                {TABLE_HEADERS.map((header) => (
                  <th key={header}>{header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.item_id}>
                  <td>{row.name}</td>
                  <td>{row.category_name}</td>
                  <td>{formatQuantity(row.quantitySold)}</td>
                  <td>{formatCurrency(row.revenue)}</td>
                  <td>{formatCurrency(row.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    )
  }

  return (
    <div className="top-products-report">
      <div className="top-products-report__toolbar">
        <div className="top-products-report__filters">
          <DateRangeFilter value={range} onChange={setRange} storageKey="reports:topProducts:range" />

          <select
            className="top-products-report__select"
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
          >
            {LIMIT_OPTIONS.map((option) => (
              <option key={option} value={option}>
                أعلى وأدنى {option} أصناف
              </option>
            ))}
          </select>
        </div>

        <div className="top-products-report__actions">
          <button type="button" onClick={handleExportExcel} disabled={exportDisabled}>
            تصدير Excel
          </button>
          <button type="button" onClick={handleExportPdf} disabled={exportDisabled}>
            تصدير PDF
          </button>
        </div>
      </div>

      {tabs}

      <div
        id="reports-panel-topProducts"
        role="tabpanel"
        aria-labelledby="reports-tab-topProducts"
      >
        {loading ? (
          <div className="top-products-report__state">جارٍ التحميل...</div>
        ) : loadError ? (
          <div className="top-products-report__state reports__request-error" role="alert">
            <span>{loadError}</span>
            <button type="button" onClick={retry}>إعادة المحاولة</button>
          </div>
        ) : !report ? (
          <div className="top-products-report__state">لا يوجد نتائج</div>
        ) : (
          <>
          <p className="top-products-report__hint">
            الترتيب بالكمية المباعة صافيةً بعد طرح المرتجعات - الأصناف اللي ما إلها أي حركة
            بالفترة ما بتظهر إطلاقًا. عدد الأصناف المتحرّكة بالفترة: {report.totalProducts}.{' '}
            {CALCULATION_NOTE} {OVERLAP_NOTE}
          </p>

          <div className="top-products-report__grid">
            {renderTable(TOP_TITLE, report.top)}
            {renderTable(BOTTOM_TITLE, report.bottom)}
          </div>
          </>
        )}
      </div>
    </div>
  )
}
