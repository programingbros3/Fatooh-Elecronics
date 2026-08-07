import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import bcrypt from 'bcrypt'
import type Database from 'better-sqlite3'
import { handleIpc, BusinessError, registerProtectedIpc } from './helpers'
import {
  clearAuthenticatedSession,
  createAuthenticatedSession,
  requireAuthenticatedSession,
  requireTrustedMainFrame
} from '../auth/session'
import { recordAuditEvent } from '../domain/audit'

// ⚠️ ملاحظة أمنية - اقرأها قبل أي تعديل على هذا الملف:
// بتاريخ 2026-07-27 انكشف إن هذا الملف كان بيقارن كلمة السر بثابت مكتوب بالكود
// (LOGIN_PASSWORD = '123') بدل ما يتحقق من جدول users. الثغرة انزرعت بـ commit da6e9ba
// (مش موجودة بالنسخة الأصلية a8aed8b اللي كانت تستخدم bcrypt صح)، وانكشفت صدفة
// أثناء كتابة اختبار E2E لموديول الصيانة لما فشل الدخول بكلمة السر الموثّقة.
// القاعدة: التحقق الوحيد المسموح هو مطابقة bcrypt مع password_hash من جدول users.
// ممنوع منعًا باتًا أي ثابت كلمة سر أو مسار تحقق بديل، ولو "مؤقتًا للتطوير".

interface UserRow {
  id: number
  password_hash: string
  full_name: string
  is_active: number
}

export interface AuthUser {
  id: number
  full_name: string
}

export interface LoginResult {
  success: boolean
  user?: AuthUser
  message?: string
}

// رسالة واحدة لكل حالات الفشل (حساب غير فعّال / كلمة سر خاطئة) عن قصد
const INVALID_CREDENTIALS_MESSAGE = 'كلمة السر غير صحيحة'

// قفل مؤقت بعد محاولات فاشلة متتالية - يعالج "لا يوجد تحديد لعدد محاولات الدخول"
// من مخاطر Security incident المتبقية بالسمري. عدّاد بذاكرة العملية فقط (module-level)،
// مش بقاعدة البيانات: الجلسة أصلاً بالذاكرة وتنتهي بإغلاق التطبيق (نفس القرار الموثّق
// بالسمري)، وهذا تطبيق Electron process واحد بمستخدم فعّال واحد - عدّاد بالذاكرة كافٍ
// ولا داعي لتعقيده بـ IPC إضافي أو صف بقاعدة البيانات.
const MAX_FAILED_ATTEMPTS = 5
// مدة القفل قابلة للتجاوز عبر AUTH_LOCKOUT_DURATION_MS فقط لتسريع اختبار E2E
// (e2e-temp.cjs بيضبطها لثوانٍ قليلة قبل ما يطلب الحزمة اللي فيها هذا الملف،
// لأن القيمة تُقرأ مرة وحدة لحظة تحميل الموديول). بالإنتاج المتغيّر غير مضبوط
// فبترجع القيمة الافتراضية 60 ثانية دايمًا.
const LOCKOUT_DURATION_MS = Number(process.env.AUTH_LOCKOUT_DURATION_MS) || 60_000

let failedAttempts = 0
let lockedUntil = 0 // epoch ms؛ 0 يعني ما في قفل حالي

// أي محاولة فاشلة (كلمة سر فاضية/خاطئة أو ما في حساب فعّال) بتزيد العدّاد.
// عند الوصول لـ MAX_FAILED_ATTEMPTS بيتفعّل القفل ويترصفر العدّاد، فبتبلش دورة جديدة
// من الصفر بعد انتهاء مدة القفل - مش قفل ينمدد مع كل محاولة إضافية أثناءه.
function registerFailedAttempt(): void {
  failedAttempts += 1
  if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
    lockedUntil = Date.now() + LOCKOUT_DURATION_MS
    failedAttempts = 0
  }
}

function registerSuccessfulAttempt(): void {
  failedAttempts = 0
  lockedUntil = 0
}

// وقت متبقي تقريبي بصيغة عربية مفهومة - بدون أي تفصيل تقني (لا عدّاد، لا IP، لا حالة حساب)
function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(1, Math.ceil(ms / 1000))
  if (totalSeconds < 60) {
    return totalSeconds === 1 ? 'ثانية وحدة' : `${totalSeconds} ثواني`
  }
  const minutes = Math.ceil(totalSeconds / 60)
  return minutes === 1 ? 'دقيقة' : `${minutes} دقايق`
}

function lockoutMessage(msRemaining: number): string {
  return `تم قفل الدخول مؤقتًا، حاول بعد ${formatRemaining(msRemaining)}`
}

// هاش وهمي بصيغة bcrypt صحيحة، منستخدمه لما ما نلاقي حساب فعّال حتى يضل زمن الرد
// متقارب مع حالة الحساب الموجود، فما ينكشف شي من فرق التوقيت.
// بينحسب مرة وحدة عند أول استدعاء (مش عند تحميل الملف) حتى ما نبطّئ إقلاع التطبيق.
let dummyHash: string | null = null
function equalizeTiming(password: string): void {
  if (!dummyHash) dummyHash = bcrypt.hashSync('placeholder-never-matches', 10)
  bcrypt.compareSync(password, dummyHash)
}

