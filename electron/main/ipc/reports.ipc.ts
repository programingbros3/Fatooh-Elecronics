import fs from 'node:fs'
import { dialog, BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { BusinessError, handleIpc, registerProtectedIpc } from './helpers'
import { itemStatusCondition, itemStatusOf, type Item, type ItemStatus } from './inventory.ipc'
import { roundMoney } from './sales.ipc'
import type { MaintenanceStatus } from './maintenance.ipc'
import {
  businessDateForInstant,
  businessDateRangeUtcBounds,
  getShopTimezone,
  parseStoredUtcTimestamp
} from '../domain/time'
import { fromMinor } from '../domain/money'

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
  period: string // 'YYYY-MM' لو granularity==='month'، وإلا 'YYYY-MM-DD'
  revenue: number // صافي مبيعات الفترة الفرعية (بعد خصم الفاتورة) - Σ invoices.total_amount لفواتير هالفترة الفرعية
  cogs: number
  profit: number // revenue - cogs - تصحيح مرتجعات هالفترة الفرعية (بتاريخ المرتجع نفسه)
}

export interface ProfitReportResult {
  grossRevenue: number // Σ line_total قبل أي خصم
  totalDiscounts: number // Σ invoices.discount_amount
  netSales: number // Σ invoices.total_amount (= grossRevenue - totalDiscounts)
  cogs: number // Σ items.purchase_price الحالي × quantity
  netProfit: number // netSales - cogs - تصحيح المرتجعات
  granularity: 'day' | 'month'
  buckets: ProfitReportBucket[]
  hasEstimatedCostBasis: boolean
}

const MONTH_BUCKET_THRESHOLD_DAYS = 31

// منطق التجميع الزمني المشترك بين تقرير الأرباح وتقرير المبيعات - فترة أطول من شهر
// تُجمَّع شهريًا، غير هيك يوميًا. مُستخرج هون (بدل تكراره بكل تقرير) لأن تقرير المبيعات
// مطلوب صراحةً يتبع "نفس منطق تقرير الأرباح" بالتجميع.
function resolveGranularity(from: string, to: string): 'day' | 'month' {
  const daySpan = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
  return daySpan > MONTH_BUCKET_THRESHOLD_DAYS ? 'month' : 'day'
}

function bucketKeyOf(
  dateTime: string,
  granularity: 'day' | 'month',
  timezone: string
): string {
  const businessDate = businessDateForInstant(parseStoredUtcTimestamp(dateTime), timezone)
  return granularity === 'month' ? businessDate.slice(0, 7) : businessDate
}

