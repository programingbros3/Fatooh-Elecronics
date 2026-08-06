import type { IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError, registerProtectedIpc } from './helpers'
import { requireAuthenticatedSession } from '../auth/session'
import { getItemById, adjustItemQuantity } from './inventory.ipc'
import { recordTransaction, type TransactionPaymentMethod } from './transactions.ipc'
import type { WarrantyRecord } from './maintenance.ipc'
import { computeWarrantyEndDate, WARRANTY_UNITS, type CreateWarrantyData } from '../utils/warranty'
import {
  allocateDiscountMinor,
  fromMinor,
  proportionalPartialMinor,
  toMinor
} from '../domain/money'
import {
  businessDateForInstant,
  businessDayUtcBounds,
  getShopTimezone,
  nowUtcIso
} from '../domain/time'
import { recordAuditEvent } from '../domain/audit'
import {
  MAX_BATCH_ITEMS,
  assertArraySize,
  assertBoolean,
  assertCalendarDate,
  assertDateRange,
  assertEnumValue,
  assertFiniteMoney,
  assertPagination,
  assertPositiveInteger,
  assertRecord,
  assertStringLength,
  assertValidId,
  normalizeOptionalText
} from '../domain/validation'

// نفس طريقة الدفع المستخدمة بجدول transactions - بنعيد تصديرها باسم مفهوم بسياق المبيعات
// بدل ما نعرّف نسخة تانية من ('cash' | 'visa') ممكن تفترق عنها بالمستقبل
export type PaymentMethod = TransactionPaymentMethod
export type PriceType = 'wholesale' | 'retail'

export interface Invoice {
  id: number
  invoice_number: string
  default_price_type: PriceType
  payment_method: PaymentMethod
  discount_amount: number
  total_amount: number
  discount_amount_minor: number
  total_amount_minor: number
  created_by: number | null
  created_at: string
}

export interface InvoiceItem {
  id: number
  invoice_id: number
  item_id: number
  quantity: number
  price_type: PriceType
  unit_price: number
  discount_amount: number
  line_total: number
  unit_price_minor: number
  purchase_price_at_sale_minor: number | null
  gross_line_total_minor: number
  allocated_invoice_discount_minor: number
  net_line_revenue_minor: number
  historical_cogs_minor: number | null
  cost_basis_estimated: number
}

// بند فاتورة كما يُعرض بشاشة التفاصيل: اسم الصنف + الكمية المرتجعة منه سابقًا + ضمانه إن وُجد
// (ضمان بند البيع مربوط بـ invoice_item_id، مستقل تمامًا عن ضمان الصيانة اللي مربوط
// بـ maintenance_request_id - انظر "الفصل بين المسارين" بقسم Maintenance Module بالسمري)
export interface InvoiceItemDetails extends InvoiceItem {
  item_name: string
  returned_quantity: number
  warranty: WarrantyRecord | null
}

export interface ReturnRecord {
  id: number
  original_invoice_id: number | null
  item_id: number
  quantity: number
  price_type: PriceType
  amount: number
  invoice_item_id: number | null
  return_batch_id: string | null
  amount_minor: number
  returned_cogs_minor: number | null
  reason: string | null
  restock: number
  created_by: number | null
  created_at: string
}

export interface ReturnRecordDetails extends ReturnRecord {
  item_name: string
}

export interface InvoiceDetails {
  invoice: Invoice
  items: InvoiceItemDetails[]
  returns: ReturnRecordDetails[]
}

export interface InvoiceFilters {
  from?: string // YYYY-MM-DD
  to?: string // YYYY-MM-DD
  search?: string // رقم الفاتورة
  // اختياريان - بدونهما الاستعلام بيرجع كل النتائج زي ما كان (كل الاستدعاءات الحالية
  // زي Dashboard وشاشة الفواتير الموحّدة ما بتبعتهم فبيضلوا يشتغلوا بلا تغيير)
  limit?: number
  offset?: number
}

