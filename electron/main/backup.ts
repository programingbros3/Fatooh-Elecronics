import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import Database from 'better-sqlite3'
import { BusinessError } from './ipc/helpers'

// منطق النسخ الاحتياطي الفعلي (نسخ الملفات + الكتابة على backups_log).
//
// 🧭 لماذا ملف بـ main/ لا بـ ipc/؟ لأن هذا المنطق يُستدعى من مسارين مختلفين:
// قناة IPC يدوية (backup.ipc.ts) والإقلاع التلقائي (index.ts) - و`ipcMain.handle`
// ما بينتادى من موديول تاني بالـ main process. نفس نمط electron/main/utils/warranty.ts:
// المنطق القابل لإعادة الاستخدام بره ipc/، وملف ipc/ غلاف رفيع فوقه.
//
// 🔒 القاعدة الحاكمة لهذا الملف: المقصدان (محلي و OneDrive) **مستقلان تمامًا**.
// كل تشغيل بيكتب صفّين بـ backups_log مهما صار - واحد لكل مقصد - وفشل أحدهما
// ما بيمنع الثاني ولا بيرمي استثناء يوقف العملية كلها.

export type BackupType = 'auto' | 'manual'
export type BackupDestination = 'local' | 'onedrive'
export type BackupStatus = 'success' | 'failed'

// صف backups_log كما هو بالمخطط - location هو المقصد لا مسار الملف
export interface BackupLogEntry {
  id: number
  backup_type: BackupType
  location: BackupDestination
  status: BackupStatus
  file_path: string | null
  error_message: string | null
  created_at: string
}

// نتيجة محاولة مقصد واحد - نفس محتوى الصف المكتوب، بلا id/تاريخ
export interface BackupAttemptResult {
  destination: BackupDestination
  status: BackupStatus
  filePath: string | null
  errorMessage: string | null
}

// آخر N محاولة + آخر نجاح لكل مقصد. آخر نجاح يُقرأ باستعلام مستقل لا من قائمة
// entries المقصوصة، وإلا صار "آخر نسخة ناجحة" بيختفي من الواجهة لمجرد إن آخر عشر
// محاولات كلها فاشلة.
export interface BackupHistory {
  entries: BackupLogEntry[]
  lastLocalSuccessAt: string | null
  lastOneDriveSuccessAt: string | null
}

export interface BackupRunResult {
  type: BackupType
  local: BackupAttemptResult
  onedrive: BackupAttemptResult
  history: BackupHistory
}

const DEFAULT_HISTORY_LIMIT = 10
const MAX_HISTORY_LIMIT = 200

// مجلد فرعي خاص بالتطبيق داخل OneDrive - بالإنجليزية عمدًا لأن مزامنة OneDrive
// بتتعامل مع أسماء المجلدات كما هي، والاسم العربي بينكتب بمسار محلي بترميز مختلف
const ONEDRIVE_SUBFOLDER = path.join('FatoohElectronics', 'backups')

// مجلد النسخ المحلي: دايمًا تحت userData حتى بوضع التطوير (حيث shop.db بجذر المشروع)،
// لأنه المجلد الوحيد المضمون بقاءه بعد التحديث/إعادة التثبيت
function localBackupsDir(): string {
  return path.join(app.getPath('userData'), 'backups')
}

// مسار مجلد OneDrive المحلي على الجهاز. ويندوز بيضبط %OneDrive% لحساب OneDrive
// النشط، و OneDriveConsumer/OneDriveCommercial للحسابين الشخصي والتجاري لما يكونا
// مثبَّتين سوا. الرجوع لـ homedir()/OneDrive آخر محاولة للمسار القياسي.
//
// FATOOH_ONEDRIVE_DIR: تجاوز صريح **للتحقق فقط** (نفس سابقة AUTH_LOCKOUT_DURATION_MS
// بـ auth.ipc.ts). لما يكون مضبوطًا بيصير هو المسار الوحيد بلا أي رجوع للمرشحين
// التانيين - هيك بيقدر سكربت التحقق يحاكي غياب OneDrive بضبطه على مسار غير موجود.
// يُقرأ لحظة الاستدعاء لا لحظة الاستيراد حتى يقدر السكربت يغيّره بين تشغيل وتشغيل.
function resolveOneDriveDir(): string {
  const override = process.env['FATOOH_ONEDRIVE_DIR']
  const candidates = override
    ? [override]
    : [
        process.env['OneDrive'],
        process.env['OneDriveConsumer'],
        process.env['OneDriveCommercial'],
        path.join(os.homedir(), 'OneDrive')
      ]

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate
    }
  }

  throw new BusinessError(
    'ما لقينا مجلد OneDrive على الجهاز - تأكد إنه مثبَّت ومسجَّل دخول. النسخة المحلية انحفظت عادي.'
  )
}

function pad(value: number): string {
  return value.toString().padStart(2, '0')
}

// اسم الملف بطابع زمني محلي مقروء: shop-backup-2026-07-28_14-05-33.db
function backupFileName(now: Date): string {
  const stamp =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
  return `shop-backup-${stamp}.db`
}

