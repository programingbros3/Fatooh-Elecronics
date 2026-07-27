import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError } from './helpers'
import { getItemById, adjustItemQuantity } from './inventory.ipc'
import { recordTransaction, type TransactionPaymentMethod } from './transactions.ipc'

// نفس طريقة الدفع ونوع السعر المستخدمين بوحدة المبيعات - معرّفين بمكان واحد بالمشروع
// وبنعيد تصديرهم من هون بسياق الصيانة بدل نسخة تانية ممكن تفترق عنهم بالمستقبل
export type PaymentMethod = TransactionPaymentMethod
export type PriceType = 'wholesale' | 'retail'

// حالات الطلب هي نفس القيم المسموحة بـ CHECK على maintenance_requests.status بالمخطط.
// ما في حالة 'received' منفصلة: لحظة الاستلام مسجّلة بـ received_at، والطلب بيبلش
// 'in_progress' (نفس DEFAULT الموجود بالمخطط) لأن تغيير قيود CHECK بـ SQLite
// بيتطلب إعادة بناء الجدول كامل، وما بيستاهل لمجرد تسمية حالة.
export type MaintenanceStatus = 'in_progress' | 'repaired' | 'failed' | 'delivered'

export type WarrantyUnit = 'day' | 'week' | 'month' | 'year'

export interface MaintenanceRequest {
  id: number
  customer_name: string | null
  customer_phone: string | null
  device_name: string
  issue_description: string | null
  price_type: PriceType
  min_price: number
  status: MaintenanceStatus
  payment_method: PaymentMethod | null
  total_amount: number
  received_at: string
  delivered_at: string | null
  created_by: number | null
}

export interface MaintenanceOperation {
  id: number
  maintenance_request_id: number
  description: string
  price: number
  notes: string | null
  linked_item_id: number | null
  linked_item_quantity: number | null
  created_at: string
}

// عملية كما تُعرض بشاشة التفاصيل: اسم قطعة الغيار المرتبطة إن وُجدت
export interface MaintenanceOperationDetails extends MaintenanceOperation {
  item_name: string | null
}

export interface WarrantyRecord {
  id: number
  source_type: 'sale' | 'maintenance'
  invoice_item_id: number | null
  maintenance_operation_id: number | null
  maintenance_request_id: number | null
  duration_value: number
  duration_unit: WarrantyUnit
  start_date: string
  end_date: string
}

export interface MaintenanceRequestDetails {
  request: MaintenanceRequest
  operations: MaintenanceOperationDetails[]
  warranty: WarrantyRecord | null
}

export interface MaintenanceFilters {
  status?: MaintenanceStatus
  search?: string // اسم الزبون أو رقمه أو اسم الجهاز
}

export interface CreateMaintenanceRequestData {
  customer_name?: string | null
  customer_phone?: string | null
  device_name: string
  issue_description?: string | null
  min_price?: number
  price_type?: PriceType
}

export interface CreateMaintenanceOperationData {
  description: string
  // اختياري لما تكون العملية مربوطة بقطعة غيار: وقتها السعر بيُشتق من صف الصنف
  // حسب price_type تبع الطلب، بدل ما نثق بقيمة جاية من الواجهة (نفس قاعدة unit_price بالمبيعات)
  price?: number
  notes?: string | null
  linked_item_id?: number | null
  linked_item_quantity?: number | null
}

// مدخلات الضمان من الواجهة: المدة ووحدتها بس.
// تاريخ البدء بيتحدد بالسيرفر لحظة التسليم، وتاريخ الانتهاء محسوب منه - ما بينبعثوا من الواجهة.
export interface CreateWarrantyData {
  durationValue: number
  durationUnit: WarrantyUnit
}

export interface DeliverMaintenanceData {
  final_amount: number
  payment_method: PaymentMethod
  warranty?: CreateWarrantyData | null
}

const WARRANTY_UNITS: readonly WarrantyUnit[] = ['day', 'week', 'month', 'year']

