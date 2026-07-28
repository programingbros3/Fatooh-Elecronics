PRAGMA foreign_keys = ON;

-- الموظفين (كلهم نفس الصلاحية، بس محتاجين حساب دخول)
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- فئات البضاعة
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
);

-- الأصناف بالمخزون
CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    barcode TEXT UNIQUE,              -- ممكن يكون NULL لو ما إله باركود ولازم يُختار يدويًا
    name TEXT NOT NULL,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    purchase_price REAL NOT NULL DEFAULT 0,
    wholesale_price REAL NOT NULL DEFAULT 0,
    retail_price REAL NOT NULL DEFAULT 0,
    quantity INTEGER NOT NULL DEFAULT 0,
    min_quantity INTEGER NOT NULL DEFAULT 0,
    last_received_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- ملاحظة: حالة الصنف (متوفر/قارب على الانتهاء/منتهي) ما بتتخزن، بل تُحسب ديناميكيًا:
-- quantity = 0            -> منتهي
-- quantity <= min_quantity -> قارب على الانتهاء
-- quantity > min_quantity  -> متوفر

-- الفواتير (بيع)
CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_number TEXT NOT NULL UNIQUE,
    default_price_type TEXT NOT NULL CHECK(default_price_type IN ('wholesale','retail')),
    payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','visa')),
    discount_amount REAL NOT NULL DEFAULT 0,     -- خصم على كامل الفاتورة (مبلغ ثابت)
    total_amount REAL NOT NULL DEFAULT 0,        -- الصافي بعد كل الخصومات
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- بنود الفاتورة
CREATE TABLE IF NOT EXISTS invoice_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id),
    quantity INTEGER NOT NULL,
    price_type TEXT NOT NULL CHECK(price_type IN ('wholesale','retail')), -- ممكن يخالف default_price_type (استثناء يدوي)
    unit_price REAL NOT NULL,
    discount_amount REAL NOT NULL DEFAULT 0,     -- خصم مبلغ ثابت على هالسطر تحديدًا
    line_total REAL NOT NULL
);

-- المرتجعات
CREATE TABLE IF NOT EXISTS returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    original_invoice_id INTEGER REFERENCES invoices(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    quantity INTEGER NOT NULL,
    price_type TEXT NOT NULL CHECK(price_type IN ('wholesale','retail')),
    amount REAL NOT NULL,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- طلبات الصيانة
CREATE TABLE IF NOT EXISTS maintenance_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT,               -- اختياري، لو فاضي يُعرض "غير معروف"
    customer_phone TEXT,              -- اختياري
    device_name TEXT NOT NULL,
    issue_description TEXT,           -- وصف العطل كما وصفه الزبون وقت الاستلام
    -- نوع سعر الطلب: بيحدد من أي سعر بجدول items تُشتق تكلفة قطع الغيار المستهلكة بالعمليات
    price_type TEXT NOT NULL DEFAULT 'retail' CHECK(price_type IN ('wholesale','retail')),
    min_price REAL NOT NULL DEFAULT 0,      -- الحد الأدنى المتفق عليه وقت الاستلام، يُفحص وقت التسليم
    status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK(status IN ('in_progress','repaired','failed','delivered')),
    payment_method TEXT CHECK(payment_method IN ('cash','visa')), -- يتحدد فقط عند التسليم
    total_amount REAL NOT NULL DEFAULT 0,   -- المبلغ النهائي، يُثبَّت عند التسليم
    received_at TEXT NOT NULL DEFAULT (datetime('now')),
    delivered_at TEXT,
    created_by INTEGER REFERENCES users(id)
);

