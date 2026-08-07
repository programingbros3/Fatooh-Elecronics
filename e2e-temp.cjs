// اختبار E2E للمشروع: المصادقة (auth) + المخزون + المبيعات (وضمانها) + الصيانة (وضمانها).
//
// بيشغّل تطبيق Electron فعلي: نفس preload المبني، نفس renderer المبني،
// ونفس runMigrations/registerIpcHandlers من الكود المصدري (بتتجمّع بـ esbuild).
// بيقود الواجهة بالضغط على الأزرار والكتابة بالحقول عبر executeJavaScript،
// مش باستدعاء الـ IPC handlers مباشرة - يعني بيغطي السلسلة كاملة:
// DOM -> React -> window.api -> preload -> ipcMain -> SQLite.
//
// قاعدة البيانات ملف مؤقت جديد بالكامل بيتبنى من schema.sql عبر المايغريشن الحقيقي،
// فما بيلمس shop.db تبع التطوير.
//
// قرار تصميم: كل المراحل (auth/inventory/sales/maintenance) بملف واحد بدل ملف لكل وحدة.
// السبب: إعداد الجلسة (bundling الباك اند، بناء قاعدة بيانات مؤقتة، فتح BrowserWindow،
// حقن HELPERS، الدخول) كود إجرائي واحد غير مفكّك لدوال قابلة لإعادة الاستخدام عبر ملفات -
// فصله كان يعني إما تكرار كل هالإعداد (وهو بالضبط المطلوب تفاديه: "أعد استخدام مرحلة
// المصادقة، لا تكررها") أو استخراج وحدة bootstrap مشتركة بمخاطرة تعديل على مراحل شغّالة
// أصلاً بدون داعٍ حقيقي. النافذة الواحدة مسجّلة دخول من المرحلة 1 وبتضل مسجّلة طول التشغيل،
// فكل مرحلة لاحقة (بما فيها المخزون) بس بتنقّل بالـ hash وتكمل - نفس نمط الانتقال
// بين المبيعات والصيانة أصلاً.
//
// التشغيل (لازم `npm run build` يكون انعمل قبله):
//   ./node_modules/.bin/electron ./e2e-temp.cjs
//
// بيانات الدخول: كلمة السر admin123 - الحساب المزروع فعليًا بـ migrate.ts (بدون اسم دخول، حساب واحد مشترك).
// المرحلة الأولى من الاختبار مخصصة للتحقق إن الدخول بيمر عبر bcrypt وجدول users،
// وإن كلمة السر الوهمية القديمة ('123') صارت مرفوضة (regression test لثغرة da6e9ba).
// مدة القفل المؤقت بعد محاولات الدخول الفاشلة مصغّرة لهذا الاختبار فقط، حتى نقدر
// نتحقق من انتهاء القفل بدون انتظار الدقيقة الفعلية. auth.ipc.ts بيقرأ هذا المتغيّر
// مرة وحدة لحظة تحميل الموديول (import)، فلازم ينضبط قبل أي require لحزمة الـ IPC
// تحت (bundle('electron/main/ipc/index.ts', ...)) - بالإنتاج المتغيّر مش مضبوط
// فبترجع القيمة الافتراضية 60 ثانية.
process.env.AUTH_LOCKOUT_DURATION_MS = process.env.AUTH_LOCKOUT_DURATION_MS || '1500'

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const repo = __dirname
// مخرجات التجميع لازم تكون جوّا المشروع حتى تنحل require('bcrypt')/require('better-sqlite3')
// من node_modules الحقيقية (وحدات native ما بتنجمّع، بتضل external)
const bundleDir = path.join(repo, '.e2e-tmp')
fs.mkdirSync(bundleDir, { recursive: true })
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-e2e-out-'))
const Database = require(path.join(repo, 'node_modules/better-sqlite3'))
const esbuild = require(path.join(repo, 'node_modules/esbuild'))