// تقريب لخانتين عشريتين - نفس سبب roundMoney بوحدة المبيعات (الأعمدة REAL)
function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

function assertMoney(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new BusinessError(`${label} لازم تكون رقم صفر أو أكثر`)
  }
  return roundMoney(value)
}

function normalizeText(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

// حساب تاريخ انتهاء الضمان بنفس منطق src/utils/warranty.ts بالضبط
// (مكرّر عن قصد: src و electron مشروعين TypeScript منفصلين وما بيصير main يستورد من renderer)
// بيشتغل على تاريخ بصيغة YYYY-MM-DD وبيرجع نفس الصيغة، فبتنقرأ محليًا بالواجهة بدون انزياح يوم
function computeWarrantyEndDate(startDate: string, warranty: CreateWarrantyData): string {
  const [year, month, day] = startDate.split('-').map(Number)
  const end = new Date(year, month - 1, day)

  switch (warranty.durationUnit) {
    case 'day':
      end.setDate(end.getDate() + warranty.durationValue)
      break
    case 'week':
      end.setDate(end.getDate() + warranty.durationValue * 7)
      break
    case 'month':
      end.setMonth(end.getMonth() + warranty.durationValue)
      break
    case 'year':
      end.setFullYear(end.getFullYear() + warranty.durationValue)
      break
  }

  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`
}

function getRequestRow(db: Database.Database, id: number): MaintenanceRequest {
  const request = db
    .prepare('SELECT * FROM maintenance_requests WHERE id = ?')
    .get(id) as MaintenanceRequest | undefined

  if (!request) throw new BusinessError('طلب الصيانة غير موجود')
  return request
}

function getRequestDetails(db: Database.Database, requestId: number): MaintenanceRequestDetails {
  const request = getRequestRow(db, requestId)

  const operations = db
    .prepare(
      `SELECT o.*, i.name AS item_name
       FROM maintenance_operations o
       LEFT JOIN items i ON i.id = o.linked_item_id
       WHERE o.maintenance_request_id = ?
       ORDER BY o.created_at, o.id`
    )
    .all(requestId) as MaintenanceOperationDetails[]

  // ضمان الصيانة مربوط بالطلب ككل (مسار مستقل تمامًا عن ضمان بنود البيع/invoice_item_id)
  const warranty = db
    .prepare(
      `SELECT * FROM warranties
       WHERE source_type = 'maintenance' AND maintenance_request_id = ?
       ORDER BY id DESC LIMIT 1`
    )
    .get(requestId) as WarrantyRecord | undefined

  return { request, operations, warranty: warranty ?? null }
}

function createRequest(
  db: Database.Database,
  data: CreateMaintenanceRequestData
): MaintenanceRequestDetails {
  const deviceName = normalizeText(data.device_name)
  if (!deviceName) throw new BusinessError('اسم الجهاز إلزامي')

  const minPrice = assertMoney(data.min_price ?? 0, 'الحد الأدنى للسعر')

  // ما في أي لمسة على transactions هون: صف السجل الموحّد بينكتب فقط لحظة "تم التسليم"
  const result = db
    .prepare(
      `INSERT INTO maintenance_requests
         (customer_name, customer_phone, device_name, issue_description, price_type, min_price, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'in_progress', NULL)`
    )
    .run(
      normalizeText(data.customer_name),
      normalizeText(data.customer_phone),
      deviceName,
      normalizeText(data.issue_description),
      data.price_type ?? 'retail',
      minPrice
    )

  return getRequestDetails(db, Number(result.lastInsertRowid))
}

function addOperation(
  db: Database.Database,
  requestId: number,
  data: CreateMaintenanceOperationData
): MaintenanceRequestDetails {
  const run = db.transaction((): void => {
    const request = getRequestRow(db, requestId)
    if (request.status === 'delivered') {
      throw new BusinessError('الطلب مُسلَّم - ما بينضاف عليه عمليات جديدة')
    }

    const description = normalizeText(data.description)
    if (!description) throw new BusinessError('وصف العملية إلزامي')

    const linkedItemId = data.linked_item_id ?? null
    let linkedQuantity: number | null = null
    let price: number

    if (linkedItemId !== null) {
      linkedQuantity = data.linked_item_quantity ?? 1
      if (!Number.isInteger(linkedQuantity) || linkedQuantity <= 0) {
        throw new BusinessError('كمية قطعة الغيار لازم تكون رقم صحيح أكبر من صفر')
      }

      // قراءة الصنف عبر وحدة المخزون - ممنوع استعلام SQL خاص على items من هون
      const item = getItemById(db, linkedItemId)
      if (!item) throw new BusinessError('قطعة الغيار المختارة غير موجودة')

      // نوع سعر الطلب (جملة/مفرد) هو اللي بيحدد من أي سعر تُحسب تكلفة القطعة،
      // تمامًا زي ما بتشتق المبيعات unit_price من صف الصنف حسب price_type
      const unitPrice =
        request.price_type === 'wholesale' ? item.wholesale_price : item.retail_price

      price =
        data.price === undefined || data.price === null
          ? roundMoney(unitPrice * linkedQuantity)
          : assertMoney(data.price, 'تكلفة العملية')

      // خصم قطعة الغيار من المخزون عبر وحدة المخزون - بترمي BusinessError لو الكمية ما بتكفي
      adjustItemQuantity(db, linkedItemId, -linkedQuantity)
    } else {
      if (data.price === undefined || data.price === null) {
        throw new BusinessError('تكلفة العملية إلزامية لما ما يكون فيها قطعة غيار')
      }
      price = assertMoney(data.price, 'تكلفة العملية')
    }

    db.prepare(
      `INSERT INTO maintenance_operations
         (maintenance_request_id, description, price, notes, linked_item_id, linked_item_quantity)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(requestId, description, price, normalizeText(data.notes), linkedItemId, linkedQuantity)

    // أي عملية جديدة بترجّع الطلب لحالة "قيد التصليح" حتى لو كان متعلّم جاهز/متعذّر قبلها
    if (request.status !== 'in_progress') {
      db.prepare("UPDATE maintenance_requests SET status = 'in_progress' WHERE id = ?").run(
        requestId
      )
    }
  })

  run()
  return getRequestDetails(db, requestId)
}

