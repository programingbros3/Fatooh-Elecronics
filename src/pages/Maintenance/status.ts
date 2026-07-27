import type { BadgeVariant } from '../../components/shared/Badge'
import type { StatusFilterOption } from '../../components/shared/StatusFilterSelect'
import type { MaintenanceStatus } from '../../types/maintenance'
import type { PriceType, PaymentMethod, WarrantyUnit } from '../../types/shared'

// خرائط العرض الخاصة بوحدة الصيانة، بمكان واحد لأن القائمة والتفاصيل ومودال التسليم
// كلهم بيعرضوا نفس الحالات. Badge نفسه بيضل عام بدون أي معرفة بحالات الصيانة.
export const STATUS_LABEL: Record<MaintenanceStatus, string> = {
  in_progress: 'قيد التصليح',
  repaired: 'جاهز للتسليم',
  failed: 'تعذّر التصليح',
  delivered: 'مُسلَّم'
}

export const STATUS_VARIANT: Record<MaintenanceStatus, BadgeVariant> = {
  in_progress: 'warning',
  repaired: 'success',
  failed: 'danger',
  delivered: 'neutral'
}

export const STATUS_OPTIONS: StatusFilterOption<MaintenanceStatus>[] = (
  Object.keys(STATUS_LABEL) as MaintenanceStatus[]
).map((status) => ({ value: status, label: STATUS_LABEL[status] }))

// الحالات اللي بيقدر الموظف يحوّل الطلب إلها يدويًا.
// 'delivered' مش منها عن قصد: التسليم إله مساره الخاص لأنه بيلمس المبلغ والدفع وسجل transactions.
export const MANUAL_STATUS_OPTIONS: MaintenanceStatus[] = ['in_progress', 'repaired', 'failed']

export const PRICE_TYPE_LABEL: Record<PriceType, string> = {
  wholesale: 'جملة',
  retail: 'مفرد'
}

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'كاش',
  visa: 'فيزا'
}

export const WARRANTY_UNIT_LABEL: Record<WarrantyUnit, string> = {
  day: 'يوم',
  week: 'أسبوع',
  month: 'شهر',
  year: 'سنة'
}
