// مفاهيم مشتركة بين وحدة المبيعات ووحدة الصيانة - تُعرَّف مرة واحدة هون
// وتُستخدم من الطرفين، بدل ما كل وحدة تعيد تعريف نفس النوع لحالها.
//
// PriceType وPaymentMethod نفس القيم الموجودة أصلًا بشكل صفوف قاعدة البيانات
// بـ src/types/models.ts، فبنعيد تصديرها من هون بدل ما نكرر تعريفها بمكانين
// ممكن يختلفوا عن بعض بالمستقبل.
export type { PriceType, PaymentMethod } from './models'

// وحدة مدة الضمان (يوم/أسبوع/شهر/سنة)
export type WarrantyUnit = 'day' | 'week' | 'month' | 'year'

// شكل الضمان المستخدم بشاشات البيع والصيانة (المخزون المؤقت بالفورم قبل الحفظ).
// ملاحظة: هاد مختلف عن Warranty بـ models.ts (اللي هو شكل صف قاعدة البيانات
// الكامل بحقول id/source_type/... بصيغة snake_case) - هاد الشكل هون أبسط
// ومخصص لبناء وعرض الضمان بالواجهة (فورم البيع وفورم الصيانة) قبل ما يترسل للـ IPC.
export interface Warranty {
  durationValue: number
  durationUnit: WarrantyUnit
  startDate: string // ISO date
  endDate: string // ISO date persisted by the main process; source of truth for validity
}
