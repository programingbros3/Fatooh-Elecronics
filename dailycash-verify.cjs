// سكربت تحقق يدوي لموديول الجرد اليومي - بنفس بنية e2e-temp.cjs بالضبط
// (تطبيق Electron فعلي، نفس preload/renderer المبنيين، نفس runMigrations/registerIpcHandlers
// من الكود المصدري، قاعدة بيانات ملف مؤقتة جديدة لا تلمس shop.db).
//
// لم يُدمَج بـ e2e-temp.cjs - نفس قرار سكربتات تحقق التقارير.
//
// التشغيل (بعد npm run build):
//   ./node_modules/.bin/electron ./dailycash-verify.cjs
//
// ما يتحقق منه:
//  1) أعمدة daily_cash_counts و cash_withdrawals الفعلية بعد المايغريشن الحقيقي.
//  2) "المتوقع" يطابق الحساب اليدوي من جدول transactions تمامًا - بفواتير مبيعات وإرجاع
//     وتسليمَي صيانة أُنشئت كلها عبر الـ handlers الحقيقية بطرق دفع معروفة مسبقًا،
//     وبصف transactions مؤرَّخ أمس للتأكد إنه مستثنى.
//  3) السحب يقلّل الكاش المتوقع فورًا بالواجهة، والفيزا ما بتتأثر.
//  4) الفرق (الفعلي − المتوقع) بيتحسب صح، وبيمنع الحفظ بدون ملاحظة (بالواجهة وبالباك اند).
//  5) الصف يُحفظ ويُقرأ صح من daily_cash_counts، ويوم واحد = صف واحد، وما بينعدّل بعد الإقفال.

const path = require('path')
const fs = require('fs')
const os = require('os')
const { app, BrowserWindow } = require('electron')