export interface CreateInvoiceItemData {
  item_id: number
  quantity: number
  price_type: PriceType
  // ضمان اختياري على هذا السطر تحديدًا - يُدرج بـ warranties(source_type='sale', invoice_item_id)
  warranty?: CreateWarrantyData
}

export interface CreateInvoiceData {
  items: CreateInvoiceItemData[]
  payment_method: PaymentMethod
  default_price_type: PriceType
  discount_amount?: number // خصم مبلغ ثابت على كامل الفاتورة
}

export interface CreateReturnItemData {
  item_id: number
  quantity: number
  reason?: string | null
  restock?: boolean
}

export interface CreateReturnOptions {
  reason?: string | null
}

// تقريب لخانتين عشريتين - الأسعار REAL بقاعدة البيانات وجمع الكسور بيراكم فروقات صغيرة
// مُصدَّرة لأن reports.ipc.ts (تقرير الأرباح) بتستوردها بدل ما تكرر نفس الدالة
export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

// رقم فاتورة تسلسلي ضمن اليوم: INV-YYYYMMDD-0001
// بنعتمد date('now') (UTC) لنفس سبب created_at بالمخطط - كل تواريخ المشروع بنفس المرجع
// قيد invoices.invoice_number UNIQUE هو الحارس النهائي (رسالته العربية موجودة بـ helpers.ts)
function nextInvoiceNumber(db: Database.Database): string {
  const today = businessDateForInstant(new Date(), getShopTimezone(db))
  const prefix = `INV-${today.replace(/-/g, '')}`

  const last = db
    .prepare(
      `SELECT invoice_number FROM invoices WHERE invoice_number LIKE ?
       ORDER BY CAST(substr(invoice_number, ?) AS INTEGER) DESC LIMIT 1`
    )
    .get(`${prefix}-%`, prefix.length + 2) as { invoice_number: string } | undefined

  const sequence = last ? Number(last.invoice_number.slice(prefix.length + 1)) + 1 : 1
  return `${prefix}-${String(sequence).padStart(4, '0')}`
}

function getInvoiceRow(db: Database.Database, id: number): Invoice {
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as Invoice | undefined
  if (!invoice) throw new BusinessError('الفاتورة غير موجودة')
  return invoice
}

// صف خام من الاستعلام أدناه: أعمدة invoice_items + item_name + returned_quantity
// بادئة warranty_ لأعمدة الضمان (LEFT JOIN فبتضل NULL لو ما في ضمان على هالسطر)
interface RawInvoiceLineRow extends Omit<InvoiceItemDetails, 'warranty'> {
  warranty_id: number | null
  warranty_source_type: WarrantyRecord['source_type'] | null
  warranty_invoice_item_id: number | null
  warranty_maintenance_operation_id: number | null
  warranty_maintenance_request_id: number | null
  warranty_duration_value: number | null
  warranty_duration_unit: WarrantyRecord['duration_unit'] | null
  warranty_start_date: string | null
  warranty_end_date: string | null
}

