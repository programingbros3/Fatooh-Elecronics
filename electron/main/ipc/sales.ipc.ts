import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError } from './helpers'
import { getItemById, adjustItemQuantity } from './inventory.ipc'
import { recordTransaction, type TransactionPaymentMethod } from './transactions.ipc'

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
}

// بند فاتورة كما يُعرض بشاشة التفاصيل: اسم الصنف + الكمية المرتجعة منه سابقًا
export interface InvoiceItemDetails extends InvoiceItem {
  item_name: string
  returned_quantity: number
}

export interface ReturnRecord {
  id: number
  original_invoice_id: number | null
  item_id: number
  quantity: number
  price_type: PriceType
  amount: number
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
}

export interface CreateInvoiceItemData {
  item_id: number
  quantity: number
  price_type: PriceType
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
}

// تقريب لخانتين عشريتين - الأسعار REAL بقاعدة البيانات وجمع الكسور بيراكم فروقات صغيرة
function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

// رقم فاتورة تسلسلي ضمن اليوم: INV-YYYYMMDD-0001
// بنعتمد date('now') (UTC) لنفس سبب created_at بالمخطط - كل تواريخ المشروع بنفس المرجع
// قيد invoices.invoice_number UNIQUE هو الحارس النهائي (رسالته العربية موجودة بـ helpers.ts)
function nextInvoiceNumber(db: Database.Database): string {
  const { today } = db.prepare("SELECT date('now') AS today").get() as { today: string }
  const prefix = `INV-${today.replace(/-/g, '')}`

  const last = db
    .prepare(
      'SELECT invoice_number FROM invoices WHERE invoice_number LIKE ? ORDER BY invoice_number DESC LIMIT 1'
    )
    .get(`${prefix}-%`) as { invoice_number: string } | undefined

  const sequence = last ? Number(last.invoice_number.slice(prefix.length + 1)) + 1 : 1
  return `${prefix}-${String(sequence).padStart(4, '0')}`
}

function getInvoiceRow(db: Database.Database, id: number): Invoice {
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as Invoice | undefined
  if (!invoice) throw new BusinessError('الفاتورة غير موجودة')
  return invoice
}

// بنود الفاتورة مع اسم الصنف ومجموع الكميات المرتجعة منه.
// ملاحظة: الربط بالمرتجعات بيتم بـ item_id، ولهيك createInvoice بيمنع تكرار نفس الصنف
// بأكثر من سطر بالفاتورة الواحدة - وإلا ما بنعرف المرتجع لأي سطر يتبع.
function getInvoiceLines(db: Database.Database, invoiceId: number): InvoiceItemDetails[] {
  return db
    .prepare(
      `SELECT
         ii.*,
         i.name AS item_name,
         COALESCE(
           (SELECT SUM(r.quantity) FROM returns r
             WHERE r.original_invoice_id = ii.invoice_id AND r.item_id = ii.item_id),
           0
         ) AS returned_quantity
       FROM invoice_items ii
       JOIN items i ON i.id = ii.item_id
       WHERE ii.invoice_id = ?
       ORDER BY ii.id`
    )
    .all(invoiceId) as InvoiceItemDetails[]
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

function createInvoice(db: Database.Database, data: CreateInvoiceData): InvoiceDetails {
  const run = db.transaction((): number => {
    if (!data.items || data.items.length === 0) {
      throw new BusinessError('لازم تضيف صنف واحد عالأقل للفاتورة')
    }

    const seenItemIds = new Set<number>()
    const lines = data.items.map((line) => {
      if (seenItemIds.has(line.item_id)) {
        throw new BusinessError('نفس الصنف مكرر بأكثر من سطر - اجمع الكمية بسطر واحد')
      }
      seenItemIds.add(line.item_id)

      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        throw new BusinessError('كمية البيع لازم تكون رقم صحيح أكبر من صفر')
      }

      // السعر بيتحدد من صف الصنف الحالي حسب نوع السعر، مش من قيمة جاية من الواجهة
      const item = getItemById(db, line.item_id)
      if (!item) throw new BusinessError('أحد الأصناف المختارة غير موجود')

      const unitPrice =
        line.price_type === 'wholesale' ? item.wholesale_price : item.retail_price

      return {
        ...line,
        unit_price: unitPrice,
        line_total: roundMoney(line.quantity * unitPrice)
      }
    })

    const subtotal = roundMoney(lines.reduce((sum, line) => sum + line.line_total, 0))
    const discount = data.discount_amount ?? 0

    if (discount < 0) throw new BusinessError('قيمة الخصم لازم تكون صفر أو أكثر')
    if (discount > subtotal) throw new BusinessError('الخصم أكبر من إجمالي الفاتورة')

    const total = roundMoney(subtotal - discount)

    // created_by = null: جلسة الدخول بالواجهة بتحمل الاسم الكامل بس بدون id مستخدم
    const invoiceResult = db
      .prepare(
        `INSERT INTO invoices
           (invoice_number, default_price_type, payment_method, discount_amount, total_amount, created_by)
         VALUES (?, ?, ?, ?, ?, NULL)`
      )
      .run(
        nextInvoiceNumber(db),
        data.default_price_type,
        data.payment_method,
        discount,
        total
      )

    const invoiceId = Number(invoiceResult.lastInsertRowid)

    const insertLine = db.prepare(
      `INSERT INTO invoice_items
         (invoice_id, item_id, quantity, price_type, unit_price, discount_amount, line_total)
       VALUES (?, ?, ?, ?, ?, 0, ?)`
    )

    for (const line of lines) {
      insertLine.run(
        invoiceId,
        line.item_id,
        line.quantity,
        line.price_type,
        line.unit_price,
        line.line_total
      )
      // خصم الكمية من المخزون عبر وحدة المخزون - بترمي BusinessError لو الكمية ما بتكفي
      adjustItemQuantity(db, line.item_id, -line.quantity)
    }

    // السجل الموحّد اللي بيعتمد عليه الجرد اليومي - ممنوع حساب مجاميع الكاش خارجه
    recordTransaction(db, 'sale', total, data.payment_method, invoiceId)

    // TODO (خارج نطاق اليوم): الضمان على بنود البيع - يُدرج هون صف بجدول warranties
    // لكل بند إله ضمان (source_type='sale', invoice_item_id) بعد ما تتبني واجهة إدخال الضمان.

    return invoiceId
  })

  return getInvoiceDetails(db, run())
}

