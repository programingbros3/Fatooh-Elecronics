// أنواع وحدة المبيعات بجهة الـ renderer - مطابقة لما بيرجعه electron/main/ipc/sales.ipc.ts
// (مكرّرة عن قصد، متل src/types/inventory.ts: src و electron مشروعين TypeScript منفصلين)
//
// PriceType و PaymentMethod بتيجي من src/types/shared.ts حصرًا - ممنوع إعادة تعريفهم هون
import type { PriceType, PaymentMethod } from './shared'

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
  discount_amount?: number
}

export interface CreateReturnItemData {
  item_id: number
  quantity: number
}
