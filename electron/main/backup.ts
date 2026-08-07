import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import Database from 'better-sqlite3'
import { BusinessError } from './ipc/helpers'
import {
  beginDatabaseOperationShutdown,
  getActiveDatabaseOperation,
  getDatabaseOperationState,
  runDatabaseOperation
} from './operationCoordinator'
import {
  businessDayUtcBounds,
  businessDateForInstant,
  getShopTimezone,
  zonedDateTimeParts
} from './domain/time'
import { logDiagnostic } from './diagnostics'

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

// حالة مسار وجهة واحدة كما تُعرض بشاشة الإعدادات: المسار المخصَّص المحفوظ إن وُجد
// (null يعني "افتراضي")، المسار الفعلي الذي ستُكتب فيه النسخة القادمة، ورسالة عربية
// لو تعذّر تحديد/الوصول لهذا المسار حاليًا (مجلد محلي مخصَّص مفصول، أو OneDrive غير مكتشَف)
export interface BackupDestinationPathInfo {
  customDir: string | null
  effectiveDir: string | null
  unavailableReason: string | null
}

export interface BackupPathsConfig {
  local: BackupDestinationPathInfo
  onedrive: BackupDestinationPathInfo
}

const DEFAULT_HISTORY_LIMIT = 10
const MAX_HISTORY_LIMIT = 200

// عدد النسخ الناجحة المحتفَظ بملفاتها لكل مقصد على حدة - أكتر من هيك تُحذف الملفات
// (تبقى صفوفها بـ backups_log كأرشيف، فقط file_path يصير NULL - انظر pruneOldBackups
// تحت). بلا هذا الحد، الملفات كانت رح تتراكم بلا نهاية بـ userData/backups وOneDrive
// (فجوة موثَّقة بـ"Recommended Next Steps" بالسمري).
//
// FATOOH_BACKUP_RETENTION_COUNT: تجاوز صريح **للتحقق فقط**، نفس سابقة
// FATOOH_ONEDRIVE_DIR/AUTH_LOCKOUT_DURATION_MS - يُقرأ لحظة كل استدعاء لا لحظة
// الاستيراد، حتى يقدر backup-verify.cjs يختبر التنظيف بعدد نسخ صغير بدل 30 نسخة فعلية.
const DEFAULT_RETENTION_COUNT = 30

function retentionCount(): number {
  const override = Number(process.env['FATOOH_BACKUP_RETENTION_COUNT'])
  return Number.isInteger(override) && override > 0 ? override : DEFAULT_RETENTION_COUNT
}

// مفاتيح جدول settings لمسارَي الوجهتين المختارين يدويًا من شاشة الإعدادات - كلاهما
// اختياري تمامًا: غيابهما يعني الاعتماد على السلوك الافتراضي (userData/backups محليًا،
// والكشف التلقائي لـ OneDrive) تمامًا كما كان قبل إضافة هذا الخيار.
const LOCAL_DIR_SETTING_KEY = 'backup_local_dir'
const ONEDRIVE_DIR_SETTING_KEY = 'backup_onedrive_dir'

function getSetting(db: Database.Database, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

function setSetting(db: Database.Database, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value)
}

function clearSetting(db: Database.Database, key: string): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(key)
}

function settingKeyFor(destination: BackupDestination): string {
  return destination === 'local' ? LOCAL_DIR_SETTING_KEY : ONEDRIVE_DIR_SETTING_KEY
}

// المستخدم يختار مجلدًا موجودًا فعليًا عبر dialog.showOpenDialog (راجع backup.ipc.ts)،
// لكن الحفظ باقٍ بجدول settings لحظة الاختيار - لو انقلع القرص الخارجي/OneDrive لاحقًا
// (أو الفولدر انمسح)، أفضل ما نعمله وقت النسخة الفعلية هو رسالة فشل واضحة، لا إعادة
// إنشاء مجلد فارغ بصمت بمسار قد يكون غير مقصود (نفس فلسفة رسالة فشل OneDrive أدناه)
function assertExistingDirectory(dir: string, errorMessage: string): void {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new BusinessError(errorMessage)
  }
}

// مجلد فرعي خاص بالتطبيق داخل OneDrive - بالإنجليزية عمدًا لأن مزامنة OneDrive
// بتتعامل مع أسماء المجلدات كما هي، والاسم العربي بينكتب بمسار محلي بترميز مختلف
const ONEDRIVE_SUBFOLDER = path.join('FatoohElectronics', 'backups')

// المجلد المحلي الافتراضي: دايمًا تحت userData حتى بوضع التطوير (حيث shop.db بجذر
// المشروع)، لأنه المجلد الوحيد المضمون بقاءه بعد التحديث/إعادة التثبيت
function defaultLocalBackupsDir(): string {
  return path.join(app.getPath('userData'), 'backups')
}