function createReturn(
  db: Database.Database,
  invoiceId: number,
  items: CreateReturnItemData[]
): InvoiceDetails {
  const run = db.transaction((): void => {
    if (!items || items.length === 0) {
      throw new BusinessError('لازم تختار صنف واحد عالأقل للإرجاع')
    }

    const invoice = getInvoiceRow(db, invoiceId)
    const lines = getInvoiceLines(db, invoiceId)
    const lineByItemId = new Map(lines.map((line) => [line.item_id, line]))

    // الخصم على مستوى الفاتورة موزّع على البنود بالتناسب، فالمرتجع بيرجع الحصة الصافية
    // من قيمة البند مش سعره قبل الخصم
    const subtotal = lines.reduce((sum, line) => sum + line.line_total, 0)
    const netRatio = subtotal > 0 ? invoice.total_amount / subtotal : 0

    const insertReturn = db.prepare(
      `INSERT INTO returns
         (original_invoice_id, item_id, quantity, price_type, amount, created_by)
       VALUES (?, ?, ?, ?, ?, NULL)`
    )

    const seenItemIds = new Set<number>()
    let totalRefund = 0

    for (const returned of items) {
      if (seenItemIds.has(returned.item_id)) {
        throw new BusinessError('نفس الصنف مكرر بأكثر من سطر بطلب الإرجاع')
      }
      seenItemIds.add(returned.item_id)

      if (!Number.isInteger(returned.quantity) || returned.quantity <= 0) {
        throw new BusinessError('كمية الإرجاع لازم تكون رقم صحيح أكبر من صفر')
      }

      const line = lineByItemId.get(returned.item_id)
      if (!line) throw new BusinessError('أحد الأصناف المطلوب إرجاعها مش موجود بالفاتورة')

      const remaining = line.quantity - line.returned_quantity
      if (returned.quantity > remaining) {
        throw new BusinessError(
          `الكمية المتبقية للإرجاع من "${line.item_name}" هي ${remaining} فقط`
        )
      }

      const amount = roundMoney((line.line_total / line.quantity) * returned.quantity * netRatio)
      totalRefund = roundMoney(totalRefund + amount)

      insertReturn.run(invoiceId, line.item_id, returned.quantity, line.price_type, amount)
      // إرجاع الكمية للمخزون عبر وحدة المخزون
      adjustItemQuantity(db, line.item_id, returned.quantity)
    }

    // صف transactions للإرجاع: amount موجب زي البيع بالضبط - نوع 'return' هو اللي
    // بيخلي الجرد اليومي يطرحه، وطريقة الدفع نفس طريقة دفع الفاتورة الأصلية
    recordTransaction(db, 'return', totalRefund, invoice.payment_method, invoiceId)
  })

  run()
  return getInvoiceDetails(db, invoiceId)
}

export function registerSalesIpc(db: Database.Database): void {
  ipcMain.handle('sales:createInvoice', (_event, data: CreateInvoiceData) =>
    handleIpc<InvoiceDetails>(() => createInvoice(db, data))
  )

  ipcMain.handle('sales:getInvoices', (_event, filters?: InvoiceFilters) =>
    handleIpc<Invoice[]>(() => {
      const conditions: string[] = []
      const params: unknown[] = []

      if (filters?.from) {
        conditions.push('date(created_at) >= ?')
        params.push(filters.from)
      }

      if (filters?.to) {
        conditions.push('date(created_at) <= ?')
        params.push(filters.to)
      }

      if (filters?.search?.trim()) {
        conditions.push('invoice_number LIKE ?')
        params.push(`%${filters.search.trim()}%`)
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      return db
        .prepare(`SELECT * FROM invoices ${where} ORDER BY created_at DESC, id DESC`)
        .all(...params) as Invoice[]
    })
  )

  ipcMain.handle('sales:getInvoiceById', (_event, id: number) =>
    handleIpc<InvoiceDetails>(() => getInvoiceDetails(db, id))
  )

  ipcMain.handle('sales:createReturn', (_event, invoiceId: number, items: CreateReturnItemData[]) =>
    handleIpc<InvoiceDetails>(() => createReturn(db, invoiceId, items))
  )
}