const repo = __dirname
const bundleDir = path.join(repo, '.e2e-tmp')
fs.mkdirSync(bundleDir, { recursive: true })
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-dailycash-out-'))
const Database = require(path.join(repo, 'node_modules/better-sqlite3'))
const esbuild = require(path.join(repo, 'node_modules/esbuild'))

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
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
};
true;
`

// نفس صيغة formatCurrency بـ src/utils/format.ts - لمطابقة النص المعروض بالـ DOM حرفيًا
function money(amount) {
  return `${amount.toFixed(2).replace(/\.?0+$/, '')} ₪`
}

async function run() {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fatooh-dailycash-')), 'shop.db')
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  const { runMigrations } = await bundle('electron/main/db/migrate.ts', 'migrate.bundle.js')
  const { registerIpcHandlers } = await bundle('electron/main/ipc/index.ts', 'ipc.bundle.js')

  runMigrations(db)

  // ================= 1) أعمدة الجدولين الفعلية بعد المايغريشن =================
  const countCols = db.prepare('PRAGMA table_info(daily_cash_counts)').all().map((c) => c.name)
  const withdrawalCols = db.prepare('PRAGMA table_info(cash_withdrawals)').all().map((c) => c.name)
  const expectedCountCols = [
    'id', 'count_date', 'opening_cash', 'expected_cash', 'actual_cash', 'expected_visa',
    'actual_visa', 'difference_cash', 'difference_visa', 'note', 'closed_by', 'closed_at'
  ]
  const expectedWithdrawalCols = ['id', 'daily_cash_count_id', 'amount', 'reason', 'created_at']
  check(
    'daily_cash_counts فيه كل الأعمدة المطلوبة بلا أي عمود مضاف',
    expectedCountCols.every((c) => countCols.includes(c)) &&
      countCols.length === expectedCountCols.length,
    countCols.join(',')
  )
  check(
    'cash_withdrawals فيه كل الأعمدة المطلوبة بلا أي عمود مضاف',
    expectedWithdrawalCols.every((c) => withdrawalCols.includes(c)) &&
      withdrawalCols.length === expectedWithdrawalCols.length,
    withdrawalCols.join(',')
  )
  const countDateUnique = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='daily_cash_counts'")
    .get().sql
  check('count_date عليه قيد UNIQUE (يوم واحد = صف واحد)', /count_date TEXT NOT NULL UNIQUE/.test(countDateUnique))

  // ---- أصناف بأسعار معروفة مسبقًا ----
  db.prepare(
    `INSERT INTO items (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('صنف جرد أ', 1, 40, 80, 100, 50, 1)`
  ).run()
  db.prepare(
    `INSERT INTO items (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
     VALUES ('صنف جرد ب', 1, 20, 40, 50, 50, 1)`
  ).run()
  const itemA = db.prepare("SELECT id FROM items WHERE name='صنف جرد أ'").get().id
  const itemB = db.prepare("SELECT id FROM items WHERE name='صنف جرد ب'").get().id

  registerIpcHandlers(db)

  const win = new BrowserWindow({
    width: 1400,
    height: 1100,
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

  // ---- دخول ----
  await waitFor(win, `document.querySelector('#password')`, 'حقل كلمة السر')
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#password'), 'admin123');
    document.querySelector('.login-submit').click();
    return true;
  `)
  await waitFor(win, `location.hash.includes('dashboard')`, 'الدخول للوحة الرئيسية')

  // ================= 2) بناء حركة اليوم عبر الـ handlers الحقيقية =================
  // كل صف transactions أدناه مكتوب من وحدة المبيعات/الصيانة نفسها - ما في INSERT يدوي
  // على transactions بهذا السكربت إطلاقًا، تمامًا كما بالتطبيق الفعلي.
  const seeded = await evaluate(win, `
    const inv1 = await window.api.sales.createInvoice({
      items: [{ item_id: ${itemA}, quantity: 2, price_type: 'retail' }],
      payment_method: 'cash', default_price_type: 'retail', discount_amount: 0
    });
    const inv2 = await window.api.sales.createInvoice({
      items: [{ item_id: ${itemB}, quantity: 3, price_type: 'retail' }],
      payment_method: 'visa', default_price_type: 'retail', discount_amount: 0
    });
    const ret = await window.api.sales.createReturn(inv1.data.invoice.id, [
      { item_id: ${itemA}, quantity: 1 }
    ]);
    const req1 = await window.api.maintenance.createRequest({ device_name: 'جهاز جرد كاش' });
    const del1 = await window.api.maintenance.markDelivered(req1.data.request.id, {
      final_amount: 150, payment_method: 'cash', warranty: null
    });
    const req2 = await window.api.maintenance.createRequest({ device_name: 'جهاز جرد فيزا' });
    const del2 = await window.api.maintenance.markDelivered(req2.data.request.id, {
      final_amount: 90, payment_method: 'visa', warranty: null
    });
    // فاتورة إضافية رح ننقل صف دفترها لأمس، للتأكد إنها تُستثنى من جرد اليوم
    const invOld = await window.api.sales.createInvoice({
      items: [{ item_id: ${itemB}, quantity: 1, price_type: 'retail' }],
      payment_method: 'cash', default_price_type: 'retail', discount_amount: 0
    });
    return {
      inv1: inv1.data.invoice.id, inv2: inv2.data.invoice.id,
      retOk: ret.success, invOld: invOld.data.invoice.id
    };
  `)
  check('إنشاء الفواتير والإرجاع وتسليمَي الصيانة نجح عبر الـ handlers الحقيقية', seeded.retOk === true)

  // نقل صف دفتر الفاتورة الأخيرة ليوم أمس (الشيء الوحيد الذي يُعدَّل يدويًا بهذا السكربت)
  db.prepare(
    "UPDATE transactions SET created_at = datetime('now', '-1 day') WHERE type = 'sale' AND reference_id = ?"
  ).run(seeded.invOld)

  const dbToday = db.prepare("SELECT date('now') AS d").get().d

  // ---- الحساب اليدوي من جدول transactions مباشرة (مرجع المقارنة) ----
  const ledger = db
    .prepare(
      `SELECT type, payment_method, SUM(amount) AS total FROM transactions
       WHERE date(created_at) = ? GROUP BY type, payment_method`
    )
    .all(dbToday)
  const pick = (type, method) =>
    ledger.find((r) => r.type === type && r.payment_method === method)?.total ?? 0
  const manual = {
    salesCash: pick('sale', 'cash'),
    salesVisa: pick('sale', 'visa'),
    returnsCash: pick('return', 'cash'),
    returnsVisa: pick('return', 'visa'),
    maintCash: pick('maintenance_delivery', 'cash'),
    maintVisa: pick('maintenance_delivery', 'visa')
  }
  check(
    'حركة اليوم بالدفتر مطابقة للمتوقع مسبقًا (200 كاش بيع، 150 فيزا بيع، 100 إرجاع كاش، 150+90 صيانة)',
    manual.salesCash === 200 && manual.salesVisa === 150 && manual.returnsCash === 100 &&
      manual.returnsVisa === 0 && manual.maintCash === 150 && manual.maintVisa === 90,
    JSON.stringify(manual)
  )
  check(
    'صف الدفتر المؤرَّخ أمس (50 كاش) مستثنى من مجاميع اليوم',
    db.prepare("SELECT COUNT(*) c FROM transactions WHERE date(created_at) < ?").get(dbToday).c === 1
  )

  // ================= 3) شاشة الجرد اليومي =================
  await evaluate(win, `location.hash = '#/daily-cash'; return true;`)
  await waitFor(win, `document.querySelector('#daily-cash-date')`, 'شاشة الجرد اليومي')

  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const localToday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const defaultDate = await evaluate(win, `return document.querySelector('#daily-cash-date').value;`)
  check('التاريخ الافتراضي هو تاريخ اليوم المحلي', defaultDate === localToday, defaultDate)

  // نضبط التاريخ صراحةً على يوم قاعدة البيانات (date('now') بـ UTC، نفس مرجع كل created_at
  // بالمخطط) حتى ما يفشل الفحص لمجرد اختلاف المنطقة الزمنية عن UTC
  if (defaultDate !== dbToday) {
    await evaluate(win, `
      window.__e2e.setValue(document.querySelector('#daily-cash-date'), '${dbToday}');
      return true;
    `)
    await sleep(400)
  }

  // ---- الكاش الافتتاحي 500 ----
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#daily-cash-opening'), '500');
    window.__e2e.byText('حفظ الكاش الافتتاحي').click();
    return true;
  `)
  await sleep(500)

  const openingRow = db.prepare('SELECT * FROM daily_cash_counts WHERE count_date = ?').get(dbToday)
  check('الكاش الافتتاحي انحفظ بصف daily_cash_counts للتاريخ الصحيح', openingRow && openingRow.opening_cash === 500)
  check('الصف انفتح بدون إقفال (closed_at فاضي)', openingRow && openingRow.closed_at === null)

  // ---- المتوقع = الحساب اليدوي بالضبط ----
  const expectedCashManual = 500 + (manual.salesCash - manual.returnsCash + manual.maintCash)
  const expectedVisaManual = manual.salesVisa - manual.returnsVisa + manual.maintVisa

  const shown1 = await evaluate(win, `
    return {
      cash: document.querySelector('#expected-cash').textContent.trim(),
      visa: document.querySelector('#expected-visa').textContent.trim()
    };
  `)
  check(
    `الكاش المتوقع بالواجهة = الحساب اليدوي من transactions (${expectedCashManual})`,
    shown1.cash === money(expectedCashManual),
    `${shown1.cash} vs ${money(expectedCashManual)}`
  )
  check(
    `الفيزا المتوقعة بالواجهة = الحساب اليدوي من transactions (${expectedVisaManual})`,
    shown1.visa === money(expectedVisaManual),
    `${shown1.visa} vs ${money(expectedVisaManual)}`
  )
  check(
    'تسليم الصيانة زاد الكاش المتوقع (ما انطرح) - إشارة موجبة بالدفتر',
    expectedCashManual === 750 && shown1.cash === money(750),
    shown1.cash
  )

  // ================= 4) السحب يقلّل الكاش المتوقع فورًا =================
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#withdrawal-amount'), '120');
    window.__e2e.setValue(document.querySelector('#withdrawal-reason'), 'دفع فاتورة كهرباء');
    window.__e2e.byText('تسجيل سحب').click();
    return true;
  `)
  await sleep(500)

  const shown2 = await evaluate(win, `
    return {
      cash: document.querySelector('#expected-cash').textContent.trim(),
      visa: document.querySelector('#expected-visa').textContent.trim(),
      body: document.querySelector('.daily-cash').innerText
    };
  `)
  check(
    'السحب (120) قلّل الكاش المتوقع فورًا بالواجهة بدون إعادة تحميل',
    shown2.cash === money(expectedCashManual - 120),
    `${shown2.cash} vs ${money(expectedCashManual - 120)}`
  )
  check('الفيزا المتوقعة ما تأثرت بالسحب', shown2.visa === money(expectedVisaManual), shown2.visa)
  check('ملاحظة السحبة ظهرت بالقائمة', shown2.body.includes('دفع فاتورة كهرباء'))

  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#withdrawal-amount'), '30');
    window.__e2e.byText('تسجيل سحب').click();
    return true;
  `)
  await sleep(500)

  const expectedCashFinal = expectedCashManual - 150
  const shown3 = await evaluate(win, `return document.querySelector('#expected-cash').textContent.trim();`)
  check(
    `سحبة ثانية (30) قلّلت المتوقع مرة تانية (${expectedCashFinal})`,
    shown3 === money(expectedCashFinal),
    shown3
  )

  const withdrawalRows = db
    .prepare('SELECT * FROM cash_withdrawals WHERE daily_cash_count_id = ? ORDER BY id')
    .all(openingRow.id)
  check(
    'السحبتان صفّان مستقلان مربوطان بصف اليوم، والملاحظة الفاضية انحفظت NULL',
    withdrawalRows.length === 2 && withdrawalRows[0].amount === 120 &&
      withdrawalRows[0].reason === 'دفع فاتورة كهرباء' && withdrawalRows[1].amount === 30 &&
      withdrawalRows[1].reason === null,
    JSON.stringify(withdrawalRows.map((w) => [w.amount, w.reason]))
  )

  // رفض سحب صفر/سالب - بالواجهة وبالباك اند
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#withdrawal-amount'), '0');
    window.__e2e.byText('تسجيل سحب').click();
    return true;
  `)
  await sleep(300)
  const zeroWithdrawalError = await evaluate(win, `
    const el = [...document.querySelectorAll('.daily-cash__error')].pop();
    return el ? el.textContent.trim() : null;
  `)
  check(
    'سحب بمبلغ صفر مرفوض بالواجهة قبل أي استدعاء',
    zeroWithdrawalError === 'مبلغ السحب لازم يكون رقم أكبر من صفر',
    zeroWithdrawalError
  )
  const negativeViaIpc = await evaluate(win, `
    return await window.api.dailyCash.addWithdrawal('${dbToday}', { amount: -5 });
  `)
  check(
    'سحب سالب مرفوض بالباك اند كمان (حارس فعلي لا واجهة فقط)',
    negativeViaIpc.success === false &&
      negativeViaIpc.error === 'مبلغ السحب لازم يكون رقم أكبر من صفر',
    negativeViaIpc.error
  )
  check(
    'المحاولتان المرفوضتان ما كتبتا أي صف سحب إضافي',
    db.prepare('SELECT COUNT(*) c FROM cash_withdrawals').get().c === 2
  )

  await evaluate(win, `window.__e2e.setValue(document.querySelector('#withdrawal-amount'), ''); return true;`)

  // ================= 5) الفرق والملاحظة الإلزامية =================
  // فعلي كاش أقل بـ30 من المتوقع، والفيزا مطابقة
  const actualCash = expectedCashFinal - 30
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#actual-cash'), '${actualCash}');
    window.__e2e.setValue(document.querySelector('#actual-visa'), '${expectedVisaManual}');
    return true;
  `)
  await sleep(300)

  const diffState = await evaluate(win, `
    return {
      cash: document.querySelector('#difference-cash').textContent.trim(),
      visa: document.querySelector('#difference-visa').textContent.trim(),
      warning: !!document.querySelector('#difference-warning'),
      noteRequired: document.querySelector('#daily-cash-note').className.includes('required'),
      cashCardDanger: document.querySelector('#difference-cash').closest('.daily-cash__card')
        .className.includes('daily-cash__card--danger'),
      visaCardDanger: document.querySelector('#difference-visa').closest('.daily-cash__card')
        .className.includes('daily-cash__card--danger')
    };
  `)
  check('فرق الكاش المعروض = الفعلي − المتوقع (−30)', diffState.cash === money(-30), diffState.cash)
  check('فرق الفيزا صفر لأن الفعلي مطابق للمتوقع', diffState.visa === money(0), diffState.visa)
  check('تحذير الفرق البصري ظهر', diffState.warning)
  check('بطاقة فرق الكاش صارت بلون التحذير، وبطاقة الفيزا لأ', diffState.cashCardDanger && !diffState.visaCardDanger)
  check('حقل ملاحظة الفرق صار مطلوبًا بصريًا', diffState.noteRequired)

  // محاولة حفظ بلا ملاحظة
  await evaluate(win, `window.__e2e.byText('حفظ وإقفال الجرد').click(); return true;`)
  await sleep(300)
  const noNoteError = await evaluate(win, `
    const el = [...document.querySelectorAll('.daily-cash__error')].pop();
    return {
      error: el ? el.textContent.trim() : null,
      confirmOpen: !!document.querySelector('.confirm-dialog__confirm')
    };
  `)
  check(
    'الحفظ بفرق بلا ملاحظة مرفوض، وما فتح حتى مودال التأكيد',
    noNoteError.error === 'في فرق بالجرد - لازم تكتب ملاحظة تفسّر الفرق قبل الحفظ' &&
      noNoteError.confirmOpen === false,
    noNoteError.error
  )
  check(
    'ما انكتب أي إقفال بقاعدة البيانات بعد المحاولة المرفوضة',
    db.prepare('SELECT closed_at FROM daily_cash_counts WHERE count_date = ?').get(dbToday)
      .closed_at === null
  )

  // نفس المنع بالباك اند مباشرة (لو نودي على القناة بلا واجهة)
  const noNoteViaIpc = await evaluate(win, `
    return await window.api.dailyCash.closeDay('${dbToday}', {
      opening_cash: 500, actual_cash: ${actualCash}, actual_visa: ${expectedVisaManual}, note: '   '
    });
  `)
  check(
    'الباك اند نفسه يرفض الإقفال بفرق وملاحظة فاضية/مسافات',
    noNoteViaIpc.success === false &&
      noNoteViaIpc.error === 'في فرق بالجرد - لازم تكتب ملاحظة تفسّر الفرق قبل الحفظ',
    noNoteViaIpc.error
  )

  // ================= 6) الإقفال عبر ConfirmDialog =================
  await evaluate(win, `
    window.__e2e.setValue(document.querySelector('#daily-cash-note'), 'نقص 30 - سُلّم سلفة للفني بدون سند');
    window.__e2e.byText('حفظ وإقفال الجرد').click();
    return true;
  `)
  await waitFor(win, `document.querySelector('.confirm-dialog__confirm')`, 'مودال تأكيد الإقفال')
  check('الإقفال يمر عبر ConfirmDialog المشترك (عملية حسّاسة)', true)
  check(
    'ما انكتب أي إقفال قبل تأكيد المودال',
    db.prepare('SELECT closed_at FROM daily_cash_counts WHERE count_date = ?').get(dbToday)
      .closed_at === null
  )

  await evaluate(win, `document.querySelector('.confirm-dialog__confirm').click(); return true;`)
  await sleep(700)

  const closedRow = db.prepare('SELECT * FROM daily_cash_counts WHERE count_date = ?').get(dbToday)
  check('الصف انحفظ مُقفلًا (closed_at مكتوب)', closedRow.closed_at !== null, closedRow.closed_at)
  check(
    'المتوقع المخزَّن (كاش/فيزا) = المحسوب يدويًا من transactions ناقص السحوبات',
    closedRow.expected_cash === expectedCashFinal && closedRow.expected_visa === expectedVisaManual,
    `${closedRow.expected_cash} / ${closedRow.expected_visa}`
  )
  check(
    'الفعلي المخزَّن كما أدخله المستخدم',
    closedRow.actual_cash === actualCash && closedRow.actual_visa === expectedVisaManual
  )
  check(
    'الفرق المخزَّن = الفعلي − المتوقع لكل عملة على حدة',
    closedRow.difference_cash === -30 && closedRow.difference_visa === 0,
    `${closedRow.difference_cash} / ${closedRow.difference_visa}`
  )
  check(
    'ملاحظة الفرق انحفظت، و closed_by انكتب من المستخدم المسجَّل دخوله',
    closedRow.note === 'نقص 30 - سُلّم سلفة للفني بدون سند' && closedRow.closed_by === 1,
    `${closedRow.note} / closed_by=${closedRow.closed_by}`
  )
  check(
    'يوم واحد = صف واحد بالضبط رغم تعدد الحفظات قبل الإقفال',
    db.prepare('SELECT COUNT(*) c FROM daily_cash_counts WHERE count_date = ?').get(dbToday).c === 1
  )

  // ---- القراءة بعد الإقفال: الواجهة تعرض المحفوظ لا تعيد حسابه ----
  const closedUi = await evaluate(win, `return document.querySelector('.daily-cash').innerText;`)
  check(
    'بعد الإقفال الواجهة تعرض المتوقع والفعلي والفرق والملاحظة المحفوظة',
    closedUi.includes(money(expectedCashFinal)) && closedUi.includes(money(actualCash)) &&
      closedUi.includes(money(-30)) && closedUi.includes('نقص 30 - سُلّم سلفة للفني بدون سند'),
    closedUi.replace(/\n/g, ' | ').slice(0, 400)
  )
  check(
    'نماذج التعديل (الكاش الافتتاحي/السحب/الإقفال) اختفت بعد الإقفال',
    !closedUi.includes('حفظ الكاش الافتتاحي') && !closedUi.includes('تسجيل سحب') &&
      !closedUi.includes('حفظ وإقفال الجرد')
  )
  const staleErrors = await evaluate(win, `
    return document.querySelectorAll('.daily-cash__error, #difference-warning').length;
  `)
  check('ما ضل أي شريط خطأ أو تحذير معلّق من المحاولات المرفوضة بعد نجاح الإقفال', staleErrors === 0, String(staleErrors))

  // ---- المنع بعد الإقفال بالباك اند ----
  const afterClose = await evaluate(win, `
    return {
      withdrawal: await window.api.dailyCash.addWithdrawal('${dbToday}', { amount: 10 }),
      opening: await window.api.dailyCash.setOpeningCash('${dbToday}', 999),
      close: await window.api.dailyCash.closeDay('${dbToday}', {
        opening_cash: 500, actual_cash: 1, actual_visa: 1, note: 'محاولة ثانية'
      })
    };
  `)
  const lockedMessage = 'تم إغلاق الجرد لهذا اليوم مسبقًا، ما بينعدّل'
  check(
    'بعد الإقفال: السحب والكاش الافتتاحي والإقفال مرة ثانية كلها مرفوضة بنفس الرسالة',
    afterClose.withdrawal.error === lockedMessage && afterClose.opening.error === lockedMessage &&
      afterClose.close.error === lockedMessage,
    `${afterClose.withdrawal.error} / ${afterClose.opening.error} / ${afterClose.close.error}`
  )
  const stillIntact = db.prepare('SELECT * FROM daily_cash_counts WHERE count_date = ?').get(dbToday)
  check(
    'الصف المُقفل ما تغيّر بأي من المحاولات المرفوضة',
    stillIntact.opening_cash === 500 && stillIntact.actual_cash === actualCash &&
      db.prepare('SELECT COUNT(*) c FROM cash_withdrawals').get().c === 2
  )

  // ================= 7) يوم بلا حركة + يوم أمس =================
  const emptyDay = await evaluate(win, `
    return await window.api.dailyCash.getSummary('2020-01-01');
  `)
  check(
    'يوم بلا حركة: كل الأرقام أصفار، بلا سحوبات، وغير مُقفل',
    emptyDay.success === true && emptyDay.data.expectedCash === 0 &&
      emptyDay.data.expectedVisa === 0 && emptyDay.data.withdrawals.length === 0 &&
      emptyDay.data.isClosed === false && emptyDay.data.count === null
  )
  check(
    'قراءة ملخص يوم غير موجود ما أنشأت له صفًا بقاعدة البيانات',
    db.prepare('SELECT COUNT(*) c FROM daily_cash_counts').get().c === 1
  )

  const yesterday = db.prepare("SELECT date('now','-1 day') AS d").get().d
  const yesterdaySummary = await evaluate(win, `
    return await window.api.dailyCash.getSummary('${yesterday}');
  `)
  check(
    'جرد أمس يعكس فاتورة أمس وحدها (50 كاش) ولا يرى حركة اليوم إطلاقًا',
    yesterdaySummary.data.expectedCash === 50 && yesterdaySummary.data.expectedVisa === 0 &&
      yesterdaySummary.data.movement.salesCash === 50,
    JSON.stringify(yesterdaySummary.data.movement)
  )

  const badDate = await evaluate(win, `return await window.api.dailyCash.getSummary('2026/07/28');`)
  check(
    'تاريخ بصيغة غير صالحة مرفوض برسالة عربية',
    badDate.success === false && badDate.error === 'تاريخ الجرد غير صالح',
    badDate.error
  )

  // لقطتان كدليل بصري على الشاشة المُقفلة (أعلى الصفحة وأسفلها). لازم win.show() قبلها:
  // capturePage على نافذة مخفية بترجع آخر إطار مرسوم (قديم) لا الحالة الحالية.
  win.show()
  await sleep(800)
  await evaluate(win, `window.scrollTo(0, 0); document.querySelector('.main-layout__content')?.scrollTo(0, 0); return true;`)
  await sleep(400)
  const topImage = await win.webContents.capturePage()
  fs.writeFileSync(path.join(scratch, 'dailycash-top.png'), topImage.toPNG())

  await evaluate(win, `
    const el = document.scrollingElement;
    const box = document.querySelector('.daily-cash').parentElement;
    box.scrollTop = box.scrollHeight;
    el.scrollTop = el.scrollHeight;
    return true;
  `)
  await sleep(400)
  const bottomImage = await win.webContents.capturePage()
  fs.writeFileSync(path.join(scratch, 'dailycash-bottom.png'), bottomImage.toPNG())
  console.log(`\nلقطات الشاشة: ${scratch}`)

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
  console.log(failed.length === 0 ? 'DAILY CASH: ALL PASSED' : 'DAILY CASH: FAILED')
  app.exit(failed.length === 0 ? 0 : 1)
})
