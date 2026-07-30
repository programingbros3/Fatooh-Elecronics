import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError } from './helpers'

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
export function adjustItemQuantity(db: Database.Database, id: number, delta: number): Item {
  const item = getItemById(db, id)
  if (!item) throw new BusinessError('الصنف غير موجود')

  const nextQuantity = item.quantity + delta
  if (nextQuantity < 0) {
    throw new BusinessError(
      `الكمية المتوفرة من "${item.name}" غير كافية (المتوفر: ${item.quantity})`
    )
  }

  db.prepare("UPDATE items SET quantity = ?, updated_at = datetime('now') WHERE id = ?").run(
    nextQuantity,
    id
  )
  return getItemById(db, id) as Item
}

export function registerInventoryIpc(db: Database.Database): void {
  ipcMain.handle('inventory:getCategories', () =>
    handleIpc<Category[]>(() =>
      db.prepare('SELECT * FROM categories ORDER BY name').all() as Category[]
    )
  )

  ipcMain.handle('inventory:getItems', (_event, filters?: ItemFilters) =>
    handleIpc<Item[]>(() => {
      const conditions: string[] = []
      const params: unknown[] = []

      if (filters?.categoryId != null) {
        conditions.push('category_id = ?')
        params.push(filters.categoryId)
      }

      if (filters?.search?.trim()) {
        conditions.push('(name LIKE ? OR barcode LIKE ?)')
        const term = `%${filters.search.trim()}%`
        params.push(term, term)
      }

      if (filters?.status) {
        conditions.push(itemStatusCondition(filters.status))
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      return db
        .prepare(`SELECT * FROM items ${where} ORDER BY name`)
        .all(...params) as Item[]
    })
  )

  ipcMain.handle('inventory:createCategory', (_event, name: string) =>
    handleIpc<Category>(() => {
      const trimmed = name.trim()
      if (!trimmed) throw new BusinessError('اسم الفئة إلزامي')

      const result = db.prepare('INSERT INTO categories (name) VALUES (?)').run(trimmed)
      return db
        .prepare('SELECT * FROM categories WHERE id = ?')
        .get(result.lastInsertRowid) as Category
    })
  )

  ipcMain.handle('inventory:updateCategory', (_event, id: number, name: string) =>
    handleIpc<Category>(() => {
      const trimmed = name.trim()
      if (!trimmed) throw new BusinessError('اسم الفئة إلزامي')

      db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(trimmed, id)
      return db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Category
    })
  )

  ipcMain.handle('inventory:deleteCategory', (_event, id: number) =>
    handleIpc<void>(() => {
      const itemCount = (
        db.prepare('SELECT COUNT(*) as count FROM items WHERE category_id = ?').get(id) as {
          count: number
        }
      ).count

      if (itemCount > 0) {
        throw new BusinessError('لا يمكن حذف الفئة لارتباطها بأصناف موجودة')
      }

      db.prepare('DELETE FROM categories WHERE id = ?').run(id)
    })
  )

  ipcMain.handle('inventory:getItemByBarcode', (_event, barcode: string) =>
    handleIpc<Item | null>(() => {
      const row = db
        .prepare('SELECT * FROM items WHERE barcode = ?')
        .get(barcode) as Item | undefined
      return row ?? null
    })
  )

  ipcMain.handle('inventory:createItem', (_event, data: CreateItemData) =>
    handleIpc<Item>(() => {
      const result = db
        .prepare(
          `INSERT INTO items
            (barcode, name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity, last_received_at, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, date('now'), ?)`
        )
        .run(
          data.barcode ?? null,
          data.name,
          data.category_id,
          data.purchase_price,
          data.wholesale_price,
          data.retail_price,
          data.quantity ?? 0,
          data.min_quantity ?? 0,
          data.notes ?? null
        )
      return db
        .prepare('SELECT * FROM items WHERE id = ?')
        .get(result.lastInsertRowid) as Item
    })
  )

  ipcMain.handle('inventory:updateItem', (_event, id: number, data: UpdateItemData) =>
    handleIpc<Item>(() => {
      const sets: string[] = []
      const params: unknown[] = []

      for (const field of UPDATABLE_FIELDS) {
        if (field in data) {
          sets.push(`${field} = ?`)
          params.push((data as Record<string, unknown>)[field] ?? null)
        }
      }

      if (sets.length === 0) throw new BusinessError('لم يتم تمرير أي حقل للتعديل')

      sets.push("updated_at = datetime('now')")
      params.push(id)

      db.prepare(`UPDATE items SET ${sets.join(', ')} WHERE id = ?`).run(...params)
      return db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Item
    })
  )

  ipcMain.handle('inventory:receiveStock', (_event, id: number, addedQuantity: number) =>
    handleIpc<Item>(() => {
      if (addedQuantity <= 0) throw new BusinessError('الكمية المضافة يجب أن تكون أكبر من صفر')

      db.prepare(
        `UPDATE items
         SET quantity = quantity + ?,
             last_received_at = date('now'),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(addedQuantity, id)

      return db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Item
    })
  )

  ipcMain.handle('inventory:deleteItem', (_event, id: number) =>
    handleIpc<void>(() => {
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

      db.prepare('DELETE FROM items WHERE id = ?').run(id)
    })
  )
}