// بنود الفاتورة مع اسم الصنف ومجموع الكميات المرتجعة منه وضمان كل سطر إن وُجد.
// ملاحظة: الربط بالمرتجعات بيتم بـ item_id، ولهيك createInvoice بيمنع تكرار نفس الصنف
// بأكثر من سطر بالفاتورة الواحدة - وإلا ما بنعرف المرتجع لأي سطر يتبع.
function getInvoiceLines(db: Database.Database, invoiceId: number): InvoiceItemDetails[] {
  const rows = db
    .prepare(
      `SELECT
         ii.*,
         i.name AS item_name,
         COALESCE(
           (SELECT SUM(r.quantity) FROM returns r
             WHERE r.original_invoice_id = ii.invoice_id AND r.item_id = ii.item_id),
           0
         ) AS returned_quantity,
         w.id AS warranty_id,
         w.source_type AS warranty_source_type,
         w.invoice_item_id AS warranty_invoice_item_id,
         w.maintenance_operation_id AS warranty_maintenance_operation_id,
         w.maintenance_request_id AS warranty_maintenance_request_id,
         w.duration_value AS warranty_duration_value,
         w.duration_unit AS warranty_duration_unit,
         w.start_date AS warranty_start_date,
         w.end_date AS warranty_end_date
       FROM invoice_items ii
       JOIN items i ON i.id = ii.item_id
       LEFT JOIN warranties w ON w.source_type = 'sale' AND w.invoice_item_id = ii.id
       WHERE ii.invoice_id = ?
       ORDER BY ii.id`
    )
    .all(invoiceId) as RawInvoiceLineRow[]

  return rows.map((row) => {
    const {
      warranty_id,
      warranty_source_type,
      warranty_invoice_item_id,
      warranty_maintenance_operation_id,
      warranty_maintenance_request_id,
      warranty_duration_value,
      warranty_duration_unit,
      warranty_start_date,
      warranty_end_date,
      ...line
    } = row

    return {
      ...line,
      warranty:
        warranty_id === null
          ? null
          : {
              id: warranty_id,
              source_type: warranty_source_type as WarrantyRecord['source_type'],
              invoice_item_id: warranty_invoice_item_id,
              maintenance_operation_id: warranty_maintenance_operation_id,
              maintenance_request_id: warranty_maintenance_request_id,
              duration_value: warranty_duration_value as number,
              duration_unit: warranty_duration_unit as WarrantyRecord['duration_unit'],
              start_date: warranty_start_date as string,
              end_date: warranty_end_date as string
            }
    }
  })
}

function getInvoiceDetails(db: Database.Database, invoiceId: number): InvoiceDetails {
  const invoice = getInvoiceRow(db, invoiceId)
  const returns = db
    .prepare(
      `SELECT r.*, i.name AS item_name
       FROM returns r
       JOIN items i ON i.id = r.item_id
       WHERE r.original_invoice_id = ?
       ORDER BY r.created_at, r.id`
    )
    .all(invoiceId) as ReturnRecordDetails[]

  return { invoice, items: getInvoiceLines(db, invoiceId), returns }
}

