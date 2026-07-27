import { ipcMain } from 'electron'
import bcrypt from 'bcrypt'
import type Database from 'better-sqlite3'
import { handleIpc } from './helpers'

// ⚠️ ملاحظة أمنية - اقرأها قبل أي تعديل على هذا الملف:
// بتاريخ 2026-07-27 انكشف إن هذا الملف كان بيقارن كلمة السر بثابت مكتوب بالكود
// (LOGIN_PASSWORD = '123') بدل ما يتحقق من جدول users. الثغرة انزرعت بـ commit da6e9ba
// (مش موجودة بالنسخة الأصلية a8aed8b اللي كانت تستخدم bcrypt صح)، وانكشفت صدفة
// أثناء كتابة اختبار E2E لموديول الصيانة لما فشل الدخول بكلمة السر الموثّقة.
// القاعدة: التحقق الوحيد المسموح هو مطابقة bcrypt مع password_hash من جدول users.
// ممنوع منعًا باتًا أي ثابت كلمة سر أو مسار تحقق بديل، ولو "مؤقتًا للتطوير".

interface UserRow {
  id: number
  username: string
  password_hash: string
  full_name: string
  is_active: number
}

export interface AuthUser {
  id: number
  username: string
  full_name: string
}

export interface LoginResult {
  success: boolean
  user?: AuthUser
  message?: string
}

// رسالة واحدة لكل حالات الفشل (اسم غير موجود / حساب معطّل / كلمة سر خاطئة) عن قصد:
// لو فرّقنا الرسائل بينكشف للمهاجم إن اسم المستخدم موجود أصلاً فيسهل تخمين الباقي
const INVALID_CREDENTIALS_MESSAGE = 'اسم المستخدم أو كلمة السر غير صحيحة'

// هاش وهمي بصيغة bcrypt صحيحة، منستخدمه لما ما نلاقي المستخدم حتى يضل زمن الرد
// متقارب مع حالة المستخدم الموجود، فما ينكشف وجود الاسم من فرق التوقيت.
// بينحسب مرة وحدة عند أول استدعاء (مش عند تحميل الملف) حتى ما نبطّئ إقلاع التطبيق.
let dummyHash: string | null = null
function equalizeTiming(password: string): void {
  if (!dummyHash) dummyHash = bcrypt.hashSync('placeholder-never-matches', 10)
  bcrypt.compareSync(password, dummyHash)
}

// bcrypt.compareSync (مش compare غير المتزامنة) لأن handleIpc بالمشروع كله متزامن،
// متل better-sqlite3 - تحويله لغير متزامن بيمس كل وحدات المشروع مش هذا الملف بس
function login(db: Database.Database, username: string, password: string): LoginResult {
  if (typeof username !== 'string' || typeof password !== 'string') {
    return { success: false, message: INVALID_CREDENTIALS_MESSAGE }
  }

  const trimmedUsername = username.trim()
  if (!trimmedUsername || !password) {
    return { success: false, message: INVALID_CREDENTIALS_MESSAGE }
  }

  const row = db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(trimmedUsername) as UserRow | undefined

  if (!row || !row.is_active) {
    equalizeTiming(password)
    return { success: false, message: INVALID_CREDENTIALS_MESSAGE }
  }

  if (!bcrypt.compareSync(password, row.password_hash)) {
    return { success: false, message: INVALID_CREDENTIALS_MESSAGE }
  }

  // ما بيرجع password_hash للـ renderer إطلاقًا - بس الحقول اللي بتلزم الواجهة
  return {
    success: true,
    user: { id: row.id, username: row.username, full_name: row.full_name }
  }
}

export function registerAuthIpc(db: Database.Database): void {
  ipcMain.handle(
    'auth:login',
    (_event, { username, password }: { username: string; password: string }) =>
      handleIpc<LoginResult>(() => login(db, username, password))
  )
}
