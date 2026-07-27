// اختبار E2E للمشروع: المصادقة (auth) + موديول الصيانة.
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
// التشغيل (لازم `npm run build` يكون انعمل قبله):
//   ./node_modules/.bin/electron ./e2e-temp.cjs
//
// بيانات الدخول: admin / admin123 - المستخدم المزروع فعليًا بـ migrate.ts.
// المرحلة الأولى من الاختبار مخصصة للتحقق إن الدخول بيمر عبر bcrypt وجدول users،
// وإن كلمة السر الوهمية القديمة ('123') صارت مرفوضة (regression test لثغرة da6e9ba).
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
  const { registerIpcHandlers } = await bundle('electron/main/ipc/index.ts', 'ipc.bundle.js')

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

  await win.loadFile(path.join(repo, 'out/renderer/index.html'))
  await win.webContents.executeJavaScript(HELPERS)

  // ================= المرحلة 1: المصادقة =================
  // regression test لثغرة da6e9ba: كلمة السر كانت تُقارن بثابت '123' بالكود
  // بدل bcrypt على جدول users.
  await waitFor(win, `document.querySelector('#username')`, 'حقل اسم المستخدم')
  check('شاشة الدخول فيها حقل اسم مستخدم منفصل عن كلمة السر', true)

  // 1/ كلمة السر الوهمية القديمة لازم تُرفض من الواجهة
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#username'), 'admin');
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
    'admin/123 (كلمة السر الوهمية القديمة) مرفوضة ولا تدخل',
    rejectedOldPassword.hash.includes('login'),
    rejectedOldPassword.hash
  )
  check(
    'رسالة الرفض عربية واضحة',
    rejectedOldPassword.error === 'اسم المستخدم أو كلمة السر غير صحيحة',
    rejectedOldPassword.error
  )

  // 2/ مستخدم غير موجود - عبر الجسر مباشرة للتأكد من شكل IpcResult
  const ghost = await evaluate(win, `
    return await window.api.auth.login('لا-يوجد-هذا-المستخدم', 'أي-كلمة-سر');
  `)
  check('مستخدم غير موجود: IpcResult ناجح النقل (success: true)', ghost.success === true)
  check('مستخدم غير موجود: نتيجة الدخول success=false', ghost.data.success === false)
  check(
    'مستخدم غير موجود: رسالة عربية واضحة',
    ghost.data.message === 'اسم المستخدم أو كلمة السر غير صحيحة',
    ghost.data.message
  )
  check('مستخدم غير موجود: ما رجع أي بيانات مستخدم', ghost.data.user === undefined)

  // 3/ كلمة سر فاضية أو مسافات لازم تُرفض كمان
  const empty = await evaluate(win, `return await window.api.auth.login('admin', '');`)
  check('كلمة سر فاضية مرفوضة', empty.data.success === false)
  const blankUser = await evaluate(win, `return await window.api.auth.login('   ', 'admin123');`)
  check('اسم مستخدم فاضي مرفوض', blankUser.data.success === false)

  // 4/ بيانات صحيحة عبر الواجهة
  await evaluate(win, `
    const e = window.__e2e;
    e.setValue(document.querySelector('#username'), 'admin');
    e.setValue(document.querySelector('#password'), 'admin123');
    document.querySelector('.login-submit').click();
    return true;
  `)
  await waitFor(win, `location.hash.includes('dashboard')`, 'الانتقال للوحة الرئيسية')
  check('admin/admin123 (المزروع بـ migrate.ts عبر bcrypt) يدخل بنجاح', true)

  // 5/ التحقق إن الجلسة جايّة من صف users الحقيقي مش من قيمة ثابتة
  const seededUser = db.prepare("SELECT * FROM users WHERE username = 'admin'").get()
  const sessionUser = await evaluate(win, `
    const r = await window.api.auth.login('admin', 'admin123');
    return r.data.user;
  `)
  check(
    'المستخدم المرجَّع مطابق لصف users (id/username/full_name)',
    sessionUser.id === seededUser.id &&
      sessionUser.username === 'admin' &&
      sessionUser.full_name === seededUser.full_name,
    JSON.stringify(sessionUser)
  )
  check('اسم المستخدم المعروض جاي من قاعدة البيانات مش ثابت "الإدارة"',
    sessionUser.full_name === 'مدير النظام', sessionUser.full_name)
  check('ما تسرّب password_hash للـ renderer', sessionUser.password_hash === undefined)
  check(
    'الهاش المخزّن هاش bcrypt فعلي مش نص صريح',
    /^\$2[aby]\$\d{2}\$/.test(seededUser.password_hash),
    seededUser.password_hash.slice(0, 7)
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