// دالة واحدة مغلَّفة وقابلة للاختبار (بمعزل عن ipcMain) تحسب تقرير الأرباح كاملاً.
//
// ⚠️ قيد تصميم معروف ومقصود: purchase_price المستخدم هنا هو السعر الحالي بجدول items،
// وليس السعر الفعلي وقت كل عملية بيع تاريخيًا. invoice_items لا يخزّن purchase_price وقت
// البيع (فقط unit_price وهو سعر البيع لا سعر الشراء)، فلا يوجد أي مصدر لسعر الشراء التاريخي
// بالمخطط الحالي. أي صنف تغيّر سعر شرائه بعد بيعه سابقًا سيُحتسب ربحه هنا بالسعر الحالي، وهو
// تقريب لا الرقم الفعلي وقتها. الحل المستقبلي إن احتاج الفريق دقة تاريخية: عمود جديد
// `invoice_items.purchase_price_at_sale` يُملأ وقت `sales:createInvoice` - تغيير غير منفَّذ
// الآن، موثَّق فقط كخيار مستقبلي. راجع "Profit Report" بـ project summery.md لتفاصيل القرار.
export function computeProfitReport(
  db: Database.Database,
  from: string,
  to: string
): ProfitReportResult {
  const { startUtc, endUtcExclusive } = businessDateRangeUtcBounds(
    from,
    to,
    getShopTimezone(db)
  )
  const timezone = getShopTimezone(db)
  const invoiceRows = db
    .prepare(
      `SELECT id, created_at, discount_amount_minor, total_amount_minor
       FROM invoices
       WHERE created_at >= ? AND created_at < ?`
    )
    .all(startUtc, endUtcExclusive) as {
    id: number
    created_at: string
    discount_amount_minor: number
    total_amount_minor: number
  }[]

  const lineRows = db
    .prepare(
      `SELECT ii.invoice_id, ii.gross_line_total_minor, ii.net_line_revenue_minor,
              ii.historical_cogs_minor, ii.cost_basis_estimated
       FROM invoice_items ii
       JOIN invoices inv ON inv.id = ii.invoice_id
       WHERE inv.created_at >= ? AND inv.created_at < ?`
    )
    .all(startUtc, endUtcExclusive) as {
    invoice_id: number
    gross_line_total_minor: number
    net_line_revenue_minor: number
    historical_cogs_minor: number | null
    cost_basis_estimated: number
  }[]

  // تصحيح المرتجعات يُفلتَر بتاريخ صف returns نفسه لا بتاريخ الفاتورة الأصلية - مرتجع
  // بهالفترة على فاتورة من فترة سابقة لازم يقلّل ربح هالفترة، لأن الاسترجاع صار فعليًا الآن.
  // unit_price يُقرأ من سطر invoice_items الأصلي (JOIN بـ invoice_id+item_id) لا من
  // returns.amount، لأن returns.amount موزَّع تناسبيًا مع خصم الفاتورة (انظر "Design decisions"
  // بقسم Sales Module) وهاد التصحيح البسيط هون يتعمّد تجاهل ذاك التوزيع.
  const returnRows = db
    .prepare(
      `SELECT r.created_at, r.amount_minor, r.returned_cogs_minor,
              ii.cost_basis_estimated
       FROM returns r
       JOIN invoice_items ii ON ii.id = r.invoice_item_id
       WHERE r.created_at >= ? AND r.created_at < ?`
    )
    .all(startUtc, endUtcExclusive) as {
    created_at: string
    amount_minor: number
    returned_cogs_minor: number | null
    cost_basis_estimated: number
  }[]

  const grossRevenueMinor = lineRows.reduce((sum, line) => sum + line.gross_line_total_minor, 0)
  const totalDiscountsMinor = invoiceRows.reduce((sum, inv) => sum + inv.discount_amount_minor, 0)
  const netSalesMinor = invoiceRows.reduce((sum, inv) => sum + inv.total_amount_minor, 0)
  const soldCogsMinor = lineRows.reduce((sum, line) => sum + (line.historical_cogs_minor ?? 0), 0)
  const refundedRevenueMinor = returnRows.reduce((sum, row) => sum + row.amount_minor, 0)
  const returnedCogsMinor = returnRows.reduce((sum, row) => sum + (row.returned_cogs_minor ?? 0), 0)
  const netCogsMinor = soldCogsMinor - returnedCogsMinor
  const netProfitMinor = netSalesMinor - refundedRevenueMinor - netCogsMinor
  const grossRevenue = fromMinor(grossRevenueMinor)
  const totalDiscounts = fromMinor(totalDiscountsMinor)
  const netSales = fromMinor(netSalesMinor)
  const cogs = fromMinor(netCogsMinor)
  const netProfit = fromMinor(netProfitMinor)

  const granularity = resolveGranularity(from, to)

  const invoiceCreatedAtById = new Map(invoiceRows.map((inv) => [inv.id, inv.created_at]))
  const revenueByBucket = new Map<string, number>()
  const cogsByBucket = new Map<string, number>()
  const correctionByBucket = new Map<string, number>()

  for (const inv of invoiceRows) {
    const key = bucketKeyOf(inv.created_at, granularity, timezone)
    revenueByBucket.set(key, (revenueByBucket.get(key) ?? 0) + inv.total_amount_minor)
  }
  for (const line of lineRows) {
    const createdAt = invoiceCreatedAtById.get(line.invoice_id)
    if (!createdAt) continue
    const key = bucketKeyOf(createdAt, granularity, timezone)
    cogsByBucket.set(key, (cogsByBucket.get(key) ?? 0) + (line.historical_cogs_minor ?? 0))
  }
  for (const r of returnRows) {
    const key = bucketKeyOf(r.created_at, granularity, timezone)
    revenueByBucket.set(key, (revenueByBucket.get(key) ?? 0) - r.amount_minor)
    cogsByBucket.set(key, (cogsByBucket.get(key) ?? 0) - (r.returned_cogs_minor ?? 0))
  }

  const periods = [
    ...new Set([...revenueByBucket.keys(), ...cogsByBucket.keys(), ...correctionByBucket.keys()])
  ].sort()

  const buckets: ProfitReportBucket[] = periods.map((period) => {
    const revenue = revenueByBucket.get(period) ?? 0
    const bucketCogs = cogsByBucket.get(period) ?? 0
    const correction = correctionByBucket.get(period) ?? 0
    return {
      period,
      revenue: fromMinor(revenue),
      cogs: fromMinor(bucketCogs),
      profit: fromMinor(revenue - bucketCogs - correction)
    }
  })

  return {
    grossRevenue,
    totalDiscounts,
    netSales,
    cogs,
    netProfit,
    granularity,
    buckets,
    hasEstimatedCostBasis:
      lineRows.some((line) => line.cost_basis_estimated === 1) ||
      returnRows.some((row) => row.cost_basis_estimated === 1)
  }
}