// لو المستخدم اختار مجلدًا محليًا من شاشة الإعدادات، الملفات تُكتب بداخله *مباشرة* -
// بلا مجلد فرعي إضافي (بعكس الافتراضي) لأنه هو نفسه المسار اللي اختاره كوجهة حفظ صريحة
function localBackupsDir(db: Database.Database): string {
  const custom = getSetting(db, LOCAL_DIR_SETTING_KEY)
  if (custom) {
    assertExistingDirectory(
      custom,
      'مجلد النسخ المحلي المختار من الإعدادات غير موجود حاليًا - تأكد إنه متصل (قرص خارجي؟) أو اختر مجلدًا آخر من شاشة الإعدادات'
    )
    return custom
  }
  return defaultLocalBackupsDir()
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
function backupFileName(now: Date, timezone: string): string {
  const parts = zonedDateTimeParts(now, timezone)
  const stamp =
    `${parts.year}-${pad(parts.month)}-${pad(parts.day)}` +
    `_${pad(parts.hour)}-${pad(parts.minute)}-${pad(parts.second)}`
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
  logDiagnostic('error', `backup.${context}`, error)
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
async function backupToLocal(db: Database.Database, now: Date, timezone: string): Promise<string> {
  const dir = localBackupsDir(db)
  fs.mkdirSync(dir, { recursive: true })

  const target = uniqueFilePath(dir, backupFileName(now, timezone))
  const partial = `${target}.partial`
  try {
    await db.backup(partial)
    finalizeAndVerify(partial)
    fs.chmodSync(partial, 0o600)
    fs.renameSync(partial, target)
  } catch (error) {
    // ما بنخلّي ملفًا ناقصًا أو تالفًا بمجلد النسخ: بيوقف هناك بحجم ملف واسم صحيح
    // فبيبيّن نسخة صالحة وهو مش هيك، والسجل بيقول إنها فشلت. الملف بينمسح والفشل
    // بينرمى للأعلى ليُسجَّل بصف المقصد المحلي.
    fs.rmSync(partial, { force: true })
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

// مجلد وجهة "القرص السحابي" الفعلي لتشغيل واحد: FATOOH_ONEDRIVE_DIR (تجاوز الاختبار)
// له الأولوية القصوى كما كان دومًا، ثم مجلد مختار يدويًا من شاشة الإعدادات (settings)
// إن وُجد - ويُستخدم *مباشرة* بلا مجلد فرعي إضافي لنفس سبب localBackupsDir أعلاه، وإلا
// الكشف التلقائي القديم (resolveOneDriveDir) بمجلده الفرعي الثابت ONEDRIVE_SUBFOLDER.
function oneDriveTargetDir(db: Database.Database): string {
  if (process.env['FATOOH_ONEDRIVE_DIR']) {
    return path.join(resolveOneDriveDir(), ONEDRIVE_SUBFOLDER)
  }

  const custom = getSetting(db, ONEDRIVE_DIR_SETTING_KEY)
  if (custom) {
    assertExistingDirectory(
      custom,
      'المجلد السحابي المختار من الإعدادات غير موجود حاليًا - تأكد إنه متصل أو اختر مجلدًا آخر من شاشة الإعدادات'
    )
    return custom
  }

  return path.join(resolveOneDriveDir(), ONEDRIVE_SUBFOLDER)
}

// نسخة القرص السحابي = نسخ ملف عادي للنسخة المحلية الجاهزة، لا db.backup تانية:
// الملف المحلي أصلاً لقطة ثابتة مقفولة ما في حدا بيكتب عليها، وصار ملفًا واحدًا بلا
// -wal بعد finalizeAndVerify، فالنسخ الخام آمن هون (وأسرع، وبيضمن تطابق الملفين
// بايت ببايت). هاد هو الفرق: نسخ خام لملف حي = خطأ، نسخ خام للقطة جاهزة = صح.
//
// 🔒 uniqueFilePath هون كمان لا path.join خام: تنظيف retention بيحذف ملفات محلية قديمة
// أثناء تشغيلات متتالية سريعة (نفس الثانية)، فبيحرّر اسمها بمجلد النسخ المحلي - وتشغيل
// لاحق بنفس الثانية ممكن ياخد بالضبط نفس الاسم محليًا. بلا uniqueFilePath هون، هذا الاسم
// المُعاد استخدامه كان رح يدعس صمتًا على ملف onedrive **أقدم** لسا صفه بـbackups_log
// موجود (لسا ما انصفَّر)، وبعدين تنظيف ذاك الصف القديم كان رح يحذف الملف (اللي صار فعليًا
// محتوى الملف الجديد) - نسخة "محتفَظ بها" تختفي من القرص بصمت رغم إن صفها سليم.
function copyToOneDrive(db: Database.Database, localPath: string): string {
  const dir = oneDriveTargetDir(db)
  fs.mkdirSync(dir, { recursive: true })

  const target = uniqueFilePath(dir, path.basename(localPath))
  const partial = `${target}.partial`
  try {
    fs.copyFileSync(localPath, partial)
    finalizeAndVerify(partial)
    fs.chmodSync(partial, 0o600)
    fs.renameSync(partial, target)
  } catch (error) {
    fs.rmSync(partial, { force: true })
    throw error
  }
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

// يحذف ملفات النسخ الناجحة الأقدم من آخر retentionCount() لمقصد معيّن، ويصفّر
// file_path لصفوفها بالسجل - **لا يحذف الصفوف نفسها**، يبقى backups_log أرشيفًا كاملاً
// حتى بعد حذف الملف (نفس ما بيعرضه backup:getHistory اليوم: title الصف بس، والقيمة
// null فيه أصلاً معالَجة بالواجهة - `entry.file_path ?? undefined`).
//
// كل مقصد يُنظَّف لحاله بنداء مستقل - نفس استقلالية local/onedrive بكل مكان تاني
// بهذا الملف: امتلاء OneDrive أو نجاحه/فشله ما بيأثر على تنظيف المقصد المحلي والعكس.
//
// أي خطأ حذف (ملف مقفول، صلاحيات...) بيُبلَع هون ويكمل للصف التالي - التنظيف "أفضل جهد"،
// ما لازم يوقف أو يفشّل عملية النسخ نفسها (فشل تنظيف قديم أخف بكثير من فشل نسخة اليوم).
function pruneOldBackups(db: Database.Database, destination: BackupDestination): void {
  const stale = db
    .prepare(
      `SELECT id, file_path FROM backups_log
       WHERE location = ? AND status = 'success' AND file_path IS NOT NULL
       ORDER BY created_at DESC, id DESC
       LIMIT -1 OFFSET ?`
    )
    .all(destination, retentionCount()) as { id: number; file_path: string }[]

  for (const row of stale) {
    try {
      fs.rmSync(row.file_path, { force: true })
    } catch (error) {
      logDiagnostic('warn', 'backup.prune_failed', error)
      continue
    }
    db.prepare('UPDATE backups_log SET file_path = NULL WHERE id = ?').run(row.id)
  }
}

// نقطة الدخول الوحيدة لعمل نسخة - يستدعيها المسار اليدوي (backup:runNow) والتلقائي سوا.
//
// 🔒 استقلالية المقصدين مطبَّقة هون بـ try/catch منفصلين: فشل OneDrive **لا** يُرمى
// للأعلى ولا يلمس نتيجة النسخة المحلية، والعكس صحيح. الاستثناء الوحيد الذي يخرج من
// هذه الدالة هو فشل الكتابة على backups_log نفسه (خطأ غير متوقع فعلاً).
export async function executeBackup(db: Database.Database, type: BackupType): Promise<BackupRunResult> {
  const now = new Date()
  const timezone = getShopTimezone(db)

  let local: BackupAttemptResult
  try {
    local = successAttempt('local', await backupToLocal(db, now, timezone))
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
      onedrive = successAttempt('onedrive', copyToOneDrive(db, local.filePath))
    } catch (error) {
      onedrive = failedAttempt('onedrive', toBackupErrorMessage(error, 'onedrive copy failed'))
    }
  }
  logAttempt(db, type, onedrive)

  // تنظيف ما بعد النسخ - بعد تسجيل صفّي هذا التشغيل، حتى تحسب retentionCount() هذا
  // التشغيل نفسه ضمن المحتفَظ به. مقيَّد بنجاح كل مقصد لحاله (انظر تعليق pruneOldBackups).
  if (local.status === 'success') pruneOldBackups(db, 'local')
  if (onedrive.status === 'success') pruneOldBackups(db, 'onedrive')

  return { type, local, onedrive, history: getBackupHistory(db) }
}

export function getActiveBackup(): Promise<BackupRunResult> | null {
  return getDatabaseOperationState() === 'backing_up'
    ? (getActiveDatabaseOperation() as Promise<BackupRunResult>)
    : null
}

export function beginBackupShutdown(): void {
  beginDatabaseOperationShutdown()
}

export function runBackup(db: Database.Database, type: BackupType): Promise<BackupRunResult> {
  return runDatabaseOperation('backing_up', () => executeBackup(db, type), {
    reuseIfSame: true
  })
}

export function cleanupOrphanBackupPartials(db: Database.Database): void {
  const directories = new Set<string>()
  try {
    directories.add(localBackupsDir(db))
  } catch (error) {
    logDiagnostic('warn', 'backup.partial_cleanup_local_destination', error)
  }
  try {
    directories.add(oneDriveTargetDir(db))
  } catch {
    // الوجهة الثانوية اختيارية وقد لا تكون متاحة على هذا الجهاز.
  }

  for (const directory of directories) {
    if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) continue
    for (const name of fs.readdirSync(directory)) {
      if (!name.startsWith('shop-backup-') || !name.endsWith('.db.partial')) continue
      try {
        fs.rmSync(path.join(directory, name), { force: true })
      } catch (error) {
        logDiagnostic('warn', 'backup.partial_cleanup_failed', error)
      }
    }
  }
}

// شرط النسخة التلقائية: نسخة **محلية** تلقائية ناجحة اليوم. المقصد المحلي وحده هو
// المعيار عمدًا - لو اشترطنا نجاح OneDrive كمان، جهاز بلا OneDrive كان رح يعيد النسخ
// كل إقلاع بلا فايدة. date('now') هو نفس مرجع التاريخ المستخدم بكل المشروع.
export function hasSuccessfulAutoBackupToday(
  db: Database.Database,
  instant: Date = new Date()
): boolean {
  const timezone = getShopTimezone(db)
  const businessDate = businessDateForInstant(instant, timezone)
  const { startUtc, endUtcExclusive } = businessDayUtcBounds(businessDate, timezone)
  const row = db
    .prepare(
      `SELECT 1 AS found FROM backups_log
       WHERE backup_type = 'auto' AND location = 'local' AND status = 'success'
         AND created_at >= ? AND created_at < ?
       LIMIT 1`
    )
    .get(startUtc, endUtcExclusive) as { found: number } | undefined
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
    logDiagnostic('error', 'backup.automatic_failed', error)
    return null
  }
}

// نسخة "لا تكسر" من oneDriveTargetDir لعرض حالة المسار بشاشة الإعدادات - لا تُرمى منها
// أي رسالة، فقط تتحول لـ unavailableReason
function tryOneDriveTargetDir(db: Database.Database): { dir: string | null; error: string | null } {
  try {
    return { dir: oneDriveTargetDir(db), error: null }
  } catch (error) {
    return {
      dir: null,
      error: error instanceof BusinessError ? error.message : 'تعذّر تحديد المجلد السحابي'
    }
  }
}

// قراءة صرفة لحالة مساري النسخ الاحتياطي الحاليين - تستهلكها شاشة الإعدادات لعرض
// المسار الفعّال لكل وجهة وما إذا كان أحدهما غير متاح حاليًا، بلا تنفيذ أي نسخة فعلية
export function getBackupPathsConfig(db: Database.Database): BackupPathsConfig {
  const customLocal = getSetting(db, LOCAL_DIR_SETTING_KEY)
  const localUnavailable =
    customLocal !== null && !(fs.existsSync(customLocal) && fs.statSync(customLocal).isDirectory())

  const customOneDrive = getSetting(db, ONEDRIVE_DIR_SETTING_KEY)
  const { dir: effectiveOneDrive, error: oneDriveError } = tryOneDriveTargetDir(db)

  return {
    local: {
      customDir: customLocal,
      effectiveDir: customLocal ?? defaultLocalBackupsDir(),
      unavailableReason: localUnavailable
        ? 'مجلد النسخ المحلي المختار غير موجود حاليًا - تأكد إنه متصل أو اختر مجلدًا آخر'
        : null
    },
    onedrive: {
      customDir: customOneDrive,
      effectiveDir: effectiveOneDrive,
      unavailableReason: oneDriveError
    }
  }
}

// حفظ مجلد مختار يدويًا (من dialog.showOpenDialog بـ backup.ipc.ts) كوجهة مخصَّصة لمقصد
// معيّن - لا تحقق هون من وجود المجلد لأنه جاء أصلاً من حوار نظام التشغيل الذي لا يسمح
// باختيار مسار غير موجود، والتحقق الفعلي وقت الاستخدام بـ localBackupsDir/oneDriveTargetDir
export function setBackupDestinationDir(
  db: Database.Database,
  destination: BackupDestination,
  dir: string
): void {
  setSetting(db, settingKeyFor(destination), dir)
}

// إرجاع مقصد لسلوكه الافتراضي (userData/backups محليًا، الكشف التلقائي لـ OneDrive)
export function clearBackupDestinationDir(db: Database.Database, destination: BackupDestination): void {
  clearSetting(db, settingKeyFor(destination))
}
