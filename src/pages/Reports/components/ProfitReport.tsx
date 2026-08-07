import { useState, type ReactNode } from 'react'
import DateRangeFilter, { type DateRange } from '../../../components/shared/DateRangeFilter'
import type { ProfitReportResult } from '../../../types/reports'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate } from '../../../utils/format'
import { exportToExcel, exportToPdf } from '../../../utils/export'
import { canExportLoadedResult, useLatestRequest } from '../../../hooks/useLatestRequest'
import './ProfitReport.css'

const PERIOD_LABEL: Record<ProfitReportResult['granularity'], string> = {
  day: 'يومي',
  month: 'شهري'
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// يعرض فترة "YYYY-MM" أو "YYYY-MM-DD" (حسب granularity الراجعة من الباك اند) بشكل مقروء
function formatPeriod(period: string, granularity: ProfitReportResult['granularity']): string {
  if (granularity === 'day') return formatDate(period)
  const [year, month] = period.split('-')
  return `${month}/${year}`
}

const SCOPE_NOTE = 'هذا التقرير خاص بربح مبيعات البضائع ولا يشمل إيراد أو ربح خدمات الصيانة.'
const ESTIMATE_NOTE =
  'تتضمن الفترة مبيعات قديمة رُحّلت بتكلفة أساس تقديرية؛ المبيعات الجديدة تستخدم تكلفة الصنف المثبتة وقت البيع.'

// تقرير ربح البضائع يعتمد على صافي إيراد السطر وتكلفة البيع التاريخية المثبتة، مع عكس
// الإيراد والتكلفة عند المرتجعات. ربح خدمات الصيانة خارج نطاقه ويظهر بتقرير الصيانة.
interface ProfitReportProps {
  tabs: ReactNode
}

export default function ProfitReport({ tabs }: ProfitReportProps): React.JSX.Element {
  const { showError } = useToast()
  const [range, setRange] = useState<DateRange | null>(null)
  const [exporting, setExporting] = useState(false)
  const queryKey = range ? `${range.from}|${range.to}` : null
  const {
    data: report,
    error: loadError,
    loading,
    loadedQuery: loadedRange,
    retry
  } = useLatestRequest(
    queryKey,
    range,
    async (query) =>
      unwrapOrThrow(await window.api.reports.getProfitReport(query.from, query.to)),
    'تعذّر تحميل تقرير ربح البضائع'
  )

  async function handleExportExcel(): Promise<void> {
    if (!loadedRange || !report || loadError) return
    setExporting(true)
    try {
      await exportToExcel(`تقرير-ربح-البضائع_${loadedRange.from}_الى_${loadedRange.to}.xlsx`, [
        {
          name: 'ملاحظات',
          headers: ['توضيح'],
          rows: [[SCOPE_NOTE], ...(report.hasEstimatedCostBasis ? [[ESTIMATE_NOTE]] : [])]
        },
        {
          name: 'الملخص',
          headers: ['البند', 'القيمة'],
          rows: [
            ['الإيراد الإجمالي', report.grossRevenue],
            ['إجمالي الخصومات', report.totalDiscounts],
            ['صافي المبيعات', report.netSales],
            ['تكلفة البضاعة المباعة', report.cogs],
            ['صافي ربح مبيعات البضائع', report.netProfit]
          ]
        },
        {
          name: 'التفصيل',
          headers: ['الفترة', 'صافي إيراد البضائع', 'تكلفة البضاعة', 'ربح البضائع'],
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
    if (!loadedRange || !report || loadError) return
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
          <h1 style="font-size: 20px; margin-bottom: 4px;">تقرير ربح مبيعات البضائع</h1>
          <p style="color: #64748b;">الفترة: ${formatDate(loadedRange.from, 'long')} - ${formatDate(loadedRange.to, 'long')}</p>
          <p style="color: #64748b; font-size: 12px;">
            ${SCOPE_NOTE}
            ${report.hasEstimatedCostBasis ? `<br />${ESTIMATE_NOTE}` : ''}
          </p>
          <p>
            الإيراد الإجمالي: ${formatCurrency(report.grossRevenue)} &nbsp;·&nbsp;
            إجمالي الخصومات: ${formatCurrency(report.totalDiscounts)} &nbsp;·&nbsp;
            صافي المبيعات: ${formatCurrency(report.netSales)} &nbsp;·&nbsp;
            تكلفة البضاعة: ${formatCurrency(report.cogs)} &nbsp;·&nbsp;
            صافي ربح البضائع: ${formatCurrency(report.netProfit)}
          </p>
          <table border="1" cellspacing="0" cellpadding="6" style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <thead>
              <tr><th>الفترة</th><th>صافي إيراد البضائع</th><th>تكلفة البضاعة</th><th>ربح البضائع</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </body>
        </html>
      `

      await exportToPdf(
        `تقرير-ربح-البضائع_${loadedRange.from}_الى_${loadedRange.to}.pdf`,
        html
      )
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  const exportDisabled =
    exporting || !canExportLoadedResult(report, loadedRange, loading, loadError)

  return (
    <div className="profit-report">
      <div className="profit-report__toolbar">
        <DateRangeFilter value={range} onChange={setRange} storageKey="reports:profit:range" />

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

      <div id="reports-panel-profit" role="tabpanel" aria-labelledby="reports-tab-profit">
        <p className="profit-report__disclaimer">
          {SCOPE_NOTE}
          {report?.hasEstimatedCostBasis && <> {ESTIMATE_NOTE}</>}
        </p>

        {loading ? (
          <div className="profit-report__state">جارٍ التحميل...</div>
        ) : loadError ? (
          <div className="profit-report__state reports__request-error" role="alert">
            <span>{loadError}</span>
            <button type="button" onClick={retry}>إعادة المحاولة</button>
          </div>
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
              <span className="profit-report__card-label">صافي ربح البضائع</span>
              <span className="profit-report__card-value">{formatCurrency(report.netProfit)}</span>
            </div>
          </div>

          {report.buckets.length > 0 && (
            <table className="profit-report__table">
              <thead>
                <tr>
                  <th>الفترة ({PERIOD_LABEL[report.granularity]})</th>
                  <th>صافي إيراد البضائع</th>
                  <th>تكلفة البضاعة</th>
                  <th>ربح البضائع</th>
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
    </div>
  )
}
