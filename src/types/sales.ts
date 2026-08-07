// أنواع وحدة المبيعات بجهة الـ renderer - مطابقة لما بيرجعه electron/main/ipc/sales.ipc.ts
// (مكرّرة عن قصد، متل src/types/inventory.ts: src و electron مشروعين TypeScript منفصلين)
//
// PriceType و PaymentMethod و Warranty بتيجي من src/types/shared.ts حصرًا - ممنوع إعادة تعريفهم هون
import type { PriceType, PaymentMethod, Warranty } from './shared'

// صف جدول warranties كما هو (snake_case)، مقابل شكل Warranty الواجهي بـ shared.ts.
// نسخة مستقلة عن WarrantyRecord بـ src/types/maintenance.ts عن قصد: مسار ضمان المبيعات
// (invoice_item_id) منفصل تمامًا عن مسار الصيانة (maintenance_request_id)، ووحدة المبيعات
// ما بتستورد من وحدة الصيانة ولا العكس - انظر "الفصل بين المسارين" بالسمري.
export interface WarrantyRecord {
  id: number
  source_type: 'sale' | 'maintenance'
  invoice_item_id: number | null
  maintenance_operation_id: number | null
  maintenance_request_id: number | null
  duration_value: number
  duration_unit: Warranty['durationUnit']
  start_date: string
  end_date: string
}

// تحويل صف الضمان لشكل Warranty المشترك، حتى تشتغل عليه
// getWarrantyStatus / getWarrantyRemaining من src/utils/warranty.ts بدون حساب تواريخ يدوي
export function toWarranty(record: WarrantyRecord): Warranty {
  return {
    durationValue: record.duration_value,
    durationUnit: record.duration_unit,
    startDate: record.start_date,
    endDate: record.end_date
  }
}

// مدخلات الضمان: المدة ووحدتها بس - تاريخ البدء بيحدده السيرفر لحظة إنشاء الفاتورة
export type CreateWarrantyData = Pick<Warranty, 'durationValue' | 'durationUnit'>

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

// بند فاتورة كما يُعرض بشاشة التفاصيل: اسم الصنف + الكمية المرتجعة منه سابقًا + ضمانه إن وُجد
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
  discount_amount?: number
}

export interface CreateReturnItemData {
  item_id: number
  quantity: number
}
