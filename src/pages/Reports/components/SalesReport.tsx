import { useEffect, useState, type ReactNode } from 'react'
import DateRangeFilter, { type DateRange } from '../../../components/shared/DateRangeFilter'
import type { SalesReportResult } from '../../../types/reports'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatCurrency, formatDate } from '../../../utils/format'
import { exportToExcel, exportToPdf } from '../../../utils/export'
import './SalesReport.css'

const PERIOD_LABEL: Record<SalesReportResult['granularity'], string> = {
  day: 'يومي',
  month: 'شهري'
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// يعرض فترة "YYYY-MM" أو "YYYY-MM-DD" (حسب granularity الراجعة من الباك اند) بشكل مقروء
function formatPeriod(period: string, granularity: SalesReportResult['granularity']): string {
  if (granularity === 'day') return formatDate(period)
  const [year, month] = period.split('-')
  return `${month}/${year}`
}

// تقرير المبيعات - يجمّع invoices/returns مباشرة ضمن الفترة (عدد الفواتير، الإجمالي،
// الخصومات، توزيع كاش/فيزا، صافي بعد المرتجعات). يقرأ من invoices/returns لا من transactions
// عمداً - راجع التعليق أعلى computeSalesReport بـ reports.ipc.ts وقسم "Sales Report" بالسمري
// لسبب ذلك (الجرد اليومي مستقبلاً هو من سيقرأ transactions حصرًا).
interface SalesReportProps {
  tabs: ReactNode
}

export default function SalesReport({ tabs }: SalesReportProps): JSX.Element {
  const { showError } = useToast()
  const [range, setRange] = useState<DateRange | null>(null)
  const [report, setReport] = useState<SalesReportResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (!range) return
    let cancelled = false
    setLoading(true)

    window.api.reports
      .getSalesReport(range.from, range.to)
      .then((result) => {
        if (cancelled) return
        setReport(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        showError(err instanceof Error ? err.message : 'تعذّر تحميل تقرير المبيعات')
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
      await exportToExcel(`تقرير-المبيعات_${range.from}_الى_${range.to}.xlsx`, [
        {
          name: 'الملخص',
          headers: ['البند', 'القيمة'],
          rows: [
            ['عدد الفواتير', report.invoiceCount],
            ['إجمالي المبيعات', report.totalSales],
            ['إجمالي الخصومات', report.totalDiscounts],
            ['متوسط قيمة الفاتورة', report.averageInvoiceValue],
            ['إجمالي المرتجعات', report.totalReturns],
            ['صافي المبيعات بعد المرتجعات', report.netSales],
            ['إجمالي الكاش', report.cashTotal],
            ['إجمالي الفيزا', report.visaTotal]
          ]
        },
        {
          name: 'التفصيل',
          headers: ['الفترة', 'عدد الفواتير', 'إجمالي المبيعات'],
          rows: report.buckets.map((bucket) => [
            formatPeriod(bucket.period, report.granularity),
            bucket.invoiceCount,
            bucket.totalSales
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
          <td>${bucket.invoiceCount}</td>
          <td>${formatCurrency(bucket.totalSales)}</td>
        </tr>`
        )
        .join('')

      const html = `
        <html dir="rtl" lang="ar">
        <head><meta charset="utf-8" /></head>
        <body style="font-family: sans-serif; padding: 24px; color: #1e293b;">
          <h1 style="font-size: 20px; margin-bottom: 4px;">تقرير المبيعات</h1>
          <p style="color: #64748b;">الفترة: ${formatDate(range.from, 'long')} - ${formatDate(range.to, 'long')}</p>
          <p>
            عدد الفواتير: ${report.invoiceCount} &nbsp;·&nbsp;
            إجمالي المبيعات: ${formatCurrency(report.totalSales)} &nbsp;·&nbsp;
            إجمالي الخصومات: ${formatCurrency(report.totalDiscounts)} &nbsp;·&nbsp;
            متوسط الفاتورة: ${formatCurrency(report.averageInvoiceValue)}
          </p>
          <p>
            إجمالي المرتجعات: ${formatCurrency(report.totalReturns)} &nbsp;·&nbsp;
            صافي المبيعات بعد المرتجعات: ${formatCurrency(report.netSales)} &nbsp;·&nbsp;
            كاش: ${formatCurrency(report.cashTotal)} &nbsp;·&nbsp;
            فيزا: ${formatCurrency(report.visaTotal)}
          </p>
          <table border="1" cellspacing="0" cellpadding="6" style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <thead>
              <tr><th>الفترة</th><th>عدد الفواتير</th><th>إجمالي المبيعات</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </body>
        </html>
      `

      await exportToPdf(`تقرير-المبيعات_${range.from}_الى_${range.to}.pdf`, html)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  const exportDisabled = exporting || loading || !report

  return (
    <div className="sales-report">
      <div className="sales-report__toolbar">
        <DateRangeFilter value={range} onChange={setRange} />

        <div className="sales-report__actions">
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
        <div className="sales-report__state">جارٍ التحميل...</div>
      ) : !report ? (
        <div className="sales-report__state">لا يوجد نتائج</div>
      ) : (
        <>
          <div className="sales-report__summary">
            <div className="sales-report__card">
              <span className="sales-report__card-label">عدد الفواتير</span>
              <span className="sales-report__card-value">{report.invoiceCount}</span>
            </div>
            <div className="sales-report__card">
              <span className="sales-report__card-label">إجمالي المبيعات</span>
              <span className="sales-report__card-value">{formatCurrency(report.totalSales)}</span>
            </div>
            <div className="sales-report__card">
              <span className="sales-report__card-label">إجمالي الخصومات</span>
              <span className="sales-report__card-value">
                {formatCurrency(report.totalDiscounts)}
              </span>
            </div>
            <div className="sales-report__card sales-report__card--net">
              <span className="sales-report__card-label">صافي بعد المرتجعات</span>
              <span className="sales-report__card-value">{formatCurrency(report.netSales)}</span>
            </div>
            <div className="sales-report__card">
              <span className="sales-report__card-label">متوسط الفاتورة</span>
              <span className="sales-report__card-value">
                {formatCurrency(report.averageInvoiceValue)}
              </span>
            </div>
          </div>

          <div className="sales-report__payment-section">
            <span className="sales-report__payment-title">توزيع طريقة الدفع</span>
            <div className="sales-report__summary">
              <div className="sales-report__card">
                <span className="sales-report__card-label">كاش</span>
                <span className="sales-report__card-value">{formatCurrency(report.cashTotal)}</span>
              </div>
              <div className="sales-report__card">
                <span className="sales-report__card-label">فيزا</span>
                <span className="sales-report__card-value">{formatCurrency(report.visaTotal)}</span>
              </div>
            </div>
          </div>

          {report.buckets.length > 0 && (
            <table className="sales-report__table">
              <thead>
                <tr>
                  <th>الفترة ({PERIOD_LABEL[report.granularity]})</th>
                  <th>عدد الفواتير</th>
                  <th>إجمالي المبيعات</th>
                </tr>
              </thead>
              <tbody>
                {report.buckets.map((bucket) => (
                  <tr key={bucket.period}>
                    <td>{formatPeriod(bucket.period, report.granularity)}</td>
                    <td>{bucket.invoiceCount}</td>
                    <td>{formatCurrency(bucket.totalSales)}</td>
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
