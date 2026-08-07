import { useState, type ReactNode } from 'react'
import DateRangeFilter, { type DateRange } from '../../../components/shared/DateRangeFilter'
import Badge from '../../../components/shared/Badge'
import { STATUS_LABEL, STATUS_VARIANT } from '../../../pages/Maintenance/status'
import type { MaintenanceStatus } from '../../../types/maintenance'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate } from '../../../utils/format'
import { exportToExcel, exportToPdf } from '../../../utils/export'
import { canExportLoadedResult, useLatestRequest } from '../../../hooks/useLatestRequest'
import './MaintenanceReport.css'

const STATUS_ORDER = Object.keys(STATUS_LABEL) as MaintenanceStatus[]

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// تقرير الصيانة - منفصل تمامًا عن دخل المبيعات (SalesReport)، رغم إن الاثنين يكتبان
// بنفس آلية transactions. لا يُدمَج أي رقم هون مع تقرير المبيعات.
//
// ⚠️⚠️ فلترتان مختلفتان بنفس الشاشة - لا تفترض أنهما نفس الشيء:
// - عدد الطلبات وتوزيع الحالات: بحسب received_at (تاريخ الاستلام).
// - الإيراد ومتوسط تكلفة الإصلاح وتوزيع كاش/فيزا: بحسب delivered_at (تاريخ التسليم الفعلي)،
//   لأن الدفعة الحقيقية تصير وقت التسليم لا الاستلام. راجع التعليق أعلى computeMaintenanceReport
//   بـ reports.ipc.ts وقسم "Maintenance Report" بالسمري لتفاصيل الفرق.
interface MaintenanceReportProps {
  tabs: ReactNode
}