// تعدد المستخدمين: شاشة الدخول تبقى بحقل كلمة سر واحد بلا اسم مستخدم (نفس الواجهة
// بالضبط)، لكن بيّتحقّق مقابل *كل* الحسابات الفعّالة بدل حساب واحد بـ LIMIT 1 - أول
// تطابق bcrypt بيحدّد هوية الداخل. هيك محل فيه أكتر من موظف كل واحد كلمة سره الخاصة،
// وconsumers created_by (الفواتير، الصيانة، الجرد اليومي) بيسجّلوا هوية حقيقية بدل ما
// يكونوا دايمًا المستخدم رقم 1. لا شاشة إدارة حسابات بالواجهة حاليًا (أُزيلت بطلب صريح)،
// فعمليًا حساب واحد فقط هو الموجود اليوم (المزروع بـ migrate.ts) - لكن منطق التحقق هون
// يبقى صحيحًا لو أُضيف حساب ثانٍ يدويًا مستقبلاً.
//
// بصمة توقيت: كلمة سر خاطئة بتاخد وقت يتناسب مع عدد الحسابات الفعّالة (بدل حساب واحد
// ثابت). هاد مش تسريب جديد فعليًا: عدد الحسابات الفعّالة مش سرّ، وكل محاولة خاطئة -
// بغضّ النظر عن كلمة السر المُدخلة - بتفحص نفس عدد الحسابات بنفس الطريقة، فما في فرق
// زمني بين كلمة سر "قريبة" وأخرى بعيدة.
//
// bcrypt.compareSync (مش compare غير المتزامنة) لأن handleIpc بالمشروع كله متزامن،
// متل better-sqlite3 - تحويله لغير متزامن بيمس كل وحدات المشروع مش هذا الملف بس
function login(db: Database.Database, password: unknown): LoginResult {
  const now = Date.now()
  if (lockedUntil > now) {
    return { success: false, message: lockoutMessage(lockedUntil - now) }
  }

  if (typeof password !== 'string' || !password) {
    registerFailedAttempt()
    return { success: false, message: INVALID_CREDENTIALS_MESSAGE }
  }

  const rows = db.prepare('SELECT * FROM users WHERE is_active = 1').all() as UserRow[]

  if (rows.length === 0) {
    equalizeTiming(password)
    registerFailedAttempt()
    return { success: false, message: INVALID_CREDENTIALS_MESSAGE }
  }

  const matched = rows.find((row) => bcrypt.compareSync(password, row.password_hash))

  if (!matched) {
    registerFailedAttempt()
    return { success: false, message: INVALID_CREDENTIALS_MESSAGE }
  }

  registerSuccessfulAttempt()

  // ما بيرجع password_hash للـ renderer إطلاقًا - بس الحقول اللي بتلزم الواجهة
  return {
    success: true,
    user: { id: matched.id, full_name: matched.full_name }
  }
}

const MIN_PASSWORD_LENGTH = 4
const BCRYPT_ROUNDS = 10

// تغيير كلمة سر الحساب الحالي من شاشة الإعدادات - بلا طلب كلمة السر القديمة (نفس
// قرار المشروع: لا أدوار/صلاحيات متفاوتة، فمن يصل لهذه الشاشة أصلاً مسجَّل دخول
// للنظام كله). `id` يأتي من جلسة الـ main process الموثوقة، ولا يُقبل من الـ renderer
// إطلاقًا - ما في شاشة إدارة حسابات تسمح بتغيير كلمة سر حساب آخر.
function changePassword(db: Database.Database, id: number, newPassword: string): void {
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new BusinessError(`كلمة السر لازم تكون ${MIN_PASSWORD_LENGTH} حروف أو أكثر`)
  }

  const passwordHash = bcrypt.hashSync(newPassword, BCRYPT_ROUNDS)
  db.transaction(() => {
    const result = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, id)
    if (result.changes === 0) throw new BusinessError('المستخدم غير موجود')
    recordAuditEvent(db, {
      entityType: 'user',
      entityId: id,
      action: 'password_changed',
      // لا الهاش القديم ولا الجديد يدخل سجل التدقيق.
      after: { passwordChanged: true },
      actorUserId: id
    })
  })()
}

export function registerAuthIpc(db: Database.Database): void {
  ipcMain.handle(
    'auth:login',
    (event, payload: unknown) =>
      handleIpc<LoginResult>(() => {
        requireTrustedMainFrame(event)
        clearAuthenticatedSession(event)
        const password =
          typeof payload === 'object' && payload !== null
            ? (payload as { password?: unknown }).password
            : undefined
        const result = login(db, password)
        if (result.success && result.user) createAuthenticatedSession(event, result.user)
        return result
      })
  )

  registerProtectedIpc('auth:logout', (event: IpcMainInvokeEvent) =>
    handleIpc<void>(() => clearAuthenticatedSession(event))
  )

  registerProtectedIpc('auth:changePassword', (event: IpcMainInvokeEvent, newPassword: string) =>
    handleIpc<void>(() => {
      const session = requireAuthenticatedSession(event)
      changePassword(db, session.userId, newPassword)
    })
  )
}
