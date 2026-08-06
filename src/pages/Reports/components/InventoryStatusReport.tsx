import { useEffect, useState, type ReactNode } from 'react'
import DateRangeFilter, { type DateRange } from '../../../components/shared/DateRangeFilter'
import { usePersistedState } from '../../../hooks/usePersistedState'
import Badge, { type BadgeVariant } from '../../../components/shared/Badge'
import StatusFilterSelect from '../../../components/shared/StatusFilterSelect'
import type { Category, ItemStatus } from '../../../types/inventory'
import type {
  InventoryStatusFilters,
  InventoryStatusItem,
  InventoryStatusSummary
} from '../../../types/reports'
import { useToast } from '../../../context/ToastContext'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { getItemStatus } from '../../../utils/inventory'
import { formatCurrency, formatDate, formatQuantity } from '../../../utils/format'
import { exportToExcel, exportToPdf } from '../../../utils/export'
import { useHoldToReveal } from '../../../hooks/useHoldToReveal'
import { canExportLoadedResult, useLatestRequest } from '../../../hooks/useLatestRequest'
import { useAuth } from '../../../context/AuthContext'
import './InventoryStatusReport.css'

const STATUS_LABEL: Record<ItemStatus, string> = {
  available: 'متوفر',
  low: 'قارب على الانتهاء',
  out: 'منتهي'
}

const STATUS_VARIANT: Record<ItemStatus, BadgeVariant> = {
  available: 'success',
  low: 'warning',
  out: 'danger'
}

const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as ItemStatus[]).map((status) => ({
  value: status,
  label: STATUS_LABEL[status]
}))
const SNAPSHOT_NOTE =
  'هذا تقرير لقطة للمخزون الحالي، وليس مخزونًا تاريخيًا عند نهاية الفترة. الفترة تفلتر تاريخ آخر استلام فقط؛ الكميات والقيمة هي الحالية وقت تشغيل التقرير.'

// خانة سعر مخفية خلف "••••" - نفس مكوّن PriceCell بـ Inventory.tsx بالضبط (نسخة محلية
// عمداً، بنفس منطق تكرار STATUS_LABEL/STATUS_VARIANT بين Inventory.tsx وNewSale.tsx)
function PriceCell({ amount }: { amount: number }): React.JSX.Element {
  const { isRevealed, onMouseDown, onMouseUp, onMouseLeave, onToggle, onKeyDown } = useHoldToReveal()

  return (
    <span
      className="inventory-status-report__price"
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseLeave}
      role="button"
      tabIndex={0}
      aria-label={isRevealed ? 'إخفاء السعر' : 'إظهار السعر'}
      onClick={onToggle}
      onKeyDown={onKeyDown}
    >
      {isRevealed ? formatCurrency(amount) : '••••'}
    </span>
  )
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// تقرير حالة المخزون - "لقطة حالية" (snapshot) لا سجل تاريخي: ما في جدول يسجل الكمية
// يوم بيوم، فالكمية المعروضة لكل صنف دايمًا هي الكمية الحالية الحقيقية. فلتر الفترة هون
// مطبَّق على last_received_at بس (أي "الأصناف المستلمة بهالفترة") - قرار واعٍ لسد الفجوة
// بين قاعدة "كل التقارير تستخدم فلتر الفترة" وعدم وجود بيانات كمية تاريخية فعلية.
// راجع "Inventory Status Report" بـ project summery.md لتفاصيل القرار.
interface InventoryStatusReportProps {
  tabs: ReactNode
}