export interface SalesReportBucket {
  period: string // 'YYYY-MM' لو granularity==='month'، وإلا 'YYYY-MM-DD'
  invoiceCount: number
  totalSales: number // Σ invoices.total_amount لفواتير هالفترة الفرعية
}

export interface SalesReportResult {
  invoiceCount: number
  totalSales: number // Σ invoices.total_amount
  totalDiscounts: number // Σ invoices.discount_amount
  averageInvoiceValue: number // totalSales / invoiceCount، صفر لو ما في فواتير
  cashTotal: number // Σ total_amount لفواتير payment_method='cash'
  visaTotal: number // Σ total_amount لفواتير payment_method='visa'
  totalReturns: number // Σ returns.amount بنفس الفترة
  netSales: number // totalSales - totalReturns
  granularity: 'day' | 'month'
  buckets: SalesReportBucket[]
}

// دالة واحدة مغلَّفة وقابلة للاختبار (بمعزل عن ipcMain) تحسب تقرير المبيعات كاملاً.
//
// ⚠️ يقرأ مباشرة من invoices/returns لا من transactions، بعكس ما سيفعله الجرد اليومي مستقبلاً.
// السبب: transactions جدول دفتر مبسّط (type/amount/payment_method/reference_id فقط) مصمَّم
// لحساب "المتوقع نقدًا/فيزا" بجمع/طرح بسيط، وما يكفي لهذا التقرير الذي يحتاج تفاصيل غير
// موجودة فيه إطلاقًا (عدد الفواتير، متوسط قيمة الفاتورة، الخصومات). لو حسبنا كل هذا من
// transactions لاحتجنا أصلاً نرجع لـ invoices عبر reference_id لكل صف - نفس القراءة بالضبط
// لكن بخطوة إضافية غير مفيدة. الجرد اليومي (لاحقًا) هو من سيقرأ transactions حصرًا لأن كل
// ما يحتاجه هو "المتوقع نقدًا/فيزا" البسيط - راجع "The transactions Table" أعلى هذا الملف.
export function computeSalesReport(db: Database.Database, from: string, to: string): SalesReportResult {
  const { startUtc, endUtcExclusive } = businessDateRangeUtcBounds(
    from,
    to,
    getShopTimezone(db)
  )
  const timezone = getShopTimezone(db)
  const invoiceRows = db
    .prepare(
      `SELECT id, created_at, discount_amount_minor, total_amount_minor, payment_method
       FROM invoices
       WHERE created_at >= ? AND created_at < ?`
    )
    .all(startUtc, endUtcExclusive) as {
    id: number
    created_at: string
    discount_amount_minor: number
    total_amount_minor: number
    payment_method: 'cash' | 'visa'
  }[]

  // نفس منطق computeProfitReport بالضبط: المرتجعات تُفلتَر بتاريخ صف returns نفسه لا
  // بتاريخ الفاتورة الأصلية - مرتجع بهالفترة على فاتورة من فترة سابقة لازم يقلّل صافي
  // مبيعات هالفترة، لأن الاسترجاع صار فعليًا الآن.
  const returnRows = db
    .prepare(`SELECT amount_minor FROM returns WHERE created_at >= ? AND created_at < ?`)
    .all(startUtc, endUtcExclusive) as { amount_minor: number }[]

  const invoiceCount = invoiceRows.length
  const totalSales = fromMinor(invoiceRows.reduce((sum, inv) => sum + inv.total_amount_minor, 0))
  const totalDiscounts = fromMinor(invoiceRows.reduce((sum, inv) => sum + inv.discount_amount_minor, 0))
  const averageInvoiceValue = invoiceCount > 0 ? roundMoney(totalSales / invoiceCount) : 0
  const cashTotal = roundMoney(
    invoiceRows.filter((inv) => inv.payment_method === 'cash').reduce((sum, inv) => sum + fromMinor(inv.total_amount_minor), 0)
  )
  const visaTotal = roundMoney(
    invoiceRows.filter((inv) => inv.payment_method === 'visa').reduce((sum, inv) => sum + fromMinor(inv.total_amount_minor), 0)
  )
  const totalReturns = fromMinor(returnRows.reduce((sum, r) => sum + r.amount_minor, 0))
  const netSales = roundMoney(totalSales - totalReturns)

  const granularity = resolveGranularity(from, to)
  const salesByBucket = new Map<string, number>()
  const countByBucket = new Map<string, number>()
  for (const inv of invoiceRows) {
    const key = bucketKeyOf(inv.created_at, granularity, timezone)
    salesByBucket.set(key, (salesByBucket.get(key) ?? 0) + fromMinor(inv.total_amount_minor))
    countByBucket.set(key, (countByBucket.get(key) ?? 0) + 1)
  }

  const buckets: SalesReportBucket[] = [...salesByBucket.keys()].sort().map((period) => ({
    period,
    invoiceCount: countByBucket.get(period) ?? 0,
    totalSales: roundMoney(salesByBucket.get(period) ?? 0)
  }))

  return {
    invoiceCount,
    totalSales,
    totalDiscounts,
    averageInvoiceValue,
    cashTotal,
    visaTotal,
    totalReturns,
    netSales,
    granularity,
    buckets
  }
}