export function createInvoice(
  db: Database.Database,
  data: CreateInvoiceData,
  actorUserId: number
): InvoiceDetails {
  assertValidId(actorUserId, 'معرّف المستخد')
  assertRecord(data, 'بيانات الفاتورة')
  assertArraySize(data.items, 'بنود الفاتورة', MAX_BATCH_ITEMS)
  assertEnumValue(data.payment_method, ['cash', 'visa'] as const, 'طريقة الدفع')
  assertEnumValue(data.default_price_type, ['wholesale', 'retail'] as const, 'نوع السعر الافتراضي')
  const validatedDiscount = assertFiniteMoney(data.discount_amount ?? 0, 'قيمة الخصم')

  const run = db.transaction((): number => {
    const seenItemIds = new Set<number>()
    const lines = data.items.map((line) => {
      assertRecord(line, 'بيانات بند الفاتورة')
      assertValidId(line.item_id, 'معرّف الصنف')
      assertPositiveInteger(line.quantity, 'كمية البيع')
      assertEnumValue(line.price_type, ['wholesale', 'retail'] as const, 'نوع سعر البند')
      if (seenItemIds.has(line.item_id)) {
        throw new BusinessError('نفس الصنف مكرر بأكثر من سطر - اجمع الكمية بسطر واحد')
      }
      seenItemIds.add(line.item_id)

      // السعر بيتحدد من صف الصنف الحالي حسب نوع السعر، مش من قيمة جاية من الواجهة
      const item = getItemById(db, line.item_id)
      if (!item) throw new BusinessError('أحد الأصناف المختارة غير موجود')

      const unitPrice =
        line.price_type === 'wholesale' ? item.wholesale_price : item.retail_price
      const validatedUnitPrice = assertFiniteMoney(unitPrice, 'سعر البيع')
      const validatedPurchasePrice = assertFiniteMoney(item.purchase_price, 'سعر الشراء')

      // نفس منطق التحقق الموجود بـ markDelivered بوحدة الصيانة بالضبط (main/ipc/maintenance.ipc.ts)
      if (line.warranty) {
        assertRecord(line.warranty, 'بيانات الضمان')
        const { durationValue, durationUnit } = line.warranty
        assertPositiveInteger(durationValue, 'مدة الضمان')
        assertEnumValue(durationUnit, WARRANTY_UNITS, 'وحدة مدة الضمان')
      }

      return {
        ...line,
        unit_price: validatedUnitPrice,
        unit_price_minor: toMinor(validatedUnitPrice, 'سعر البيع'),
        purchase_price_at_sale_minor: toMinor(validatedPurchasePrice, 'سعر الشراء'),
        gross_line_total_minor: toMinor(validatedUnitPrice, 'سعر البيع') * line.quantity,
        line_total: fromMinor(toMinor(validatedUnitPrice, 'سعر البيع') * line.quantity)
      }
    })

    const subtotalMinor = lines.reduce((sum, line) => sum + line.gross_line_total_minor, 0)
    const discountMinor = toMinor(validatedDiscount, 'قيمة الخصم')
    const discount = fromMinor(discountMinor)

    if (discountMinor < 0) throw new BusinessError('قيمة الخصم لازم تكون صفر أو أكثر')
    if (discountMinor > subtotalMinor) throw new BusinessError('الخصم أكبر من إجمالي الفاتورة')

    const allocations = allocateDiscountMinor(
      lines.map((line) => line.gross_line_total_minor),
      discountMinor
    )
    const totalMinor = subtotalMinor - discountMinor
    const total = fromMinor(totalMinor)

    const invoiceResult = db
      .prepare(
        `INSERT INTO invoices
           (invoice_number, default_price_type, payment_method, discount_amount, total_amount,
            discount_amount_minor, total_amount_minor, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        nextInvoiceNumber(db),
        data.default_price_type,
        data.payment_method,
        discount,
        total,
        discountMinor,
        totalMinor,
        actorUserId,
        nowUtcIso()
      )

    const invoiceId = Number(invoiceResult.lastInsertRowid)

    const insertLine = db.prepare(
      `INSERT INTO invoice_items
         (invoice_id, item_id, quantity, price_type, unit_price, discount_amount, line_total,
          unit_price_minor, purchase_price_at_sale_minor, gross_line_total_minor,
          allocated_invoice_discount_minor, net_line_revenue_minor, historical_cogs_minor,
          cost_basis_estimated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )

    // source_type='sale' + invoice_item_id هو مسار ضمان المبيعات - مستقل تمامًا عن
    // maintenance_request_id تبع الصيانة (انظر "الفصل بين المسارين" بقسم Maintenance Module بالسمري)
    const insertWarranty = db.prepare(
      `INSERT INTO warranties
         (source_type, invoice_item_id, maintenance_operation_id, maintenance_request_id,
          duration_value, duration_unit, start_date, end_date)
       VALUES ('sale', ?, NULL, NULL, ?, ?, ?, ?)`
    )

    // date('now') بتوقيت UTC، نفس مرجع باقي تواريخ المشروع - بتتحمّل مرة وحدة بس لو احتجناها فعلًا
    let warrantyToday: string | null = null

    for (const [lineIndex, line] of lines.entries()) {
      const allocatedDiscountMinor = allocations[lineIndex]
      const netLineRevenueMinor = line.gross_line_total_minor - allocatedDiscountMinor
      const historicalCogsMinor = line.purchase_price_at_sale_minor * line.quantity
      const lineResult = insertLine.run(
        invoiceId,
        line.item_id,
        line.quantity,
        line.price_type,
        line.unit_price,
        fromMinor(allocatedDiscountMinor),
        line.line_total,
        line.unit_price_minor,
        line.purchase_price_at_sale_minor,
        line.gross_line_total_minor,
        allocatedDiscountMinor,
        netLineRevenueMinor,
        historicalCogsMinor
      )
      // خصم الكمية من المخزون عبر وحدة المخزون - بترمي BusinessError لو الكمية ما بتكفي
      adjustItemQuantity(db, line.item_id, -line.quantity, {
        movementType: 'sale',
        actorUserId,
        sourceType: 'invoice',
        sourceId: invoiceId
      })

      if (line.warranty) {
        if (warrantyToday === null) {
          warrantyToday = businessDateForInstant(new Date(), getShopTimezone(db))
        }

        insertWarranty.run(
          Number(lineResult.lastInsertRowid),
          line.warranty.durationValue,
          line.warranty.durationUnit,
          warrantyToday,
          computeWarrantyEndDate(warrantyToday, line.warranty)
        )
      }
    }

    // السجل الموحّد اللي بيعتمد عليه الجرد اليومي - ممنوع حساب مجاميع الكاش خارجه
    recordTransaction(db, 'sale', total, data.payment_method, invoiceId)

    recordAuditEvent(db, {
      entityType: 'invoice',
      entityId: invoiceId,
      action: 'create',
      after: {
        invoice_number: (db.prepare('SELECT invoice_number FROM invoices WHERE id = ?').get(invoiceId) as { invoice_number: string }).invoice_number,
        total_amount_minor: totalMinor,
        discount_amount_minor: discountMinor,
        item_count: lines.length
      },
      actorUserId
    })

    return invoiceId
  })

  return getInvoiceDetails(db, run())
}

export function createReturn(
  db: Database.Database,
  invoiceId: number,
  items: CreateReturnItemData[],
  actorUserId: number,
  options?: CreateReturnOptions
): InvoiceDetails {
  assertValidId(invoiceId, 'معرّف الفاتورة')
  assertValidId(actorUserId, 'معرّف المستخد')
  assertArraySize(items, 'بنود المرتجع', MAX_BATCH_ITEMS)
  if (options !== undefined) assertRecord(options, 'بيانات دفعة المرتجع')
  const explicitBatchReason = normalizeOptionalText(options?.reason, 'سبب المرتجع', 1_000)

  const run = db.transaction((): void => {
    const invoice = getInvoiceRow(db, invoiceId)
    const lines = getInvoiceLines(db, invoiceId)
    const lineByItemId = new Map(lines.map((line) => [line.item_id, line]))
    const seenItemIds = new Set<number>()
    const returnBatchId = randomUUID()
    const createdAt = nowUtcIso()
    const prepared: {
      line: InvoiceItemDetails
      quantity: number
      amountMinor: number
      returnedCogsMinor: number | null
      reason: string | null
      restock: boolean
    }[] = []

    for (const returned of items) {
      assertRecord(returned, 'بيانات بند المرتجع')
      assertValidId(returned.item_id, 'معرّف الصنف')
      assertPositiveInteger(returned.quantity, 'كمية الإرجاع')
      if (seenItemIds.has(returned.item_id)) {
        throw new BusinessError('نفس الصنف مكرر بأكثر من سطر بطلب الإرجاع')
      }
      seenItemIds.add(returned.item_id)

      const line = lineByItemId.get(returned.item_id)
      if (!line) throw new BusinessError('أحد الأصناف المطلوب إرجاعها مش موجود بالفاتورة')

      const remaining = line.quantity - line.returned_quantity
      if (returned.quantity > remaining) {
        throw new BusinessError(
          `الكمية المتبقية للإرجاع من "${line.item_name}" هي ${remaining} فقط`
        )
      }

      const prior = db
        .prepare(
          `SELECT COALESCE(SUM(quantity), 0) AS quantity,
                  COALESCE(SUM(amount_minor), 0) AS revenue,
                  COALESCE(SUM(returned_cogs_minor), 0) AS cogs
           FROM returns WHERE invoice_item_id = ?`
        )
        .get(line.id) as { quantity: number; revenue: number; cogs: number }
      const amountMinor = proportionalPartialMinor(
        line.net_line_revenue_minor,
        line.quantity,
        returned.quantity,
        prior.quantity,
        prior.revenue
      )
      const returnedCogsMinor =
        line.historical_cogs_minor === null
          ? null
          : proportionalPartialMinor(
              line.historical_cogs_minor,
              line.quantity,
              returned.quantity,
              prior.quantity,
              prior.cogs
            )
      const reason = normalizeOptionalText(returned.reason, 'سبب المرتجع', 1_000) ?? explicitBatchReason
      const restock = returned.restock ?? true
      if (returned.restock !== undefined) assertBoolean(returned.restock, 'خيار إعادة الصنف للمخزون')

      prepared.push({ line, quantity: returned.quantity, amountMinor, returnedCogsMinor, reason, restock })
    }

    const totalRefundMinor = prepared.reduce((sum, entry) => sum + entry.amountMinor, 0)
    const priorInvoiceRefundMinor = (
      db.prepare('SELECT COALESCE(SUM(amount_minor), 0) AS total FROM returns WHERE original_invoice_id = ?').get(invoiceId) as { total: number }
    ).total
    if (priorInvoiceRefundMinor + totalRefundMinor > invoice.total_amount_minor) {
      throw new BusinessError('إجمالي المرتجعات يتجاوز المبلغ المدفوع للفاتورة')
    }

    recordTransaction(db, 'return', fromMinor(totalRefundMinor), invoice.payment_method, invoiceId)
    const ledgerTransactionId = Number(
      (db.prepare('SELECT last_insert_rowid() AS id').get() as { id: number | bigint }).id
    )

    const distinctReasons = [...new Set(prepared.map((entry) => entry.reason).filter((reason): reason is string => reason !== null))]
    const batchReason = explicitBatchReason ?? (distinctReasons.length === 1 ? distinctReasons[0] : null)
    db.prepare(
      `INSERT INTO return_batches
         (id, original_invoice_id, payment_method, total_amount_minor, reason,
          ledger_transaction_id, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      returnBatchId,
      invoiceId,
      invoice.payment_method,
      totalRefundMinor,
      batchReason,
      ledgerTransactionId,
      actorUserId,
      createdAt
    )

    const insertReturn = db.prepare(
      `INSERT INTO returns
         (original_invoice_id, invoice_item_id, return_batch_id, item_id, quantity, price_type,
          amount, amount_minor, returned_cogs_minor, reason, restock, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    for (const entry of prepared) {
      const returnResult = insertReturn.run(
        invoiceId,
        entry.line.id,
        returnBatchId,
        entry.line.item_id,
        entry.quantity,
        entry.line.price_type,
        fromMinor(entry.amountMinor),
        entry.amountMinor,
        entry.returnedCogsMinor,
        entry.reason,
        entry.restock ? 1 : 0,
        actorUserId,
        createdAt
      )
      if (entry.restock) {
        adjustItemQuantity(db, entry.line.item_id, entry.quantity, {
          movementType: 'sale_return',
          actorUserId,
          sourceType: 'return',
          sourceId: Number(returnResult.lastInsertRowid),
          batchId: returnBatchId,
          reason: entry.reason ?? undefined
        })
      }
    }

    recordAuditEvent(db, {
      entityType: 'return_batch',
      entityId: returnBatchId,
      action: 'create',
      after: {
        original_invoice_id: invoiceId,
        ledger_transaction_id: ledgerTransactionId,
        total_amount_minor: totalRefundMinor,
        lines: prepared.map((entry) => ({
          invoice_item_id: entry.line.id,
          quantity: entry.quantity,
          amount_minor: entry.amountMinor,
          returned_cogs_minor: entry.returnedCogsMinor,
          restock: entry.restock
        }))
      },
      reason: batchReason,
      actorUserId,
      createdAt
    })
  })

  run()
  return getInvoiceDetails(db, invoiceId)
}

// بناء شرط WHERE من الفلاتر مرة واحدة - يُستخدم بـ sales:getInvoices (مع LIMIT/OFFSET)
// وsales:getInvoicesCount (بدون) حتى ما يفترق منطق الفلترة بين الاثنين
function buildInvoicesWhere(
  db: Database.Database,
  filters?: InvoiceFilters
): { where: string; params: unknown[] } {
  if (filters !== undefined) {
    assertRecord(filters, 'فلاتر الفواتير')
    if (filters.from !== undefined) assertCalendarDate(filters.from, 'تاريخ البداية')
    if (filters.to !== undefined) assertCalendarDate(filters.to, 'تاريخ النهاية')
    if (filters.from !== undefined && filters.to !== undefined) assertDateRange(filters.from, filters.to)
    if (filters.search !== undefined) assertStringLength(filters.search, 'نص البحث', { max: 120 })
    assertPagination(filters.limit, filters.offset)
  }
  const conditions: string[] = []
  const params: unknown[] = []

  if (filters?.from) {
    conditions.push('created_at >= ?')
    params.push(businessDayUtcBounds(filters.from, getShopTimezone(db)).startUtc)
  }

  if (filters?.to) {
    conditions.push('created_at < ?')
    params.push(businessDayUtcBounds(filters.to, getShopTimezone(db)).endUtcExclusive)
  }

  if (filters?.search?.trim()) {
    conditions.push('invoice_number LIKE ?')
    params.push(`%${filters.search.trim()}%`)
  }

  return { where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '', params }
}

export function registerSalesIpc(db: Database.Database): void {
  registerProtectedIpc('sales:createInvoice', (event: IpcMainInvokeEvent, data: CreateInvoiceData) =>
    handleIpc<InvoiceDetails>(() =>
      createInvoice(db, data, requireAuthenticatedSession(event).userId)
    )
  )

  registerProtectedIpc('sales:getInvoices', (_event, filters?: InvoiceFilters) =>
    handleIpc<Invoice[]>(() => {
      const { where, params } = buildInvoicesWhere(db, filters)

      const limitClause = filters?.limit != null ? 'LIMIT ? OFFSET ?' : ''
      const limitParams = filters?.limit != null ? [filters.limit, filters?.offset ?? 0] : []

      return db
        .prepare(`SELECT * FROM invoices ${where} ORDER BY created_at DESC, id DESC ${limitClause}`)
        .all(...params, ...limitParams) as Invoice[]
    })
  )

  // عدد الفواتير المطابقة للفلاتر (بلا limit/offset) - لحساب عدد الصفحات بشاشة الفواتير
  registerProtectedIpc('sales:getInvoicesCount', (_event, filters?: InvoiceFilters) =>
    handleIpc<number>(() => {
      const { where, params } = buildInvoicesWhere(db, filters)
      const row = db.prepare(`SELECT COUNT(*) as count FROM invoices ${where}`).get(...params) as {
        count: number
      }
      return row.count
    })
  )

  registerProtectedIpc('sales:getInvoiceById', (_event, id: number) =>
    handleIpc<InvoiceDetails>(() => {
      assertValidId(id, 'معرّف الفاتورة')
      return getInvoiceDetails(db, id)
    })
  )

  registerProtectedIpc(
    'sales:createReturn',
    (
      event: IpcMainInvokeEvent,
      invoiceId: number,
      items: CreateReturnItemData[],
      options?: CreateReturnOptions
    ) =>
      handleIpc<InvoiceDetails>(() =>
        createReturn(db, invoiceId, items, requireAuthenticatedSession(event).userId, options)
      )
  )
}