function updateStatus(
  db: Database.Database,
  requestId: number,
  status: MaintenanceStatus
): MaintenanceRequestDetails {
  const request = getRequestRow(db, requestId)

  if (request.status === 'delivered') {
    throw new BusinessError('الطلب مُسلَّم - ما بتتغير حالته بعد التسليم')
  }

  // التسليم إله مساره الخاص (markDelivered) لأنه بيلمس المبلغ وطريقة الدفع وسجل transactions
  if (status === 'delivered') {
    throw new BusinessError('التسليم بيتم من زر "تم التسليم" مش من تغيير الحالة')
  }

  db.prepare('UPDATE maintenance_requests SET status = ? WHERE id = ?').run(status, requestId)
  return getRequestDetails(db, requestId)
}

function markDelivered(
  db: Database.Database,
  requestId: number,
  data: DeliverMaintenanceData
): MaintenanceRequestDetails {
  const run = db.transaction((): void => {
    const request = getRequestRow(db, requestId)
    if (request.status === 'delivered') {
      throw new BusinessError('الطلب مُسلَّم مسبقًا')
    }

    const finalAmount = assertMoney(data.final_amount, 'المبلغ النهائي')

    // الحد الأدنى المتفق عليه وقت الاستلام. بيتجاوزه الطلب المتعذّر تصليحه فقط،
    // لأن الجهاز بيرجع للزبون بدون تصليح فما بينحاسب على حد أدنى.
    if (request.status !== 'failed' && finalAmount < request.min_price) {
      throw new BusinessError(
        `المبلغ النهائي أقل من الحد الأدنى المتفق عليه (${request.min_price})`
      )
    }

    if (data.warranty) {
      const { durationValue, durationUnit } = data.warranty
      if (!Number.isInteger(durationValue) || durationValue <= 0) {
        throw new BusinessError('مدة الضمان لازم تكون رقم صحيح أكبر من صفر')
      }
      if (!WARRANTY_UNITS.includes(durationUnit)) {
        throw new BusinessError('وحدة مدة الضمان غير صالحة')
      }
    }

    db.prepare(
      `UPDATE maintenance_requests
       SET status = 'delivered',
           payment_method = ?,
           total_amount = ?,
           delivered_at = datetime('now')
       WHERE id = ?`
    ).run(data.payment_method, finalAmount, requestId)

    if (data.warranty) {
      // date('now') بتوقيت UTC، نفس مرجع باقي تواريخ المشروع (created_at وrقم الفاتورة بالمبيعات)
      const { today } = db.prepare("SELECT date('now') AS today").get() as { today: string }

      db.prepare(
        `INSERT INTO warranties
           (source_type, invoice_item_id, maintenance_operation_id, maintenance_request_id,
            duration_value, duration_unit, start_date, end_date)
         VALUES ('maintenance', NULL, NULL, ?, ?, ?, ?, ?)`
      ).run(
        requestId,
        data.warranty.durationValue,
        data.warranty.durationUnit,
        today,
        computeWarrantyEndDate(today, data.warranty)
      )
    }

    // السجل الموحّد اللي بيعتمد عليه الجرد اليومي - بينكتب هون وبس هون بوحدة الصيانة،
    // وعبر recordTransaction مش بـ INSERT مباشر حتى يضل جوّا نفس المعاملة مع تحديث الطلب
    recordTransaction(db, 'maintenance_delivery', finalAmount, data.payment_method, requestId)
  })

  run()
  return getRequestDetails(db, requestId)
}