// توزيع بحسب MaintenanceStatus المستوردة من maintenance.ipc.ts - لا تُعرَّف القيم الأربع
// من جديد هون
export type MaintenanceReportStatusBreakdown = Record<MaintenanceStatus, number>

export interface MaintenanceReportResult {
  receivedCount: number // عدد الطلبات المستلمة بالفترة (بحسب received_at)
  statusBreakdown: MaintenanceReportStatusBreakdown // توزيع نفس الطلبات المستلمة حسب حالتها الحالية الآن، بغض النظر متى دخلتها
  deliveredCount: number // عدد الطلبات المُسلَّمة فعليًا بالفترة (بحسب delivered_at - قد تشمل طلبات استُلمت بفترة سابقة)
  totalRevenue: number // Σ total_amount للطلبات المُسلَّمة بالفترة (بحسب delivered_at)
  cashTotal: number
  visaTotal: number
  averageRepairCost: number // totalRevenue / deliveredCount، صفر لو ما في تسليم بالفترة
  failedCount: number // = statusBreakdown.failed (نفس تفصيل received_at)، مُصدَّر كمؤشر مستقل لسهولة القراءة
  failureRate: number // (failedCount / receivedCount) × 100، صفر لو ما في استلام بالفترة
}

// دالة واحدة مغلَّفة وقابلة للاختبار (بمعزل عن ipcMain) تحسب تقرير الصيانة كاملاً.
//
// ⚠️⚠️ أدق نقطة بهذا التقرير - فلترتان مختلفتان تمامًا بفترتين مختلفتين تمامًا، لا تخلط بينهما:
//
// 1) العدّ الكلي وتوزيع الحالة (receivedCount, statusBreakdown) يُفلتَران بـ received_at:
//    "كم طلب استُلم بهالفترة، وشو حالته الحالية الآن؟" بغض النظر متى انتقل لهالحالة أو
//    هل تسلَّم أصلاً - طلب استُلم بهالفترة ولسا in_progress يُحسب هون بحالته الحالية.
//
// 2) الإيراد (deliveredCount, totalRevenue, cashTotal, visaTotal, averageRepairCost) يُفلتَر
//    بـ delivered_at لا received_at: طلب استُلم الشهر الماضي وتسلَّم هالشهر → إيراده يظهر
//    بتقرير **هالشهر** لا الماضي، لأن الدفعة الفعلية (وصف transactions تبعها) صارت هلق،
//    مش وقت الاستلام. لو فلترنا الإيراد بـ received_at بدل delivered_at كنا: (أ) نُظهر
//    "إيراد" لطلبات لسا ما تسلَّمت أصلاً (total_amount لسا 0)، و(ب) نُخفي إيراد طلبات
//    تسلَّمت فعليًا بهالفترة بس استُلمت بفترة سابقة - رقم مالي خاطئ بكلا الاتجاهين.
//
// هذا يعني الطلبات المحسوبة بـ (1) والطلبات المحسوبة بـ (2) **مو نفس المجموعة بالضرورة**:
// طلب مستلم هالفترة ومُسلَّم هالفترة كمان يظهر بكليهما؛ طلب مستلم فترة سابقة ومُسلَّم هالفترة
// يظهر بـ(2) فقط؛ وطلب مستلم هالفترة ولسا ما تسلَّم يظهر بـ(1) فقط (كجزء من in_progress/repaired/failed).
// راجع "Maintenance Report" بـ project summery.md لتفاصيل هذا الفرق ولماذا هو مقصود.
export function computeMaintenanceReport(
  db: Database.Database,
  from: string,
  to: string
): MaintenanceReportResult {
  const { startUtc, endUtcExclusive } = businessDateRangeUtcBounds(
    from,
    to,
    getShopTimezone(db)
  )
  const receivedRows = db
    .prepare(
      `SELECT status
       FROM maintenance_requests
       WHERE received_at >= ? AND received_at < ?`
    )
    .all(startUtc, endUtcExclusive) as { status: MaintenanceStatus }[]

  const statusBreakdown: MaintenanceReportStatusBreakdown = {
    in_progress: 0,
    repaired: 0,
    failed: 0,
    delivered: 0
  }
  for (const row of receivedRows) {
    statusBreakdown[row.status] += 1
  }
  const receivedCount = receivedRows.length
  const failedCount = statusBreakdown.failed
  const failureRate = receivedCount > 0 ? roundMoney((failedCount / receivedCount) * 100) : 0

  const deliveredRows = db
    .prepare(
      `SELECT total_amount, payment_method
       FROM maintenance_requests
       WHERE status = 'delivered' AND delivered_at >= ? AND delivered_at < ?`
    )
    .all(startUtc, endUtcExclusive) as { total_amount: number; payment_method: 'cash' | 'visa' }[]

  const deliveredCount = deliveredRows.length
  const totalRevenue = roundMoney(deliveredRows.reduce((sum, r) => sum + r.total_amount, 0))
  const cashTotal = roundMoney(
    deliveredRows.filter((r) => r.payment_method === 'cash').reduce((sum, r) => sum + r.total_amount, 0)
  )
  const visaTotal = roundMoney(
    deliveredRows.filter((r) => r.payment_method === 'visa').reduce((sum, r) => sum + r.total_amount, 0)
  )
  const averageRepairCost = deliveredCount > 0 ? roundMoney(totalRevenue / deliveredCount) : 0

  return {
    receivedCount,
    statusBreakdown,
    deliveredCount,
    totalRevenue,
    cashTotal,
    visaTotal,
    averageRepairCost,
    failedCount,
    failureRate
  }
}

