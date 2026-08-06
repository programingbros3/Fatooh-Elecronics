// سكربت تحقق يدوي لنظام النسخ الاحتياطي - بنفس بنية dailycash-verify.cjs بالضبط
// (تطبيق Electron فعلي، نفس preload/renderer المبنيين، نفس runMigrations/registerIpcHandlers
// ومنطق backup.ts من الكود المصدري، قاعدة بيانات ملف مؤقتة جديدة لا تلمس shop.db).
//
// التشغيل (بعد npm run build):
//   ./node_modules/.bin/electron ./backup-verify.cjs
//
// ما يتحقق منه:
//  1) أعمدة backups_log الفعلية بعد المايغريشن الحقيقي (مع الأعمدة الجديدة).
//  2) نسخة تلقائية عند إقلاع وهمي: صفّان (محلي + OneDrive)، ملفان فعليان، وعدم
//     تكرارها بنفس اليوم عند إقلاع ثانٍ.
//  3) ملف النسخة المحلي قاعدة SQLite سليمة فعلاً: integrity_check + صفوف مكتوبة
//     قبل النسخ موجودة داخلها (رغم وضع WAL وبلا ملف -wal مرافق)، وصف كُتب بعد
//     النسخ غير موجود - أي أنها لقطة متسقة لا بايتات.
//  4) نسخة يدوية بالضغط الفعلي على الزر بالواجهة.
//  5) محاكاة غياب مسار OneDrive: النسخة المحلية تنجح وتُسجَّل، وفشل OneDrive وحده
//     يُسجَّل برسالة عربية دقيقة - المقصدان مستقلان.
//  6) الاتجاه المعاكس: فشل النسخة المحلية نفسها بينما OneDrive متوفر - صفّان لا صف،
//     رسالة عامة بلا نص تقني، وبلا ملف يتيم بمجلد النسخ.
//  7) سياسة تنظيف النسخ القديمة (retention): تجاوز الحد بيحذف الملفات الأقدم فعليًا عن
//     القرص لكل مقصد على حدة، بيصفّر file_path لصفوفها بـ backups_log بلا حذف الصفوف
//     نفسها، وgetHistory ما بينكسر على صف مُنظَّف.
//  8) مسارات مخصَّصة من شاشة الإعدادات (getBackupPathsConfig/setBackupDestinationDir/
//     clearBackupDestinationDir): مجلد محلي مخصَّص يُستخدم مباشرة بلا مجلد فرعي، مجلد
//     قرص سحابي مخصَّص كذلك، مجلد مخصَّص محذوف من القرص يُسجَّل فشلاً برسالة واضحة،
//     والإرجاع للافتراضي يعيد السلوك القديم تمامًا.
//  9) نسخة تلقائية تُطلَق فور إقفال جرد اليوم (dailyCash:closeDay) بمعزل تام عن
//     hasSuccessfulAutoBackupToday - تصير حتى لو صارت نسخة تلقائية أصلاً اليوم.

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const repo = __dirname
const bundleDir = path.join(repo, '.e2e-tmp')
fs.mkdirSync(bundleDir, { recursive: true })
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-backup-out-'))
const Database = require(path.join(repo, 'node_modules/better-sqlite3'))
const esbuild = require(path.join(repo, 'node_modules/esbuild'))

// النسخ المحلية بتنكتب تحت app.getPath('userData') - بنحوّله لمجلد مؤقت حتى ما يلوّث
// مجلد بيانات التطبيق الحقيقي على الجهاز. لازم قبل أي استدعاء لمنطق النسخ.
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-backup-userdata-'))
app.setPath('userData', userDataDir)
const localBackupsDir = path.join(userDataDir, 'backups')

// مجلد OneDrive المحاكى (موجود فعلاً) ومسار غير موجود لمحاكاة غياب OneDrive.
// الاتنين بيتضبطوا عبر FATOOH_ONEDRIVE_DIR اللي بيقرأه backup.ts لحظة كل استدعاء.
const fakeOneDrive = fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-backup-onedrive-'))
const missingOneDrive = path.join(os.tmpdir(), 'fatooh-onedrive-does-not-exist-' + Date.now())
const oneDriveBackupsDir = path.join(fakeOneDrive, 'FatoohElectronics', 'backups')

