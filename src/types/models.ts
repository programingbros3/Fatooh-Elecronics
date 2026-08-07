// أنواع TypeScript المقابلة لجداول قاعدة البيانات (schema.sql)
// ملاحظة: كل الحقول تعكس شكل الصف كما يعود من better-sqlite3 (snake_case)

export type PriceType = 'wholesale' | 'retail'
export type PaymentMethod = 'cash' | 'visa'
export type MaintenanceStatus = 'in_progress' | 'repaired' | 'failed' | 'delivered'
export type WarrantySourceType = 'sale' | 'maintenance'
export type DurationUnit = 'day' | 'week' | 'month' | 'year'
export type BackupType = 'auto' | 'manual'
export type BackupDestination = 'local' | 'onedrive'
export type BackupStatus = 'success' | 'failed'
export type TransactionType = 'sale' | 'return' | 'maintenance_delivery'

// حالة الصنف المحسوبة ديناميكيًا (غير مخزنة بقاعدة البيانات)
export type ItemStatus = 'available' | 'low' | 'out_of_stock'

export interface User {
  id: number
  full_name: string
  is_active: number
  created_at: string
}

export interface Category {
  id: number
  name: string
}

export interface Item {
  id: number
  barcode: string | null
  name: string
  category_id: number | null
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

export interface MaintenanceRequest {
  id: number
  customer_name: string | null
  customer_phone: string | null
  device_name: string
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

export interface Warranty {
  id: number
  source_type: WarrantySourceType
  invoice_item_id: number | null
  maintenance_operation_id: number | null
  duration_value: number
  duration_unit: DurationUnit
  start_date: string
  end_date: string
}

export interface DailyCashCount {
  id: number
  count_date: string
  opening_cash: number
  expected_cash: number | null
  actual_cash: number | null
  expected_visa: number | null
  actual_visa: number | null
  difference_cash: number | null
  difference_visa: number | null
  note: string | null
  opened_by: number | null
  opened_at: string | null
  closed_by: number | null
  closed_at: string | null
  edited_by: number | null
  edited_at: string | null
}

export interface CashWithdrawal {
  id: number
  daily_cash_count_id: number
  amount: number
  reason: string | null
  created_at: string
}

// location = المقصد لا مسار الملف؛ file_path و error_message يتبادلان الحضور حسب status
// (انظر "Backup System" بالسمري و src/types/backup.ts للأشكال المستخدمة بالواجهة)
export interface BackupLog {
  id: number
  backup_type: BackupType
  location: BackupDestination
  status: BackupStatus
  file_path: string | null
  error_message: string | null
  created_at: string
}

export interface Setting {
  key: string
  value: string | null
}

// السجل الموحّد لكل عملية بيع/إرجاع/تسليم صيانة - أساس حساب "المتوقع" بالجرد اليومي
export interface Transaction {
  id: number
  type: TransactionType
  amount: number
  payment_method: PaymentMethod
  reference_id: number | null
  daily_cash_count_id: number | null
  created_at: string
}