export interface TopBottomProductRow {
  item_id: number
  name: string
  category_name: string
  quantitySold: number // صافي الكمية المباعة بالفترة (المباع ناقص المرتجع)
  revenue: number // صافي الإيراد بالفترة (Σ line_total ناقص إيراد المرتجعات) - قبل خصم الفاتورة، انظر التعليق أدناه
  profit: number // revenue - (purchase_price الحالي × quantitySold)
}

export interface TopBottomProductsResult {
  limit: number // العدد الفعلي المطبَّق على كل قائمة (بعد الحد الأدنى 1)
  totalProducts: number // عدد الأصناف اللي إلها حركة بالفترة كلها (قبل قصّها بـ limit)
  top: TopBottomProductRow[] // الأكثر مبيعًا: مرتبة تنازليًا بـ quantitySold
  bottom: TopBottomProductRow[] // الأقل مبيعًا: نفس الترتيب معكوسًا (تصاعديًا)، الأسوأ أولاً
}

const DEFAULT_TOP_BOTTOM_LIMIT = 10

// دالة واحدة مغلَّفة وقابلة للاختبار (بمعزل عن ipcMain) تحسب تقرير أفضل/أسوأ المنتجات كاملاً.
//
// شكل الخرج: **حقل واحد مرتَّب مقصوص من الطرفين** (`top`/`bottom` من نفس المصفوفة المرتبة)
// لا `topByQuantity`/`topByRevenue`. السبب: الواجهة المطلوبة جدولان "الأكثر مبيعًا" و"الأقل
// مبيعًا"، فقائمتان "الأعلى" بمعيارين مختلفين ما بتخدم "الأقل" إطلاقًا. معيار الترتيب الوحيد
// هو `quantitySold` (وعند التساوي: `revenue` تنازليًا ثم الاسم) - "الأكثر مبيعًا" بالكمية
// لا بالإيراد، والواجهة تذكر ذلك بعنوان العمود صراحةً. `revenue`/`profit` معروضان بكل صف
// كمعلومة مرافقة لا كمعيار ترتيب.
//
// - **الأصناف اللي ما إلها أي حركة بالفترة لا تظهر إطلاقًا** (لا بالأعلى ولا بالأدنى): هذا
//   التقرير عن الأصناف المتحرّكة بالفترة، و"الأقل مبيعًا" هون تعني الأقل **بين اللي انباعت**
//   لا الأصناف الراكدة كليًا (ذيك سؤال تاني بيلزمه LEFT JOIN من items وما هو المطلوب هون).
// - لو عدد الأصناف المتحرّكة أقل من ضعف `limit`، القائمتان بتتقاطعان وبيظهر نفس الصنف
//   بالجدولين - مقصود، لأن كل قائمة بتجاوب سؤالاً مستقلاً على نفس المجموعة الصغيرة.
//
// ⚠️ قيد تصميم معروف ومقصود - purchase_price الحالي لا التاريخي: نفس قيد `computeProfitReport`
// بالحرف (`items.purchase_price` هو السعر الحالي فقط، و`invoice_items` ما بيخزّن سعر الشراء
// وقت البيع)، فالربح هون تقريب بالسعر الحالي لا الرقم الفعلي وقت كل عملية بيع. الحل المستقبلي
// نفسه: عمود `invoice_items.purchase_price_at_sale` - غير منفَّذ. راجع "Profit Report" و
// "Top/Bottom Products Report" بـ project summery.md.
//
// ⚠️ `revenue` هون مبني على `Σ line_total` (قبل خصم الفاتورة) لا على `invoices.total_amount`:
// خصم الفاتورة على الفاتورة ككل وتوزيعه على صنف واحد بيلزمه توزيع تناسبي اختياري، وهاد
// التقرير بيتعمّد تجنّبه للبساطة (نفس روح تجاهل توزيع `returns.amount` بـ computeProfitReport).
// النتيجة المتوقعة: `Σ profit` لكل الأصناف = `netProfit` + `totalDiscounts` تبع تقرير الأرباح
// لنفس الفترة، لا `netProfit` وحده - تحقَّق فعليًا بالاختبار.
export function computeTopBottomProductsReport(
  db: Database.Database,
  from: string,
  to: string,
  limit?: number
): TopBottomProductsResult {
  const requestedLimit = limit ?? DEFAULT_TOP_BOTTOM_LIMIT
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    throw new BusinessError('عدد المنتجات المطلوب لازم يكون بين 1 و100')
  }
  const effectiveLimit = requestedLimit
  const { startUtc, endUtcExclusive } = businessDateRangeUtcBounds(
    from,
    to,
    getShopTimezone(db)
  )

  const lineRows = db
    .prepare(
      `SELECT ii.item_id, ii.quantity, ii.net_line_revenue_minor,
              ii.historical_cogs_minor, i.name, c.name AS category_name
       FROM invoice_items ii
       JOIN invoices inv ON inv.id = ii.invoice_id
       JOIN items i ON i.id = ii.item_id
       JOIN categories c ON c.id = i.category_id
       WHERE inv.created_at >= ? AND inv.created_at < ?`
    )
    .all(startUtc, endUtcExclusive) as {
    item_id: number
    quantity: number
    net_line_revenue_minor: number
    historical_cogs_minor: number | null
    name: string
    category_name: string
  }[]

  // نفس قرار تصحيح المرتجعات بـ computeProfitReport بالحرف: المرتجعات مفلترة بتاريخ صف
  // returns نفسه لا بتاريخ الفاتورة الأصلية - مرتجع بهالفترة على فاتورة من فترة سابقة لازم
  // يقلّل كمية/إيراد/ربح هالفترة، لأن الاسترجاع صار فعليًا الآن. و`unit_price` يُقرأ من سطر
  // invoice_items الأصلي (JOIN بـ invoice_id+item_id) لا من `returns.amount`، لأن الأخير
  // موزَّع تناسبيًا مع خصم الفاتورة - نفس التبسيط المتعمَّد بتقرير الأرباح، فالرقمان متسقان.
  //
  // نتيجة مباشرة لهذا القرار: صنف مرتجَع بهالفترة على فاتورة قديمة (بلا أي بيع بهالفترة)
  // بيظهر بالتقرير بكمية/إيراد **سالبين** - مقصود، لأن حركته الصافية بهالفترة فعلاً سالبة،
  // وإخفاؤه كان بيخلّي مجاميع هذا التقرير غير متسقة مع تقرير الأرباح لنفس الفترة.
  const returnRows = db
    .prepare(
      `SELECT r.item_id, r.quantity, r.amount_minor, r.returned_cogs_minor,
              i.name, c.name AS category_name
       FROM returns r
       JOIN items i ON i.id = r.item_id
       JOIN categories c ON c.id = i.category_id
       WHERE r.created_at >= ? AND r.created_at < ?`
    )
    .all(startUtc, endUtcExclusive) as {
    item_id: number
    quantity: number
    amount_minor: number
    returned_cogs_minor: number | null
    name: string
    category_name: string
  }[]

  // تجميع بالذاكرة (لا GROUP BY) لأن المصدرين استعلامان منفصلان بفلترتين مختلفتين
  // (تاريخ الفاتورة مقابل تاريخ المرتجع) ولازم يندمجا على نفس item_id
  type AccumulatedProduct = Omit<TopBottomProductRow, 'revenue' | 'profit'> & {
    revenueMinor: number
    profitMinor: number
  }
  const byItem = new Map<number, AccumulatedProduct>()
  function rowFor(source: { item_id: number; name: string; category_name: string }): AccumulatedProduct {
    let row = byItem.get(source.item_id)
    if (!row) {
      row = {
        item_id: source.item_id,
        name: source.name,
        category_name: source.category_name,
        quantitySold: 0,
        revenueMinor: 0,
        profitMinor: 0
      }
      byItem.set(source.item_id, row)
    }
    return row
  }

  for (const line of lineRows) {
    const row = rowFor(line)
    row.quantitySold += line.quantity
    row.revenueMinor += line.net_line_revenue_minor
    row.profitMinor += line.net_line_revenue_minor - (line.historical_cogs_minor ?? 0)
  }
  for (const r of returnRows) {
    const row = rowFor(r)
    row.quantitySold -= r.quantity
    row.revenueMinor -= r.amount_minor
    row.profitMinor -= r.amount_minor - (r.returned_cogs_minor ?? 0)
  }

  const sorted: TopBottomProductRow[] = [...byItem.values()]
    .map(({ revenueMinor, profitMinor, ...row }) => ({
      ...row,
      revenue: fromMinor(revenueMinor),
      profit: fromMinor(profitMinor)
    }))
    .sort(
      (a, b) =>
        b.quantitySold - a.quantitySold ||
        b.revenue - a.revenue ||
        a.name.localeCompare(b.name, 'ar')
    )

  return {
    limit: effectiveLimit,
    totalProducts: sorted.length,
    top: sorted.slice(0, effectiveLimit),
    // نفس المصفوفة من الذيل ثم معكوسة، فيصير الأسوأ أولاً (slice بترجع نسخة، فما بتتأثر sorted)
    bottom: sorted.slice(-effectiveLimit).reverse()
  }
}