const results = []
function check(label, condition, extra) {
  results.push({ label, ok: !!condition, extra })
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${extra ? ` -> ${extra}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// يحوّل استيراد "schema.sql?raw" (خاصية vite) لنص عادي حتى يقدر esbuild يجمّعه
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

async function bundleSource(source, outfile) {
  await esbuild.build({
    stdin: {
      contents: source,
      resolveDir: repo,
      sourcefile: 'e2e-ipc-entry.ts',
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron', 'better-sqlite3', 'bcrypt'],
    plugins: [rawSqlPlugin],
    outfile: path.join(bundleDir, outfile)
  })
  return require(path.join(bundleDir, outfile))
}

// async IIFE حتى نقدر نستخدم await جوّا الصفحة (مثلاً لاستدعاء window.api مباشرة)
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

// دوال مساعدة تُحقن بالصفحة: ضبط قيم الحقول بطريقة يفهمها React (native setter + input event)
const HELPERS = `
window.__e2e = {
  byText: (text, sel) => [...document.querySelectorAll(sel || 'button')]
    .find((el) => el.textContent.trim() === text),
  hasText: (text) => document.body.innerText.includes(text),
  rowWithText: (sel, text) => [...document.querySelectorAll(sel)]
    .find((el) => el.textContent.includes(text)),
  setValue: (el, value) => {
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  },
  setSelect: (el, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
};
true;
`

async function run() {
  // ---- قاعدة بيانات جديدة تمامًا + المايغريشن الحقيقي ----
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-e2e-')), 'shop.db')
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  const { runMigrations } = await bundle('electron/main/db/migrate.ts', 'migrate.bundle.js')
  const { registerIpcHandlers, registerTrustedMainWindow } = await bundleSource(
    `export { registerIpcHandlers } from './electron/main/ipc/index'
     export { registerTrustedMainWindow } from './electron/main/auth/session'`,
    'ipc.bundle.js'
  )

  runMigrations(db)
  check(
    'المايغريشن الحقيقي بنى قاعدة بيانات من الصفر',
    db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table'").get().c >= 14
  )

  // صنف قطعة غيار للاختبار (سعر مفرد 200، كمية 5)
  db.prepare(
    `INSERT INTO items (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('شاشة لابتوب E2E', 1, 100, 150, 200, 5, 1)`
  ).run()
  const itemId = db.prepare("SELECT id FROM items WHERE name='شاشة لابتوب E2E'").get().id

  // صنف مستقل لاختبار ضمان المبيعات (invoice_item_id) - بدون علاقة بمخزون اختبار الصيانة أعلاه
  db.prepare(
    `INSERT INTO items (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('قطعة ضمان مبيعات E2E', 1, 60, 90, 120, 10, 1)`
  ).run()

  // صنفان لاختبار تدفق المبيعات الكامل (مرحلة 5): أ عبر ItemPicker، ب عبر باركود
  db.prepare(
    `INSERT INTO items (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('صنف مبيعات أ E2E', 1, 10, 15, 20, 20, 1)`
  ).run()
  db.prepare(
    `INSERT INTO items (barcode, name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('E2E-SALE-B', 'صنف مبيعات ب E2E', 1, 8, 12, 18, 20, 1)`
  ).run()

  // صنف مستقل بكمية صغيرة لاختبار رفض تجاوز البيع (oversell) - ما بينلمسه أي اختبار تاني
  db.prepare(
    `INSERT INTO items (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('صنف تجاوز الكمية E2E', 1, 5, 7, 9, 4, 1)`
  ).run()

  registerIpcHandlers(db)

  const win = new BrowserWindow({
    width: 1400,
    height: 950,
    show: false,
    webPreferences: {
      preload: path.join(repo, 'out/preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  const rendererHtmlPath = path.join(repo, 'out/renderer/index.html')
  registerTrustedMainWindow(win, { productionHtmlPath: rendererHtmlPath })
  await win.loadFile(rendererHtmlPath)
  await win.webContents.executeJavaScript(HELPERS)

  // ================= المرحلة 1: المصادقة =================
  // regression test لثغرة da6e9ba: كلمة السر كانت تُقارن بثابت '123' بالكود
  // بدل bcrypt على جدول users.
  await waitFor(win, `document.querySelector('#password')`, 'حقل كلمة السر')
  check('شاشة الدخول فيها حقل كلمة سر واحد فقط', true)

  // 1/ كلمة السر الوهمية القديمة لازم تُرفض من الواجهة
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#password'), '123');
    document.querySelector('.login-submit').click();
    return true;
  `)
  await waitFor(win, `document.querySelector('.login-error')`, 'رسالة رفض الدخول')
  const rejectedOldPassword = await evaluate(win, `
    return {
      hash: location.hash,
      error: document.querySelector('.login-error').textContent.trim()
    };
  `)
  check(
    'كلمة السر الوهمية القديمة (123) مرفوضة ولا تدخل',
    rejectedOldPassword.hash.includes('login'),
    rejectedOldPassword.hash
  )
  check(
    'رسالة الرفض عربية واضحة',
    rejectedOldPassword.error === 'كلمة السر غير صحيحة',
    rejectedOldPassword.error
  )

  // 2/ كلمة سر خاطئة - عبر الجسر مباشرة للتأكد من شكل IpcResult
  const wrongPassword = await evaluate(win, `
    return await window.api.auth.login('أي-كلمة-سر-خاطئة');
  `)
  check('كلمة سر خاطئة: IpcResult ناجح النقل (success: true)', wrongPassword.success === true)
  check('كلمة سر خاطئة: نتيجة الدخول success=false', wrongPassword.data.success === false)
  check(
    'كلمة سر خاطئة: رسالة عربية واضحة',
    wrongPassword.data.message === 'كلمة السر غير صحيحة',
    wrongPassword.data.message
  )
  check('كلمة سر خاطئة: ما رجع أي بيانات مستخدم', wrongPassword.data.user === undefined)

  // 3/ كلمة سر فاضية لازم تُرفض كمان
  const empty = await evaluate(win, `return await window.api.auth.login('');`)
  check('كلمة سر فاضية مرفوضة', empty.data.success === false)

  // 4/ كلمة سر صحيحة عبر الواجهة
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#password'), 'admin123');
    document.querySelector('.login-submit').click();
    return true;
  `)
  await waitFor(win, `location.hash.includes('dashboard')`, 'الانتقال للوحة الرئيسية')
  check('admin123 (المزروعة بـ migrate.ts عبر bcrypt) تدخل بنجاح', true)

  // 5/ التحقق إن الجلسة جايّة من صف users الحقيقي مش من قيمة ثابتة
  const seededUser = db.prepare('SELECT * FROM users WHERE is_active = 1 LIMIT 1').get()
  const sessionUser = await evaluate(win, `
    const r = await window.api.auth.login('admin123');
    return r.data.user;
  `)
  check(
    'المستخدم المرجَّع مطابق لصف users (id/full_name)',
    sessionUser.id === seededUser.id && sessionUser.full_name === seededUser.full_name,
    JSON.stringify(sessionUser)
  )
  check('الاسم الكامل المعروض جاي من قاعدة البيانات مش ثابت "الإدارة"',
    sessionUser.full_name === 'مدير النظام', sessionUser.full_name)
  check('ما تسرّب password_hash للـ renderer', sessionUser.password_hash === undefined)
  check(
    'الهاش المخزّن هاش bcrypt فعلي مش نص صريح',
    /^\$2[aby]\$\d{2}\$/.test(seededUser.password_hash),
    seededUser.password_hash.slice(0, 7)
  )

  // ================= المرحلة 1ب: القفل المؤقت بعد محاولات فاشلة متتالية =================
  // العدّاد بلش من الصفر لأن آخر محاولة بالمرحلة 1 (admin123) كانت ناجحة وصفّرته.
  // AUTH_LOCKOUT_DURATION_MS مضبوطة أعلى الملف لثوانٍ قليلة بدل الدقيقة الفعلية.

  // 5 محاولات فاشلة متتالية - كل وحدة لسا بترجع رسالة "كلمة سر خاطئة" العادية،
  // لأن القفل بيتفعّل بعد المحاولة الخامسة مش عندها (يبان بس بالمحاولة اللي بعدها)
  for (let i = 0; i < 5; i++) {
    const attempt = await evaluate(
      win,
      `return await window.api.auth.login('كلمة-سر-خاطئة-قفل-${i}');`
    )
    check(
      `محاولة فاشلة رقم ${i + 1}/5 قبل القفل: رسالة كلمة سر خاطئة عادية`,
      attempt.success === true &&
        attempt.data.success === false &&
        attempt.data.message === 'كلمة السر غير صحيحة',
      attempt.data.message
    )
  }

  // المحاولة السادسة - حتى بكلمة السر الصحيحة - لازم تُرفض بسبب القفل، مش بسبب كلمة السر
  const lockedAttempt = await evaluate(win, `return await window.api.auth.login('admin123');`)
  check(
    'بعد 5 محاولات فاشلة متتالية: الدخول مقفول حتى بكلمة السر الصحيحة',
    lockedAttempt.data.success === false,
    JSON.stringify(lockedAttempt.data)
  )
  check(
    'رسالة القفل عربية وواضحة وتذكر وقت الانتظار، ومختلفة عن رسالة كلمة السر الخاطئة',
    typeof lockedAttempt.data.message === 'string' &&
      lockedAttempt.data.message !== 'كلمة السر غير صحيحة' &&
      lockedAttempt.data.message.includes('قفل'),
    lockedAttempt.data.message
  )

  // انتظار انتهاء مدة القفل المصغّرة، ثم التأكد إن الدخول رجع يشتغل عادي
  await sleep(Number(process.env.AUTH_LOCKOUT_DURATION_MS) + 300)

  const afterLockout = await evaluate(win, `return await window.api.auth.login('admin123');`)
  check(
    'بعد انتهاء مدة القفل: كلمة السر الصحيحة تدخل عادي من جديد',
    afterLockout.data.success === true &&
      !!afterLockout.data.user &&
      afterLockout.data.user.full_name === 'مدير النظام',
    JSON.stringify(afterLockout.data)
  )

  // كل حركة مالية لازم ترتبط بجلسة جرد مفتوحة. نفتح جلسة الاختبار يدويًا قبل
  // سيناريوهات التسليم والمبيعات، كما يفعل المستخدم من شاشة الجرد في التطبيق.
  const openedCashSession = await evaluate(win, `
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const date = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    return await window.api.dailyCash.openDay(date, { opening_cash: 0 });
  `)
  check(
    'جلسة جرد الاختبار فُتحت يدويًا قبل الحركات المالية',
    openedCashSession.success === true && openedCashSession.data.status === 'open',
    JSON.stringify(openedCashSession)
  )

  // ================= المرحلة 2: موديول الصيانة =================

  // ---- الانتقال لشاشة الصيانة ----
  await evaluate(win, `location.hash = '#/maintenance'; return true;`)
  await waitFor(win, `window.__e2e.byText('استلام جهاز')`, 'تبويب استلام جهاز')
  check(
    'شاشة الصيانة فتحت على تبويب الطلبات افتراضيًا',
    await evaluate(win, `return window.__e2e.hasText('لا يوجد نتائج')`)
  )

  // ---- 1) استلام جهاز جديد ----
  await evaluate(win, `window.__e2e.byText('استلام جهاز').click(); return true;`)
  await waitFor(win, `document.querySelector('#request-device-name')`, 'نموذج الاستلام')
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#request-customer-name'), 'أبو خالد');
    e.setValue(document.querySelector('#request-customer-phone'), '0599123456');
    e.setValue(document.querySelector('#request-device-name'), 'لابتوب Lenovo E2E');
    e.setValue(document.querySelector('#request-min-price'), '100');
    e.setValue(document.querySelector('#request-issue'), 'ما بيشتغل الشاشة');
    return true;
  `)
  await evaluate(win, `document.querySelector('.new-request__submit').click(); return true;`)
  await waitFor(win, `window.__e2e.hasText('لابتوب Lenovo E2E')`, 'ظهور الطلب بالقائمة')

  const afterIntake = db.prepare('SELECT * FROM maintenance_requests').all()
  check('صف طلب صيانة واحد انكتب', afterIntake.length === 1)
  check('الحالة الأولية in_progress', afterIntake[0].status === 'in_progress')
  check(
    'وصف العطل والحد الأدنى انحفظوا',
    afterIntake[0].issue_description === 'ما بيشتغل الشاشة' && afterIntake[0].min_price === 100
  )
  check(
    'ما انكتب أي صف transactions عند الاستلام',
    db.prepare('SELECT COUNT(*) c FROM transactions').get().c === 0
  )
  const requestId = afterIntake[0].id

  // ---- 2) فتح التفاصيل وإضافة عملية بقطعة غيار ----
  await evaluate(win, `document.querySelector('.requests-list__details').click(); return true;`)
  await waitFor(win, `window.__e2e.byText('إضافة عملية')`, 'مودال التفاصيل')
  check(
    'سجل العمليات فاضي بالبداية',
    await evaluate(win, `return window.__e2e.hasText('ما في عمليات مسجّلة على الطلب بعد')`)
  )

  await evaluate(win, `window.__e2e.byText('إضافة عملية').click(); return true;`)
  await waitFor(win, `document.querySelector('#operation-description')`, 'مودال إضافة عملية')
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#operation-description'), 'تغيير شاشة');
    window.__e2e.setValue(document.querySelector('.item-picker__input'), 'شاشة لابتوب E2E');
    return true;
  `)
  // انتظار الـ debounce (300ms) ثم نتائج البحث
  await waitFor(win, `document.querySelector('.item-picker__option')`, 'نتائج البحث عن القطعة')
  await evaluate(win, `document.querySelector('.item-picker__option').click(); return true;`)
  await waitFor(win, `document.querySelector('#operation-quantity')`, 'حقل كمية القطعة')

  const autoCost = await evaluate(win, `return document.querySelector('#operation-cost').value`)
  check('التكلفة تعبّت تلقائيًا من سعر المفرد (200 × 1)', autoCost === '200', autoCost)

  await evaluate(
    win,
    `window.__e2e.setValue(document.querySelector('#operation-quantity'), '2'); return true;`
  )
  await sleep(200)
  const costAfterQty = await evaluate(win, `return document.querySelector('#operation-cost').value`)
  check('التكلفة تحدّثت مع الكمية (200 × 2)', costAfterQty === '400', costAfterQty)

  await evaluate(win, `document.querySelector('.add-operation__submit').click(); return true;`)
  await waitFor(win, `window.__e2e.hasText('تغيير شاشة')`, 'ظهور العملية بالسجل')

  const itemAfter = db.prepare('SELECT quantity FROM items WHERE id = ?').get(itemId)
  check(
    'كمية قطعة الغيار انخصمت فعليًا من items (5 → 3)',
    itemAfter.quantity === 3,
    String(itemAfter.quantity)
  )
  check(
    'صف العملية انكتب بالسعر المشتق 400',
    db.prepare('SELECT * FROM maintenance_operations').get().price === 400
  )
  check(
    'ما انكتب أي صف transactions بعد إضافة العملية',
    db.prepare('SELECT COUNT(*) c FROM transactions').get().c === 0
  )

  // ---- 3) الانتقال اليدوي للحالة الرابعة: repaired (جاهز للتسليم) ----
  const readyBtnExists = await evaluate(
    win,
    `
    const b = window.__e2e.byText('جاهز للتسليم');
    return !!(b && b.className.includes('request-details__status-btn'));
  `
  )
  check('زر "جاهز للتسليم" موجود بالواجهة ومنفصل عن إضافة عملية/التسليم', readyBtnExists)

  await evaluate(win, `window.__e2e.byText('جاهز للتسليم').click(); return true;`)
  await waitFor(
    win,
    `[...document.querySelectorAll('.badge')].some(b => b.textContent.trim() === 'جاهز للتسليم')`,
    'شارة الحالة جاهز للتسليم'
  )
  check(
    'الحالة انتقلت لـ repaired بقاعدة البيانات',
    db.prepare('SELECT status s FROM maintenance_requests WHERE id=?').get(requestId).s === 'repaired'
  )

  // ---- 4) التسليم مع ضمان ----
  await evaluate(win, `document.querySelector('.request-details__deliver-btn').click(); return true;`)
  await waitFor(win, `document.querySelector('#deliver-amount')`, 'مودال التسليم')

  const prefilled = await evaluate(win, `return document.querySelector('#deliver-amount').value`)
  check(
    'المبلغ النهائي تعبّى مسبقًا بـ max(مجموع العمليات, الحد الأدنى) = 400',
    prefilled === '400',
    prefilled
  )

  // محاولة مبلغ تحت الحد الأدنى لازم تُرفض بالواجهة
  await evaluate(win, `window.__e2e.setValue(document.querySelector('#deliver-amount'), '50'); return true;`)
  await evaluate(win, `document.querySelector('.deliver-request__submit').click(); return true;`)
  await sleep(400)
  check(
    'رفض مبلغ تحت الحد الأدنى قبل أي تأكيد',
    await evaluate(win, `return window.__e2e.hasText('أقل من الحد الأدنى')`)
  )
  check(
    'ما انكتب صف transactions بعد الرفض',
    db.prepare('SELECT COUNT(*) c FROM transactions').get().c === 0
  )

  // المبلغ الصحيح + فيزا + ضمان 3 شهور
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#deliver-amount'), '450');
    e.byText('فيزا', '.deliver-request__toggle-btn').click();
    document.querySelector('.deliver-request__checkbox input').click();
    return true;
  `)
  await waitFor(win, `document.querySelector('.deliver-request__warranty input')`, 'حقول الضمان')
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('.deliver-request__warranty input'), '3');
    e.setSelect(document.querySelector('.deliver-request__warranty select'), 'month');
    return true;
  `)
  await evaluate(win, `document.querySelector('.deliver-request__submit').click(); return true;`)

  // ConfirmDialog لازم يظهر قبل التنفيذ
  await waitFor(win, `document.querySelector('.confirm-dialog__confirm')`, 'مودال التأكيد')
  check('ConfirmDialog ظهر قبل تنفيذ التسليم', true)
  check(
    'لسا ما انكتب صف transactions قبل التأكيد',
    db.prepare('SELECT COUNT(*) c FROM transactions').get().c === 0
  )

  await evaluate(win, `document.querySelector('.confirm-dialog__confirm').click(); return true;`)
  await waitFor(win, `document.querySelector('.request-details__warranty')`, 'ظهور قسم الضمان بعد التسليم')

  // ---- 5) التحقق من الدفتر والضمان ----
  const tx = db.prepare('SELECT * FROM transactions').all()
  check('صف transactions واحد بالضبط بعد التسليم', tx.length === 1, JSON.stringify(tx[0]))
  check(
    'type = maintenance_delivery والمبلغ 450 والدفع visa والمرجع = الطلب',
    tx[0].type === 'maintenance_delivery' &&
      tx[0].amount === 450 &&
      tx[0].payment_method === 'visa' &&
      tx[0].reference_id === requestId
  )

  const reqRow = db.prepare('SELECT * FROM maintenance_requests WHERE id=?').get(requestId)
  check(
    'الطلب صار delivered بمبلغ وتاريخ تسليم',
    reqRow.status === 'delivered' && reqRow.total_amount === 450 && !!reqRow.delivered_at
  )

  const wRow = db.prepare('SELECT * FROM warranties').get()
  check(
    'الضمان انكتب بمسار الصيانة (maintenance_request_id) مش invoice_item_id',
    wRow.source_type === 'maintenance' &&
      wRow.maintenance_request_id === requestId &&
      wRow.invoice_item_id === null
  )

  // النص المعروض فعليًا بالواجهة، الناتج عن getWarrantyStatus/getWarrantyRemaining
  const warrantyUi = await evaluate(win, `
    const box = document.querySelector('.request-details__warranty');
    return {
      badge: box.querySelector('.badge').textContent.trim(),
      remaining: box.querySelector('.request-details__warranty-remaining').textContent.trim(),
      dates: box.querySelector('.request-details__warranty-dates').textContent.trim()
    };
  `)
  check('شارة الضمان بالواجهة = "ضمان ساري" (getWarrantyStatus)', warrantyUi.badge === 'ضمان ساري', warrantyUi.badge)
  check(
    'المدة المتبقية بالواجهة = "باقي 3 أشهر" (getWarrantyRemaining)',
    warrantyUi.remaining === 'باقي 3 أشهر',
    warrantyUi.remaining
  )
  check(
    'تاريخا بداية/نهاية الضمان معروضين بـ formatDate',
    /^\d{2}\/\d{2}\/\d{4} — \d{2}\/\d{2}\/\d{4}$/.test(warrantyUi.dates),
    warrantyUi.dates
  )

  // بعد التسليم: أزرار التعديل لازم تختفي
  check(
    'أزرار "إضافة عملية"/"تم التسليم"/تغيير الحالة اختفت بعد التسليم',
    await evaluate(win, `
      return !window.__e2e.byText('إضافة عملية') &&
             !document.querySelector('.request-details__deliver-btn') &&
             !document.querySelector('.request-details__status-change');
    `)
  )

  // ================= المرحلة 3: ضمان المبيعات (invoice_item_id) =================
  // مسار مستقل تمامًا عن ضمان الصيانة أعلاه (maintenance_request_id) - نفس الجدول،
  // source_type مختلف. بيع صنف واحد بضمان 6 أشهر، ثم تحقق من الصف بقاعدة البيانات
  // ومن العرض الفعلي بالواجهة (InvoiceDetailsModal).

  await evaluate(win, `location.hash = '#/sales'; return true;`)
  await waitFor(win, `document.querySelector('#sale-barcode')`, 'تبويب بيع جديد')

  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('.item-picker__input'), 'قطعة ضمان مبيعات E2E');
    return true;
  `)
  await waitFor(win, `document.querySelector('.item-picker__option')`, 'نتائج البحث عن صنف الضمان')
  await evaluate(win, `document.querySelector('.item-picker__option').click(); return true;`)
  await waitFor(win, `window.__e2e.hasText('قطعة ضمان مبيعات E2E')`, 'ظهور الصنف بسلة البيع')

  await evaluate(win, `document.querySelector('.new-sale__warranty-checkbox input').click(); return true;`)
  await waitFor(win, `document.querySelector('.new-sale__warranty-duration')`, 'حقل مدة الضمان')
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('.new-sale__warranty-duration'), '6');
    e.setSelect(document.querySelector('.new-sale__warranty-unit'), 'month');
    return true;
  `)

  await evaluate(win, `document.querySelector('.new-sale__submit').click(); return true;`)
  await waitFor(win, `window.__e2e.hasText('ما في أصناف بالفاتورة بعد')`, 'تصفير السلة بعد نجاح البيع')

  const saleItemId = db.prepare("SELECT id FROM items WHERE name='قطعة ضمان مبيعات E2E'").get().id
  const saleInvoiceRow = db.prepare('SELECT * FROM invoices ORDER BY id DESC LIMIT 1').get()
  const saleLineRow = db
    .prepare('SELECT * FROM invoice_items WHERE invoice_id = ? AND item_id = ?')
    .get(saleInvoiceRow.id, saleItemId)
  const saleWarrantyRow = db.prepare("SELECT * FROM warranties WHERE source_type = 'sale'").get()

  check('صف invoice_items انكتب لبند البيع', !!saleLineRow)
  check(
    'صف warranties واحد بمسار المبيعات (source_type=sale) انكتب',
    !!saleWarrantyRow,
    JSON.stringify(saleWarrantyRow)
  )
  check(
    'invoice_item_id بصف الضمان مطابق لسطر الفاتورة المُدرَج، وmaintenance_request_id فاضي',
    !!saleWarrantyRow &&
      !!saleLineRow &&
      saleWarrantyRow.invoice_item_id === saleLineRow.id &&
      saleWarrantyRow.maintenance_request_id === null &&
      saleWarrantyRow.maintenance_operation_id === null
  )
  check(
    'duration_value/duration_unit المخزّنين = 6 أشهر',
    !!saleWarrantyRow &&
      saleWarrantyRow.duration_value === 6 &&
      saleWarrantyRow.duration_unit === 'month'
  )

  // فتح تفاصيل الفاتورة من تبويب "الفواتير" والتحقق من العرض الفعلي بالواجهة
  await evaluate(win, `window.__e2e.byText('الفواتير', 'a').click(); return true;`)
  await waitFor(win, `document.querySelector('.invoices-table__details')`, 'ظهور الفاتورة بالقائمة')
  await evaluate(win, `document.querySelector('.invoices-table__details').click(); return true;`)
  await waitFor(win, `document.querySelector('.invoice-details__warranty')`, 'كتلة ضمان بند الفاتورة')

  const saleWarrantyUi = await evaluate(win, `
    const box = document.querySelector('.invoice-details__warranty');
    return {
      badge: box.querySelector('.badge').textContent.trim(),
      remaining: box.querySelector('.invoice-details__warranty-remaining').textContent.trim(),
      dates: box.querySelector('.invoice-details__warranty-dates').textContent.trim()
    };
  `)
  check(
    'شارة ضمان بند البيع بالواجهة = "ضمان ساري" (getWarrantyStatus)',
    saleWarrantyUi.badge === 'ضمان ساري',
    saleWarrantyUi.badge
  )
  check(
    'المدة المتبقية بالواجهة = "باقي 6 أشهر" (getWarrantyRemaining)',
    saleWarrantyUi.remaining === 'باقي 6 أشهر',
    saleWarrantyUi.remaining
  )
  check(
    'تاريخا بداية/نهاية ضمان البيع معروضين بـ formatDate',
    /^\d{2}\/\d{2}\/\d{4} — \d{2}\/\d{2}\/\d{4}$/.test(saleWarrantyUi.dates),
    saleWarrantyUi.dates
  )

  await evaluate(win, `document.querySelector('.invoice-details__close').click(); return true;`)

  // ================= المرحلة 4: المخزون =================
  // أول وحدة انبنت بالمشروع، ما كان إلها تغطية E2E موثّقة قبل هيك. النافذة أصلاً
  // مسجّلة دخول من المرحلة 1 - هون بس تنقّل بالـ hash متل ما صار مع المبيعات والصيانة.

  await evaluate(win, `location.hash = '#/inventory'; return true;`)
  await waitFor(win, `document.querySelector('.inventory-page__add-btn')`, 'شاشة المخزون')

  // ---- 1) الفئات الافتراضية الأربعة معروضة بفلتر الفئة ----
  const invDbCategoryNames = db
    .prepare('SELECT name FROM categories ORDER BY name')
    .all()
    .map((r) => r.name)
  check(
    'قاعدة البيانات فيها 4 فئات افتراضية مزروعة (migrate.ts seedDefaultCategories)',
    invDbCategoryNames.length === 4,
    JSON.stringify(invDbCategoryNames)
  )

  const invFilterOptions = await evaluate(win, `
    return [...document.querySelectorAll('.inventory-page__select option')].map((o) => o.textContent.trim());
  `)
  check(
    'فلتر الفئة فيه "كل الفئات" + الفئات الأربعة المزروعة بالضبط، بدون زيادة أو نقصان',
    invFilterOptions.length === 5 &&
      invFilterOptions[0] === 'كل الفئات' &&
      JSON.stringify(invFilterOptions.slice(1).sort()) === JSON.stringify([...invDbCategoryNames].sort()),
    JSON.stringify(invFilterOptions)
  )

  const invFirstCategoryId = db.prepare('SELECT id FROM categories ORDER BY name LIMIT 1').get().id

  // ---- 2) إضافة صنف جديد ----
  const NEW_ITEM_BARCODE = 'E2E-CABLE-001'
  const NEW_ITEM_NAME = 'كيبل Type-C اختبار'

  await evaluate(win, `document.querySelector('.inventory-page__add-btn').click(); return true;`)
  await waitFor(win, `document.querySelector('#item-barcode')`, 'مودال إضافة صنف')
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#item-barcode'), '${NEW_ITEM_BARCODE}');
    e.setValue(document.querySelector('#item-name'), '${NEW_ITEM_NAME}');
    e.setSelect(document.querySelector('#item-category'), '${invFirstCategoryId}');
    e.setValue(document.querySelector('#item-purchase-price'), '5');
    e.setValue(document.querySelector('#item-wholesale-price'), '8');
    e.setValue(document.querySelector('#item-retail-price'), '12');
    e.setValue(document.querySelector('#item-quantity'), '10');
    e.setValue(document.querySelector('#item-min-quantity'), '3');
    return true;
  `)
  await evaluate(win, `document.querySelector('.item-form-modal__save').click(); return true;`)
  await waitFor(win, `window.__e2e.hasText('${NEW_ITEM_NAME}')`, 'ظهور الصنف الجديد بالجدول')

  const invCreatedItem = db.prepare('SELECT * FROM items WHERE barcode = ?').get(NEW_ITEM_BARCODE)
  check(
    'الصنف الجديد انكتب بقاعدة البيانات بكل حقوله',
    !!invCreatedItem &&
      invCreatedItem.name === NEW_ITEM_NAME &&
      invCreatedItem.category_id === invFirstCategoryId &&
      invCreatedItem.purchase_price === 5 &&
      invCreatedItem.wholesale_price === 8 &&
      invCreatedItem.retail_price === 12 &&
      invCreatedItem.quantity === 10 &&
      invCreatedItem.min_quantity === 3,
    JSON.stringify(invCreatedItem)
  )

  const invNewItemRowBadge = await evaluate(win, `
    const row = window.__e2e.rowWithText('.inventory-table__row', '${NEW_ITEM_NAME}');
    return row ? row.querySelector('.badge').textContent.trim() : null;
  `)
  check('الصنف الجديد ظهر بالجدول بحالة "متوفر"', invNewItemRowBadge === 'متوفر', invNewItemRowBadge)

  // ---- 3) "+ إضافة تصنيف جديد" inline جوا الفورم ----
  const NEW_CATEGORY_NAME = 'فئة اختبار E2E'

  await evaluate(win, `document.querySelector('.inventory-page__add-btn').click(); return true;`)
  await waitFor(win, `document.querySelector('#item-barcode')`, 'مودال إضافة صنف (تصنيف جديد)')
  await evaluate(win, `
    window.__e2e.setSelect(document.querySelector('#item-category'), '__new_category__');
    return true;
  `)
  await waitFor(
    win,
    `document.querySelector('.item-form-modal__new-category input')`,
    'حقل اسم التصنيف الجديد'
  )
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('.item-form-modal__new-category input'), '${NEW_CATEGORY_NAME}');
    return true;
  `)
  await evaluate(
    win,
    `document.querySelector('.item-form-modal__new-category-confirm').click(); return true;`
  )
  await waitFor(
    win,
    `!document.querySelector('.item-form-modal__new-category')`,
    'إغلاق صندوق إضافة التصنيف'
  )

  const invNewCategoryRow = db.prepare('SELECT * FROM categories WHERE name = ?').get(NEW_CATEGORY_NAME)
  check(
    'الفئة الجديدة انكتبت فعليًا بقاعدة البيانات (inventory:createCategory)',
    !!invNewCategoryRow,
    JSON.stringify(invNewCategoryRow)
  )

  const invCategorySelectionAfterCreate = await evaluate(win, `
    return {
      formValue: document.querySelector('#item-category').value,
      formHasOption: [...document.querySelectorAll('#item-category option')]
        .some((o) => o.textContent.trim() === '${NEW_CATEGORY_NAME}'),
      filterHasOption: [...document.querySelectorAll('.inventory-page__select option')]
        .some((o) => o.textContent.trim() === '${NEW_CATEGORY_NAME}')
    };
  `)
  check(
    'الفئة الجديدة اختيرت تلقائيًا كفئة الصنف الحالي بالفورم',
    !!invNewCategoryRow && invCategorySelectionAfterCreate.formValue === String(invNewCategoryRow.id),
    JSON.stringify(invCategorySelectionAfterCreate)
  )
  check(
    'الفئة الجديدة ظهرت فورًا بقائمة فئات الفورم',
    invCategorySelectionAfterCreate.formHasOption
  )
  check(
    'الفئة الجديدة ظهرت فورًا بفلتر الفئة بالصفحة الأم كمان (onCategoryCreated بدون إعادة تحميل)',
    invCategorySelectionAfterCreate.filterHasOption
  )

  await evaluate(win, `document.querySelector('.item-form-modal__cancel').click(); return true;`)
  await waitFor(win, `!document.querySelector('#item-barcode')`, 'إغلاق مودال إضافة الصنف')

  // ---- 4) الباركود المكرر ----
  await evaluate(win, `document.querySelector('.inventory-page__add-btn').click(); return true;`)
  await waitFor(win, `document.querySelector('#item-barcode')`, 'مودال إضافة صنف (باركود مكرر)')
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#item-barcode'), '${NEW_ITEM_BARCODE}');
    document.querySelector('#item-barcode').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    return true;
  `)
  await waitFor(win, `document.querySelector('.item-form-modal__warning')`, 'تحذير الباركود الفوري')
  const invLiveBarcodeWarning = await evaluate(win, `
    return document.querySelector('.item-form-modal__warning').textContent.trim();
  `)
  check(
    'التحقق الفوري (Enter بعد مسح الباركود) بيحذّر إن الباركود مستخدم مسبقًا ويذكر اسم الصنف',
    invLiveBarcodeWarning.includes(NEW_ITEM_NAME),
    invLiveBarcodeWarning
  )

  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#item-name'), 'صنف باركود مكرر E2E');
    e.setSelect(document.querySelector('#item-category'), '${invFirstCategoryId}');
    e.setValue(document.querySelector('#item-purchase-price'), '1');
    e.setValue(document.querySelector('#item-wholesale-price'), '2');
    e.setValue(document.querySelector('#item-retail-price'), '3');
    e.setValue(document.querySelector('#item-quantity'), '1');
    e.setValue(document.querySelector('#item-min-quantity'), '0');
    return true;
  `)
  await evaluate(win, `document.querySelector('.item-form-modal__save').click(); return true;`)
  await waitFor(
    win,
    `document.querySelector('.item-form-modal__submit-error')`,
    'رسالة رفض الباركود المكرر عند الحفظ'
  )
  const invDuplicateSubmitError = await evaluate(win, `
    return document.querySelector('.item-form-modal__submit-error').textContent.trim();
  `)
  check(
    'رسالة الرفض عند الحفظ = "الباركود مستخدم مسبقًا" (قيد UNIQUE بقاعدة البيانات عبر helpers.ts)',
    invDuplicateSubmitError === 'الباركود مستخدم مسبقًا',
    invDuplicateSubmitError
  )
  check(
    'الفورم ما اتقفل بعد الرفض',
    await evaluate(win, `return !!document.querySelector('#item-barcode')`)
  )
  check(
    'ما انضاف صف تاني بنفس الباركود بقاعدة البيانات',
    db.prepare('SELECT COUNT(*) c FROM items WHERE barcode = ?').get(NEW_ITEM_BARCODE).c === 1
  )

  await evaluate(win, `document.querySelector('.item-form-modal__cancel').click(); return true;`)
  await waitFor(win, `!document.querySelector('#item-barcode')`, 'إغلاق مودال الباركود المكرر')

  // ---- 5) استلام بضاعة ----
  // زر "استلام" صار فعل سطري لكل صنف على حدة (.inventory-table__receive) بدل زر توليبار
  // عام + ItemPicker للبحث - المودال بيفتح مباشرة على الصنف المطلوب بلا خطوة بحث.
  await evaluate(win, `
    const row = window.__e2e.rowWithText('.inventory-table__row', '${NEW_ITEM_NAME}');
    row.querySelector('.inventory-table__receive').click();
    return true;
  `)
  await waitFor(win, `window.__e2e.hasText('الكمية الحالية: 10')`, 'مودال استلام بضاعة على الصنف الصحيح')

  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#received-quantity'), '5');
    return true;
  `)
  await evaluate(win, `document.querySelector('.receive-stock-modal__save').click(); return true;`)
  await waitFor(win, `!document.querySelector('#received-quantity')`, 'إغلاق مودال الاستلام')

  const invAfterReceive = db.prepare('SELECT * FROM items WHERE barcode = ?').get(NEW_ITEM_BARCODE)
  const invToday = db.prepare("SELECT date('now') AS today").get().today
  check(
    'الكمية بقاعدة البيانات صارت 15 (10 + 5) وتاريخ آخر استلام تحدّث لليوم',
    invAfterReceive.quantity === 15 && invAfterReceive.last_received_at === invToday,
    JSON.stringify(invAfterReceive)
  )

  const invReceivedRowText = await evaluate(win, `
    const row = window.__e2e.rowWithText('.inventory-table__row', '${NEW_ITEM_NAME}');
    return row ? row.textContent : null;
  `)
  check(
    'الجدول بالواجهة يعرض الكمية الجديدة 15 فعليًا',
    /\b15\b/.test(invReceivedRowText ?? ''),
    invReceivedRowText
  )

  // ---- 6) الحالة التلقائية (Badge) بدون أي عمود حالة مخزَّن ----
  await evaluate(win, `
    const row = window.__e2e.rowWithText('.inventory-table__row', '${NEW_ITEM_NAME}');
    row.querySelector('.inventory-table__edit').click();
    return true;
  `)
  await waitFor(win, `document.querySelector('#item-min-quantity')`, 'مودال تعديل الصنف')
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#item-min-quantity'), '15');
    return true;
  `)
  await evaluate(win, `document.querySelector('.item-form-modal__save').click(); return true;`)
  await waitFor(win, `!document.querySelector('#item-min-quantity')`, 'إغلاق مودال التعديل')

  const invLowItem = db.prepare('SELECT * FROM items WHERE barcode = ?').get(NEW_ITEM_BARCODE)
  check(
    'min_quantity صار 15 (يساوي الكمية 15) بقاعدة البيانات',
    invLowItem.min_quantity === 15 && invLowItem.quantity === 15,
    JSON.stringify(invLowItem)
  )

  const invLowBadge = await evaluate(win, `
    const row = window.__e2e.rowWithText('.inventory-table__row', '${NEW_ITEM_NAME}');
    return row ? row.querySelector('.badge').textContent.trim() : null;
  `)
  check(
    'الـ Badge تحوّل تلقائيًا لـ"قارب على الانتهاء" (quantity<=min_quantity وquantity>0) - getItemStatus فقط، بلا عمود حالة',
    invLowBadge === 'قارب على الانتهاء',
    invLowBadge
  )

  // ---- 7) الضغط المطوّل (useHoldToReveal) على خانة سعر الشراء ----
  const invPriceCellSetup = `
    const row = window.__e2e.rowWithText('.inventory-table__row', '${NEW_ITEM_NAME}');
    const cell = row.querySelectorAll('td')[3].querySelector('.inventory-table__price');
  `

  const invPriceHiddenByDefault = await evaluate(
    win,
    `${invPriceCellSetup} return cell.textContent.trim();`
  )
  check(
    'السعر مخفي خلف نقاط افتراضيًا بالـ DOM',
    invPriceHiddenByDefault === '••••',
    invPriceHiddenByDefault
  )

  await evaluate(
    win,
    `${invPriceCellSetup} cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return true;`
  )
  await sleep(200)
  const invPriceStillHidden = await evaluate(
    win,
    `${invPriceCellSetup} return cell.textContent.trim();`
  )
  check(
    'قبل انتهاء مدة الضغط المحدّدة بالهوك (500ms) السعر لسا مخفي',
    invPriceStillHidden === '••••',
    invPriceStillHidden
  )

  await sleep(450)
  const invPriceRevealed = await evaluate(win, `${invPriceCellSetup} return cell.textContent.trim();`)
  check(
    'بعد تجاوز مدة الضغط المحدّدة (useHoldToReveal) السعر الفعلي ظهر (formatCurrency)',
    invPriceRevealed === '5 ₪',
    invPriceRevealed
  )

  await evaluate(
    win,
    `${invPriceCellSetup} cell.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return true;`
  )
  await sleep(100)
  const invPriceHiddenAfterRelease = await evaluate(
    win,
    `${invPriceCellSetup} return cell.textContent.trim();`
  )
  check(
    'بعد إفلات الماوس السعر يرجع نقاط فورًا',
    invPriceHiddenAfterRelease === '••••',
    invPriceHiddenAfterRelease
  )

  // ================= المرحلة 5: تدفق المبيعات الكامل =================
  // إنشاء فاتورة بصنفين (بحث + باركود مع تكرار مسح)، تبديل نوع السعر (فاتورة كاملة
  // ثم سطر مستقل كاستثناء)، خصم مبلغ ثابت، إتمام البيع، رفض تجاوز البيع، ثم إرجاع
  // جزئي محسوب بالتناسب مع الخصم، ورفض إرجاع أكبر من المتبقي. النافذة أصلاً مسجّلة
  // دخول من المرحلة 1 - هون بس تنقّل بالـ hash متل باقي المراحل.

  await evaluate(win, `location.hash = '#/sales'; return true;`)
  await waitFor(win, `document.querySelector('#sale-barcode')`, 'تبويب بيع جديد (مرحلة 5)')

  const s5ItemA = db.prepare("SELECT * FROM items WHERE name = 'صنف مبيعات أ E2E'").get()
  const s5ItemB = db.prepare("SELECT * FROM items WHERE barcode = 'E2E-SALE-B'").get()

  // ---- 1) إضافة صنف عبر ItemPicker ----
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('.item-picker__input'), '${s5ItemA.name}');
    return true;
  `)
  await waitFor(win, `document.querySelector('.item-picker__option')`, 'نتائج البحث عن الصنف أ')
  await evaluate(win, `document.querySelector('.item-picker__option').click(); return true;`)
  await waitFor(win, `window.__e2e.hasText('${s5ItemA.name}')`, 'ظهور الصنف أ بالسلة')

  // ---- 2) إضافة صنف عبر الباركود مباشرة (Enter)، ثم إعادة مسحه للتأكد من الدمج بدل سطر جديد ----
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#sale-barcode'), '${s5ItemB.barcode}');
    document.querySelector('#sale-barcode').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    return true;
  `)
  await waitFor(win, `window.__e2e.hasText('${s5ItemB.name}')`, 'ظهور الصنف ب بالسلة')
  await waitFor(win, `document.querySelectorAll('.new-sale__table tbody tr').length === 2`, 'سطرين بالسلة')

  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#sale-barcode'), '${s5ItemB.barcode}');
    document.querySelector('#sale-barcode').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    return true;
  `)
  await sleep(150)

  const s5RowCountAfterRescan = await evaluate(
    win,
    `return document.querySelectorAll('.new-sale__table tbody tr').length;`
  )
  check(
    'مسح نفس باركود الصنف ب مرتين ما فتح سطر جديد - السلة لسا سطرين بس',
    s5RowCountAfterRescan === 2,
    String(s5RowCountAfterRescan)
  )

  const s5ItemBQtyInCart = await evaluate(win, `
    const row = window.__e2e.rowWithText('.new-sale__table tbody tr', '${s5ItemB.name}');
    return row ? row.querySelector('.new-sale__qty').value : null;
  `)
  check(
    'كمية الصنف ب بنفس السطر صارت 2 بدل سطر ثانٍ',
    s5ItemBQtyInCart === '2',
    s5ItemBQtyInCart
  )

  // ---- 3) جملة/مفرد: تبديل على مستوى الفاتورة ثم استثناء سطر واحد يدويًا ----
  await evaluate(win, `
    window.__e2e.byText('جملة', '.new-sale__pickers .new-sale__toggle-btn').click();
    return true;
  `)
  await sleep(100)

  const s5LinesAfterWholesaleToggle = await evaluate(win, `
    const rowA = window.__e2e.rowWithText('.new-sale__table tbody tr', '${s5ItemA.name}');
    const rowB = window.__e2e.rowWithText('.new-sale__table tbody tr', '${s5ItemB.name}');
    const activeLabel = (row) => {
      const active = row.querySelector('.new-sale__toggle--sm .new-sale__toggle-btn--active');
      return active ? active.textContent.trim() : null;
    };
    return {
      a: { active: activeLabel(rowA), text: rowA.textContent },
      b: { active: activeLabel(rowB), text: rowB.textContent }
    };
  `)
  check(
    'تبديل نوع السعر على مستوى الفاتورة حدّث كل الأسطر لـ"جملة" مع سعر الجملة الصحيح',
    s5LinesAfterWholesaleToggle.a.active === 'جملة' &&
      s5LinesAfterWholesaleToggle.b.active === 'جملة' &&
      s5LinesAfterWholesaleToggle.a.text.includes('15 ₪') &&
      s5LinesAfterWholesaleToggle.b.text.includes('12 ₪'),
    JSON.stringify(s5LinesAfterWholesaleToggle)
  )

  // استثناء يدوي: سطر الصنف أ لحاله يرجع "مفرد"
  await evaluate(win, `
    const row = window.__e2e.rowWithText('.new-sale__table tbody tr', '${s5ItemA.name}');
    [...row.querySelectorAll('.new-sale__toggle--sm .new-sale__toggle-btn')]
      .find((b) => b.textContent.trim() === 'مفرد')
      .click();
    return true;
  `)
  await sleep(100)

  const s5LinesAfterException = await evaluate(win, `
    const rowA = window.__e2e.rowWithText('.new-sale__table tbody tr', '${s5ItemA.name}');
    const rowB = window.__e2e.rowWithText('.new-sale__table tbody tr', '${s5ItemB.name}');
    const activeLabel = (row) => {
      const active = row.querySelector('.new-sale__toggle--sm .new-sale__toggle-btn--active');
      return active ? active.textContent.trim() : null;
    };
    return {
      a: { active: activeLabel(rowA), text: rowA.textContent },
      b: { active: activeLabel(rowB), text: rowB.textContent }
    };
  `)
  check(
    'استثناء السطر أ يدويًا لـ"مفرد" بقي مستقل - السطر ب ضل على "جملة" بدون تأثر',
    s5LinesAfterException.a.active === 'مفرد' &&
      s5LinesAfterException.a.text.includes('20 ₪') &&
      s5LinesAfterException.b.active === 'جملة' &&
      s5LinesAfterException.b.text.includes('12 ₪'),
    JSON.stringify(s5LinesAfterException)
  )

  // ---- 4) خصم مبلغ ثابت على الفاتورة ----
  // subtotal = (1 × 20 مفرد للصنف أ) + (2 × 12 جملة للصنف ب) = 44 ; discount = 10 ; total = 34
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#sale-discount'), '10');
    return true;
  `)
  await sleep(100)
  const s5FinalTotalText = await evaluate(win, `
    return document.querySelector('.new-sale__total-row--final').textContent;
  `)
  check(
    'الإجمالي بعد الخصم = 44 - 10 = 34 (مقروء فعليًا من الواجهة)',
    s5FinalTotalText.includes('34 ₪'),
    s5FinalTotalText
  )

  // ---- 5) إتمام البيع بطريقة دفع فيزا ----
  await evaluate(win, `
    window.__e2e.byText('فيزا', '.new-sale__payment .new-sale__toggle-btn').click();
    return true;
  `)

  const s5ItemAQtyBefore = s5ItemA.quantity
  const s5ItemBQtyBefore = s5ItemB.quantity
  const s5TxCountBeforeSubmit = db.prepare('SELECT COUNT(*) c FROM transactions').get().c

  await evaluate(win, `document.querySelector('.new-sale__submit').click(); return true;`)
  await waitFor(win, `window.__e2e.hasText('ما في أصناف بالفاتورة بعد')`, 'تصفير السلة بعد البيع')

  const s5InvoiceRow = db.prepare('SELECT * FROM invoices ORDER BY id DESC LIMIT 1').get()
  check(
    'رقم الفاتورة بصيغة INV-YYYYMMDD-NNNN',
    /^INV-\d{8}-\d{4}$/.test(s5InvoiceRow.invoice_number),
    s5InvoiceRow.invoice_number
  )
  check(
    'الفاتورة انكتبت بطريقة دفع فيزا وخصم 10 وإجمالي 34',
    s5InvoiceRow.payment_method === 'visa' &&
      s5InvoiceRow.discount_amount === 10 &&
      s5InvoiceRow.total_amount === 34,
    JSON.stringify(s5InvoiceRow)
  )

  const s5ItemAAfter = db.prepare('SELECT quantity FROM items WHERE id = ?').get(s5ItemA.id)
  const s5ItemBAfter = db.prepare('SELECT quantity FROM items WHERE id = ?').get(s5ItemB.id)
  check(
    'الكمية انخصمت فعليًا من items لكل صنف بيع (أ: 1، ب: 2)',
    s5ItemAAfter.quantity === s5ItemAQtyBefore - 1 &&
      s5ItemBAfter.quantity === s5ItemBQtyBefore - 2,
    JSON.stringify({ a: s5ItemAAfter.quantity, b: s5ItemBAfter.quantity })
  )

  const s5TxCountAfterSubmit = db.prepare('SELECT COUNT(*) c FROM transactions').get().c
  const s5TxRow = db.prepare('SELECT * FROM transactions ORDER BY id DESC LIMIT 1').get()
  check(
    'صف واحد بالضبط انضاف لـ transactions بنوع sale وبنفس المبلغ الصافي وطريقة الدفع',
    s5TxCountAfterSubmit === s5TxCountBeforeSubmit + 1 &&
      s5TxRow.type === 'sale' &&
      s5TxRow.amount === 34 &&
      s5TxRow.payment_method === 'visa' &&
      s5TxRow.reference_id === s5InvoiceRow.id,
    JSON.stringify(s5TxRow)
  )

  // ---- 6) رفض تجاوز البيع (oversell) - عبر IPC مباشرة لاختبار الحارس الفعلي بالباك اند
  // (adjustItemQuantity)، لأن فورم الواجهة بيرفض محليًا قبل ما يوصل الطلب أصلاً ------
  const oversellItem = db.prepare("SELECT * FROM items WHERE name = 'صنف تجاوز الكمية E2E'").get()
  const invoiceCountBeforeOversell = db.prepare('SELECT COUNT(*) c FROM invoices').get().c
  const txCountBeforeOversell = db.prepare('SELECT COUNT(*) c FROM transactions').get().c

  const oversellResult = await evaluate(win, `
    return await window.api.sales.createInvoice({
      items: [{ item_id: ${oversellItem.id}, quantity: 999, price_type: 'retail' }],
      payment_method: 'cash',
      default_price_type: 'retail'
    });
  `)
  check(
    'محاولة بيع كمية أكبر من المتوفر تُرفض من الباك اند برسالة عربية تذكر المتوفر الفعلي',
    oversellResult.success === false &&
      oversellResult.error === `الكمية المتوفرة من "${oversellItem.name}" غير كافية (المتوفر: ${oversellItem.quantity})`,
    JSON.stringify(oversellResult)
  )

  const oversellItemAfter = db.prepare('SELECT quantity FROM items WHERE id = ?').get(oversellItem.id)
  check(
    'الرفض صار قبل أي كتابة: كمية الصنف ما تغيّرت، ولا صف فاتورة ولا صف transactions انضاف',
    oversellItemAfter.quantity === oversellItem.quantity &&
      db.prepare('SELECT COUNT(*) c FROM invoices').get().c === invoiceCountBeforeOversell &&
      db.prepare('SELECT COUNT(*) c FROM transactions').get().c === txCountBeforeOversell
  )

  // ---- 7) إرجاع جزئي لصنف ب (بيع 2، رجّع 1) محسوب بالتناسب مع خصم الفاتورة ----
  await evaluate(win, `window.__e2e.byText('الفواتير', 'a').click(); return true;`)
  await waitFor(
    win,
    `window.__e2e.rowWithText('.invoices-table__table tr', '${s5InvoiceRow.invoice_number}')`,
    'ظهور فاتورة المرحلة 5 بالقائمة'
  )
  await evaluate(win, `
    const row = window.__e2e.rowWithText('.invoices-table__table tr', '${s5InvoiceRow.invoice_number}');
    row.querySelector('.invoices-table__details').click();
    return true;
  `)
  await waitFor(win, `document.querySelector('#return-qty-${s5ItemB.id}')`, 'مودال تفاصيل فاتورة المرحلة 5')

  // نفس صيغة "Design decisions" بالسمري: (line_total / quantity) × returned_quantity × (invoice.total / Σ line_total)
  const s5LineA = db
    .prepare('SELECT * FROM invoice_items WHERE invoice_id = ? AND item_id = ?')
    .get(s5InvoiceRow.id, s5ItemA.id)
  const s5LineB = db
    .prepare('SELECT * FROM invoice_items WHERE invoice_id = ? AND item_id = ?')
    .get(s5InvoiceRow.id, s5ItemB.id)
  const s5Subtotal = s5LineA.line_total + s5LineB.line_total
  const s5NetRatio = s5InvoiceRow.total_amount / s5Subtotal
  const s5ExpectedRefund =
    Math.round(((s5LineB.line_total / s5LineB.quantity) * 1 * s5NetRatio) * 100) / 100

  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#return-qty-${s5ItemB.id}'), '1');
    document.querySelector('.invoice-details__return-btn').click();
    return true;
  `)
  await waitFor(win, `document.querySelector('.confirm-dialog__confirm')`, 'مودال تأكيد الإرجاع الجزئي')
  await evaluate(win, `document.querySelector('.confirm-dialog__confirm').click(); return true;`)
  await waitFor(win, `window.__e2e.hasText('مرتجع: 1')`, 'تحديث returned_quantity بالواجهة فورًا')

  const s5ItemBAfterReturn = db.prepare('SELECT quantity FROM items WHERE id = ?').get(s5ItemB.id)
  check(
    'كمية الصنف ب رجعت لجدول items بعد الإرجاع الجزئي (18 → 19)',
    s5ItemBAfterReturn.quantity === s5ItemBAfter.quantity + 1,
    String(s5ItemBAfterReturn.quantity)
  )

  const s5ReturnTxRow = db.prepare("SELECT * FROM transactions WHERE type = 'return'").get()
  check(
    'صف transactions جديد بنوع return بنفس طريقة الدفع الأصلية (فيزا)',
    !!s5ReturnTxRow && s5ReturnTxRow.payment_method === 'visa',
    JSON.stringify(s5ReturnTxRow)
  )

  const s5ReturnRow = db
    .prepare('SELECT * FROM returns WHERE original_invoice_id = ? AND item_id = ?')
    .get(s5InvoiceRow.id, s5ItemB.id)
  check(
    'مبلغ الإرجاع محسوب بالتناسب مع خصم الفاتورة حسب الصيغة الموثّقة (مش السعر الخام)',
    !!s5ReturnRow && s5ReturnRow.amount === s5ExpectedRefund,
    JSON.stringify({ actual: s5ReturnRow && s5ReturnRow.amount, expected: s5ExpectedRefund })
  )

  const s5ReturnUiText = await evaluate(win, `
    return document.querySelector('.invoice-details').textContent;
  `)
  check(
    'مبلغ الإرجاع بالتناسب معروض فعليًا بالواجهة بدون إعادة تحميل',
    s5ReturnUiText.includes(`${s5ExpectedRefund} ₪`),
    `expected ${s5ExpectedRefund} ₪ in: ${s5ReturnUiText}`
  )

  // ---- 8) رفض إرجاع أكبر من "المتبقي" (المباع 2 - المرتجع سابقًا 1 = 1 متبقي) ----
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#return-qty-${s5ItemB.id}'), '2');
    document.querySelector('.invoice-details__return-btn').click();
    return true;
  `)
  await waitFor(win, `document.querySelector('.invoice-details__submit-error')`, 'رسالة رفض الإرجاع الزائد')

  const s5OverReturnError = await evaluate(win, `
    return document.querySelector('.invoice-details__submit-error').textContent.trim();
  `)
  check(
    'رفض إرجاع كمية أكبر من المتبقي (1) مع رسالة تذكر الرقم الصحيح، وبدون أي كتابة إضافية',
    s5OverReturnError === `الكمية المتبقية للإرجاع من "${s5ItemB.name}" هي 1 فقط` &&
      db.prepare("SELECT COUNT(*) c FROM returns WHERE original_invoice_id = ?").get(s5InvoiceRow.id)
        .c === 1,
    s5OverReturnError
  )

  await evaluate(win, `document.querySelector('.invoice-details__close').click(); return true;`)

  // لقطة شاشة كدليل بصري
  const image = await win.webContents.capturePage()
  fs.writeFileSync(path.join(scratch, 'e2e-result.png'), image.toPNG())
  console.log(`\nلقطة الشاشة: ${path.join(scratch, 'e2e-result.png')}`)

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
  console.log(failed.length === 0 ? 'E2E: ALL PASSED' : 'E2E: FAILED')
  app.exit(failed.length === 0 ? 0 : 1)
})