-- عمليات الصيانة (أكثر من عملية لكل طلب)
CREATE TABLE IF NOT EXISTS maintenance_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    maintenance_request_id INTEGER NOT NULL REFERENCES maintenance_requests(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    price REAL NOT NULL,
    notes TEXT,
    linked_item_id INTEGER REFERENCES items(id),   -- اختياري
    linked_item_quantity INTEGER,                   -- إذا مرتبطة بقطعة
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- الضمانات (تنطبق على بيع أو صيانة)
-- ثلاث مسارات ربط منفصلة حسب مصدر الضمان:
--   invoice_item_id           -> ضمان على بند بيع (لسا ما انبنى - TODO بوحدة المبيعات)
--   maintenance_request_id    -> ضمان على طلب صيانة ككل، يُدخَل لحظة التسليم (المسار المستخدم اليوم)
--   maintenance_operation_id  -> ضمان على عملية صيانة واحدة (محجوز لتفصيل مستقبلي، غير مستخدم)
CREATE TABLE IF NOT EXISTS warranties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_type TEXT NOT NULL CHECK(source_type IN ('sale','maintenance')),
    invoice_item_id INTEGER REFERENCES invoice_items(id),
    maintenance_operation_id INTEGER REFERENCES maintenance_operations(id),
    maintenance_request_id INTEGER REFERENCES maintenance_requests(id),
    duration_value INTEGER NOT NULL,
    duration_unit TEXT NOT NULL CHECK(duration_unit IN ('day','week','month','year')),
    start_date TEXT NOT NULL DEFAULT (datetime('now')),
    end_date TEXT NOT NULL   -- تُحسب وقت الإدخال بناءً على duration
);

-- الجرد اليومي
CREATE TABLE IF NOT EXISTS daily_cash_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    count_date TEXT NOT NULL UNIQUE,     -- تاريخ اليوم (يوم واحد = سطر واحد)
    opening_cash REAL NOT NULL DEFAULT 0,
    expected_cash REAL,
    actual_cash REAL,
    expected_visa REAL,
    actual_visa REAL,
    difference_cash REAL,
    difference_visa REAL,
    note TEXT,
    closed_by INTEGER REFERENCES users(id),
    closed_at TEXT
);

-- سحوبات الكاش (أكثر من سحبة باليوم الواحد)
CREATE TABLE IF NOT EXISTS cash_withdrawals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    daily_cash_count_id INTEGER NOT NULL REFERENCES daily_cash_counts(id) ON DELETE CASCADE,
    amount REAL NOT NULL,
    reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- سجل النسخ الاحتياطي - كل تشغيل بيكتب صفّين: واحد للمقصد المحلي وواحد لـ OneDrive
-- (المقصدان مستقلان تمامًا، فشل أحدهما ما بيلغي نجاح التاني - راجع "Backup System" بالسمري)
-- location: المقصد ('local' أو 'onedrive') لا مسار الملف. عمدًا بلا CHECK جديد عليه لأنه
-- موجود من اليوم الأول بهذا التعريف، و ALTER TABLE ADD COLUMN ما بيقدر يضيف CHECK
-- لقواعد البيانات القائمة - فإضافته هون كانت رح تخلّي القواعد الجديدة تفرض قيدًا ما
-- بتفرضه القديمة. القيم محصورة بالكود (BackupDestination) بدل القيد.
CREATE TABLE IF NOT EXISTS backups_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    backup_type TEXT NOT NULL CHECK(backup_type IN ('auto','manual')),
    location TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('success','failed')),
    file_path TEXT,          -- مسار ملف النسخة عند النجاح، NULL عند الفشل
    error_message TEXT,      -- رسالة عربية تشرح سبب الفشل، NULL عند النجاح
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- إعدادات عامة (اسم المحل وغيره لاحقًا)
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);

-- السجل الموحّد لكل عملية بيع/إرجاع/تسليم صيانة، يعتمد عليه الجرد اليومي لحساب "المتوقع"
-- القاعدة: amount دايمًا موجب، type هو اللي بيحدد إشارتها بالحسبة (مش قيمة سالبة بالجدول)
-- reference_id بدون foreign key صارم لأن جداول invoices/maintenance_requests لسا ما انبنت
CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK(type IN ('sale', 'return', 'maintenance_delivery')),
    amount REAL NOT NULL,
    payment_method TEXT NOT NULL CHECK(payment_method IN ('cash', 'visa')),
    reference_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- فهارس لتسريع البحث بالباركود والفلترة بالحالة والتاريخ
CREATE INDEX IF NOT EXISTS idx_items_barcode ON items(barcode);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(created_at);
CREATE INDEX IF NOT EXISTS idx_maintenance_status ON maintenance_requests(status);
CREATE INDEX IF NOT EXISTS idx_daily_cash_date ON daily_cash_counts(count_date);
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(created_at);
