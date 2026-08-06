import type { IpcMainInvokeEvent } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError, registerProtectedIpc } from './helpers'
import { requireAuthenticatedSession } from '../auth/session'
import { getItemById, applyItemQuantityChange } from './inventory.ipc'
import { recordTransaction, type TransactionPaymentMethod } from './transactions.ipc'
import {
  computeWarrantyEndDate,
  WARRANTY_UNITS,
  type WarrantyUnit,
  type CreateWarrantyData
} from '../utils/warranty'
import {
  businessDateForInstant,
  businessDayUtcBounds,
  getShopTimezone,
  nowUtcIso
} from '../domain/time'
import { toMinor } from '../domain/money'
import { recordAuditEvent } from '../domain/audit'
import {
  MAX_NOTES_LENGTH,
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

// نفس طريقة الدفع ونوع السعر المستخدمين بوحدة المبيعات - معرّفين بمكان واحد بالمشروع
// وبنعيد تصديرهم من هون بسياق الصيانة بدل نسخة تانية ممكن تفترق عنهم بالمستقبل
export type PaymentMethod = TransactionPaymentMethod
export type PriceType = 'wholesale' | 'retail'

// حالات الطلب هي نفس القيم المسموحة بـ CHECK على maintenance_requests.status بالمخطط.
// ما في حالة 'received' منفصلة: لحظة الاستلام مسجّلة بـ received_at، والطلب بيبلش
// 'in_progress' (نفس DEFAULT الموجود بالمخطط) لأن تغيير قيود CHECK بـ SQLite
// بيتطلب إعادة بناء الجدول كامل، وما بيستاهل لمجرد تسمية حالة.
export type MaintenanceStatus = 'in_progress' | 'repaired' | 'failed' | 'delivered'

// WarrantyUnit وCreateWarrantyData وcomputeWarrantyEndDate صارت بـ ../utils/warranty
// (مشتركة مع sales.ipc.ts)، وبنعيد تصديرهم من هون لأن preload/index.ts بيستوردهم من هذا الملف
export type { WarrantyUnit, CreateWarrantyData }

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
  historical_part_cost_minor: number | null
  part_cost_estimated: number
  created_by: number | null
  reversed_at: string | null
  reversed_by: number | null
  reversal_reason: string | null
  reversal_stock_movement_id: number | null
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
  from?: string // YYYY-MM-DD، على delivered_at - تستخدمها شاشة "الفواتير" الموحّدة
  to?: string // YYYY-MM-DD، على delivered_at
  // اختياريان - بدونهما الاستعلام بيرجع كل النتائج زي ما كان (Dashboard وشاشة الفواتير
  // الموحّدة ما بتبعتهم فبيضلوا يشتغلوا بلا تغيير)
  limit?: number
  offset?: number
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

export interface DeliverMaintenanceData {
  final_amount: number
  payment_method: PaymentMethod
  warranty?: CreateWarrantyData | null
}

export interface ReverseMaintenanceOperationData {
  reason: string
}

function assertMoney(value: number, label: string): number {
  return assertFiniteMoney(value, label)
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

export function createMaintenanceRequest(
  db: Database.Database,
  data: CreateMaintenanceRequestData,
  actorUserId: number
): MaintenanceRequestDetails {
  assertValidId(actorUserId, 'معرّف المستخد')
  assertRecord(data, 'بيانات طلب الصيانة')
  const deviceName = assertStringLength(data.device_name, 'اسم الجهاز', { min: 1, max: 250 })
  const customerName = normalizeOptionalText(data.customer_name, 'اسم الزبون', 250)
  const customerPhone = normalizeOptionalText(data.customer_phone, 'رقم الهاتف', 80)
  const issueDescription = normalizeOptionalText(data.issue_description, 'وصف العطل', MAX_NOTES_LENGTH)
  const priceType = data.price_type ?? 'retail'
  assertEnumValue(priceType, ['wholesale', 'retail'] as const, 'نوع السعر')

  const minPrice = assertMoney(data.min_price ?? 0, 'الحد الأدنى للسعر')

  return db.transaction(() => {
    // ما في أي لمسة على transactions هون: صف السجل الموحّد بينكتب فقط لحظة "تم التسليم"
    const timestamp = nowUtcIso()
    const result = db
      .prepare(
        `INSERT INTO maintenance_requests
           (customer_name, customer_phone, device_name, issue_description, price_type, min_price,
            status, created_by, received_at)
         VALUES (?, ?, ?, ?, ?, ?, 'in_progress', ?, ?)`
      )
      .run(customerName, customerPhone, deviceName, issueDescription, priceType, minPrice, actorUserId, timestamp)
    const requestId = Number(result.lastInsertRowid)
    recordAuditEvent(db, {
      entityType: 'maintenance_request',
      entityId: requestId,
      action: 'create',
      after: { device_name: deviceName, price_type: priceType, min_price: minPrice, status: 'in_progress' },
      actorUserId,
      createdAt: timestamp
    })
    return getRequestDetails(db, requestId)
  })()
}

export function addMaintenanceOperation(
  db: Database.Database,
  requestId: number,
  data: CreateMaintenanceOperationData,
  actorUserId: number
): MaintenanceRequestDetails {
  assertValidId(requestId, 'معرّف طلب الصيانة')
  assertValidId(actorUserId, 'معرّف المستخد')
  assertRecord(data, 'بيانات عملية الصيانة')
  const run = db.transaction((): void => {
    const request = getRequestRow(db, requestId)
    if (request.status !== 'in_progress') {
      throw new BusinessError('لا يمكن إضافة عملية إلا لطلب قيد التصليح')
    }

    const description = assertStringLength(data.description, 'وصف العملية', { min: 1, max: 1_000 })
    const notes = normalizeOptionalText(data.notes, 'ملاحظات العملية', MAX_NOTES_LENGTH)

    const linkedItemId = data.linked_item_id ?? null
    let linkedQuantity: number | null = null
    let historicalPartCostMinor: number | null = null
    let price: number

    if (linkedItemId !== null) {
      assertValidId(linkedItemId, 'معرّف قطعة الغيار')
      linkedQuantity = data.linked_item_quantity ?? 1
      assertPositiveInteger(linkedQuantity, 'كمية قطعة الغيار')

      // قراءة الصنف عبر وحدة المخزون - ممنوع استعلام SQL خاص على items من هون
      const item = getItemById(db, linkedItemId)
      if (!item) throw new BusinessError('قطعة الغيار المختارة غير موجودة')

      // نوع سعر الطلب (جملة/مفرد) هو اللي بيحدد من أي سعر تُحسب تكلفة القطعة،
      // تمامًا زي ما بتشتق المبيعات unit_price من صف الصنف حسب price_type
      const unitPrice =
        request.price_type === 'wholesale' ? item.wholesale_price : item.retail_price
      const validatedUnitPrice = assertMoney(unitPrice, 'سعر قطعة الغيار')
      const purchasePriceMinor = toMinor(assertMoney(item.purchase_price, 'سعر شراء قطعة الغيار'))
      historicalPartCostMinor = purchasePriceMinor * linkedQuantity
      if (!Number.isSafeInteger(historicalPartCostMinor)) {
        throw new BusinessError('تكلفة قطعة الغيار أكبر من الحد المسموح')
      }

      price =
        data.price === undefined || data.price === null
          ? assertMoney(validatedUnitPrice * linkedQuantity, 'تكلفة العملية')
          : assertMoney(data.price, 'تكلفة العملية')
    } else {
      if (data.linked_item_quantity !== undefined && data.linked_item_quantity !== null) {
        throw new BusinessError('لا يمكن إرسال كمية بدون قطعة غيار')
      }
      if (data.price === undefined || data.price === null) {
        throw new BusinessError('تكلفة العملية إلزامية لما ما يكون فيها قطعة غيار')
      }
      price = assertMoney(data.price, 'تكلفة العملية')
    }

    const timestamp = nowUtcIso()
    const operationResult = db.prepare(
      `INSERT INTO maintenance_operations
         (maintenance_request_id, description, price, notes, linked_item_id, linked_item_quantity,
          historical_part_cost_minor, part_cost_estimated, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      requestId,
      description,
      price,
      notes,
      linkedItemId,
      linkedQuantity,
      historicalPartCostMinor,
      actorUserId,
      timestamp
    )
    const operationId = Number(operationResult.lastInsertRowid)

    let stockMovementId: number | null = null
    if (linkedItemId !== null && linkedQuantity !== null) {
      stockMovementId = applyItemQuantityChange(db, linkedItemId, -linkedQuantity, {
        movementType: 'maintenance_consumption',
        actorUserId,
        sourceType: 'maintenance_operation',
        sourceId: operationId
      }).movementId
    }

    recordAuditEvent(db, {
      entityType: 'maintenance_operation',
      entityId: operationId,
      action: 'create',
      after: {
        maintenance_request_id: requestId,
        price,
        linked_item_id: linkedItemId,
        linked_item_quantity: linkedQuantity,
        historical_part_cost_minor: historicalPartCostMinor,
        stock_movement_id: stockMovementId
      },
      actorUserId,
      createdAt: timestamp
    })
  })

  run()
  return getRequestDetails(db, requestId)
}

export function reverseMaintenanceOperation(
  db: Database.Database,
  operationId: number,
  data: ReverseMaintenanceOperationData,
  actorUserId: number
): MaintenanceRequestDetails {
  assertValidId(operationId, 'معرّف عملية الصيانة')
  assertValidId(actorUserId, 'معرّف المستخد')
  assertRecord(data, 'بيانات عكس عملية الصيانة')
  const reason = assertStringLength(data.reason, 'سبب عكس العملية', { min: 1, max: 1_000 })

  let requestId = 0
  db.transaction(() => {
    const operation = db
      .prepare(
        `SELECT o.*, mr.status AS request_status
         FROM maintenance_operations o
         JOIN maintenance_requests mr ON mr.id = o.maintenance_request_id
         WHERE o.id = ?`
      )
      .get(operationId) as (MaintenanceOperation & { request_status: MaintenanceStatus }) | undefined
    if (!operation) throw new BusinessError('عملية الصيانة غير موجودة')
    requestId = operation.maintenance_request_id
    if (operation.request_status !== 'in_progress') {
      throw new BusinessError('لا يمكن عكس عملية إلا لطلب قيد التصليح')
    }
    if (operation.reversed_at !== null) throw new BusinessError('تم عكس هذه العملية سابقًا')
    if (operation.linked_item_id === null || operation.linked_item_quantity === null) {
      throw new BusinessError('العملية غير مرتبطة بقطعة مخزون لإعادتها')
    }

    const originalMovement = db
      .prepare(
        `SELECT id FROM stock_movements
         WHERE movement_type = 'maintenance_consumption'
           AND source_type = 'maintenance_operation' AND source_id = ?
         ORDER BY id DESC LIMIT 1`
      )
      .get(operationId) as { id: number } | undefined
    if (!originalMovement) {
      throw new BusinessError(
        'لا يمكن عكس عملية قديمة لا تملك حركة مخزون مرتبطة بها'
      )
    }

    const timestamp = nowUtcIso()
    const reversalMovement = applyItemQuantityChange(
      db,
      operation.linked_item_id,
      operation.linked_item_quantity,
      {
        movementType: 'maintenance_reversal',
        actorUserId,
        sourceType: 'maintenance_operation',
        sourceId: operationId,
        reason,
        reversalOfId: originalMovement.id
      }
    )

    const updateResult = db
      .prepare(
        `UPDATE maintenance_operations
         SET reversed_at = ?, reversed_by = ?, reversal_reason = ?, reversal_stock_movement_id = ?
         WHERE id = ? AND reversed_at IS NULL`
      )
      .run(timestamp, actorUserId, reason, reversalMovement.movementId, operationId)
    if (updateResult.changes !== 1) throw new BusinessError('تم عكس هذه العملية سابقًا')

    db.prepare(
      `INSERT INTO maintenance_operation_reversals
         (maintenance_operation_id, stock_movement_id, reason, actor_user_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(operationId, reversalMovement.movementId, reason, actorUserId, timestamp)

    recordAuditEvent(db, {
      entityType: 'maintenance_operation',
      entityId: operationId,
      action: 'reverse',
      before: {
        reversed_at: null,
        linked_item_id: operation.linked_item_id,
        linked_item_quantity: operation.linked_item_quantity
      },
      after: { reversed_at: timestamp, stock_movement_id: reversalMovement.movementId },
      reason,
      actorUserId,
      createdAt: timestamp
    })
  })()

  return getRequestDetails(db, requestId)
}

export function updateMaintenanceStatus(
  db: Database.Database,
  requestId: number,
  status: MaintenanceStatus,
  actorUserId: number
): MaintenanceRequestDetails {
  assertValidId(requestId, 'معرّف طلب الصيانة')
  assertValidId(actorUserId, 'معرّف المستخد')
  assertEnumValue(status, ['in_progress', 'repaired', 'failed', 'delivered'] as const, 'حالة طلب الصيانة')

  db.transaction(() => {
    const request = getRequestRow(db, requestId)

    if (request.status === 'delivered') {
      throw new BusinessError('الطلب مُسلَّم - ما بتتغير حالته بعد التسليم')
    }

    // التسليم إله مساره الخاص (markDelivered) لأنه بيلمس المبلغ وطريقة الدفع وسجل transactions
    if (status === 'delivered') {
      throw new BusinessError('التسليم بيتم من زر "تم التسليم" مش من تغيير الحالة')
    }

    if (request.status !== 'in_progress' || !['repaired', 'failed'].includes(status)) {
      throw new BusinessError('انتقال حالة طلب الصيانة غير مسموح')
    }

    const result = db.prepare('UPDATE maintenance_requests SET status = ? WHERE id = ?').run(status, requestId)
    if (result.changes !== 1) throw new BusinessError('طلب الصيانة غير موجود')
    recordAuditEvent(db, {
      entityType: 'maintenance_request',
      entityId: requestId,
      action: 'status_change',
      before: { status: request.status },
      after: { status },
      actorUserId
    })
  })()
  return getRequestDetails(db, requestId)
}

export function markMaintenanceDelivered(
  db: Database.Database,
  requestId: number,
  data: DeliverMaintenanceData,
  actorUserId: number
): MaintenanceRequestDetails {
  assertValidId(requestId, 'معرّف طلب الصيانة')
  assertValidId(actorUserId, 'معرّف المستخد')
  assertRecord(data, 'بيانات تسليم الصيانة')
  assertEnumValue(data.payment_method, ['cash', 'visa'] as const, 'طريقة الدفع')
  const run = db.transaction((): void => {
    const request = getRequestRow(db, requestId)
    if (request.status !== 'repaired' && request.status !== 'failed') {
      throw new BusinessError('لا يمكن التسليم قبل تحديد الطلب كمصلّح أو متعذّر')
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
      assertRecord(data.warranty, 'بيانات الضمان')
      if (request.status === 'failed') {
        throw new BusinessError('لا يمكن إضافة ضمان لطلب متعذّر إصلاحه')
      }
      const { durationValue, durationUnit } = data.warranty
      assertPositiveInteger(durationValue, 'مدة الضمان')
      assertEnumValue(durationUnit, WARRANTY_UNITS, 'وحدة مدة الضمان')
    }

    db.prepare(
      `UPDATE maintenance_requests
       SET status = 'delivered',
           payment_method = ?,
           total_amount = ?,
           delivered_at = ?
       WHERE id = ?`
    ).run(data.payment_method, finalAmount, nowUtcIso(), requestId)

    if (data.warranty) {
      // date('now') بتوقيت UTC، نفس مرجع باقي تواريخ المشروع (created_at وrقم الفاتورة بالمبيعات)
      const today = businessDateForInstant(new Date(), getShopTimezone(db))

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
    recordAuditEvent(db, {
      entityType: 'maintenance_request',
      entityId: requestId,
      action: 'deliver',
      before: { status: request.status },
      after: { status: 'delivered', final_amount: finalAmount, payment_method: data.payment_method },
      actorUserId
    })
  })

  run()
  return getRequestDetails(db, requestId)
}

// بناء شرط WHERE من الفلاتر مرة واحدة - يُستخدم بـ maintenance:getRequests (مع LIMIT/OFFSET)
// وmaintenance:getRequestsCount (بدون) حتى ما يفترق منطق الفلترة بين الاثنين
function buildRequestsWhere(
  db: Database.Database,
  filters?: MaintenanceFilters
): { where: string; params: unknown[] } {
  if (filters !== undefined) {
    assertRecord(filters, 'فلاتر طلبات الصيانة')
    if (filters.status !== undefined) {
      assertEnumValue(filters.status, ['in_progress', 'repaired', 'failed', 'delivered'] as const, 'حالة طلب الصيانة')
    }
    if (filters.search !== undefined) assertStringLength(filters.search, 'نص البحث', { max: 250 })
    if (filters.from !== undefined) assertCalendarDate(filters.from, 'تاريخ البداية')
    if (filters.to !== undefined) assertCalendarDate(filters.to, 'تاريخ النهاية')
    if (filters.from !== undefined && filters.to !== undefined) assertDateRange(filters.from, filters.to)
    assertPagination(filters.limit, filters.offset)
  }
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

  if (filters?.from) {
    conditions.push('delivered_at >= ?')
    params.push(businessDayUtcBounds(filters.from, getShopTimezone(db)).startUtc)
  }

  if (filters?.to) {
    conditions.push('delivered_at < ?')
    params.push(businessDayUtcBounds(filters.to, getShopTimezone(db)).endUtcExclusive)
  }

  return { where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '', params }
}

export function registerMaintenanceIpc(db: Database.Database): void {
  registerProtectedIpc(
    'maintenance:createRequest',
    (event: IpcMainInvokeEvent, data: CreateMaintenanceRequestData) =>
      handleIpc<MaintenanceRequestDetails>(() =>
        createMaintenanceRequest(db, data, requireAuthenticatedSession(event).userId)
      )
  )

  registerProtectedIpc('maintenance:getRequests', (_event, filters?: MaintenanceFilters) =>
    handleIpc<MaintenanceRequest[]>(() => {
      const { where, params } = buildRequestsWhere(db, filters)

      const limitClause = filters?.limit != null ? 'LIMIT ? OFFSET ?' : ''
      const limitParams = filters?.limit != null ? [filters.limit, filters?.offset ?? 0] : []

      return db
        .prepare(
          `SELECT * FROM maintenance_requests ${where} ORDER BY received_at DESC, id DESC ${limitClause}`
        )
        .all(...params, ...limitParams) as MaintenanceRequest[]
    })
  )

  // عدد طلبات الصيانة المطابقة للفلاتر (بلا limit/offset) - لحساب عدد الصفحات
  registerProtectedIpc('maintenance:getRequestsCount', (_event, filters?: MaintenanceFilters) =>
    handleIpc<number>(() => {
      const { where, params } = buildRequestsWhere(db, filters)
      const row = db
        .prepare(`SELECT COUNT(*) as count FROM maintenance_requests ${where}`)
        .get(...params) as { count: number }
      return row.count
    })
  )

  registerProtectedIpc('maintenance:getRequestById', (_event, id: number) =>
    handleIpc<MaintenanceRequestDetails>(() => {
      assertValidId(id, 'معرّف طلب الصيانة')
      return getRequestDetails(db, id)
    })
  )

  registerProtectedIpc(
    'maintenance:addOperation',
    (event: IpcMainInvokeEvent, requestId: number, data: CreateMaintenanceOperationData) =>
      handleIpc<MaintenanceRequestDetails>(() =>
        addMaintenanceOperation(db, requestId, data, requireAuthenticatedSession(event).userId)
      )
  )

  registerProtectedIpc('maintenance:updateStatus', (event: IpcMainInvokeEvent, requestId: number, status: MaintenanceStatus) =>
    handleIpc<MaintenanceRequestDetails>(() =>
      updateMaintenanceStatus(db, requestId, status, requireAuthenticatedSession(event).userId)
    )
  )

  registerProtectedIpc('maintenance:markDelivered', (event: IpcMainInvokeEvent, requestId: number, data: DeliverMaintenanceData) =>
    handleIpc<MaintenanceRequestDetails>(() =>
      markMaintenanceDelivered(db, requestId, data, requireAuthenticatedSession(event).userId)
    )
  )

  registerProtectedIpc(
    'maintenance:reverseOperation',
    (event: IpcMainInvokeEvent, operationId: number, data: ReverseMaintenanceOperationData) =>
      handleIpc<MaintenanceRequestDetails>(() =>
        reverseMaintenanceOperation(db, operationId, data, requireAuthenticatedSession(event).userId)
      )
  )
}
