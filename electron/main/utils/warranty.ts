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

function daysInUtcMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
}

// نفس منطق src/utils/warranty.ts حرفياً (setMonth/setFullYear لا ضرب بعدد أيام تقريبي)
// بيشتغل على تاريخ بصيغة YYYY-MM-DD وبيرجع نفس الصيغة، فبتنقرأ محليًا بالواجهة بدون انزياح يوم
export function computeWarrantyEndDate(startDate: string, warranty: CreateWarrantyData): string {
  const [year, month, day] = startDate.split('-').map(Number)
  const end = new Date(Date.UTC(year, month - 1, day))

  switch (warranty.durationUnit) {
    case 'day':
      end.setUTCDate(end.getUTCDate() + warranty.durationValue)
      break
    case 'week':
      end.setUTCDate(end.getUTCDate() + warranty.durationValue * 7)
      break
    case 'month':
      {
        const targetMonth = month - 1 + warranty.durationValue
        const targetYear = year + Math.floor(targetMonth / 12)
        const normalizedMonth = ((targetMonth % 12) + 12) % 12
        end.setUTCFullYear(targetYear, normalizedMonth, Math.min(day, daysInUtcMonth(targetYear, normalizedMonth)))
      }
      break
    case 'year':
      {
        const targetYear = year + warranty.durationValue
        end.setUTCFullYear(targetYear, month - 1, Math.min(day, daysInUtcMonth(targetYear, month - 1)))
      }
      break
  }

  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${end.getUTCFullYear()}-${pad(end.getUTCMonth() + 1)}-${pad(end.getUTCDate())}`
}
