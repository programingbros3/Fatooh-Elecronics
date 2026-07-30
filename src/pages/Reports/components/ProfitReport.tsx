import { useEffect, useState, type ReactNode } from 'react'
import DateRangeFilter, { type DateRange } from '../../../components/shared/DateRangeFilter'
import type { ProfitReportResult } from '../../../types/reports'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate } from '../../../utils/format'
import { exportToExcel, exportToPdf } from '../../../utils/export'
import './ProfitReport.css'

const PERIOD_LABEL: Record<ProfitReportResult['granularity'], string> = {
  day: 'يومي',
  month: 'شهري'
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// يعرض فترة "YYYY-MM" أو "YYYY-MM-DD" (حسب granularity الراجعة من الباك اند) بشكل مقروء
function formatPeriod(period: string, granularity: ProfitReportResult['granularity']): string {
  if (granularity === 'day') return formatDate(period)
  const [year, month] = period.split('-')
  return `${month}/${year}`
}

// تقرير الأرباح - يحسب الربح من (unit_price − purchase_price الحالي) × الكمية، مطروحًا منه
// تأثير المرتجعات بنفس الفترة. راجع تنبيه purchase_price الحالي (لا التاريخي) بالتلميح
// تحت العنوان وبتوثيق computeProfitReport بـ reports.ipc.ts وبقسم "Profit Report" بالسمري.
interface ProfitReportProps {
  tabs: ReactNode
}

export default function ProfitReport({ tabs }: ProfitReportProps): JSX.Element {
  const { showError } = useToast()
  const [range, setRange] = useState<DateRange | null>(null)
  const [report, setReport] = useState<ProfitReportResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (!range) return
    let cancelled = false
    setLoading(true)

    window.api.reports
      .getProfitReport(range.from, range.to)
      .then((result) => {
        if (cancelled) return
        setReport(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        showError(err instanceof Error ? err.message : 'تعذّر تحميل تقرير الأرباح')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [range, showError])

  async function handleExportExcel(): Promise<void> {
    if (!range || !report) return
    setExporting(true)
    try {
      await exportToExcel(`تقرير-الأرباح_${range.from}_الى_${range.to}.xlsx`, [
        {
          name: 'الملخص',
          headers: ['البند', 'القيمة'],
          rows: [
            ['الإيراد الإجمالي', report.grossRevenue],
            ['إجمالي الخصومات', report.totalDiscounts],
            ['صافي المبيعات', report.netSales],
            ['تكلفة البضاعة المباعة', report.cogs],
            ['صافي الربح', report.netProfit]
          ]
        },
        {
          name: 'التفصيل',
          headers: ['الفترة', 'الإيراد', 'تكلفة البضاعة', 'الربح'],
          rows: report.buckets.map((bucket) => [
            formatPeriod(bucket.period, report.granularity),
            bucket.revenue,
            bucket.cogs,
            bucket.profit
          ])
        }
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
      const rowsHtml = report.buckets
        .map(
          (bucket) => `
        <tr>
          <td>${escapeHtml(formatPeriod(bucket.period, report.granularity))}</td>
          <td>${formatCurrency(bucket.revenue)}</td>
          <td>${formatCurrency(bucket.cogs)}</td>
          <td>${formatCurrency(bucket.profit)}</td>
        </tr>`
        )
        .join('')

      const html = `
        <html dir="rtl" lang="ar">
        <head><meta charset="utf-8" /></head>
        <body style="font-family: sans-serif; padding: 24px; color: #1e293b;">
          <h1 style="font-size: 20px; margin-bottom: 4px;">تقرير الأرباح</h1>
          <p style="color: #64748b;">الفترة: ${formatDate(range.from, 'long')} - ${formatDate(range.to, 'long')}</p>
          <p style="color: #64748b; font-size: 12px;">
            الربح محسوب على أساس سعر الشراء الحالي للأصناف، وليس السعر الفعلي وقت كل عملية بيع تاريخيًا.
          </p>
          <p>
            الإيراد الإجمالي: ${formatCurrency(report.grossRevenue)} &nbsp;·&nbsp;
            إجمالي الخصومات: ${formatCurrency(report.totalDiscounts)} &nbsp;·&nbsp;
            صافي المبيعات: ${formatCurrency(report.netSales)} &nbsp;·&nbsp;
            تكلفة البضاعة: ${formatCurrency(report.cogs)} &nbsp;·&nbsp;
            صافي الربح: ${formatCurrency(report.netProfit)}
          </p>
          <table border="1" cellspacing="0" cellpadding="6" style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <thead>
              <tr><th>الفترة</th><th>الإيراد</th><th>تكلفة البضاعة</th><th>الربح</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </body>
        </html>
      `

      await exportToPdf(`تقرير-الأرباح_${range.from}_الى_${range.to}.pdf`, html)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  const exportDisabled = exporting || loading || !report

  return (
    <div className="profit-report">
      <div className="profit-report__toolbar">
        <DateRangeFilter value={range} onChange={setRange} />

        <div className="profit-report__actions">
          <button type="button" onClick={handleExportExcel} disabled={exportDisabled}>
            تصدير Excel
          </button>
          <button type="button" onClick={handleExportPdf} disabled={exportDisabled}>
            تصدير PDF
          </button>
        </div>
      </div>

      {tabs}

      <p className="profit-report__disclaimer">
        الربح هون محسوب على أساس سعر الشراء الحالي للأصناف، مش السعر الفعلي وقت كل عملية بيع
        تاريخيًا (النظام ما بيحتفظ بتاريخ لسعر الشراء وقت البيع).
      </p>

      {loading ? (
        <div className="profit-report__state">جارٍ التحميل...</div>
      ) : !report ? (
        <div className="profit-report__state">لا يوجد نتائج</div>
      ) : (
        <>
          <div className="profit-report__summary">
            <div className="profit-report__card">
              <span className="profit-report__card-label">الإيراد الإجمالي</span>
              <span className="profit-report__card-value">
                {formatCurrency(report.grossRevenue)}
              </span>
            </div>
            <div className="profit-report__card">
              <span className="profit-report__card-label">صافي المبيعات</span>
              <span className="profit-report__card-value">{formatCurrency(report.netSales)}</span>
            </div>
            <div className="profit-report__card">
              <span className="profit-report__card-label">تكلفة البضاعة</span>
              <span className="profit-report__card-value">{formatCurrency(report.cogs)}</span>
            </div>
            <div className="profit-report__card profit-report__card--profit">
              <span className="profit-report__card-label">صافي الربح</span>
              <span className="profit-report__card-value">{formatCurrency(report.netProfit)}</span>
            </div>
          </div>

          {report.buckets.length > 0 && (
            <table className="profit-report__table">
              <thead>
                <tr>
                  <th>الفترة ({PERIOD_LABEL[report.granularity]})</th>
                  <th>الإيراد</th>
                  <th>تكلفة البضاعة</th>
                  <th>الربح</th>
                </tr>
              </thead>
              <tbody>
                {report.buckets.map((bucket) => (
                  <tr key={bucket.period}>
                    <td>{formatPeriod(bucket.period, report.granularity)}</td>
                    <td>{formatCurrency(bucket.revenue)}</td>
                    <td>{formatCurrency(bucket.cogs)}</td>
                    <td>{formatCurrency(bucket.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  )
}