// قنوات التصدير المشتركة بين شاشات التقارير الخمسة - كل تقرير يبني محتواه (HTML أو صفوف Excel)
// ثم يمرّره لهاي القنوات بدل ما يفتح dialog حفظ أو يكتب ملف بنفسه. وقنوات قراءة بيانات
// التقارير الخمسة كلها بنفس الملف: حالة المخزون، الأرباح، المبيعات، الصيانة، وأفضل/أسوأ المنتجات.
export function registerReportsIpc(db: Database.Database): void {
  registerProtectedIpc('reports:getInventoryStatus', (_event, filters?: InventoryStatusFilters) =>
    handleIpc<InventoryStatusResult>(() => {
      const conditions: string[] = []
      const params: unknown[] = []

      // فلتر الفترة مطبَّق على last_received_at لا على تاريخ حقيقي لكمية تاريخية -
      // ما في جدول يسجل الكمية يوم بيوم، فهاد التقرير "لقطة حالية" (snapshot) وليس سجلاً
      // تاريخياً. القرار: الفترة تفلتر "الأصناف المستلمة بهالفترة"، والكمية المعروضة
      // لكل صنف دايمًا هي الكمية الحالية الحقيقية - انظر "Inventory Status Report" بالسمري.
      if (filters?.from && filters?.to) {
        conditions.push('i.last_received_at BETWEEN ? AND ?')
        params.push(filters.from, filters.to)
      }

      if (filters?.categoryId != null) {
        conditions.push('i.category_id = ?')
        params.push(filters.categoryId)
      }

      if (filters?.status) {
        conditions.push(itemStatusCondition(filters.status))
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      const items = db
        .prepare(
          `SELECT i.*, c.name AS category_name
           FROM items i
           JOIN categories c ON c.id = i.category_id
           ${where}
           ORDER BY i.name`
        )
        .all(...params) as InventoryStatusItem[]

      const summary = items.reduce<InventoryStatusSummary>(
        (acc, item) => {
          acc.totalItems += 1
          acc.totalValue = roundMoney(acc.totalValue + item.quantity * item.purchase_price)
          const status = itemStatusOf(item)
          if (status === 'available') acc.availableCount += 1
          else if (status === 'low') acc.lowCount += 1
          else acc.outCount += 1
          return acc
        },
        { totalItems: 0, availableCount: 0, lowCount: 0, outCount: 0, totalValue: 0 }
      )

      return { items, summary }
    })
  )

  registerProtectedIpc('reports:getProfitReport', (_event, from: string, to: string) =>
    handleIpc<ProfitReportResult>(() => computeProfitReport(db, from, to))
  )

  registerProtectedIpc('reports:getSalesReport', (_event, from: string, to: string) =>
    handleIpc<SalesReportResult>(() => computeSalesReport(db, from, to))
  )

  registerProtectedIpc('reports:getMaintenanceReport', (_event, from: string, to: string) =>
    handleIpc<MaintenanceReportResult>(() => computeMaintenanceReport(db, from, to))
  )

  registerProtectedIpc(
    'reports:getTopBottomProducts',
    (_event, from: string, to: string, limit?: number) =>
      handleIpc<TopBottomProductsResult>(() => computeTopBottomProductsReport(db, from, to, limit))
  )

  registerProtectedIpc('reports:exportPdf', (_event, filename: string, htmlContent: string) =>
    handleIpc(async () => {
      if (typeof filename !== 'string' || filename.length < 1 || filename.length > 180) {
        throw new BusinessError('اسم ملف التقرير غير صالح')
      }
      if (typeof htmlContent !== 'string' || htmlContent.length > 5_000_000) {
        throw new BusinessError('محتوى التقرير أكبر من الحد المسموح')
      }
      const { canceled, filePath } = await dialog.showSaveDialog({
        defaultPath: filename,
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (canceled || !filePath) return

      // نافذة معزولة تمامًا لتصيير HTML التقرير: بلا preload وبلا أي وصول لـ Node -
      // محتوى الـ HTML مبني من بيانات محلية (مع escapeHtml على أي نص حر)، لكن هذا
      // تحصين إضافي (defense in depth) بحيث حتى لو تسرّب أي script مستقبلاً ما بيقدر
      // يوصل لأي API حساس
      const exportWindow = new BrowserWindow({
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false
        }
      })
      exportWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      exportWindow.webContents.on('will-navigate', (event) => event.preventDefault())
      exportWindow.webContents.session.setPermissionRequestHandler(
        (_webContents, _permission, callback) => callback(false)
      )
      try {
        await exportWindow.loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`
        )
        const pdfBuffer = await exportWindow.webContents.printToPDF({})
        fs.writeFileSync(filePath, pdfBuffer)
      } finally {
        exportWindow.destroy()
      }
    })
  )

  // الـ renderer هو من يبني ملف الإكسل عبر exceljs (متوفرة بالمتصفح) لأن renderer process
  // ما إله صلاحية كتابة ملفات مباشرة - هاي القناة بس تفتح dialog الحفظ وتكتب البايتات الجاهزة
  registerProtectedIpc('reports:exportExcel', (_event, filename: string, buffer: ArrayBuffer) =>
    handleIpc(async () => {
      if (typeof filename !== 'string' || filename.length < 1 || filename.length > 180) {
        throw new BusinessError('اسم ملف التقرير غير صالح')
      }
      if (!(buffer instanceof ArrayBuffer) || buffer.byteLength > 25_000_000) {
        throw new BusinessError('ملف التقرير أكبر من الحد المسموح')
      }
      const { canceled, filePath } = await dialog.showSaveDialog({
        defaultPath: filename,
        filters: [{ name: 'Excel', extensions: ['xlsx'] }]
      })
      if (canceled || !filePath) return

      fs.writeFileSync(filePath, Buffer.from(buffer))
    })
  )
}