// الطابع الزمني بدقة الثانية، فنسختان بنفس الثانية (نسخة يدوية مضغوطة مرتين بسرعة)
// كانتا رح تدعسا بعض بصمت. لاحقة رقمية بتضمن إن كل صف بالسجل إله ملف خاص فيه.
function uniqueFilePath(dir: string, fileName: string): string {
  const extension = path.extname(fileName)
  const base = path.basename(fileName, extension)

  let candidate = path.join(dir, fileName)
  let counter = 1
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base}-${counter}${extension}`)
    counter += 1
  }
  return candidate
}

// رسالة الفشل المخزَّنة بالسجل: رسائل BusinessError عربية ومكتوبة للمستخدم فتُحفظ كما هي،
// وأي خطأ غير متوقع بينحفظ برسالة عامة وبينطبع خامًا بالـ console - نفس قاعدة helpers.ts
// (ما بنسرّب نص تقني للواجهة)، لأن جدول السجل هذا معروض بالواجهة مباشرة.
function toBackupErrorMessage(error: unknown, context: string): string {
  if (error instanceof BusinessError) return error.message
  console.error(`[backup] ${context}:`, error)
  return 'تعذّرت النسخة الاحتياطية لسبب غير متوقع - راجع الفني'
}

function logAttempt(
  db: Database.Database,
  type: BackupType,
  attempt: BackupAttemptResult
): void {
  db.prepare(
    `INSERT INTO backups_log (backup_type, location, status, file_path, error_message)
     VALUES (?, ?, ?, ?, ?)`
  ).run(type, attempt.destination, attempt.status, attempt.filePath, attempt.errorMessage)
}

function lastSuccessAt(db: Database.Database, destination: BackupDestination): string | null {
  const row = db
    .prepare(
      `SELECT created_at FROM backups_log
       WHERE location = ? AND status = 'success'
       ORDER BY created_at DESC, id DESC LIMIT 1`
    )
    .get(destination) as { created_at: string } | undefined
  return row?.created_at ?? null
}

export function getBackupHistory(db: Database.Database, limit?: number): BackupHistory {
  const requested =
    typeof limit === 'number' && Number.isFinite(limit) ? Math.floor(limit) : DEFAULT_HISTORY_LIMIT
  const safeLimit = Math.min(Math.max(requested, 1), MAX_HISTORY_LIMIT)

  const entries = db
    .prepare('SELECT * FROM backups_log ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(safeLimit) as BackupLogEntry[]

  return {
    entries,
    lastLocalSuccessAt: lastSuccessAt(db, 'local'),
    lastOneDriveSuccessAt: lastSuccessAt(db, 'onedrive')
  }
}

// النسخة المحلية عبر db.backup(path) من better-sqlite3 نفسها، **لا نسخ ملف خام**.
// القاعدة تشتغل بوضع WAL، فنسخ shop.db وحده بينتج ملفًا ناقصًا (آخر المعاملات لسا
// بملف -wal)، ونسخ الثلاثة (db/-wal/-shm) بينتج لقطة غير متسقة لأنهم بينتنسخوا
// بلحظات مختلفة والكتابة شغالة. db.backup هي الطريقة الموثَّقة الوحيدة للحصول على
// نسخة متسقة أثناء تشغيل القاعدة - بتمشي على صفحات القاعدة بلقطة واحدة وبترجع Promise.
async function backupToLocal(db: Database.Database, now: Date): Promise<string> {
  const dir = localBackupsDir()
  fs.mkdirSync(dir, { recursive: true })

  const target = uniqueFilePath(dir, backupFileName(now))
  try {
    await db.backup(target)
    finalizeAndVerify(target)
  } catch (error) {
    // ما بنخلّي ملفًا ناقصًا أو تالفًا بمجلد النسخ: بيوقف هناك بحجم ملف واسم صحيح
    // فبيبيّن نسخة صالحة وهو مش هيك، والسجل بيقول إنها فشلت. الملف بينمسح والفشل
    // بينرمى للأعلى ليُسجَّل بصف المقصد المحلي.
    fs.rmSync(target, { force: true })
    throw error
  }
  return target
}

// خطوتان على ملف النسخة بعد إنشائه، بفتحة واحدة:
//
// 1) journal_mode = DELETE: db.backup بتنسخ صفحات القاعدة كما هي، فالنسخة بتورث
//    وضع WAL من الأصل - يعني أول ما حدا يفتحها بتولّد ملفَّي -wal و -shm بجانبها.
//    ملف نسخة احتياطية لازم يكون **ملفًا واحدًا مكتفيًا بذاته** ينتسخ على OneDrive
//    أو فلاشة بلا ملفات مرافقة. التحويل ما بيأثر على الاستعادة: connection.ts بيضبط
//    WAL بنفسه عند فتح shop.db.
// 2) integrity_check: النسخة تتفحّص نفسها لحظة إنشائها. نسخة تالفة تُسجَّل كفشل
//    صريح بالسجل بدل ما تضل مسجَّلة "ناجحة" ويكتشف صاحب المحل الحقيقة يوم يحتاجها.
function finalizeAndVerify(filePath: string): void {
  const copy = new Database(filePath, { fileMustExist: true })
  try {
    copy.pragma('journal_mode = DELETE')
    const integrity = copy.pragma('integrity_check', { simple: true })
    if (integrity !== 'ok') {
      throw new BusinessError('ملف النسخة الاحتياطية طلع تالف - ما انحفظت نسخة سليمة')
    }
  } finally {
    copy.close()
  }
}

// نسخة OneDrive = نسخ ملف عادي للنسخة المحلية الجاهزة، لا db.backup تانية:
// الملف المحلي أصلاً لقطة ثابتة مقفولة ما في حدا بيكتب عليها، وصار ملفًا واحدًا بلا
// -wal بعد finalizeAndVerify، فالنسخ الخام آمن هون (وأسرع، وبيضمن تطابق الملفين
// بايت ببايت). هاد هو الفرق: نسخ خام لملف حي = خطأ، نسخ خام للقطة جاهزة = صح.
function copyToOneDrive(localPath: string): string {
  const dir = path.join(resolveOneDriveDir(), ONEDRIVE_SUBFOLDER)
  fs.mkdirSync(dir, { recursive: true })

  const target = path.join(dir, path.basename(localPath))
  fs.copyFileSync(localPath, target)
  return target
}

function successAttempt(
  destination: BackupDestination,
  filePath: string
): BackupAttemptResult {
  return { destination, status: 'success', filePath, errorMessage: null }
}

function failedAttempt(
  destination: BackupDestination,
  errorMessage: string
): BackupAttemptResult {
  return { destination, status: 'failed', filePath: null, errorMessage }
}

// نقطة الدخول الوحيدة لعمل نسخة - يستدعيها المسار اليدوي (backup:runNow) والتلقائي سوا.
//
// 🔒 استقلالية المقصدين مطبَّقة هون بـ try/catch منفصلين: فشل OneDrive **لا** يُرمى
// للأعلى ولا يلمس نتيجة النسخة المحلية، والعكس صحيح. الاستثناء الوحيد الذي يخرج من
// هذه الدالة هو فشل الكتابة على backups_log نفسه (خطأ غير متوقع فعلاً).
export async function runBackup(db: Database.Database, type: BackupType): Promise<BackupRunResult> {
  const now = new Date()

  let local: BackupAttemptResult
  try {
    local = successAttempt('local', await backupToLocal(db, now))
  } catch (error) {
    local = failedAttempt('local', toBackupErrorMessage(error, 'local backup failed'))
  }
  logAttempt(db, type, local)

  // نسخة OneDrive نسخةٌ من الملف المحلي، فبلا ملف محلي ما في شي ينتسخ. بننسجّل الصف
  // بأي حال (كل تشغيل = صفّان) حتى يشوف المستخدم بالسجل ليش ما صارت نسخة OneDrive،
  // بدل ما يختفي المقصد من السجل بصمت.
  let onedrive: BackupAttemptResult
  if (local.status === 'failed' || local.filePath === null) {
    onedrive = failedAttempt(
      'onedrive',
      'ما انعملت نسخة OneDrive لأن النسخة المحلية نفسها فشلت - ما في ملف ينتسخ'
    )
  } else {
    try {
      onedrive = successAttempt('onedrive', copyToOneDrive(local.filePath))
    } catch (error) {
      onedrive = failedAttempt('onedrive', toBackupErrorMessage(error, 'onedrive copy failed'))
    }
  }
  logAttempt(db, type, onedrive)

  return { type, local, onedrive, history: getBackupHistory(db) }
}

// شرط النسخة التلقائية: نسخة **محلية** تلقائية ناجحة اليوم. المقصد المحلي وحده هو
// المعيار عمدًا - لو اشترطنا نجاح OneDrive كمان، جهاز بلا OneDrive كان رح يعيد النسخ
// كل إقلاع بلا فايدة. date('now') هو نفس مرجع التاريخ المستخدم بكل المشروع.
export function hasSuccessfulAutoBackupToday(db: Database.Database): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS found FROM backups_log
       WHERE backup_type = 'auto' AND location = 'local' AND status = 'success'
         AND date(created_at) = date('now')
       LIMIT 1`
    )
    .get() as { found: number } | undefined
  return row !== undefined
}

// تُستدعى من index.ts بعد تحميل النافذة - ما بتوقف الإقلاع ولا بترمي للأعلى إطلاقًا.
// بترجع null لو اليوم إله نسخة تلقائية ناجحة أصلاً (ما بتعمل شي)، أو نتيجة التشغيل.
export async function runAutoBackupIfNeeded(
  db: Database.Database
): Promise<BackupRunResult | null> {
  try {
    if (hasSuccessfulAutoBackupToday(db)) return null
    return await runBackup(db, 'auto')
  } catch (error) {
    console.error('[backup] auto backup failed:', error)
    return null
  }
}