const results = []
function check(label, condition, extra) {
  results.push({ label, ok: !!condition, extra })
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${extra ? ` -> ${extra}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const rawSqlPlugin = {
  name: 'raw-sql',
  setup(build) {
    build.onResolve({ filter: /\.sql\?raw$/ }, (args) => ({
      path: path.resolve(args.resolveDir, args.path.replace(/\?raw$/, '')),
      namespace: 'raw-sql'
    }))
    build.onLoad({ filter: /.*/, namespace: 'raw-sql' }, (args) => ({
      contents: `export default ${JSON.stringify(fs.readFileSync(args.path, 'utf8'))}`,
      loader: 'js'
    }))
  }
}

async function bundle(entry, outfile) {
  await esbuild.build({
    entryPoints: [path.join(repo, entry)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron', 'better-sqlite3', 'bcrypt'],
    plugins: [rawSqlPlugin],
    outfile: path.join(bundleDir, outfile)
  })
  return require(path.join(bundleDir, outfile))
}

async function evaluate(win, src) {
  return win.webContents.executeJavaScript(`(async () => { ${src} })()`)
}

async function waitFor(win, expr, label, timeout = 20000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const ok = await evaluate(win, `try { return !!(${expr}) } catch (e) { return false }`)
    if (ok) return
    await sleep(150)
  }
  throw new Error(`انتهت المهلة بانتظار: ${label}`)
}

const HELPERS = `
window.__e2e = {
  byText: (text, sel) => [...document.querySelectorAll(sel || 'button')]
    .find((el) => el.textContent.trim() === text),
  hasText: (text) => document.body.innerText.includes(text),
  setValue: (el, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
};
true;
`

function listFiles(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []
}

// ملفات النسخ وحدها بلا أي ملفات مرافقة - لو ظهر -wal/-shm بيمسكه الفحص المخصص له
function listBackupFiles(dir) {
  return listFiles(dir).filter((f) => f.endsWith('.db'))
}

// يفتح ملف النسخة كقاعدة بيانات فعلية للقراءة فقط ويتحقق من سلامتها ومحتواها
function inspectBackupFile(filePath) {
  const copy = new Database(filePath, { readonly: true, fileMustExist: true })
  try {
    const integrity = copy.pragma('integrity_check', { simple: true })
    const items = copy.prepare('SELECT name FROM items ORDER BY id').all().map((r) => r.name)
    const users = copy.prepare('SELECT COUNT(*) c FROM users').get().c
    const tables = copy
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => r.name)
    return { integrity, items, users, tables }
  } finally {
    copy.close()
  }
}

async function run() {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-backup-')), 'shop.db')
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  const { runMigrations } = await bundle('electron/main/db/migrate.ts', 'migrate.bundle.js')
  const { registerIpcHandlers } = await bundle('electron/main/ipc/index.ts', 'ipc.bundle.js')
  const backup = await bundle('electron/main/backup.ts', 'backup.bundle.js')

  runMigrations(db)

  // ================= 1) أعمدة backups_log الفعلية بعد المايغريشن =================
  const cols = db.prepare('PRAGMA table_info(backups_log)').all()
  const colNames = cols.map((c) => c.name)
  const expectedCols = [
    'id', 'backup_type', 'location', 'status', 'file_path', 'error_message', 'created_at'
  ]
  check(
    'backups_log فيه كل الأعمدة المطلوبة بلا أي عمود زائد',
    expectedCols.every((c) => colNames.includes(c)) && colNames.length === expectedCols.length,
    colNames.join(',')
  )
  check(
    'العمودان الجديدان nullable (إضافة آمنة عبر ADDED_COLUMNS)',
    cols.find((c) => c.name === 'file_path').notnull === 0 &&
      cols.find((c) => c.name === 'error_message').notnull === 0
  )

  // نفس الأعمدة لازم تنضاف كمان على قاعدة قديمة عندها الجدول بتعريفه الأصلي -
  // هاد بالضبط الفخ اللي ADDED_COLUMNS موجودة لأجله
  const legacyPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-legacy-')), 'old.db')
  const legacyDb = new Database(legacyPath)
  legacyDb.exec(`CREATE TABLE backups_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_type TEXT NOT NULL CHECK(backup_type IN ('auto','manual')),
      location TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('success','failed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`)
  runMigrations(legacyDb)
  const legacyCols = legacyDb.prepare('PRAGMA table_info(backups_log)').all().map((c) => c.name)
  check(
    'قاعدة قديمة عندها الجدول بتعريفه الأصلي بتاخد العمودين الجديدين عبر ADDED_COLUMNS',
    legacyCols.includes('file_path') && legacyCols.includes('error_message'),
    legacyCols.join(',')
  )
  legacyDb.close()

  // ---- بيانات معروفة مسبقًا لنتأكد إنها موجودة جوّا ملف النسخة ----
  db.prepare(
    `INSERT INTO items (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('صنف قبل النسخ', 1, 10, 20, 30, 5, 1)`
  ).run()

  registerIpcHandlers(db)

  // ================= 2) نسخة تلقائية عند إقلاع وهمي =================
  process.env.FATOOH_ONEDRIVE_DIR = fakeOneDrive

  check(
    'قبل أي نسخ: ما في نسخة تلقائية ناجحة اليوم',
    backup.hasSuccessfulAutoBackupToday(db) === false
  )

  const autoResult = await backup.runAutoBackupIfNeeded(db)
  check('الإقلاع الوهمي شغّل نسخة تلقائية فعلاً', autoResult !== null && autoResult.type === 'auto')
  check(
    'النسخة التلقائية نجحت بالمقصدين',
    autoResult.local.status === 'success' && autoResult.onedrive.status === 'success',
    `${autoResult.local.status}/${autoResult.onedrive.status}`
  )

  const autoRows = db.prepare('SELECT * FROM backups_log ORDER BY id').all()
  check(
    'تشغيل واحد = صفّان بـ backups_log (محلي + OneDrive) كلاهما auto/success',
    autoRows.length === 2 &&
      autoRows[0].backup_type === 'auto' && autoRows[0].location === 'local' &&
      autoRows[0].status === 'success' && autoRows[1].location === 'onedrive' &&
      autoRows[1].status === 'success',
    JSON.stringify(autoRows.map((r) => [r.backup_type, r.location, r.status]))
  )
  check(
    'صفوف النجاح فيها file_path و error_message فاضية',
    autoRows.every((r) => r.file_path && r.error_message === null),
    autoRows.map((r) => path.basename(r.file_path || '')).join(' | ')
  )

  const localFiles = listBackupFiles(localBackupsDir)
  const oneDriveFiles = listBackupFiles(oneDriveBackupsDir)
  check(
    `ملف النسخة المحلي موجود فعلاً تحت userData/backups`,
    localFiles.length === 1 && /^shop-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.db$/.test(localFiles[0]),
    localFiles.join(',')
  )
  check(
    'ملف النسخة انتسخ لمجلد OneDrive الفرعي الخاص بالتطبيق بنفس الاسم',
    oneDriveFiles.length === 1 && oneDriveFiles[0] === localFiles[0],
    `${oneDriveBackupsDir} -> ${oneDriveFiles.join(',')}`
  )
  check(
    'الملفان متطابقان بايت ببايت',
    fs.readFileSync(autoRows[0].file_path).equals(fs.readFileSync(autoRows[1].file_path))
  )

  // ---- صف يُكتب بعد النسخة، لازم ما يكون داخلها (إثبات إنها لقطة لحظتها) ----
  db.prepare(
    `INSERT INTO items (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('صنف بعد النسخ', 1, 10, 20, 30, 5, 1)`
  ).run()

  // ================= 3) ملف النسخة قاعدة SQLite سليمة لا بايتات =================
  const inspected = inspectBackupFile(autoRows[0].file_path)
  check('ملف النسخة المحلي بينفتح كقاعدة SQLite و integrity_check = ok', inspected.integrity === 'ok', String(inspected.integrity))
  check(
    'كل جداول المخطط موجودة داخل النسخة',
    ['users', 'items', 'invoices', 'transactions', 'backups_log', 'daily_cash_counts'].every((t) =>
      inspected.tables.includes(t)
    ),
    `${inspected.tables.length} جدول`
  )
  check(
    'صف مكتوب قبل النسخ موجود داخلها رغم وضع WAL وبلا أي ملف -wal مرافق',
    inspected.items.includes('صنف قبل النسخ') && inspected.users === 1,
    inspected.items.join(',')
  )
  check(
    'صف كُتب بعد النسخ غير موجود داخلها - لقطة لحظة النسخ لا ملف حي',
    !inspected.items.includes('صنف بعد النسخ')
  )
  // ملف واحد مكتفٍ بذاته: لا ملفات -wal/-shm خام انتسخت بجانبه، **ولا** ملف النسخة
  // نفسه ولّد مرافقات لما فتحناه فوق بـ inspectBackupFile - وهذا مباشرةً أثر
  // finalizeAndVerify (تحويل النسخة لوضع DELETE بعد إنشائها)
  check(
    'مجلد النسخ فيه ملفات .db بس - النسخة ملف واحد مكتفٍ بذاته حتى بعد فتحها',
    listFiles(localBackupsDir).every((f) => f.endsWith('.db')),
    listFiles(localBackupsDir).join(',')
  )
  check(
    'وضع journal للنسخة صار delete لا wal (فما بتولّد مرافقات عند أي فتح لاحق)',
    (() => {
      const copy = new Database(autoRows[0].file_path, { readonly: true, fileMustExist: true })
      const mode = copy.pragma('journal_mode', { simple: true })
      copy.close()
      return mode === 'delete'
    })()
  )
  const oneDriveInspected = inspectBackupFile(autoRows[1].file_path)
  check(
    'نسخة OneDrive كمان قاعدة سليمة قابلة للفتح',
    oneDriveInspected.integrity === 'ok' && oneDriveInspected.items.includes('صنف قبل النسخ')
  )

  // ---- إقلاع ثانٍ بنفس اليوم: ما بيعيد النسخ ----
  const secondAuto = await backup.runAutoBackupIfNeeded(db)
  check('إقلاع ثانٍ بنفس اليوم ما شغّل نسخة تانية (رجع null)', secondAuto === null)
  check(
    'وما انكتب أي صف إضافي بالسجل',
    db.prepare('SELECT COUNT(*) c FROM backups_log').get().c === 2
  )

  // ================= 4) نسخة يدوية بالضغط الفعلي على الزر بالواجهة =================
  const win = new BrowserWindow({
    width: 1400,
    height: 1000,
    show: false,
    webPreferences: {
      preload: path.join(repo, 'out/preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  await win.loadFile(path.join(repo, 'out/renderer/index.html'))
  await win.webContents.executeJavaScript(HELPERS)

  await waitFor(win, `document.querySelector('#password')`, 'حقل كلمة السر')
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#password'), 'admin123');
    document.querySelector('.login-submit').click();
    return true;
  `)
  await waitFor(win, `location.hash.includes('dashboard')`, 'الدخول للوحة الرئيسية')

  const settingsLinkExists = await evaluate(win, `
    return !!window.__e2e.byText('الإعدادات', '.sidebar__link');
  `)
  check('بند "الإعدادات" موجود بالشريط الجانبي بكل الشاشات', settingsLinkExists)

  await evaluate(win, `window.__e2e.byText('الإعدادات', '.sidebar__link').click(); return true;`)
  await waitFor(win, `document.querySelector('.backup__run-btn')`, 'شاشة الإعدادات - قسم النسخ الاحتياطي')

  const beforeManual = await evaluate(win, `
    return {
      lastLocal: document.querySelector('#backup-last-local').textContent.trim(),
      lastOneDrive: document.querySelector('#backup-last-onedrive').textContent.trim(),
      rows: document.querySelectorAll('.backup__row').length
    };
  `)
  check(
    'شاشة الإعدادات بتعرض آخر نسخة ناجحة لكل مقصد وصفَّي النسخة التلقائية',
    beforeManual.rows === 2 && beforeManual.lastLocal !== '—' && beforeManual.lastOneDrive !== '—',
    JSON.stringify(beforeManual)
  )

  await evaluate(win, `document.querySelector('.backup__run-btn').click(); return true;`)
  await waitFor(win, `document.querySelectorAll('.backup__row').length === 4`, 'صفوف النسخة اليدوية')

  const manualRows = db.prepare("SELECT * FROM backups_log WHERE backup_type='manual' ORDER BY id").all()
  check(
    'الضغط على "نسخ الآن" كتب صفَّي نسخة يدوية ناجحين (محلي + OneDrive)',
    manualRows.length === 2 && manualRows[0].location === 'local' &&
      manualRows[0].status === 'success' && manualRows[1].location === 'onedrive' &&
      manualRows[1].status === 'success',
    JSON.stringify(manualRows.map((r) => [r.location, r.status]))
  )
  check(
    'النسخة اليدوية ملف جديد مستقل عن ملف النسخة التلقائية (ما دعست عليه)',
    manualRows[0].file_path !== autoRows[0].file_path &&
      fs.existsSync(manualRows[0].file_path) && listBackupFiles(localBackupsDir).length === 2,
    listBackupFiles(localBackupsDir).join(',')
  )
  const manualInspected = inspectBackupFile(manualRows[0].file_path)
  check(
    'ملف النسخة اليدوية قاعدة سليمة وفيها الصف اللي انكتب بعد النسخة التلقائية',
    manualInspected.integrity === 'ok' && manualInspected.items.includes('صنف بعد النسخ')
  )

  const manualToasts = await evaluate(win, `
    return [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim());
  `)
  check(
    'توست نجاح لكل مقصد بعد النسخة اليدوية',
    manualToasts.some((t) => t.includes('المحلية')) && manualToasts.some((t) => t.includes('OneDrive')),
    manualToasts.join(' | ')
  )

  // ================= 5) محاكاة غياب مسار OneDrive =================
  // النسخة المحلية لازم تنجح وتُسجَّل، وفشل OneDrive وحده يُسجَّل برسالة دقيقة
  process.env.FATOOH_ONEDRIVE_DIR = missingOneDrive
  check('مسار OneDrive المحاكى فعلاً غير موجود', !fs.existsSync(missingOneDrive))

  const oneDriveFilesBefore = listBackupFiles(oneDriveBackupsDir)

  await evaluate(win, `document.querySelector('.backup__run-btn').click(); return true;`)
  await waitFor(win, `document.querySelectorAll('.backup__row').length === 6`, 'صفوف المحاولة بلا OneDrive')

  const failedRun = db.prepare('SELECT * FROM backups_log ORDER BY id').all().slice(-2)
  check(
    'رغم غياب OneDrive: النسخة المحلية نجحت وانسجّلت',
    failedRun[0].location === 'local' && failedRun[0].status === 'success' &&
      failedRun[0].file_path !== null && failedRun[0].error_message === null,
    JSON.stringify([failedRun[0].status, path.basename(failedRun[0].file_path || '')])
  )
  check(
    'وملف النسخة المحلي الثالث موجود وقاعدة سليمة',
    fs.existsSync(failedRun[0].file_path) &&
      inspectBackupFile(failedRun[0].file_path).integrity === 'ok' &&
      listBackupFiles(localBackupsDir).length === 3,
    listBackupFiles(localBackupsDir).join(',')
  )
  check(
    'فشل OneDrive انسجّل بصفه لحاله برسالة عربية دقيقة وبلا file_path',
    failedRun[1].location === 'onedrive' && failedRun[1].status === 'failed' &&
      failedRun[1].file_path === null &&
      failedRun[1].error_message.includes('ما لقينا مجلد OneDrive'),
    failedRun[1].error_message
  )
  check(
    'ما انكتب أي ملف جديد بمجلد OneDrive القديم',
    listBackupFiles(oneDriveBackupsDir).length === oneDriveFilesBefore.length,
    listBackupFiles(oneDriveBackupsDir).join(',')
  )

  const uiAfterFailure = await evaluate(win, `
    const rows = [...document.querySelectorAll('.backup__row')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()));
    const errorRows = [...document.querySelectorAll('.backup__error-row')]
      .map((tr) => tr.textContent.trim());
    return {
      firstRow: rows[0],
      secondRow: rows[1],
      errorRows,
      errorRowFollowsFailedRow: !!document.querySelector('.backup__row + .backup__error-row'),
      lastLocal: document.querySelector('#backup-last-local').textContent.trim(),
      lastOneDrive: document.querySelector('#backup-last-onedrive').textContent.trim(),
      toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent.trim())
    };
  `)
  check(
    'الواجهة بتعرض الفشل بشارة "فاشلة"، والنجاح المحلي بشارة "ناجحة" بنفس التشغيل',
    uiAfterFailure.firstRow.includes('فاشلة') && uiAfterFailure.firstRow.includes('OneDrive') &&
      uiAfterFailure.secondRow.includes('ناجحة') && uiAfterFailure.secondRow.includes('محلي'),
    JSON.stringify([uiAfterFailure.firstRow, uiAfterFailure.secondRow])
  )
  check(
    'سبب الفشل معروض كاملاً بسطر تحت صفه، وصفوف النجاح بلا سطر سبب',
    uiAfterFailure.errorRows.length === 1 &&
      uiAfterFailure.errorRows[0] === failedRun[1].error_message &&
      uiAfterFailure.errorRowFollowsFailedRow,
    uiAfterFailure.errorRows.join(' | ')
  )
  check(
    'توست خطأ لـ OneDrive وتوست نجاح للمحلي ظهرا معًا - لا رسالة فشل واحدة تخفي نجاح المحلي',
    uiAfterFailure.toasts.some((t) => t.includes('OneDrive')) &&
      uiAfterFailure.toasts.some((t) => t.includes('المحلية')),
    uiAfterFailure.toasts.join(' | ')
  )
  // "آخر نجاح" يُقرأ من الجدول كله لا من الصفوف المعروضة، فبيضل مثبَّتًا على آخر نجاح
  // فعلي لكل مقصد حتى لو المحاولات اللي بعده كلها فاشلة
  const lastSuccessAfterFailure = await evaluate(win, `return await window.api.backup.getHistory(2);`)
  check(
    '"آخر نسخة OneDrive ناجحة" ضل على صف النجاح اليدوي السابق بالضبط رغم الفشل الجديد',
    lastSuccessAfterFailure.data.lastOneDriveSuccessAt === manualRows[1].created_at,
    `${lastSuccessAfterFailure.data.lastOneDriveSuccessAt} vs ${manualRows[1].created_at}`
  )
  check(
    'بينما "آخر نسخة محلية ناجحة" تقدّم لصف النجاح المحلي الجديد',
    lastSuccessAfterFailure.data.lastLocalSuccessAt === failedRun[0].created_at,
    `${lastSuccessAfterFailure.data.lastLocalSuccessAt} vs ${failedRun[0].created_at}`
  )
  check(
    'والواجهة عارضة آخر نجاح لكل مقصد بلا شرطة',
    uiAfterFailure.lastLocal !== '—' && uiAfterFailure.lastOneDrive !== '—',
    `${uiAfterFailure.lastLocal} / ${uiAfterFailure.lastOneDrive}`
  )

  // رسالة الفشل أطول نص ممكن يظهر بالجدول - لازم تنقص بحاوية التمرير الخاصة فيها
  // (.backup__table-wrap) لا تمدّ عرض الصفحة كلها
  const overflow = await evaluate(win, `
    const wrap = document.querySelector('.backup__table-wrap');
    return { scrollWidth: wrap.scrollWidth, clientWidth: wrap.clientWidth };
  `)
  check(
    'جدول السجل ما بيطلّع تمرير أفقي للصفحة حتى مع أطول رسالة فشل',
    overflow.scrollWidth <= overflow.clientWidth + 1,
    `${overflow.scrollWidth} vs ${overflow.clientWidth}`
  )

  // ---- الغلاف نفسه نجح رغم فشل مقصد (استقلالية المقصدين على مستوى العقد) ----
  const runNowEnvelope = await evaluate(win, `return await window.api.backup.runNow();`)
  check(
    'backup:runNow بيرجع success=true رغم فشل OneDrive - النجاح معناه إن التشغيل تم لا إن المقصدين نجحا',
    runNowEnvelope.success === true && runNowEnvelope.data.local.status === 'success' &&
      runNowEnvelope.data.onedrive.status === 'failed',
    JSON.stringify([runNowEnvelope.success, runNowEnvelope.data.onedrive.errorMessage])
  )

  // ---- النسخة التلقائية لليوم ما بتتعاد رغم فشل OneDrive المتكرر ----
  check(
    'فشل OneDrive ما بيلغي اعتبار النسخة التلقائية اليومية منجَزة (المعيار = نسخة محلية تلقائية ناجحة)',
    backup.hasSuccessfulAutoBackupToday(db) === true &&
      (await backup.runAutoBackupIfNeeded(db)) === null
  )

  // ================= 6) فشل النسخة المحلية نفسها =================
  // مجلد النسخ المحلي بينحوّل لمسار مستحيل (تحت ملف عادي لا مجلد)، و OneDrive متوفر -
  // فالفشل محلي بحت. المطلوب إثباته: التشغيل ضل بيكتب صفّين، وصف OneDrive بيشرح إنه
  // ما انعمل لأن المصدر نفسه فشل، وما بيضل ملف يتيم بمجلد النسخ.
  process.env.FATOOH_ONEDRIVE_DIR = fakeOneDrive
  const blockerFile = path.join(scratch, 'not-a-directory')
  fs.writeFileSync(blockerFile, 'x')
  app.setPath('userData', path.join(blockerFile, 'inner'))
  const oneDriveBeforeLocalFailure = listBackupFiles(oneDriveBackupsDir)

  const localFailure = await backup.runBackup(db, 'manual')
  app.setPath('userData', userDataDir)

  check(
    'فشل النسخة المحلية انسجّل كفشل بصفه',
    localFailure.local.status === 'failed' && localFailure.local.filePath === null,
    localFailure.local.errorMessage
  )
  check(
    'ورسالته عامة بالعربي بلا أي نص تقني مسرَّب (قاعدة helpers.ts)',
    localFailure.local.errorMessage === 'تعذّرت النسخة الاحتياطية لسبب غير متوقع - راجع الفني',
    localFailure.local.errorMessage
  )
  check(
    'وصف OneDrive انكتب كمان بسبب صريح إنه ما في ملف ينتسخ (كل تشغيل صفّان)',
    localFailure.onedrive.status === 'failed' &&
      localFailure.onedrive.errorMessage.includes('النسخة المحلية نفسها فشلت'),
    localFailure.onedrive.errorMessage
  )
  check(
    'ما انكتب أي ملف بمجلد OneDrive رغم إنه متوفر - ما في مصدر ينتسخ',
    listBackupFiles(oneDriveBackupsDir).length === oneDriveBeforeLocalFailure.length
  )
  check(
    // أربع نسخ محلية ناجحة قبل هذه المحاولة (تلقائية + يدويتان بالزر + يدوية عبر الجسر)
    'وما ضل ملف يتيم بمجلد النسخ المحلي - ملفات النجاح الأربعة بس',
    listBackupFiles(localBackupsDir).length === 4 &&
      listFiles(localBackupsDir).every((f) => f.endsWith('.db')),
    listFiles(localBackupsDir).join(',')
  )

  // ---- قراءة السجل: الحد الأقصى والترتيب ----
  const history = await evaluate(win, `return await window.api.backup.getHistory(3);`)
  check(
    'backup:getHistory(3) بترجع آخر 3 محاولات بالترتيب من الأحدث',
    history.success === true && history.data.entries.length === 3 &&
      history.data.entries[0].id > history.data.entries[2].id,
    history.data.entries.map((e) => `${e.location}:${e.status}`).join(',')
  )
  check(
    'وبترجع آخر نجاح لكل مقصد مقروءًا من الجدول كله لا من الثلاثة المعروضة',
    history.data.lastLocalSuccessAt !== null && history.data.lastOneDriveSuccessAt !== null
  )

  // خمس تشغيلات بهذا السكربت (تلقائي، يدوي بالزر، يدوي بالزر بلا OneDrive، يدوي عبر
  // الجسر مباشرة، ويدوي بفشل محلي) × صفّين لكل تشغيل = 10 صفوف. ما في تشغيل خلّف صفًا واحدًا.
  const totalRows = db.prepare('SELECT COUNT(*) c FROM backups_log').get().c
  const runs = db
    .prepare('SELECT created_at, COUNT(*) c FROM backups_log GROUP BY backup_type, created_at')
    .all()
  check(
    'كل محاولة (تلقائية/يدوية، ناجحة/فاشلة، محلية/OneDrive) إلها صف - المجموع 10 من خمس تشغيلات',
    totalRows === 10,
    `${totalRows} صف`
  )
  check(
    'ما في تشغيل خلّف مقصدًا بلا صف - كل تشغيل صفّان',
    runs.every((r) => r.c % 2 === 0),
    JSON.stringify(runs.map((r) => r.c))
  )

  // ================= 7) سياسة تنظيف النسخ القديمة (retention) =================
  // FATOOH_BACKUP_RETENTION_COUNT بيُقرأ لحظة كل استدعاء (نفس نمط FATOOH_ONEDRIVE_DIR) -
  // بضبطه 3 هون بدل الافتراضي 30 حتى نقدر نختبر التنظيف بتشغيلات قليلة لا 30 نسخة فعلية.
  process.env.FATOOH_BACKUP_RETENTION_COUNT = '3'

  const localSuccessesBeforePrune = db
    .prepare("SELECT COUNT(*) c FROM backups_log WHERE location='local' AND status='success'")
    .get().c
  const totalRowsBeforePrune = db.prepare('SELECT COUNT(*) c FROM backups_log').get().c

  // ثلاث نسخ يدوية إضافية ناجحة على المقصدين معًا - كافية لتجاوز الحد 3 بغض النظر عن
  // عدد النسخ الناجحة السابقة لأي من المقصدين (كانت أصلاً 4 محلية قبل هذه النقطة)
  for (let i = 0; i < 3; i += 1) {
    await backup.runBackup(db, 'manual')
    await sleep(120)
  }

  const localFilesAfterPrune = listBackupFiles(localBackupsDir)
  const oneDriveFilesAfterPrune = listBackupFiles(oneDriveBackupsDir)
  check(
    'بعد تجاوز الحد: بالضبط retentionCount ملفات محلية متبقية على القرص',
    localFilesAfterPrune.length === 3,
    localFilesAfterPrune.join(',')
  )
  check(
    'وبالضبط retentionCount ملفات OneDrive متبقية على القرص كمان (مقصد مستقل، نفس الحد)',
    oneDriveFilesAfterPrune.length === 3,
    oneDriveFilesAfterPrune.join(',')
  )

  const localWithFile = db
    .prepare(
      "SELECT COUNT(*) c FROM backups_log WHERE location='local' AND status='success' AND file_path IS NOT NULL"
    )
    .get().c
  const localPruned = db
    .prepare(
      "SELECT COUNT(*) c FROM backups_log WHERE location='local' AND status='success' AND file_path IS NULL"
    )
    .get().c
  check(
    'صفوف backups_log للنجاحات المحلية المتبقية file_path فيها = 3 بالضبط',
    localWithFile === 3,
    localWithFile
  )
  check(
    'وعلى الأقل صف واحد قديم انصفّر file_path فيه (انحذف ملفه لكن الصف نفسه بقي)',
    localPruned >= 1,
    `pruned=${localPruned}, successesBeforePrune=${localSuccessesBeforePrune}`
  )

  const totalRowsAfterPrune = db.prepare('SELECT COUNT(*) c FROM backups_log').get().c
  check(
    'التنظيف ما بيحذف أي صف من backups_log - العدد زاد بالضبط 6 (3 تشغيلات × مقصدين)، ما نقص',
    totalRowsAfterPrune === totalRowsBeforePrune + 6,
    `${totalRowsBeforePrune} -> ${totalRowsAfterPrune}`
  )

  const historyAfterPrune = await evaluate(win, `return await window.api.backup.getHistory(3);`)
  check(
    'backup:getHistory ما بينكسر على صف مُنظَّف (file_path=null) - بيرجعه عادي بلا خطأ',
    historyAfterPrune.success === true &&
      historyAfterPrune.data.entries.every((e) => e.status !== 'success' || 'file_path' in e)
  )

  // ================= 8) مسارات مخصَّصة من شاشة الإعدادات =================
  // نرجع للحد الافتراضي (30) حتى ما يتدخل تنظيف retentionCount بفحوصات هذا القسم
  delete process.env.FATOOH_BACKUP_RETENTION_COUNT

  const defaultPathsConfig = await evaluate(win, `return await window.api.backup.getPathsConfig();`)
  check(
    'getPathsConfig الافتراضي: بلا مجلد مخصَّص، والمجلد المحلي الفعلي = userData/backups',
    defaultPathsConfig.success === true &&
      defaultPathsConfig.data.local.customDir === null &&
      defaultPathsConfig.data.local.effectiveDir === localBackupsDir &&
      defaultPathsConfig.data.onedrive.customDir === null,
    JSON.stringify(defaultPathsConfig.data)
  )

  // ---- مجلد محلي مخصَّص: setBackupDestinationDir/clearBackupDestinationDir دوال صرفة
  // (بلا dialog حقيقي) فتُختبر مباشرة من موديول backup.ts، بمعزل عن قناة chooseDestinationDir
  // اللي بتفتح حوار نظام تشغيل فعلي ما بينقدر يُؤتمت هون
  const customLocalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-custom-local-'))
  backup.setBackupDestinationDir(db, 'local', customLocalDir)

  const customLocalConfig = await evaluate(win, `return await window.api.backup.getPathsConfig();`)
  check(
    'مجلد محلي مخصَّص محفوظ: getPathsConfig بيعكسه فورًا',
    customLocalConfig.success === true &&
      customLocalConfig.data.local.customDir === customLocalDir &&
      customLocalConfig.data.local.effectiveDir === customLocalDir,
    JSON.stringify(customLocalConfig.data.local)
  )

  const customLocalRun = await evaluate(win, `return await window.api.backup.runNow();`)
  check(
    'نسخة محلية بعد اختيار مجلد مخصَّص: تُكتب داخله *مباشرة* بلا مجلد فرعي إضافي',
    customLocalRun.success === true &&
      customLocalRun.data.local.status === 'success' &&
      path.dirname(customLocalRun.data.local.filePath) === customLocalDir,
    customLocalRun.data.local.filePath
  )

  // ---- مجلد محلي مخصَّص محذوف من القرص: فشل واضح بدل إعادة إنشاء مجلد فارغ بصمت ----
  const missingLocalDir = path.join(os.tmpdir(), 'fatooh-local-does-not-exist-' + Date.now())
  backup.setBackupDestinationDir(db, 'local', missingLocalDir)

  const missingLocalConfig = await evaluate(win, `return await window.api.backup.getPathsConfig();`)
  check(
    'مجلد محلي مخصَّص غير موجود: getPathsConfig بيبلّغ unavailableReason واضح',
    missingLocalConfig.success === true &&
      missingLocalConfig.data.local.customDir === missingLocalDir &&
      typeof missingLocalConfig.data.local.unavailableReason === 'string' &&
      missingLocalConfig.data.local.unavailableReason.length > 0,
    missingLocalConfig.data.local.unavailableReason
  )

  const missingLocalRun = await evaluate(win, `return await window.api.backup.runNow();`)
  check(
    'نسخة بمجلد محلي مخصَّص غير موجود: النسخة المحلية تفشل برسالة واضحة (لا تُنشئ مجلدًا بصمت)',
    missingLocalRun.success === true &&
      missingLocalRun.data.local.status === 'failed' &&
      !fs.existsSync(missingLocalDir),
    missingLocalRun.data.local.errorMessage
  )

  // ---- الإرجاع للافتراضي: resetDestinationDir بيمحي الإعداد المخصَّص بالكامل ----
  backup.clearBackupDestinationDir(db, 'local')
  const resetLocalConfig = await evaluate(win, `
    return await window.api.backup.resetDestinationDir('local');
  `)
  check(
    'resetDestinationDir محلي: يرجع customDir لـ null والمسار الفعلي للافتراضي',
    resetLocalConfig.success === true &&
      resetLocalConfig.data.local.customDir === null &&
      resetLocalConfig.data.local.effectiveDir === localBackupsDir,
    JSON.stringify(resetLocalConfig.data.local)
  )

  // ---- مجلد قرص سحابي مخصَّص: FATOOH_ONEDRIVE_DIR (تجاوز الاختبار) له أولوية أعلى من
  // الإعداد اليدوي دومًا، فلازم نزيله مؤقتًا حتى يظهر أثر الإعداد اليدوي فعليًا ----
  const savedOneDriveEnv = process.env.FATOOH_ONEDRIVE_DIR
  delete process.env.FATOOH_ONEDRIVE_DIR

  const customOneDriveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-custom-drive-'))
  backup.setBackupDestinationDir(db, 'onedrive', customOneDriveDir)

  const customDriveRun = await evaluate(win, `return await window.api.backup.runNow();`)
  check(
    'مجلد قرص سحابي مخصَّص من الإعدادات: النسخة تُكتب بداخله مباشرة بلا مجلد فرعي ثابت',
    customDriveRun.success === true &&
      customDriveRun.data.onedrive.status === 'success' &&
      path.dirname(customDriveRun.data.onedrive.filePath) === customOneDriveDir,
    customDriveRun.data.onedrive.filePath
  )

  backup.clearBackupDestinationDir(db, 'onedrive')
  process.env.FATOOH_ONEDRIVE_DIR = savedOneDriveEnv

  // ================= 9) نسخة تلقائية عند إقفال جرد اليوم =================
  check(
    'قبل إقفال يوم الاختبار: أصلاً يوجد نسخة تلقائية ناجحة "اليوم" الحقيقي من اختبارات سابقة',
    backup.hasSuccessfulAutoBackupToday(db) === true
  )

  const rowsBeforeClose = db.prepare('SELECT COUNT(*) c FROM backups_log').get().c

  const closeDayResult = await evaluate(win, `
    return await window.api.dailyCash.closeDay('2030-01-01', {
      opening_cash: 0,
      actual_cash: 0,
      actual_visa: 0,
      note: null
    });
  `)
  check('إقفال جرد يوم تجريبي بلا فرق نجح', closeDayResult.success === true, JSON.stringify(closeDayResult))

  // النسخة تُطلَق بلا await من داخل الـ handler (fire-and-forget) - ننتظرها هون بانتظار فعّال
  let rowsAfterClose = rowsBeforeClose
  for (let i = 0; i < 30 && rowsAfterClose <= rowsBeforeClose; i += 1) {
    await sleep(200)
    rowsAfterClose = db.prepare('SELECT COUNT(*) c FROM backups_log').get().c
  }
  check(
    'إقفال جرد اليوم أطلق نسخة احتياطية تلقائية إضافية (صفّان: محلي + سحابي) رغم وجود نسخة تلقائية سابقة "اليوم" - hasSuccessfulAutoBackupToday لا يقيّدها',
    rowsAfterClose === rowsBeforeClose + 2,
    `${rowsBeforeClose} -> ${rowsAfterClose}`
  )

  const closeDayBackupRows = db.prepare('SELECT * FROM backups_log ORDER BY id DESC LIMIT 2').all().reverse()
  check(
    'صفّا النسخة الناتجة عن الإقفال من نوع auto وناجحان بالمقصدين',
    closeDayBackupRows.length === 2 &&
      closeDayBackupRows.every((r) => r.backup_type === 'auto' && r.status === 'success'),
    JSON.stringify(closeDayBackupRows.map((r) => [r.backup_type, r.location, r.status]))
  )

  // ---- لقطة شاشة كدليل بصري على المودال ----
  win.show()
  await sleep(800)
  const image = await win.webContents.capturePage()
  fs.writeFileSync(path.join(scratch, 'backup-modal.png'), image.toPNG())
  console.log(`\nلقطة الشاشة: ${scratch}`)
  console.log(`مجلد النسخ المحلي: ${localBackupsDir} -> ${listFiles(localBackupsDir).join(', ')}`)
  console.log(`مجلد OneDrive المحاكى: ${oneDriveBackupsDir} -> ${listFiles(oneDriveBackupsDir).join(', ')}`)

  db.close()
}

app.whenReady().then(async () => {
  try {
    await run()
  } catch (err) {
    check(`فشل غير متوقع: ${err.message}`, false)
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length} فحص - ${results.length - failed.length} ناجح - ${failed.length} فاشل`)
  console.log(failed.length === 0 ? 'BACKUP: ALL PASSED' : 'BACKUP: FAILED')
  app.exit(failed.length === 0 ? 0 : 1)
})
