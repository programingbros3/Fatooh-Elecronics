import type { IpcMainInvokeEvent } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError, registerProtectedIpc } from './helpers'
import { requireAuthenticatedSession } from '../auth/session'
import { businessDateForInstant, getShopTimezone, nowUtcIso } from '../domain/time'
import { recordAuditEvent } from '../domain/audit'
import {
  MAX_NOTES_LENGTH,
  assertEnumValue,
  assertFiniteMoney,
  assertNonNegativeInteger,
  assertPagination,
  assertPositiveInteger,
  assertRecord,
  assertStringLength,
  assertValidId,
  normalizeOptionalBarcode,
  normalizeOptionalText
} from '../domain/validation'

export interface Category {
  id: number
  name: string
}

export interface Item {
  id: number
  barcode: string | null
  name: string
  category_id: number
  purchase_price: number
  wholesale_price: number
  retail_price: number
  quantity: number
  min_quantity: number
  last_received_at: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export type ItemStatus = 'available' | 'low' | 'out'

export interface ItemFilters {
  categoryId?: number
  search?: string
  status?: ItemStatus
  // اختياريان - لو ما انبعثوا الاستعلام بيرجع كل النتائج زي ما كان (توافق كامل مع
  // كل الاستدعاءات الحالية: ItemPicker، Dashboard، إلخ). صفحة المخزون وحدها بتبعتهم.
  limit?: number
  offset?: number
}

export interface CreateItemData {
  barcode?: string | null
  name: string
  category_id: number
  purchase_price: number
  wholesale_price: number
  retail_price: number
  quantity?: number
  min_quantity?: number
  notes?: string | null
}

export interface UpdateItemData {
  barcode?: string | null
  name?: string
  category_id?: number
  purchase_price?: number
  wholesale_price?: number
  retail_price?: number
  min_quantity?: number
  notes?: string | null
}

export interface ManualStockAdjustmentData {
  delta: number
  movement_type?: 'manual_adjustment' | 'shrinkage' | 'correction'
  reason: string
}

const UPDATABLE_FIELDS: ReadonlyArray<keyof UpdateItemData> = [
  'barcode',
  'name',
  'category_id',
  'purchase_price',
  'wholesale_price',
  'retail_price',
  'min_quantity',
  'notes',
]

// ترجمة حالة الصنف لشرط SQL - مستخدمة بـ inventory:getItems وبـ reports:getInventoryStatus
// (reports.ipc.ts) حتى ما يتكرر منطق available/low/out بمكانين
export function itemStatusCondition(status: ItemStatus): string {
  if (status === 'out') return 'quantity = 0'
  if (status === 'low') return 'quantity > 0 AND quantity <= min_quantity'
  return 'quantity > min_quantity'
}

// نفس منطق itemStatusCondition لكن كتصنيف صف واحد بدل شرط SQL - يُستخدم بملخص
// تقرير حالة المخزون (reports.ipc.ts) لحساب توزيع الحالات على الأصناف المجلوبة بالجافاسكربت
// بدل استعلام SQL منفصل لكل حالة
export function itemStatusOf(item: Pick<Item, 'quantity' | 'min_quantity'>): ItemStatus {
  if (item.quantity === 0) return 'out'
  if (item.quantity <= item.min_quantity) return 'low'
  return 'available'
}

// قراءة صنف واحد بالـ id - نقطة الوصول الوحيدة لصف items من باقي الوحدات (مبيعات، صيانة)
// بدل ما كل وحدة تكرر نفس الاستعلام لحالها
export function getItemById(db: Database.Database, id: number): Item | null {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Item | undefined
  return row ?? null
}

// تعديل كمية صنف بمقدار موجب أو سالب (بيع = سالب، إرجاع = موجب).
// أي تعديل على items.quantity من خارج وحدة المخزون لازم يمر من هون، مش باستعلام UPDATE مكرر.
// بيمنع نزول الكمية تحت الصفر - يعني ما بينباع أكثر من المتوفر.
export type StockMovementType =
  | 'initial_stock'
  | 'receive'
  | 'sale'
  | 'sale_return'
  | 'maintenance_consumption'
  | 'maintenance_reversal'
  | 'manual_adjustment'
  | 'shrinkage'
  | 'correction'

export interface StockMovementContext {
  movementType: StockMovementType
  actorUserId: number
  sourceType?: string
  sourceId?: number
  batchId?: string
  reason?: string
  reversalOfId?: number
}

export interface StockMovementResult {
  item: Item
  movementId: number
}

export function adjustItemQuantity(
  db: Database.Database,
  id: number,
  delta: number,
  context: StockMovementContext
): Item {
  return applyItemQuantityChange(db, id, delta, context).item
}

export function applyItemQuantityChange(
  db: Database.Database,
  id: number,
  delta: number,
  context: StockMovementContext
): StockMovementResult {
  assertValidId(id, 'معرّف الصنف')
  assertValidId(context.actorUserId, 'معرّف المستخدم')
  assertEnumValue(
    context.movementType,
    [
      'initial_stock',
      'receive',
      'sale',
      'sale_return',
      'maintenance_consumption',
      'maintenance_reversal',
      'manual_adjustment',
      'shrinkage',
      'correction'
    ] as const,
    'نوع حركة المخزون'
  )
  if (context.reversalOfId !== undefined) assertValidId(context.reversalOfId, 'معرّف الحركة المعكوسة')
  if (context.reason !== undefined) assertStringLength(context.reason, 'سبب حركة المخزون', { min: 1, max: 1_000 })

  const item = getItemById(db, id)
  if (!item) throw new BusinessError('الصنف غير موجود')
  if (!Number.isSafeInteger(delta) || delta === 0) throw new BusinessError('حركة المخزون غير صالحة')

  const nextQuantity = item.quantity + delta
  if (nextQuantity < 0) {
    throw new BusinessError(
      `الكمية المتوفرة من "${item.name}" غير كافية (المتوفر: ${item.quantity})`
    )
  }

  const timestamp = nowUtcIso()
  db.prepare('UPDATE items SET quantity = ?, updated_at = ? WHERE id = ?').run(nextQuantity, timestamp, id)
  const movement = db.prepare(
    `INSERT INTO stock_movements
       (item_id, movement_type, quantity_delta, quantity_before, quantity_after,
        source_type, source_id, batch_id, reason, actor_user_id, reversal_of_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    context.movementType,
    delta,
    item.quantity,
    nextQuantity,
    context.sourceType ?? null,
    context.sourceId ?? null,
    context.batchId ?? null,
    context.reason ?? null,
    context.actorUserId,
    context.reversalOfId ?? null,
    timestamp
  )
  return { item: getItemById(db, id) as Item, movementId: Number(movement.lastInsertRowid) }
}

export function manuallyAdjustStock(
  db: Database.Database,
  id: number,
  data: ManualStockAdjustmentData,
  actorUserId: number
): Item {
  assertValidId(id, 'معرّف الصنف')
  assertRecord(data, 'بيانات تعديل المخزون')
  if (!Number.isSafeInteger(data.delta) || data.delta === 0) {
    throw new BusinessError('فرق الكمية لازم يكون رقمًا صحيحًا غير صفري')
  }
  const movementType = data.movement_type ?? 'manual_adjustment'
  assertEnumValue(
    movementType,
    ['manual_adjustment', 'shrinkage', 'correction'] as const,
    'نوع تعديل المخزون'
  )
  if (movementType === 'shrinkage' && data.delta >= 0) {
    throw new BusinessError('الفاقد يجب أن ينقص كمية المخزون')
  }
  const reason = assertStringLength(data.reason, 'سبب تعديل المخزون', { min: 1, max: 1_000 })

  return db.transaction(() => {
    const before = getItemById(db, id)
    if (!before) throw new BusinessError('الصنف غير موجود')
    const result = applyItemQuantityChange(db, id, data.delta, {
      movementType,
      actorUserId,
      sourceType: 'manual_stock_adjustment',
      sourceId: id,
      reason
    })
    recordAuditEvent(db, {
      entityType: 'item',
      entityId: id,
      action: movementType,
      before: { quantity: before.quantity },
      after: { quantity: result.item.quantity, stock_movement_id: result.movementId },
      reason,
      actorUserId
    })
    return result.item
  })()
}

// توحيد الاختلافات الكتابية الشائعة قبل المقارنة. هذا يجعل مثلًا "سماعة" و"سماعه"
// و"أيفون" و"ايفون" متكافئة، ويتجاهل التشكيل والرموز والمسافات الزائدة.
export function normalizeItemSearchText(value: string): string {
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩'

  return value
    .normalize('NFKD')
    .toLocaleLowerCase('ar')
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, 'ا')
    .replace(/[\u0624]/g, 'و')
    .replace(/[\u0626\u0649]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u0660-\u0669]/g, (digit) => String(arabicDigits.indexOf(digit)))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function editDistance(left: string, right: string): number {
  if (left === right) return 0
  if (!left.length) return right.length
  if (!right.length) return left.length

  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex]
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1)
      )
    }
    previous = current
  }
  return previous[right.length]
}

function tokenMatchScore(queryToken: string, nameToken: string): number {
  if (queryToken === nameToken) return 120
  if (nameToken.startsWith(queryToken)) return 105
  if (nameToken.includes(queryToken)) return 95
  if (queryToken.length >= 3 && queryToken.includes(nameToken)) return 85

  const shorterLength = Math.min(queryToken.length, nameToken.length)
  const allowedDistance = shorterLength >= 7 ? 2 : shorterLength >= 3 ? 1 : 0
  if (
    allowedDistance > 0 &&
    Math.abs(queryToken.length - nameToken.length) <= allowedDistance &&
    editDistance(queryToken, nameToken) <= allowedDistance
  ) {
    return 75
  }
  return 0
}

// صفر يعني غير مطابق، والقيم الأعلى تظهر أولًا. يجب أن تطابق كل كلمة بحث كلمةً
// في اسم الصنف، لكن لا يلزم نفس الترتيب أو أن تكون الكلمات متجاورة.
export function itemSearchScore(name: string, barcode: string | null, search: string): number {
  const query = normalizeItemSearchText(search)
  if (!query) return 1

  const normalizedBarcode = normalizeItemSearchText(barcode ?? '').replace(/\s/g, '')
  const compactQuery = query.replace(/\s/g, '')
  if (normalizedBarcode && normalizedBarcode === compactQuery) return 1100

  const normalizedName = normalizeItemSearchText(name)
  if (normalizedName === query) return 1000
  if (normalizedName.startsWith(query)) return 900
  if (normalizedName.includes(query)) return 800
  if (normalizedBarcode && normalizedBarcode.includes(compactQuery)) return 700

  const nameTokens = normalizedName.split(' ').filter(Boolean)
  const queryTokens = query.split(' ').filter(Boolean)
  let score = 0

  for (const queryToken of queryTokens) {
    const bestTokenScore = nameTokens.reduce(
      (best, nameToken) => Math.max(best, tokenMatchScore(queryToken, nameToken)),
      0
    )
    if (bestTokenScore === 0) return 0
    score += bestTokenScore
  }

  return 400 + score
}

// بناء شرط WHERE من الفلاتر مرة واحدة، يُستخدم بكل من inventory:getItems (مع LIMIT/OFFSET)
// وinventory:getItemsCount (بدون) حتى ما يفترق منطق الفلترة بين الاثنين
function buildItemsWhere(filters?: ItemFilters): { where: string; params: unknown[] } {
  if (filters !== undefined) {
    assertRecord(filters as unknown, 'فلاتر المخزون')
    if (filters.categoryId !== undefined) assertValidId(filters.categoryId, 'معرّف الفئة')
    if (filters.search !== undefined) assertStringLength(filters.search, 'نص البحث', { max: 200 })
    if (filters.status !== undefined) {
      assertEnumValue(filters.status, ['available', 'low', 'out'] as const, 'حالة المخزون')
    }
    assertPagination(filters.limit, filters.offset)
  }
  const conditions: string[] = []
  const params: unknown[] = []

  if (filters?.categoryId != null) {
    conditions.push('category_id = ?')
    params.push(filters.categoryId)
  }

  if (filters?.search?.trim()) {
    conditions.push('inventory_search_score(name, barcode, ?) > 0')
    params.push(filters.search.trim())
  }

  if (filters?.status) {
    conditions.push(itemStatusCondition(filters.status))
  }

  return { where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '', params }
}

export function registerInventoryIpc(db: Database.Database): void {
  db.function(
    'inventory_search_score',
    { deterministic: true },
    (name: string, barcode: string | null, search: string) => itemSearchScore(name, barcode, search)
  )

  registerProtectedIpc('inventory:getCategories', () =>
    handleIpc<Category[]>(() =>
      db.prepare('SELECT * FROM categories ORDER BY name').all() as Category[]
    )
  )

  registerProtectedIpc('inventory:getItems', (_event, filters?: ItemFilters) =>
    handleIpc<Item[]>(() => {
      const { where, params } = buildItemsWhere(filters)

      // LIMIT بدون OFFSET صريح لازم يكون -1 بـ SQLite حتى يشتغل OFFSET وحده منطقيًا،
      // لكن هون العكس أبسط: أي limit محدد يفعّل OFFSET (بقيمة 0 افتراضيًا)
      const limitClause = filters?.limit != null ? 'LIMIT ? OFFSET ?' : ''
      const limitParams = filters?.limit != null ? [filters.limit, filters?.offset ?? 0] : []
      const search = filters?.search?.trim()
      const orderClause = search
        ? 'ORDER BY inventory_search_score(name, barcode, ?) DESC, name'
        : 'ORDER BY name'
      const orderParams = search ? [search] : []

      return db
        .prepare(`SELECT * FROM items ${where} ${orderClause} ${limitClause}`)
        .all(...params, ...orderParams, ...limitParams) as Item[]
    })
  )

  // عدد الأصناف المطابقة للفلاتر (بلا limit/offset) - تستخدمها صفحة المخزون لحساب عدد
  // الصفحات، مستقلة عن inventory:getItems حتى ما يتغيّر شكل رجوعها الحالي (Item[])
  // ويكسر بقية المستدعين (ItemPicker، Dashboard) اللي بتتوقع مصفوفة مباشرة
  registerProtectedIpc('inventory:getItemsCount', (_event, filters?: ItemFilters) =>
    handleIpc<number>(() => {
      const { where, params } = buildItemsWhere(filters)
      const row = db.prepare(`SELECT COUNT(*) as count FROM items ${where}`).get(...params) as {
        count: number
      }
      return row.count
    })
  )

  registerProtectedIpc('inventory:createCategory', (_event, name: string) =>
    handleIpc<Category>(() => {
      const trimmed = assertStringLength(name, 'اسم الفئة', { min: 1, max: 120 })

      const result = db.prepare('INSERT INTO categories (name) VALUES (?)').run(trimmed)
      return db
        .prepare('SELECT * FROM categories WHERE id = ?')
        .get(result.lastInsertRowid) as Category
    })
  )

  registerProtectedIpc('inventory:updateCategory', (_event, id: number, name: string) =>
    handleIpc<Category>(() => {
      assertValidId(id, 'معرّف الفئة')
      const trimmed = assertStringLength(name, 'اسم الفئة', { min: 1, max: 120 })

      const result = db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(trimmed, id)
      if (result.changes === 0) throw new BusinessError('الفئة غير موجودة')
      return db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Category
    })
  )

  registerProtectedIpc('inventory:deleteCategory', (_event, id: number) =>
    handleIpc<void>(() => {
      assertValidId(id, 'معرّف الفئة')
      const itemCount = (
        db.prepare('SELECT COUNT(*) as count FROM items WHERE category_id = ?').get(id) as {
          count: number
        }
      ).count

      if (itemCount > 0) {
        throw new BusinessError('لا يمكن حذف الفئة لارتباطها بأصناف موجودة')
      }

      const result = db.prepare('DELETE FROM categories WHERE id = ?').run(id)
      if (result.changes === 0) throw new BusinessError('الفئة غير موجودة')
    })
  )

  registerProtectedIpc('inventory:getItemByBarcode', (_event, barcode: string) =>
    handleIpc<Item | null>(() => {
      const normalizedBarcode = assertStringLength(barcode, 'الباركود', { min: 1, max: 128 })
      const row = db
        .prepare('SELECT * FROM items WHERE barcode = ?')
        .get(normalizedBarcode) as Item | undefined
      return row ?? null
    })
  )

  registerProtectedIpc('inventory:getItemsByIds', (_event, ids: number[]) =>
    handleIpc<Item[]>(() => {
      if (!Array.isArray(ids) || ids.length > 200) {
        throw new BusinessError('قائمة أصناف السلة غير صالحة')
      }
      const uniqueIds = [...new Set(ids)]
      if (uniqueIds.some((id) => !Number.isInteger(id) || id <= 0)) {
        throw new BusinessError('معرّف صنف في السلة غير صالح')
      }
      if (uniqueIds.length === 0) return []

      const placeholders = uniqueIds.map(() => '?').join(', ')
      return db
        .prepare(`SELECT * FROM items WHERE id IN (${placeholders})`)
        .all(...uniqueIds) as Item[]
    })
  )

  registerProtectedIpc('inventory:createItem', (event: IpcMainInvokeEvent, data: CreateItemData) =>
    handleIpc<Item>(() => {
      assertRecord(data, 'بيانات الصنف')
      const name = assertStringLength(data.name, 'اسم الصنف', { min: 1, max: 250 })
      const barcode = normalizeOptionalBarcode(data.barcode)
      assertValidId(data.category_id, 'معرّف الفئة')
      const purchasePrice = assertFiniteMoney(data.purchase_price, 'سعر الشراء')
      const wholesalePrice = assertFiniteMoney(data.wholesale_price, 'سعر الجملة')
      const retailPrice = assertFiniteMoney(data.retail_price, 'سعر المفرد')
      const notes = normalizeOptionalText(data.notes, 'ملاحظات الصنف', MAX_NOTES_LENGTH)
      if (data.min_quantity !== undefined) assertNonNegativeInteger(data.min_quantity, 'الحد الأدنى للمخزون')
      return db.transaction(() => {
      const initialQuantity = data.quantity ?? 0
      assertNonNegativeInteger(initialQuantity, 'الكمية الافتتاحية')
      const categoryExists = db.prepare('SELECT 1 FROM categories WHERE id = ?').get(data.category_id)
      if (!categoryExists) throw new BusinessError('الفئة غير موجودة')
      const actorUserId = requireAuthenticatedSession(event).userId
      const timestamp = nowUtcIso()
      const result = db
        .prepare(
          `INSERT INTO items
            (barcode, name, category_id, purchase_price, wholesale_price, retail_price, quantity,
             min_quantity, last_received_at, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          barcode,
          name,
          data.category_id,
          purchasePrice,
          wholesalePrice,
          retailPrice,
          initialQuantity,
          data.min_quantity ?? 0,
          initialQuantity > 0 ? businessDateForInstant(new Date(), getShopTimezone(db)) : null,
          notes,
          timestamp,
          timestamp
        )
      const itemId = Number(result.lastInsertRowid)
      if (initialQuantity > 0) {
        db.prepare(
          `INSERT INTO stock_movements
             (item_id, movement_type, quantity_delta, quantity_before, quantity_after,
              source_type, source_id, actor_user_id, created_at)
           VALUES (?, 'initial_stock', ?, 0, ?, 'item', ?, ?, ?)`
        ).run(itemId, initialQuantity, initialQuantity, itemId, actorUserId, timestamp)
      }
      const created = db
        .prepare('SELECT * FROM items WHERE id = ?')
        .get(itemId) as Item
      recordAuditEvent(db, {
        entityType: 'item',
        entityId: itemId,
        action: 'create',
        after: { ...created, notes: created.notes ? '[stored]' : null },
        actorUserId
      })
      return created
      })()
    })
  )

  registerProtectedIpc('inventory:updateItem', (_event, id: number, data: UpdateItemData) =>
    handleIpc<Item>(() => {
      assertValidId(id, 'معرّف الصنف')
      assertRecord(data, 'بيانات تعديل الصنف')
      const sets: string[] = []
      const params: unknown[] = []

      for (const field of UPDATABLE_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(data, field)) {
          let value = (data as Record<string, unknown>)[field]
          if (field === 'barcode') value = normalizeOptionalBarcode(value)
          else if (field === 'name') value = assertStringLength(value, 'اسم الصنف', { min: 1, max: 250 })
          else if (field === 'category_id') assertValidId(value, 'معرّف الفئة')
          else if (field === 'purchase_price') value = assertFiniteMoney(value, 'سعر الشراء')
          else if (field === 'wholesale_price') value = assertFiniteMoney(value, 'سعر الجملة')
          else if (field === 'retail_price') value = assertFiniteMoney(value, 'سعر المفرد')
          else if (field === 'min_quantity') assertNonNegativeInteger(value, 'الحد الأدنى للمخزون')
          else if (field === 'notes') value = normalizeOptionalText(value, 'ملاحظات الصنف', MAX_NOTES_LENGTH)
          sets.push(`${field} = ?`)
          params.push(value ?? null)
        }
      }

      if (sets.length === 0) throw new BusinessError('لم يتم تمرير أي حقل للتعديل')

      sets.push('updated_at = ?')
      params.push(nowUtcIso())
      params.push(id)

      const result = db.prepare(`UPDATE items SET ${sets.join(', ')} WHERE id = ?`).run(...params)
      if (result.changes === 0) throw new BusinessError('الصنف غير موجود')
      return db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Item
    })
  )

  registerProtectedIpc('inventory:receiveStock', (event: IpcMainInvokeEvent, id: number, addedQuantity: number) =>
    handleIpc<Item>(() => {
      assertValidId(id, 'معرّف الصنف')
      assertPositiveInteger(addedQuantity, 'الكمية المضافة')
      const actorUserId = requireAuthenticatedSession(event).userId
      return db.transaction(() => {
        const item = adjustItemQuantity(db, id, addedQuantity, {
          movementType: 'receive',
          actorUserId,
          sourceType: 'inventory_receive'
        })
        db.prepare('UPDATE items SET last_received_at = ? WHERE id = ?').run(
          businessDateForInstant(new Date(), getShopTimezone(db)),
          id
        )
        return item
      })()
    })
  )

  registerProtectedIpc('inventory:deleteItem', (_event, id: number) =>
    handleIpc<void>(() => {
      assertValidId(id, 'معرّف الصنف')
      const invoiceCount = (
        db
          .prepare('SELECT COUNT(*) as count FROM invoice_items WHERE item_id = ?')
          .get(id) as { count: number }
      ).count

      if (invoiceCount > 0) {
        throw new BusinessError('لا يمكن حذف الصنف لارتباطه بفواتير مبيعات')
      }

      const maintenanceCount = (
        db
          .prepare(
            'SELECT COUNT(*) as count FROM maintenance_operations WHERE linked_item_id = ?'
          )
          .get(id) as { count: number }
      ).count

      if (maintenanceCount > 0) {
        throw new BusinessError('لا يمكن حذف الصنف لارتباطه بعمليات صيانة')
      }

      const movementCount = (
        db.prepare('SELECT COUNT(*) AS count FROM stock_movements WHERE item_id = ?').get(id) as { count: number }
      ).count
      if (movementCount > 0) throw new BusinessError('لا يمكن حذف الصنف لوجود سجل حركة مخزون')

      const result = db.prepare('DELETE FROM items WHERE id = ?').run(id)
      if (result.changes === 0) throw new BusinessError('الصنف غير موجود')
    })
  )

  registerProtectedIpc(
    'inventory:adjustStock',
    (event: IpcMainInvokeEvent, id: number, data: ManualStockAdjustmentData) =>
      handleIpc<Item>(() => manuallyAdjustStock(db, id, data, requireAuthenticatedSession(event).userId))
  )
}
