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
