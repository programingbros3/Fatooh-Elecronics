// مرجع تنسيق موحّد للأسعار والتواريخ والكميات - يُستخدم بكل شاشات التطبيق
// (مخزون، مبيعات، صيانة، تقارير، جرد يومي) بدل ما كل شاشة تسوي تنسيقها الخاص

// TODO: تأكيد رمز/اسم العملة الفعلي مع الزبون (شيكل؟ دينار؟ دولار؟)
// مستخدمين "₪" مؤقتًا لحد ما يتأكد الفريق من العملة الفعلية
const CURRENCY_SYMBOL = '₪'

const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر'
]

function pad(value: number): string {
  return value.toString().padStart(2, '0')
}

// تفكيك يدوي لسلاسل "YYYY-MM-DD" (بدون وقت) كتوقيت محلي، لتفادي إن new Date(string)
// تفسّرها كـ UTC منتصف الليل فينزاح اليوم المعروض بالمناطق الزمنية السالبة عن UTC
function toDateObject(date: string | Date): Date {
  if (typeof date === 'string') {
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
    if (dateOnlyMatch) {
      const [, year, month, day] = dateOnlyMatch
      return new Date(Number(year), Number(month) - 1, Number(day))
    }
    return new Date(date)
  }
  return date
}

export function formatCurrency(amount: number): string {
  const trimmed = amount.toFixed(2).replace(/\.?0+$/, '')
  return `${trimmed} ${CURRENCY_SYMBOL}`
}

export function formatDate(date: string | Date, format: 'short' | 'long' = 'short'): string {
  const d = toDateObject(date)
  const day = d.getDate()
  const month = d.getMonth()
  const year = d.getFullYear()

  if (format === 'long') {
    return `${day} ${ARABIC_MONTHS[month]} ${year}`
  }
  return `${pad(day)}/${pad(month + 1)}/${year}`
}

export function formatDateTime(date: string | Date): string {
  const d = toDateObject(date)
  return `${formatDate(d, 'short')} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatQuantity(qty: number): string {
  return Math.round(qty).toString()
}