export function registerMaintenanceIpc(db: Database.Database): void {
  ipcMain.handle('maintenance:createRequest', (_event, data: CreateMaintenanceRequestData) =>
    handleIpc<MaintenanceRequestDetails>(() => createRequest(db, data))
  )

  ipcMain.handle('maintenance:getRequests', (_event, filters?: MaintenanceFilters) =>
    handleIpc<MaintenanceRequest[]>(() => {
      const conditions: string[] = []
      const params: unknown[] = []

      if (filters?.status) {
        conditions.push('status = ?')
        params.push(filters.status)
      }

      if (filters?.search?.trim()) {
        conditions.push('(customer_name LIKE ? OR customer_phone LIKE ? OR device_name LIKE ?)')
        const term = `%${filters.search.trim()}%`
        params.push(term, term, term)
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      return db
        .prepare(`SELECT * FROM maintenance_requests ${where} ORDER BY received_at DESC, id DESC`)
        .all(...params) as MaintenanceRequest[]
    })
  )

  ipcMain.handle('maintenance:getRequestById', (_event, id: number) =>
    handleIpc<MaintenanceRequestDetails>(() => getRequestDetails(db, id))
  )

  ipcMain.handle(
    'maintenance:addOperation',
    (_event, requestId: number, data: CreateMaintenanceOperationData) =>
      handleIpc<MaintenanceRequestDetails>(() => addOperation(db, requestId, data))
  )

  ipcMain.handle('maintenance:updateStatus', (_event, requestId: number, status: MaintenanceStatus) =>
    handleIpc<MaintenanceRequestDetails>(() => updateStatus(db, requestId, status))
  )

  ipcMain.handle('maintenance:markDelivered', (_event, requestId: number, data: DeliverMaintenanceData) =>
    handleIpc<MaintenanceRequestDetails>(() => markDelivered(db, requestId, data))
  )
}