export default function MaintenanceReport({ tabs }: MaintenanceReportProps): React.JSX.Element {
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
      unwrapOrThrow(await window.api.reports.getMaintenanceReport(query.from, query.to)),
    'تعذّر تحميل تقرير الصيانة'
  )

  async function handleExportExcel(): Promise<void> {
    if (!loadedRange || !report || loadError) return
    setExporting(true)
    try {
      await exportToExcel(`تقرير-الصيانة_${loadedRange.from}_الى_${loadedRange.to}.xlsx`, [
        {
          name: 'الملخص',
          headers: ['البند', 'القيمة'],
          rows: [
            ['عدد الطلبات المستلمة (حسب تاريخ الاستلام)', report.receivedCount],
            ['عدد الطلبات المُسلَّمة (حسب تاريخ التسليم)', report.deliveredCount],
            ['إجمالي الإيراد', report.totalRevenue],
            ['متوسط تكلفة الإصلاح', report.averageRepairCost],
            ['عدد طلبات تعذّر التصليح', report.failedCount],
            ['نسبة تعذّر التصليح (%)', report.failureRate],
            ['إجمالي الكاش', report.cashTotal],
            ['إجمالي الفيزا', report.visaTotal]
          ]
        },
        {
          name: 'توزيع الحالات',
          headers: ['الحالة', 'عدد الطلبات (حسب تاريخ الاستلام)'],
          rows: STATUS_ORDER.map((status) => [STATUS_LABEL[status], report.statusBreakdown[status]])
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
      const statusRowsHtml = STATUS_ORDER.map(
        (status) => `
        <tr>
          <td>${escapeHtml(STATUS_LABEL[status])}</td>
          <td>${report.statusBreakdown[status]}</td>
        </tr>`
      ).join('')

      const html = `
        <html dir="rtl" lang="ar">
        <head><meta charset="utf-8" /></head>
        <body style="font-family: sans-serif; padding: 24px; color: #1e293b;">
          <h1 style="font-size: 20px; margin-bottom: 4px;">تقرير الصيانة</h1>
          <p style="color: #64748b;">الفترة: ${formatDate(loadedRange.from, 'long')} - ${formatDate(loadedRange.to, 'long')}</p>
          <p>
            عدد الطلبات المستلمة: ${report.receivedCount} &nbsp;·&nbsp;
            عدد الطلبات المُسلَّمة: ${report.deliveredCount} &nbsp;·&nbsp;
            إجمالي الإيراد: ${formatCurrency(report.totalRevenue)} &nbsp;·&nbsp;
            متوسط تكلفة الإصلاح: ${formatCurrency(report.averageRepairCost)}
          </p>
          <p>
            تعذّر التصليح: ${report.failedCount} (${report.failureRate}%) &nbsp;·&nbsp;
            كاش: ${formatCurrency(report.cashTotal)} &nbsp;·&nbsp;
            فيزا: ${formatCurrency(report.visaTotal)}
          </p>
          <p style="color: #64748b; font-size: 12px;">
            عدد الطلبات وتوزيع الحالات بحسب تاريخ الاستلام؛ الإيراد ومتوسط التكلفة وتوزيع
            الدفع بحسب تاريخ التسليم الفعلي - راجع توثيق الفرق بالمشروع.
          </p>
          <table border="1" cellspacing="0" cellpadding="6" style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <thead>
              <tr><th>الحالة</th><th>عدد الطلبات (حسب تاريخ الاستلام)</th></tr>
            </thead>
            <tbody>${statusRowsHtml}</tbody>
          </table>
        </body>
        </html>
      `

      await exportToPdf(
        `تقرير-الصيانة_${loadedRange.from}_الى_${loadedRange.to}.pdf`,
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
    <div className="maintenance-report">
      <div className="maintenance-report__toolbar">
        <DateRangeFilter value={range} onChange={setRange} storageKey="reports:maintenance:range" />

        <div className="maintenance-report__actions">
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
        id="reports-panel-maintenance"
        role="tabpanel"
        aria-labelledby="reports-tab-maintenance"
      >
        {loading ? (
          <div className="maintenance-report__state">جارٍ التحميل...</div>
        ) : loadError ? (
          <div className="maintenance-report__state reports__request-error" role="alert">
            <span>{loadError}</span>
            <button type="button" onClick={retry}>إعادة المحاولة</button>
          </div>
        ) : !report ? (
          <div className="maintenance-report__state">لا يوجد نتائج</div>
        ) : (
          <>
          <div className="maintenance-report__summary">
            <div className="maintenance-report__card">
              <span className="maintenance-report__card-label">عدد الطلبات المستلمة</span>
              <span className="maintenance-report__card-value">{report.receivedCount}</span>
            </div>
            <div className="maintenance-report__card">
              <span className="maintenance-report__card-label">عدد الطلبات المُسلَّمة</span>
              <span className="maintenance-report__card-value">{report.deliveredCount}</span>
            </div>
            <div className="maintenance-report__card maintenance-report__card--revenue">
              <span className="maintenance-report__card-label">إجمالي الإيراد</span>
              <span className="maintenance-report__card-value">
                {formatCurrency(report.totalRevenue)}
              </span>
            </div>
            <div className="maintenance-report__card">
              <span className="maintenance-report__card-label">متوسط تكلفة الإصلاح</span>
              <span className="maintenance-report__card-value">
                {formatCurrency(report.averageRepairCost)}
              </span>
            </div>
            <div className="maintenance-report__card maintenance-report__card--failed">
              <span className="maintenance-report__card-label">تعذّر التصليح</span>
              <span className="maintenance-report__card-value">
                {report.failedCount} ({report.failureRate}%)
              </span>
            </div>
          </div>

          <div className="maintenance-report__payment-section">
            <span className="maintenance-report__payment-title">
              توزيع طريقة الدفع (طلبات مُسلَّمة بالفترة)
            </span>
            <div className="maintenance-report__summary">
              <div className="maintenance-report__card">
                <span className="maintenance-report__card-label">كاش</span>
                <span className="maintenance-report__card-value">
                  {formatCurrency(report.cashTotal)}
                </span>
              </div>
              <div className="maintenance-report__card">
                <span className="maintenance-report__card-label">فيزا</span>
                <span className="maintenance-report__card-value">
                  {formatCurrency(report.visaTotal)}
                </span>
              </div>
            </div>
          </div>

          <table className="maintenance-report__table">
            <thead>
              <tr>
                <th>الحالة (طلبات مستلمة بالفترة)</th>
                <th>عدد الطلبات</th>
              </tr>
            </thead>
            <tbody>
              {STATUS_ORDER.map((status) => (
                <tr key={status}>
                  <td>
                    <Badge label={STATUS_LABEL[status]} variant={STATUS_VARIANT[status]} />
                  </td>
                  <td>{report.statusBreakdown[status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </>
        )}
      </div>
    </div>
  )
}
