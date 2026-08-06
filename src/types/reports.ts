import type { Item, ItemStatus } from './inventory'
import type { MaintenanceStatus } from './maintenance'

// نسخة الـ renderer من أشكال بيانات reports.ipc.ts - مكرَّرة عن قصد لنفس سبب
// src/types/sales.ts وsrc/types/maintenance.ts (src وelectron مشروعا TypeScript منفصلان)
export interface InventoryStatusFilters {
  from?: string // YYYY-MM-DD - يُطبَّق على last_received_at، انظر "Inventory Status Report" بالسمري
  to?: string // YYYY-MM-DD
  categoryId?: number
  status?: ItemStatus
}

export interface InventoryStatusItem extends Item {
  category_name: string
}

export interface InventoryStatusSummary {
  totalItems: number
  availableCount: number
  lowCount: number
  outCount: number
  totalValue: number
}

export interface InventoryStatusResult {
  items: InventoryStatusItem[]
  summary: InventoryStatusSummary
}

export interface ProfitReportBucket {
  period: string // 'YYYY-MM' أو 'YYYY-MM-DD' حسب granularity
  revenue: number
  cogs: number
  profit: number
}

export interface ProfitReportResult {
  grossRevenue: number
  totalDiscounts: number
  netSales: number
  cogs: number
  netProfit: number
  granularity: 'day' | 'month'
  buckets: ProfitReportBucket[]
  hasEstimatedCostBasis: boolean
}

export interface SalesReportBucket {
  period: string // 'YYYY-MM' أو 'YYYY-MM-DD' حسب granularity
  invoiceCount: number
  totalSales: number
}

export interface SalesReportResult {
  invoiceCount: number
  totalSales: number
  totalDiscounts: number
  averageInvoiceValue: number
  cashTotal: number
  visaTotal: number
  totalReturns: number
  netSales: number
  granularity: 'day' | 'month'
  buckets: SalesReportBucket[]
}

export interface TopBottomProductRow {
  item_id: number
  name: string
  category_name: string
  quantitySold: number // صافي الكمية المباعة بالفترة (المباع ناقص المرتجع)
  revenue: number // صافي إيراد السطر بعد توزيع خصم الفاتورة وطرح المرتجعات
  profit: number
}

export interface TopBottomProductsResult {
  limit: number
  totalProducts: number
  top: TopBottomProductRow[] // تنازليًا بـ quantitySold
  bottom: TopBottomProductRow[] // تصاعديًا بـ quantitySold (الأسوأ أولاً)
}

export type MaintenanceReportStatusBreakdown = Record<MaintenanceStatus, number>

export interface MaintenanceReportResult {
  receivedCount: number
  statusBreakdown: MaintenanceReportStatusBreakdown
  deliveredCount: number
  totalRevenue: number
  cashTotal: number
  visaTotal: number
  averageRepairCost: number
  failedCount: number
  failureRate: number
}
