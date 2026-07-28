// حساب تاريخ انتهاء الضمان - مشترك بين sales.ipc.ts وmaintenance.ipc.ts حتى ما يتكرر
// مرتين جوّا الـ main process (كان معرَّفاً فقط بـ maintenance.ipc.ts قبل ما تحتاجه المبيعات).
// التكرار الوحيد المتبقي المقصود هو مع src/utils/warranty.ts، لأن main process لا يستورد
// من src (مشروعان منفصلان) - انظر "تنبيه" أعلى ذاك الملف.
export type WarrantyUnit = 'day' | 'week' | 'month' | 'year'

// مدخلات الضمان من الواجهة: المدة ووحدتها بس.
// تاريخ البدء بيتحدد بالسيرفر لحظة الحفظ، وتاريخ الانتهاء محسوب منه - ما بينبعثوا من الواجهة.
export interface CreateWarrantyData {
  durationValue: number
  durationUnit: WarrantyUnit
}

export const WARRANTY_UNITS: readonly WarrantyUnit[] = ['day', 'week', 'month', 'year']

// نفس منطق src/utils/warranty.ts حرفياً (setMonth/setFullYear لا ضرب بعدد أيام تقريبي)
// بيشتغل على تاريخ بصيغة YYYY-MM-DD وبيرجع نفس الصيغة، فبتنقرأ محليًا بالواجهة بدون انزياح يوم
export function computeWarrantyEndDate(startDate: string, warranty: CreateWarrantyData): string {
  const [year, month, day] = startDate.split('-').map(Number)
  const end = new Date(year, month - 1, day)

  switch (warranty.durationUnit) {
    case 'day':
      end.setDate(end.getDate() + warranty.durationValue)
      break
    case 'week':
      end.setDate(end.getDate() + warranty.durationValue * 7)
      break
    case 'month':
      end.setMonth(end.getMonth() + warranty.durationValue)
      break
    case 'year':
      end.setFullYear(end.getFullYear() + warranty.durationValue)
      break
  }

  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`
}