export default function InventoryStatusReport({ tabs }: InventoryStatusReportProps): React.JSX.Element {
  const { showError } = useToast()
  const { user } = useAuth()
  const [range, setRange] = useState<DateRange | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [categoryFilter, setCategoryFilter] = usePersistedState<number | 'all'>(
    'reports:inventoryStatus:categoryFilter',
    'all',
    {
      namespace: `user:${user?.id ?? 'anonymous'}`,
      version: 1,
      validate: (value): value is number | 'all' =>
        value === 'all' || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    }
  )
  const [statusFilter, setStatusFilter] = usePersistedState<ItemStatus | 'all'>(
    'reports:inventoryStatus:statusFilter',
    'all',
    {
      namespace: `user:${user?.id ?? 'anonymous'}`,
      version: 1,
      validate: (value): value is ItemStatus | 'all' =>
        value === 'all' ||
        (typeof value === 'string' && Object.hasOwn(STATUS_LABEL, value))
    }
  )
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    window.api.inventory
      .getCategories()
      .then((result) => setCategories(unwrapOrThrow(result)))
      .catch((err) => showError(err instanceof Error ? err.message : 'تعذّر تحميل الفئات'))
  }, [showError])

  const query = range ? { ...range, categoryFilter, statusFilter } : null
  const queryKey = query
    ? `${query.from}|${query.to}|${query.categoryFilter}|${query.statusFilter}`
    : null
  const {
    data: report,
    error: loadError,
    loading,
    loadedQuery,
    retry
  } = useLatestRequest(
    queryKey,
    query,
    async (loaded) => {
      const filters: InventoryStatusFilters = { from: loaded.from, to: loaded.to }
      if (loaded.categoryFilter !== 'all') filters.categoryId = loaded.categoryFilter
      if (loaded.statusFilter !== 'all') filters.status = loaded.statusFilter
      return unwrapOrThrow(await window.api.reports.getInventoryStatus(filters))
    },
    'تعذّر تحميل تقرير حالة المخزون'
  )
  const items: InventoryStatusItem[] = report?.items ?? []
  const summary: InventoryStatusSummary | null = report?.summary ?? null

  function exportRows(): (string | number)[][] {
    return items.map((item) => [
      item.barcode ?? '',
      item.name,
      item.category_name,
      item.purchase_price,
      item.wholesale_price,
      item.retail_price,
      item.quantity,
      STATUS_LABEL[getItemStatus(item)],
      item.last_received_at ? formatDate(item.last_received_at) : ''
    ])
  }

  const EXPORT_HEADERS = [
    'الباركود',
    'اسم الصنف',
    'الفئة',
    'سعر الشراء',
    'سعر الجملة',
    'سعر المفرد',
    'الكمية',
    'الحالة',
    'تاريخ آخر استلام'
  ]

  async function handleExportExcel(): Promise<void> {
    if (!loadedQuery || !report || loadError) return
    setExporting(true)
    try {
      await exportToExcel(
        `لقطة-المخزون-الحالية_${loadedQuery.from}_الى_${loadedQuery.to}.xlsx`,
        [
          { name: 'ملاحظات', headers: ['توضيح'], rows: [[SNAPSHOT_NOTE]] },
          { name: 'حالة المخزون', headers: EXPORT_HEADERS, rows: exportRows() }
        ]
      )
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  async function handleExportPdf(): Promise<void> {
    if (!loadedQuery || !report || !summary || loadError) return
    setExporting(true)
    try {
      const rowsHtml = items
        .map(
          (item) => `
        <tr>
          <td>${escapeHtml(item.barcode ?? '—')}</td>
          <td>${escapeHtml(item.name)}</td>
          <td>${escapeHtml(item.category_name)}</td>
          <td>${formatCurrency(item.purchase_price)}</td>
          <td>${formatCurrency(item.wholesale_price)}</td>
          <td>${formatCurrency(item.retail_price)}</td>
          <td>${formatQuantity(item.quantity)}</td>
          <td>${STATUS_LABEL[getItemStatus(item)]}</td>
          <td>${item.last_received_at ? formatDate(item.last_received_at) : '—'}</td>
        </tr>`
        )
        .join('')

      const html = `
        <html dir="rtl" lang="ar">
        <head><meta charset="utf-8" /></head>
        <body style="font-family: sans-serif; padding: 24px; color: #1e293b;">
          <h1 style="font-size: 20px; margin-bottom: 4px;">لقطة المخزون الحالية</h1>
          <p style="color: #64748b;">الفترة: ${formatDate(loadedQuery.from, 'long')} - ${formatDate(loadedQuery.to, 'long')}</p>
          <p style="color: #64748b; font-size: 12px;">${SNAPSHOT_NOTE}</p>
          <p>
            عدد الأصناف: ${summary.totalItems} &nbsp;·&nbsp;
            متوفر: ${summary.availableCount} &nbsp;·&nbsp;
            قارب على الانتهاء: ${summary.lowCount} &nbsp;·&nbsp;
            منتهي: ${summary.outCount} &nbsp;·&nbsp;
            قيمة المخزون: ${formatCurrency(summary.totalValue)}
          </p>
          <table border="1" cellspacing="0" cellpadding="6" style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <thead>
              <tr>${EXPORT_HEADERS.map((h) => `<th>${h}</th>`).join('')}</tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </body>
        </html>
      `

      await exportToPdf(
        `لقطة-المخزون-الحالية_${loadedQuery.from}_الى_${loadedQuery.to}.pdf`,
        html
      )
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر تصدير الملف')
    } finally {
      setExporting(false)
    }
  }

  const exportDisabled =
    exporting ||
    items.length === 0 ||
    !canExportLoadedResult(report, loadedQuery, loading, loadError)

  return (
    <div className="inventory-status-report">
      <div className="inventory-status-report__toolbar">
        <div className="inventory-status-report__filters">
          <DateRangeFilter
            value={range}
            onChange={setRange}
            storageKey="reports:inventoryStatus:range"
          />

          <select
            className="inventory-status-report__select"
            value={categoryFilter === 'all' ? 'all' : String(categoryFilter)}
            onChange={(e) =>
              setCategoryFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
          >
            <option value="all">كل الفئات</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>

          <StatusFilterSelect
            value={statusFilter}
            onChange={setStatusFilter}
            options={STATUS_OPTIONS}
            allLabel="كل الحالات"
          />
        </div>

        <div className="inventory-status-report__actions">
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
        id="reports-panel-inventoryStatus"
        role="tabpanel"
        aria-labelledby="reports-tab-inventoryStatus"
      >
        <p className="inventory-status-report__hint">{SNAPSHOT_NOTE}</p>

      {summary && (
        <div className="inventory-status-report__summary">
          <div className="inventory-status-report__card">
            <span className="inventory-status-report__card-label">عدد الأصناف</span>
            <span className="inventory-status-report__card-value">{summary.totalItems}</span>
          </div>
          <div className="inventory-status-report__card">
            <span className="inventory-status-report__card-label">قيمة المخزون</span>
            <span className="inventory-status-report__card-value">
              {formatCurrency(summary.totalValue)}
            </span>
          </div>
          <div className="inventory-status-report__card inventory-status-report__card--success">
            <span className="inventory-status-report__card-label">متوفر</span>
            <span className="inventory-status-report__card-value">{summary.availableCount}</span>
          </div>
          <div className="inventory-status-report__card inventory-status-report__card--warning">
            <span className="inventory-status-report__card-label">قارب على الانتهاء</span>
            <span className="inventory-status-report__card-value">{summary.lowCount}</span>
          </div>
          <div className="inventory-status-report__card inventory-status-report__card--danger">
            <span className="inventory-status-report__card-label">منتهي</span>
            <span className="inventory-status-report__card-value">{summary.outCount}</span>
          </div>
        </div>
      )}

        {loading ? (
          <div className="inventory-status-report__state">جارٍ التحميل...</div>
        ) : loadError ? (
          <div className="inventory-status-report__state reports__request-error" role="alert">
            <span>{loadError}</span>
            <button type="button" onClick={retry}>إعادة المحاولة</button>
          </div>
        ) : items.length === 0 ? (
          <div className="inventory-status-report__state">لا يوجد نتائج</div>
        ) : (
          <table className="inventory-status-report__table">
          <thead>
            <tr>
              <th>الباركود</th>
              <th>اسم الصنف</th>
              <th>الفئة</th>
              <th>سعر الشراء</th>
              <th>سعر الجملة</th>
              <th>سعر المفرد</th>
              <th>الكمية</th>
              <th>الحالة</th>
              <th>تاريخ آخر استلام</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const status = getItemStatus(item)
              return (
                <tr key={item.id}>
                  <td>{item.barcode ?? '—'}</td>
                  <td>{item.name}</td>
                  <td>{item.category_name}</td>
                  <td>
                    <PriceCell amount={item.purchase_price} />
                  </td>
                  <td>
                    <PriceCell amount={item.wholesale_price} />
                  </td>
                  <td>
                    <PriceCell amount={item.retail_price} />
                  </td>
                  <td>{formatQuantity(item.quantity)}</td>
                  <td>
                    <Badge label={STATUS_LABEL[status]} variant={STATUS_VARIANT[status]} />
                  </td>
                  <td>{item.last_received_at ? formatDate(item.last_received_at) : '—'}</td>
                </tr>
              )
            })}
          </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
