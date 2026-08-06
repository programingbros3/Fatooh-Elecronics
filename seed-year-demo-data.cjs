// سكربت تطوير لمرة واحدة: يملأ shop.db بسنة كاملة من بيانات تجريبية واقعية
// (فئات، أصناف، فواتير بيع، طلبات صيانة، توريد بضاعة، جرد يومي) عبر محاكاة يومية
// زمنية تحترم نفس قواعد العمل الموجودة بـ electron/main/ipc/*.ts (لا تُستدعى مباشرة
// لأنها IPC handlers، فمنطقها معاد هون بـ SQL/JS مطابق تمامًا: ترقيم الفواتير،
// حساب الضمان، خصم/إضافة الكمية، وحساب "المتوقع" بالجرد اليومي من transactions حصرًا).
//
// يشتغل بـ Electron's Node (better-sqlite3 مبني ضد ABI الخاص فيه لا Node النظام):
//   ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron seed-year-demo-data.cjs
//
// لا يلمس جدول users (كلمة السر الحالية بتضل زي ما هي) ولا settings/backups_log.
// بيصفّر كل الجداول التشغيلية الأخرى (فئات/أصناف/فواتير/صيانة/جرد) قبل التوليد.

const path = require('node:path')
const Database = require('better-sqlite3')

const DB_PATH = path.join(__dirname, 'shop.db')
const SIM_DAYS = 365

// ===== PRNG بذرة ثابتة (mulberry32) - نفس النتيجة بكل تشغيل، مفيد للتحقق والتصحيح =====
function mulberry32(seed) {
  let a = seed >>> 0
  return function rng() {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rng = mulberry32(20260801)

function randInt(min, max) {
  return Math.floor(rng() * (max - min + 1)) + min
}
function randFloat(min, max) {
  return rng() * (max - min) + min
}
function chance(p) {
  return rng() < p
}
function pick(arr) {
  return arr[Math.floor(rng() * arr.length)]
}
function weightedIndex(weights) {
  const total = weights.reduce((s, w) => s + w, 0)
  let r = rng() * total
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]
    if (r <= 0) return i
  }
  return weights.length - 1
}
function roundMoney(value) {
  return Math.round(value * 100) / 100
}

