import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { requireAuthenticatedSession } from '../auth/session'
import { BusinessError } from './errors'
import type { IpcResult } from './types'

// خطأ لمنطق العمل (مثل حذف صنف مرتبط بفاتورة) — رسالته تصل للمستخدم كما هي دون تحويل
export { BusinessError } from './errors'

// رسالة افتراضية لأي خطأ غير متوقع أو غير معروف
const FALLBACK_MESSAGE = 'حدث خطأ غير متوقع، حاول مرة أخرى'

// تعيين قيود UNIQUE (بصيغة "الجدول.العمود") إلى رسائل عربية مفهومة للمستخدم
// أي عضو بالفريق بيضيف عمود UNIQUE جديد لازم يضيف سطر هون، وإلا رح تنعرض FALLBACK_MESSAGE
const UNIQUE_CONSTRAINT_MESSAGES: Record<string, string> = {
  'items.barcode': 'الباركود مستخدم مسبقًا',
  'categories.name': 'اسم الفئة مستخدم مسبقًا',
  'invoices.invoice_number': 'رقم الفاتورة مستخدم مسبقًا',
  'daily_cash_counts.count_date': 'تم إغلاق الجرد لهذا اليوم مسبقًا'
}

// يستخرج "الجدول.العمود" من رسالة better-sqlite3 القياسية:
// "UNIQUE constraint failed: items.barcode"
function extractUniqueConstraintKey(message: string): string | null {
  const match = message.match(/UNIQUE constraint failed:\s*(\w+\.\w+)/)
  return match ? match[1] : null
}

// يحوّل أي خطأ تقني (SqliteError أو غيره) لرسالة عربية واضحة للمستخدم
// بدون تسريب تفاصيل تقنية متل رسائل SQLite الخام أو أسماء الجداول/الأعمدة
function toArabicErrorMessage(error: unknown): string {
  if (error instanceof BusinessError) {
    return error.message
  }
  if (error instanceof Error) {
    const constraintKey = extractUniqueConstraintKey(error.message)
    if (constraintKey && UNIQUE_CONSTRAINT_MESSAGES[constraintKey]) {
      return UNIQUE_CONSTRAINT_MESSAGES[constraintKey]
    }
  }
  return FALLBACK_MESSAGE
}

// يغلّف أي IPC handler: بينفذ المنطق، ولو نجح بيرجع { success: true, data }
// ولو صار استثناء (خطأ قاعدة بيانات مثلًا) بيرجع { success: false, error } برسالة عربية واضحة
// بدل ما يكسر التطبيق أو يسرّب رسالة تقنية للمستخدم
// معظم الوحدات متزامنة (better-sqlite3)، لكن قنوات reports:exportPdf/exportExcel محتاجة
// عمليات async (dialog، BrowserWindow) - الحمولة الزائدة (overload) الثانية تغطي هالحالة
// بنفس العقد بالضبط (IpcResult واحد بالنجاح أو الفشل)، بدل ما تُنشأ نسخة موازية من الدالة
export function handleIpc<T>(fn: () => Promise<T>): Promise<IpcResult<T>>
export function handleIpc<T>(fn: () => T): IpcResult<T>
export function handleIpc<T>(fn: () => T | Promise<T>): IpcResult<T> | Promise<IpcResult<T>> {
  try {
    const result = fn()
    if (result instanceof Promise) {
      return result.then(
        (data): IpcResult<T> => ({ success: true, data }),
        (error): IpcResult<T> => ({ success: false, error: toArabicErrorMessage(error) })
      )
    }
    return { success: true, data: result }
  } catch (error) {
    return { success: false, error: toArabicErrorMessage(error) }
  }
}

type ProtectedListener = (event: IpcMainInvokeEvent, ...args: any[]) => any

// نقطة التسجيل الوحيدة للقنوات المحمية. التحقق يحدث قبل تشغيل callback نفسه، وبالتالي
// لا تستطيع قناة قراءة أو كتابة لمس قاعدة البيانات إذا لم توجد جلسة main-process صالحة.
export function registerProtectedIpc(channel: string, listener: ProtectedListener): void {
  ipcMain.handle(channel, (event, ...args) => {
    try {
      requireAuthenticatedSession(event)
      return listener(event, ...args)
    } catch (error) {
      return handleIpc<never>(() => {
        throw error
      })
    }
  })
}
