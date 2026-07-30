import { useEffect, useState, type ReactNode } from 'react'
import DateRangeFilter, { type DateRange } from '../../../components/shared/DateRangeFilter'
import type { TopBottomProductRow, TopBottomProductsResult } from '../../../types/reports'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate, formatQuantity } from '../../../utils/format'
import { exportToExcel, exportToPdf } from '../../../utils/export'
import './TopProductsReport.css'

const LIMIT_OPTIONS = [5, 10, 20]
const DEFAULT_LIMIT = 10

const TOP_TITLE = 'الأكثر مبيعًا'
const BOTTOM_TITLE = 'الأقل مبيعًا'
const QUANTITY_HEADER = 'الكمية المباعة (صافي بعد المرتجعات)'
const TABLE_HEADERS = ['الصنف', 'الفئة', QUANTITY_HEADER, 'الإيراد', 'الربح']

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// تقرير أفضل/أسوأ المنتجات - الترتيب **بالكمية المباعة** (لا بالإيراد)، والإيراد والربح
// معروضان بكل صف كمعلومة مرافقة لا كمعيار ترتيب. الكمية والإيراد والربح كلها صافية بعد
// طرح المرتجعات، والمرتجعات مفلترة بتاريخ صف returns نفسه لا بتاريخ الفاتورة الأصلية -
// نفس قرار computeProfitReport بالحرف.
//
// ⚠️ الربح محسوب بسعر الشراء الحالي لا التاريخي (نفس قيد تقرير الأرباح)، والإيراد قبل خصم
// الفاتورة - راجع التعليق أعلى computeTopBottomProductsReport بـ reports.ipc.ts وقسم
// "Top/Bottom Products Report" بالسمري.
interface TopProductsReportProps {
  tabs: ReactNode
}

export default function TopProductsReport({ tabs }: TopProductsReportProps): JSX.Element {
  const { showError } = useToast()
  const [range, setRange] = useState<DateRange | null>(null)
  const [limit, setLimit] = useState(DEFAULT_LIMIT)
  const [report, setReport] = useState<TopBottomProductsResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (!range) return
    let cancelled = false
    setLoading(true)

    window.api.reports
      .getTopBottomProducts(range.from, range.to, limit)
      .then((result) => {
        if (cancelled) return
        setReport(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        showError(err instanceof Error ? err.message : 'تعذّر تحميل تقرير المنتجات')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [range, limit, showError])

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
    if (!range || !report) return
    setExporting(true)
    try {
      await exportToExcel(`تقرير-المنتجات_${range.from}_الى_${range.to}.xlsx`, [
        { name: TOP_TITLE, headers: TABLE_HEADERS, rows: sheetRows(report.top) },
        { name: BOTTOM_TITLE, headers: TABLE_HEADERS, rows: sheetRows(report.bottom) }
      ])
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  async function handleExportPdf(): Promise<void> {
    if (!range || !report) return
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
          <p style="color: #64748b;">الفترة: ${formatDate(range.from, 'long')} - ${formatDate(range.to, 'long')}</p>
          <p style="color: #64748b;">
            عدد الأصناف المتحرّكة بالفترة: ${report.totalProducts} &nbsp;·&nbsp;
            عدد الأصناف المعروضة بكل قائمة: ${report.limit}
          </p>
          <p style="color: #64748b; font-size: 12px;">
            الترتيب بالكمية المباعة صافيةً بعد طرح المرتجعات. الإيراد قبل خصم الفاتورة،
            والربح محسوب بسعر الشراء الحالي لا سعر الشراء وقت البيع.
          </p>
          ${tableHtml(TOP_TITLE, report.top)}
          ${tableHtml(BOTTOM_TITLE, report.bottom)}
        </body>
        </html>
      `

      await exportToPdf(`تقرير-المنتجات_${range.from}_الى_${range.to}.pdf`, html)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  const exportDisabled = exporting || loading || !report

  function renderTable(title: string, rows: TopBottomProductRow[]): JSX.Element {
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
          <DateRangeFilter value={range} onChange={setRange} />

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

      {loading ? (
        <div className="top-products-report__state">جارٍ التحميل...</div>
      ) : !report ? (
        <div className="top-products-report__state">لا يوجد نتائج</div>
      ) : (
        <>
          <p className="top-products-report__hint">
            الترتيب بالكمية المباعة صافيةً بعد طرح المرتجعات - الأصناف اللي ما إلها أي حركة
            بالفترة ما بتظهر إطلاقًا. عدد الأصناف المتحرّكة بالفترة: {report.totalProducts}.
          </p>

          <div className="top-products-report__grid">
            {renderTable(TOP_TITLE, report.top)}
            {renderTable(BOTTOM_TITLE, report.bottom)}
          </div>
        </>
      )}
    </div>
  )
}