// ===== تواريخ =====
const TODAY = new Date()
TODAY.setHours(0, 0, 0, 0)
// يوم المحاكاة 0 هو أول يوم استلم فيه المستخدم التطبيق (قبل سنة)، وآخر يوم هو أمس -
// اليوم الحالي يضل فاضي كبداية استخدام فعلي جديد بعد البيانات التجريبية
function dateAtDayIndex(dayIndex) {
  const d = new Date(TODAY)
  d.setDate(d.getDate() - SIM_DAYS + dayIndex)
  return d
}
function pad(n) {
  return String(n).padStart(2, '0')
}
function fmtDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function fmtDateTime(d, hour, minute, second) {
  return `${fmtDate(d)} ${pad(hour)}:${pad(minute)}:${pad(second)}`
}
// وقت عشوائي بساعات دوام محل إلكترونيات واقعية (9ص - 9م)
function businessDateTime(dayDate) {
  return fmtDateTime(dayDate, randInt(9, 20), randInt(0, 59), randInt(0, 59))
}
// نفس صيغة computeWarrantyEndDate بـ electron/main/utils/warranty.ts حرفيًا
function computeWarrantyEndDate(startDate, durationValue, durationUnit) {
  const [year, month, day] = startDate.split('-').map(Number)
  const end = new Date(year, month - 1, day)
  switch (durationUnit) {
    case 'day':
      end.setDate(end.getDate() + durationValue)
      break
    case 'week':
      end.setDate(end.getDate() + durationValue * 7)
      break
    case 'month':
      end.setMonth(end.getMonth() + durationValue)
      break
    case 'year':
      end.setFullYear(end.getFullYear() + durationValue)
      break
  }
  return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`
}
const WARRANTY_UNITS = ['month', 'month', 'month', 'year', 'week'] // موزونة نحو أشهر (أكثر واقعية لقطع إلكترونيات)

// ===== الفئات (20) مع نطاق سعر شراء تقريبي لكل فئة لواقعية الأسعار =====
const CATEGORIES = [
  { name: 'أسلاك وكوابل', min: 5, max: 40 },
  { name: 'شواحن ومحولات', min: 15, max: 80 },
  { name: 'سماعات وإكسسوارات صوت', min: 20, max: 150 },
  { name: 'إكسسوارات موبايل', min: 5, max: 60 },
  { name: 'إكسسوارات كمبيوتر', min: 20, max: 150 },
  { name: 'بطاريات', min: 10, max: 100 },
  { name: 'عدة تصليح', min: 15, max: 120 },
  { name: 'شاشات وقطع عرض', min: 100, max: 800 },
  { name: 'لوحات مفاتيح وماوس', min: 30, max: 250 },
  { name: 'بطاقات ذاكرة وتخزين محمول', min: 20, max: 300 },
  { name: 'هارد ديسك وSSD', min: 80, max: 600 },
  { name: 'راوترات وشبكات', min: 60, max: 500 },
  { name: 'كاميرات مراقبة', min: 100, max: 700 },
  { name: 'مكبرات وأجهزة صوت', min: 50, max: 400 },
  { name: 'ريموتات', min: 10, max: 60 },
  { name: 'إضاءة LED', min: 8, max: 70 },
  { name: 'مراوح وتبريد', min: 25, max: 200 },
  { name: 'أدوات لحام ولوازمها', min: 15, max: 150 },
  { name: 'قطع غيار لابتوب', min: 80, max: 900 },
  { name: 'قطع غيار موبايل', min: 30, max: 400 }
]

const NAME_PARTS = {
  0: ['كابل USB-C', 'كابل Lightning', 'كابل HDMI', 'كابل شاحن أندرويد', 'كابل شبكة', 'كابل AUX', 'كابل OTG', 'كابل VGA', 'كابل مضاعف طاقة', 'كابل تمديد'],
  1: ['شاحن سريع 20 واط', 'شاحن حائط 65 واط', 'شاحن سيارة', 'محول طاقة لابتوب', 'شاحن لاسلكي', 'محول جهد', 'باور بانك 10000mAh', 'باور بانك 20000mAh'],
  2: ['سماعة بلوتوث', 'سماعة سلكية', 'سماعة رأس Gaming', 'سماعة أذن لاسلكية', 'مايكروفون USB', 'مكبر صوت بلوتوث صغير'],
  3: ['جراب موبايل', 'واقي شاشة زجاجي', 'حامل موبايل للسيارة', 'عصا سيلفي', 'مسكة موبايل', 'حافظة جلد'],
  4: ['ماوس باد', 'كاميرا ويب', 'حامل لابتوب', 'مروحة تبريد لابتوب', 'موزع USB', 'قارئ بطاقات ذاكرة'],
  5: ['بطارية لابتوب', 'بطارية موبايل', 'بطارية ساعة', 'بطاريات قلوية AA', 'بطاريات قلوية AAA', 'بطارية كاميرا'],
  6: ['طقم مفكات دقيقة', 'مكواة لحام', 'مسدس حرارة', 'ملقط دقيق', 'شفاط لحام', 'طقم فتح موبايل'],
  7: ['شاشة موبايل بديلة', 'شاشة لابتوب بديلة', 'زجاج لمس موبايل', 'فليكس شاشة', 'شاشة LED خارجية'],
  8: ['لوحة مفاتيح لاسلكية', 'ماوس لاسلكي', 'لوحة مفاتيح Gaming', 'ماوس Gaming', 'لوحة مفاتيح سلكية'],
  9: ['فلاش ميموري 32GB', 'فلاش ميموري 64GB', 'ذاكرة SD 64GB', 'ذاكرة Micro SD 128GB', 'هارد خارجي محمول'],
  10: ['هارد ديسك داخلي 1TB', 'هارد ديسك داخلي 2TB', 'SSD 256GB', 'SSD 512GB', 'SSD NVMe 1TB'],
  11: ['راوتر واي فاي', 'موزع شبكة 8 مخارج', 'كرت شبكة USB', 'مقوي إشارة واي فاي', 'كابل شبكة 20 متر'],
  12: ['كاميرا مراقبة داخلية', 'كاميرا مراقبة خارجية', 'جهاز DVR 4 قنوات', 'كاميرا واي فاي متحركة'],
  13: ['مكبر صوت للحاسوب', 'ساوند بار', 'سماعة بلوتوث كبيرة', 'مكبر صوت للسيارة'],
  14: ['ريموت تكييف بديل', 'ريموت تلفزيون بديل', 'ريموت رسيفر', 'ريموت يونيفرسال'],
  15: ['شريط إضاءة LED', 'لمبة LED ذكية', 'كشاف LED صغير', 'إضاءة خلفية للشاشة'],
  16: ['مروحة تبريد كيسة', 'مروحة CPU', 'قاعدة تبريد لابتوب', 'مروحة USB مكتبية'],
  17: ['سلك لحام قصدير', 'مادة فلكس لحام', 'كحول تنظيف إلكتروني', 'شفاط لحام يدوي'],
  18: ['كيبورد لابتوب بديل', 'مروحة لابتوب داخلية', 'مفصلة شاشة لابتوب', 'بورت شحن لابتوب', 'كارت شاشة لابتوب مستعمل'],
  19: ['بورت شحن موبايل', 'بطارية موبايل أصلية', 'سماعة داخلية موبايل', 'كاميرا موبايل بديلة', 'باكية موبايل خلفية']
}
const VARIANTS = ['', ' - أبيض', ' - أسود', ' موديل A1', ' موديل B2', ' نوع فاخر', ' اقتصادي', ' Type-C', ' 1 متر', ' 2 متر']

function generateItemName(categoryIndex) {
  const base = pick(NAME_PARTS[categoryIndex])
  const variant = chance(0.4) ? pick(VARIANTS) : ''
  return `${base}${variant}`
}

const usedBarcodes = new Set()
function generateBarcode() {
  let code
  do {
    code = '2' + String(randInt(0, 999999999999)).padStart(12, '0')
  } while (usedBarcodes.has(code))
  usedBarcodes.add(code)
  return code
}

const DEVICE_NAMES = [
  'موبايل سامسونج', 'موبايل آيفون', 'موبايل شاومي', 'لابتوب ديل', 'لابتوب HP', 'لابتوب لينوفو',
  'لابتوب آبل', 'شاشة LG', 'شاشة سامسونج', 'طابعة HP', 'راوتر TP-Link', 'تابلت آيباد',
  'ساعة ذكية', 'سماعة بلوتوث', 'كاميرا مراقبة', 'بلايستيشن 4', 'بلايستيشن 5', 'جهاز DVD',
  'مكيف - وحدة تحكم', 'مروحة كهربائية', 'خلاط كهربائي', 'شاحن لابتوب', 'كمبيوتر مكتبي'
]
const ISSUE_DESCRIPTIONS = [
  'لا يعمل نهائيًا', 'الشاشة مكسورة', 'لا يشحن', 'يعيد التشغيل من تلقاء نفسه', 'بطء شديد',
  'لا يوجد صوت', 'المنفذ لا يعمل', 'يسخن بسرعة', 'مشكلة بالبرمجيات', 'تلف بعد وقوع',
  'ضعف بالبطارية', 'خلل بالشبكة', 'الكاميرا لا تعمل', 'أزرار لا تستجيب', 'تسرب مياه'
]
const CUSTOMER_FIRST = ['محمد', 'أحمد', 'خالد', 'عمر', 'يوسف', 'سامي', 'ياسر', 'فادي', 'رامي', 'نور', 'سارة', 'ليلى', 'هبة', 'رنا', 'دينا']
const CUSTOMER_LAST = ['العلي', 'الحسن', 'المصري', 'الشريف', 'حمدان', 'قاسم', 'عودة', 'زيدان', 'صالح', 'كريم']
function generateCustomerName() {
  return `${pick(CUSTOMER_FIRST)} ${pick(CUSTOMER_LAST)}`
}
function generatePhone() {
  return `09${randInt(10000000, 99999999)}`
}
const WITHDRAWAL_REASONS = ['دفعة لمورد', 'مصروف يومي', 'سحب صاحب المحل', 'شراء أدوات صيانة', 'صيانة المحل']
const CASH_NOTES = ['فرق بسيط بالباقي', 'خطأ بسيط بالحساب اليدوي', 'نسيان تسجيل سحبة صغيرة', 'فرق تقريب أثناء البيع']

function main(db) {
  const adminUser = db.prepare('SELECT id FROM users LIMIT 1').get()
  if (!adminUser) {
    console.error('لا يوجد مستخدم بقاعدة البيانات - شغّل التطبيق مرة قبل السكربت حتى ينشأ المستخدم الافتراضي')
    process.exit(1)
  }
  const userId = adminUser.id

  console.log('Resetting operational tables (users/settings/backups_log preserved)...')
  db.exec(`
    DELETE FROM cash_withdrawals;
    DELETE FROM daily_cash_counts;
    DELETE FROM warranties;
    DELETE FROM returns;
    DELETE FROM invoice_items;
    DELETE FROM invoices;
    DELETE FROM maintenance_operations;
    DELETE FROM maintenance_requests;
    DELETE FROM transactions;
    DELETE FROM items;
    DELETE FROM categories;
    DELETE FROM sqlite_sequence WHERE name IN (
      'categories','items','invoices','invoice_items','returns',
      'maintenance_requests','maintenance_operations','warranties',
      'daily_cash_counts','cash_withdrawals','transactions'
    );
  `)

  const insertCategory = db.prepare('INSERT INTO categories (name) VALUES (?)')
  const categoryIds = CATEGORIES.map((c) => Number(insertCategory.run(c.name).lastInsertRowid))

  const insertItem = db.prepare(`
    INSERT INTO items
      (barcode, name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity, last_received_at, notes, created_at, updated_at)
    VALUES (@barcode, @name, @category_id, @purchase_price, @wholesale_price, @retail_price, @quantity, @min_quantity, @last_received_at, @notes, @created_at, @updated_at)
  `)

  // حالة كل صنف بالذاكرة أثناء المحاكاة (الكمية الحية + الأسعار + وزن الشعبية للبيع)
  const items = [] // { id, category_id, quantity, wholesale_price, retail_price, min_quantity, popularity }

  function createItem(categoryIndex, dayDate, initialQuantity) {
    const category = CATEGORIES[categoryIndex]
    const purchase = roundMoney(randFloat(category.min, category.max))
    const wholesale = roundMoney(purchase * randFloat(1.15, 1.35))
    const retail = roundMoney(wholesale * randFloat(1.15, 1.45))
    const minQuantity = randInt(3, 15)
    const hasBarcode = chance(0.85)
    const dateStr = fmtDate(dayDate)
    const dateTimeStr = businessDateTime(dayDate)

    const result = insertItem.run({
      barcode: hasBarcode ? generateBarcode() : null,
      name: generateItemName(categoryIndex),
      category_id: categoryIds[categoryIndex],
      purchase_price: purchase,
      wholesale_price: wholesale,
      retail_price: retail,
      quantity: initialQuantity,
      min_quantity: minQuantity,
      last_received_at: dateStr,
      notes: null,
      created_at: dateTimeStr,
      updated_at: dateTimeStr
    })

    items.push({
      id: Number(result.lastInsertRowid),
      category_id: categoryIds[categoryIndex],
      quantity: initialQuantity,
      wholesale_price: wholesale,
      retail_price: retail,
      min_quantity: minQuantity,
      // وزن شعبية عشوائي (بعض الأصناف تُباع أكثر بكثير من غيرها - نفس واقع أي محل)
      popularity: randFloat(0.2, chance(0.15) ? 8 : 2)
    })
  }

  // ===== الأيام 0-2: أول 3 أيام باستلام التطبيق - حتى 300 صنف موزعة على 20 فئة =====
  console.log('Seeding first 3 days: categories + up to 300 items...')
  const ITEMS_PER_DAY_START = [150, 100, 50] // مجموعها 300
  for (let day = 0; day < 3; day++) {
    const dayDate = dateAtDayIndex(day)
    for (let i = 0; i < ITEMS_PER_DAY_START[day]; i++) {
      const categoryIndex = randInt(0, CATEGORIES.length - 1)
      createItem(categoryIndex, dayDate, randInt(15, 120))
    }
  }
  console.log(`  -> ${items.length} items created in first 3 days`)

  // ===== تحضير الاستعلامات المُعاد استخدامها بكل المحاكاة =====
  const insertInvoice = db.prepare(`
    INSERT INTO invoices (invoice_number, default_price_type, payment_method, discount_amount, total_amount, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const insertInvoiceItem = db.prepare(`
    INSERT INTO invoice_items (invoice_id, item_id, quantity, price_type, unit_price, discount_amount, line_total)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `)
  const insertReturn = db.prepare(`
    INSERT INTO returns (original_invoice_id, item_id, quantity, price_type, amount, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const insertWarranty = db.prepare(`
    INSERT INTO warranties
      (source_type, invoice_item_id, maintenance_operation_id, maintenance_request_id, duration_value, duration_unit, start_date, end_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertRequest = db.prepare(`
    INSERT INTO maintenance_requests
      (customer_name, customer_phone, device_name, issue_description, price_type, min_price, status, payment_method, total_amount, received_at, delivered_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateRequestStatus = db.prepare('UPDATE maintenance_requests SET status = ? WHERE id = ?')
  const deliverRequest = db.prepare(`
    UPDATE maintenance_requests SET status = 'delivered', payment_method = ?, total_amount = ?, delivered_at = ? WHERE id = ?
  `)
  const insertOperation = db.prepare(`
    INSERT INTO maintenance_operations (maintenance_request_id, description, price, notes, linked_item_id, linked_item_quantity, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const insertTransaction = db.prepare(`
    INSERT INTO transactions (type, amount, payment_method, reference_id, created_at) VALUES (?, ?, ?, ?, ?)
  `)
  const insertDailyCash = db.prepare(`
    INSERT INTO daily_cash_counts
      (count_date, opening_cash, expected_cash, actual_cash, expected_visa, actual_visa, difference_cash, difference_visa, note, closed_by, closed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertWithdrawal = db.prepare(`
    INSERT INTO cash_withdrawals (daily_cash_count_id, amount, reason, created_at) VALUES (?, ?, ?, ?)
  `)
  const dayMovementStmt = db.prepare(`
    SELECT type, payment_method, SUM(amount) AS total FROM transactions WHERE date(created_at) = ? GROUP BY type, payment_method
  `)

  function adjustQuantity(itemState, delta) {
    itemState.quantity += delta
  }

  function pickInStockItem() {
    const inStock = items.filter((it) => it.quantity > 0)
    if (inStock.length === 0) return null
    const weights = inStock.map((it) => it.popularity)
    return inStock[weightedIndex(weights)]
  }

  const OPERATION_DESCRIPTIONS = [
    'فحص عام وتشخيص العطل', 'تغيير قطعة تالفة', 'تنظيف داخلي وصيانة وقائية', 'تحديث برمجيات',
    'لحام دقيق بالبورد', 'تغيير بطارية', 'تغيير شاشة', 'إصلاح منفذ الشحن', 'استبدال كيبورد',
    'إصلاح مشكلة شبكة', 'تركيب قطعة غيار', 'تغيير مروحة تبريد'
  ]

  // جدول أحداث الصيانة المستقبلية: كل عنصر مصفوفة إغلاقات تُنفَّذ عند وصول المحاكاة لهذا اليوم
  const maintenanceEvents = Array.from({ length: SIM_DAYS }, () => [])
  const returnEvents = Array.from({ length: SIM_DAYS }, () => [])

  let dailyCashRunningActualCash = randFloat(2000, 4000) // كاش افتتاحي أول يوم

  let totalInvoices = 0
  let totalInvoiceItems = 0
  let totalReturns = 0
  let totalRequests = 0
  let totalOperations = 0
  let totalDelivered = 0
  let totalWarranties = 0
  let totalReceivingEvents = 0

  let nextReceivingDay = randInt(2, 3)

  console.log('Running day-by-day simulation (365 days)...')
  for (let day = 0; day < SIM_DAYS; day++) {
    const dayDate = dateAtDayIndex(day)
    const dateStr = fmtDate(dayDate)

    // ----- إضافة أصناف جديدة أسبوعيًا (بعد أول أسبوع) -----
    if (day >= 7 && day % 7 === 0) {
      const count = randInt(3, 5)
      for (let i = 0; i < count; i++) {
        const categoryIndex = randInt(0, CATEGORIES.length - 1)
        createItem(categoryIndex, dayDate, randInt(5, 40))
      }
    }

    // ----- توريد بضاعة كل 2-3 أيام -----
    if (day >= nextReceivingDay && items.length > 0) {
      const receiveCount = randInt(3, 10)
      // ترجيح نحو الأصناف منخفضة المخزون - أقرب لواقع "بيجدد اللي خلص أول"
      const sorted = [...items].sort((a, b) => a.quantity - b.quantity)
      const pool = sorted.slice(0, Math.max(receiveCount * 3, 20))
      for (let i = 0; i < receiveCount && pool.length > 0; i++) {
        const idx = randInt(0, pool.length - 1)
        const itemState = pool.splice(idx, 1)[0]
        const added = randInt(10, 150)
        adjustQuantity(itemState, added)
        db.prepare(
          "UPDATE items SET quantity = ?, last_received_at = ?, updated_at = ? WHERE id = ?"
        ).run(itemState.quantity, dateStr, businessDateTime(dayDate), itemState.id)
        totalReceivingEvents++
      }
      nextReceivingDay = day + randInt(2, 3)
    }

    // ----- المبيعات: 30-50 فاتورة باليوم -----
    const salesCount = randInt(30, 50)
    let dayInvoiceSeq = 0

    for (let s = 0; s < salesCount; s++) {
      const lineCountRoll = rng()
      const lineCount = lineCountRoll < 0.45 ? 1 : lineCountRoll < 0.75 ? 2 : lineCountRoll < 0.9 ? 3 : 4
      const chosenItems = []
      const seen = new Set()
      for (let i = 0; i < lineCount; i++) {
        const itemState = pickInStockItem()
        if (!itemState || seen.has(itemState.id)) continue
        const maxQty = Math.min(itemState.quantity, 3)
        if (maxQty <= 0) continue
        seen.add(itemState.id)
        chosenItems.push({ itemState, quantity: randInt(1, maxQty) })
      }
      if (chosenItems.length === 0) continue

      const priceType = chance(0.7) ? 'retail' : 'wholesale'
      const paymentMethod = chance(0.65) ? 'cash' : 'visa'
      const invoiceTime = businessDateTime(dayDate)

      dayInvoiceSeq++
      const invoiceNumber = `INV-${dateStr.replace(/-/g, '')}-${String(dayInvoiceSeq).padStart(4, '0')}`

      const lines = chosenItems.map(({ itemState, quantity }) => {
        const unitPrice = priceType === 'wholesale' ? itemState.wholesale_price : itemState.retail_price
        return { itemState, quantity, unit_price: unitPrice, line_total: roundMoney(quantity * unitPrice) }
      })
      const subtotal = roundMoney(lines.reduce((sum, l) => sum + l.line_total, 0))
      const discount = chance(0.15) ? roundMoney(subtotal * randFloat(0.02, 0.1)) : 0
      const total = roundMoney(subtotal - discount)

      const invoiceResult = insertInvoice.run(
        invoiceNumber,
        priceType,
        paymentMethod,
        discount,
        total,
        userId,
        invoiceTime
      )
      const invoiceId = Number(invoiceResult.lastInsertRowid)
      totalInvoices++

      for (const line of lines) {
        const lineResult = insertInvoiceItem.run(
          invoiceId,
          line.itemState.id,
          line.quantity,
          priceType,
          line.unit_price,
          line.line_total
        )
        adjustQuantity(line.itemState, -line.quantity)
        totalInvoiceItems++

        if (chance(0.15)) {
          const durationUnit = pick(WARRANTY_UNITS)
          const durationValue = durationUnit === 'year' ? 1 : durationUnit === 'month' ? pick([3, 6, 12]) : randInt(1, 4)
          insertWarranty.run(
            'sale',
            Number(lineResult.lastInsertRowid),
            null,
            null,
            durationValue,
            durationUnit,
            dateStr,
            computeWarrantyEndDate(dateStr, durationValue, durationUnit)
          )
          totalWarranties++
        }
      }

      insertTransaction.run('sale', total, paymentMethod, invoiceId, invoiceTime)

      // إرجاع محتمل خلال 1-10 أيام قادمة لنسبة صغيرة من الفواتير
      if (chance(0.03)) {
        const returnDayOffset = randInt(1, 10)
        const returnDay = day + returnDayOffset
        if (returnDay < SIM_DAYS) {
          returnEvents[returnDay].push(() => {
            const line = pick(lines)
            const returnQty = randInt(1, line.quantity)
            const netRatio = subtotal > 0 ? total / subtotal : 0
            const amount = roundMoney((line.line_total / line.quantity) * returnQty * netRatio)
            const returnDate = dateAtDayIndex(returnDay)
            const returnTime = businessDateTime(returnDate)
            insertReturn.run(invoiceId, line.itemState.id, returnQty, priceType, amount, userId, returnTime)
            adjustQuantity(line.itemState, returnQty)
            insertTransaction.run('return', amount, paymentMethod, invoiceId, returnTime)
            totalReturns++
          })
        }
      }
    }

    // ----- طلبات صيانة جديدة: 20-30 باليوم، مع جدولة كامل دورة حياتها -----
    const maintenanceCount = randInt(20, 30)
    for (let m = 0; m < maintenanceCount; m++) {
      const priceType = chance(0.75) ? 'retail' : 'wholesale'
      const minPrice = roundMoney(randFloat(10, 300))
      const receivedTime = businessDateTime(dayDate)
      const hasCustomerInfo = chance(0.9)

      const result = insertRequest.run(
        hasCustomerInfo ? generateCustomerName() : null,
        hasCustomerInfo ? generatePhone() : null,
        pick(DEVICE_NAMES),
        chance(0.85) ? pick(ISSUE_DESCRIPTIONS) : null,
        priceType,
        minPrice,
        'in_progress',
        null,
        0,
        receivedTime,
        null,
        userId
      )
      const requestId = Number(result.lastInsertRowid)
      totalRequests++

      const opCountRoll = rng()
      const opCount = opCountRoll < 0.5 ? 1 : opCountRoll < 0.85 ? 2 : 3
      const outcomeRoll = rng()
      const outcome = outcomeRoll < 0.82 ? 'repaired' : outcomeRoll < 0.94 ? 'failed' : 'abandoned'
      const willDeliver = outcome !== 'abandoned' && chance(0.97)

      let lastOpDay = day
      for (let o = 0; o < opCount; o++) {
        const opDay = Math.min(lastOpDay + randInt(0, 2), SIM_DAYS - 1)
        lastOpDay = opDay
        maintenanceEvents[opDay].push(() => {
          const opDate = dateAtDayIndex(opDay)
          const opTime = businessDateTime(opDate)
          const useItem = chance(0.4)
          let linkedItemId = null
          let linkedQuantity = null
          let price

          if (useItem) {
            const itemState = pickInStockItem()
            if (itemState) {
              linkedItemId = itemState.id
              linkedQuantity = randInt(1, 2)
              if (linkedQuantity > itemState.quantity) linkedQuantity = itemState.quantity
              if (linkedQuantity > 0) {
                const unitPrice = priceType === 'wholesale' ? itemState.wholesale_price : itemState.retail_price
                price = roundMoney(unitPrice * linkedQuantity)
                adjustQuantity(itemState, -linkedQuantity)
              } else {
                linkedItemId = null
                linkedQuantity = null
                price = roundMoney(randFloat(10, 150))
              }
            } else {
              price = roundMoney(randFloat(10, 150))
            }
          } else {
            price = roundMoney(randFloat(10, 150))
          }

          insertOperation.run(
            requestId,
            pick(OPERATION_DESCRIPTIONS),
            price,
            null,
            linkedItemId,
            linkedQuantity,
            opTime
          )
          totalOperations++

          if (o === opCount - 1) {
            const finalStatus = outcome === 'failed' ? 'failed' : 'repaired'
            updateRequestStatus.run(finalStatus, requestId)
          }
        })
      }

      if (willDeliver) {
        const deliverDay = Math.min(lastOpDay + randInt(0, 3), SIM_DAYS - 1)
        maintenanceEvents[deliverDay].push(() => {
          const request = db.prepare('SELECT status FROM maintenance_requests WHERE id = ?').get(requestId)
          if (!request || request.status === 'delivered') return

          const operations = db
            .prepare('SELECT price FROM maintenance_operations WHERE maintenance_request_id = ?')
            .all(requestId)
          const opsTotal = roundMoney(operations.reduce((sum, o) => sum + o.price, 0))

          let finalAmount
          if (request.status === 'failed') {
            finalAmount = roundMoney(Math.min(opsTotal, minPrice > 0 ? randFloat(0, minPrice) : 0))
          } else {
            finalAmount = Math.max(opsTotal, minPrice)
          }

          const paymentMethod = chance(0.6) ? 'cash' : 'visa'
          const deliverDate = dateAtDayIndex(deliverDay)
          const deliverTime = businessDateTime(deliverDate)

          deliverRequest.run(paymentMethod, finalAmount, deliverTime, requestId)

          if (request.status !== 'failed' && chance(0.25)) {
            const durationUnit = pick(WARRANTY_UNITS)
            const durationValue = durationUnit === 'year' ? 1 : durationUnit === 'month' ? pick([1, 3, 6]) : randInt(1, 4)
            const startDate = fmtDate(deliverDate)
            insertWarranty.run(
              'maintenance',
              null,
              null,
              requestId,
              durationValue,
              durationUnit,
              startDate,
              computeWarrantyEndDate(startDate, durationValue, durationUnit)
            )
            totalWarranties++
          }

          insertTransaction.run('maintenance_delivery', finalAmount, paymentMethod, requestId, deliverTime)
          totalDelivered++
        })
      }
    }

    // ----- تنفيذ أحداث الصيانة والإرجاعات المجدولة لهذا اليوم -----
    for (const event of maintenanceEvents[day]) event()
    for (const event of returnEvents[day]) event()

    // ----- جرد اليوم -----
    const movementRows = dayMovementStmt.all(dateStr)
    let salesCash = 0, returnsCash = 0, maintenanceCash = 0
    let salesVisa = 0, returnsVisa = 0, maintenanceVisa = 0
    for (const row of movementRows) {
      const isCash = row.payment_method === 'cash'
      const total = roundMoney(row.total)
      if (row.type === 'sale') {
        if (isCash) salesCash = total
        else salesVisa = total
      } else if (row.type === 'return') {
        if (isCash) returnsCash = total
        else returnsVisa = total
      } else if (row.type === 'maintenance_delivery') {
        if (isCash) maintenanceCash = total
        else maintenanceVisa = total
      }
    }

    const openingCash = roundMoney(dailyCashRunningActualCash)

    // سحوبات كاش عشوائية (0-2 باليوم)
    const withdrawalCount = chance(0.55) ? (chance(0.15) ? 2 : 1) : 0
    const dayWithdrawals = []
    for (let w = 0; w < withdrawalCount; w++) {
      dayWithdrawals.push({
        amount: roundMoney(randFloat(20, 300)),
        reason: pick(WITHDRAWAL_REASONS)
      })
    }
    const withdrawalsTotal = roundMoney(dayWithdrawals.reduce((s, w) => s + w.amount, 0))

    const cashMovement = salesCash - returnsCash + maintenanceCash
    const visaMovement = salesVisa - returnsVisa + maintenanceVisa
    const expectedCash = roundMoney(openingCash + cashMovement - withdrawalsTotal)
    const expectedVisa = roundMoney(visaMovement)

    const hasDiff = chance(0.3)
    const diffCashAmount = hasDiff ? roundMoney(randFloat(-15, 15)) : 0
    const diffVisaAmount = hasDiff && chance(0.3) ? roundMoney(randFloat(-10, 10)) : 0
    const actualCash = roundMoney(expectedCash + diffCashAmount)
    const actualVisa = roundMoney(expectedVisa + diffVisaAmount)
    const note = diffCashAmount !== 0 || diffVisaAmount !== 0 ? pick(CASH_NOTES) : null
    const closedAt = fmtDateTime(dayDate, 21, randInt(30, 59), randInt(0, 59))

    const dailyCashResult = insertDailyCash.run(
      dateStr,
      openingCash,
      expectedCash,
      actualCash,
      expectedVisa,
      actualVisa,
      diffCashAmount,
      diffVisaAmount,
      note,
      userId,
      closedAt
    )
    const dailyCashId = Number(dailyCashResult.lastInsertRowid)

    for (const w of dayWithdrawals) {
      insertWithdrawal.run(dailyCashId, w.amount, w.reason, businessDateTime(dayDate))
    }

    // الكاش الافتتاحي لليوم التالي = الفعلي المُقفَل عليه اليوم (استمرارية درج الكاش)
    dailyCashRunningActualCash = actualCash

    if (day % 30 === 0 || day === SIM_DAYS - 1) {
      console.log(`  day ${day + 1}/${SIM_DAYS} (${dateStr}) - invoices so far: ${totalInvoices}, requests: ${totalRequests}, items: ${items.length}`)
    }
  }

  console.log('\nSummary:')
  console.log('  categories       ', categoryIds.length)
  console.log('  items            ', items.length)
  console.log('  invoices         ', totalInvoices)
  console.log('  invoice_items    ', totalInvoiceItems)
  console.log('  returns          ', totalReturns)
  console.log('  maintenance reqs ', totalRequests)
  console.log('  operations       ', totalOperations)
  console.log('  delivered reqs   ', totalDelivered)
  console.log('  warranties       ', totalWarranties)
  console.log('  receiving events ', totalReceivingEvents)
  console.log('  daily_cash_counts', SIM_DAYS)
  console.log('\nDone.')
}

const db = new Database(DB_PATH)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
db.pragma('busy_timeout = 10000')

try {
  // كل التوليد بمعاملة واحدة كبيرة: أسرع بكثير من commit لكل INSERT، وإما تنجح كلها أو
  // ولا وحدة لو صار استثناء بالمنتصف (rollback تلقائي)
  db.transaction(() => main(db))()
} finally {
  db.close()
}
