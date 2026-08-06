// أنواع وحدة الصيانة بجهة الـ renderer - مطابقة لما بيرجعه electron/main/ipc/maintenance.ipc.ts
// (مكرّرة عن قصد، متل src/types/sales.ts: src و electron مشروعين TypeScript منفصلين)
//
// PriceType و PaymentMethod و Warranty بتيجي من src/types/shared.ts حصرًا - ممنوع إعادة تعريفهم هون
import type { PriceType, PaymentMethod, Warranty } from './shared'

// نفس القيم المسموحة بـ CHECK على maintenance_requests.status بالمخطط
export type MaintenanceStatus = 'in_progress' | 'repaired' | 'failed' | 'delivered'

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

// صف جدول warranties كما هو (snake_case)، مقابل شكل Warranty الواجهي بـ shared.ts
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
  price?: number
  notes?: string | null
  linked_item_id?: number | null
  linked_item_quantity?: number | null
}

// مدخلات الضمان: المدة ووحدتها بس - تاريخ البدء بيحدده السيرفر لحظة التسليم
export type CreateWarrantyData = Pick<Warranty, 'durationValue' | 'durationUnit'>

export interface DeliverMaintenanceData {
  final_amount: number
  payment_method: PaymentMethod
  warranty?: CreateWarrantyData | null
}
