PRAGMA foreign_keys = ON;

-- الموظفين (كلهم نفس الصلاحية، بس محتاجين حساب دخول)
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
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
    purchase_price REAL NOT NULL DEFAULT 0 CHECK(purchase_price >= 0),
    wholesale_price REAL NOT NULL DEFAULT 0 CHECK(wholesale_price >= 0),
    retail_price REAL NOT NULL DEFAULT 0 CHECK(retail_price >= 0),
    quantity INTEGER NOT NULL DEFAULT 0 CHECK(typeof(quantity) = 'integer' AND quantity >= 0),
    min_quantity INTEGER NOT NULL DEFAULT 0 CHECK(typeof(min_quantity) = 'integer' AND min_quantity >= 0),
    last_received_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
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
    discount_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(discount_amount_minor >= 0),
    total_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_amount_minor >= 0),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- بنود الفاتورة
CREATE TABLE IF NOT EXISTS invoice_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id),
    quantity INTEGER NOT NULL CHECK(typeof(quantity) = 'integer' AND quantity > 0),
    price_type TEXT NOT NULL CHECK(price_type IN ('wholesale','retail')), -- ممكن يخالف default_price_type (استثناء يدوي)
    unit_price REAL NOT NULL,
    discount_amount REAL NOT NULL DEFAULT 0,     -- خصم مبلغ ثابت على هالسطر تحديدًا
    line_total REAL NOT NULL
    ,unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK(unit_price_minor >= 0)
    ,purchase_price_at_sale_minor INTEGER CHECK(purchase_price_at_sale_minor >= 0)
    ,gross_line_total_minor INTEGER NOT NULL DEFAULT 0 CHECK(gross_line_total_minor >= 0)
    ,allocated_invoice_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(allocated_invoice_discount_minor >= 0)
    ,net_line_revenue_minor INTEGER NOT NULL DEFAULT 0 CHECK(net_line_revenue_minor >= 0)
    ,historical_cogs_minor INTEGER CHECK(historical_cogs_minor >= 0)
    ,cost_basis_estimated INTEGER NOT NULL DEFAULT 0 CHECK(cost_basis_estimated IN (0,1))
);

-- رأس عملية المرتجع. كل سطور المرتجع والصف المالي الموحّد تتبع نفس الدفعة غير القابلة للتعديل.
-- original_invoice_id nullable فقط لدعم بيانات قديمة سبقت اشتراط ربط المرتجع بفاتورة.
CREATE TABLE IF NOT EXISTS return_batches (
    id TEXT PRIMARY KEY,
    original_invoice_id INTEGER REFERENCES invoices(id),
    payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','visa')),
    total_amount_minor INTEGER NOT NULL CHECK(total_amount_minor >= 0),
    reason TEXT,
    ledger_transaction_id INTEGER REFERENCES transactions(id),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TRIGGER IF NOT EXISTS return_batches_immutable_update
BEFORE UPDATE ON return_batches BEGIN SELECT RAISE(ABORT, 'return_batches are immutable'); END;
CREATE TRIGGER IF NOT EXISTS return_batches_immutable_delete
BEFORE DELETE ON return_batches BEGIN SELECT RAISE(ABORT, 'return_batches are immutable'); END;

-- المرتجعات
CREATE TABLE IF NOT EXISTS returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    original_invoice_id INTEGER REFERENCES invoices(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    quantity INTEGER NOT NULL CHECK(typeof(quantity) = 'integer' AND quantity > 0),
    price_type TEXT NOT NULL CHECK(price_type IN ('wholesale','retail')),
    amount REAL NOT NULL,
    invoice_item_id INTEGER REFERENCES invoice_items(id),
    return_batch_id TEXT NOT NULL REFERENCES return_batches(id),
    amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(amount_minor >= 0),
    returned_cogs_minor INTEGER CHECK(returned_cogs_minor >= 0),
    reason TEXT,
    restock INTEGER NOT NULL DEFAULT 1 CHECK(restock IN (0,1)),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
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
    min_price REAL NOT NULL DEFAULT 0 CHECK(min_price >= 0), -- الحد الأدنى المتفق عليه وقت الاستلام، يُفحص وقت التسليم
    status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK(status IN ('in_progress','repaired','failed','delivered')),
    payment_method TEXT CHECK(payment_method IN ('cash','visa')), -- يتحدد فقط عند التسليم
    total_amount REAL NOT NULL DEFAULT 0 CHECK(total_amount >= 0), -- المبلغ النهائي، يُثبَّت عند التسليم
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    delivered_at TEXT,
    created_by INTEGER REFERENCES users(id)
);

-- عمليات الصيانة (أكثر من عملية لكل طلب)
CREATE TABLE IF NOT EXISTS maintenance_operations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    maintenance_request_id INTEGER NOT NULL REFERENCES maintenance_requests(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    price REAL NOT NULL CHECK(price >= 0),
    notes TEXT,
    linked_item_id INTEGER REFERENCES items(id),   -- اختياري
    linked_item_quantity INTEGER,                   -- إذا مرتبطة بقطعة
    historical_part_cost_minor INTEGER CHECK(historical_part_cost_minor >= 0),
    part_cost_estimated INTEGER NOT NULL DEFAULT 0 CHECK(part_cost_estimated IN (0,1)),
    created_by INTEGER REFERENCES users(id),
    reversed_at TEXT,
    reversed_by INTEGER REFERENCES users(id),
    reversal_reason TEXT,
    reversal_stock_movement_id INTEGER REFERENCES stock_movements(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK(
      (linked_item_id IS NULL AND linked_item_quantity IS NULL AND historical_part_cost_minor IS NULL)
      OR
      (linked_item_id IS NOT NULL AND typeof(linked_item_quantity) = 'integer'
       AND linked_item_quantity > 0 AND historical_part_cost_minor IS NOT NULL)
    ),
    CHECK(
      (reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL AND reversal_stock_movement_id IS NULL)
      OR
      (reversed_at IS NOT NULL AND reversed_by IS NOT NULL AND length(trim(reversal_reason)) > 0
       AND reversal_stock_movement_id IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS maintenance_operation_reversals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    maintenance_operation_id INTEGER NOT NULL UNIQUE REFERENCES maintenance_operations(id),
    stock_movement_id INTEGER NOT NULL UNIQUE REFERENCES stock_movements(id),
    reason TEXT NOT NULL,
    actor_user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TRIGGER IF NOT EXISTS maintenance_operation_reversals_immutable_update
BEFORE UPDATE ON maintenance_operation_reversals BEGIN SELECT RAISE(ABORT, 'maintenance reversals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS maintenance_operation_reversals_immutable_delete
BEFORE DELETE ON maintenance_operation_reversals BEGIN SELECT RAISE(ABORT, 'maintenance reversals are immutable'); END;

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
    duration_value INTEGER NOT NULL CHECK(typeof(duration_value) = 'integer' AND duration_value > 0),
    duration_unit TEXT NOT NULL CHECK(duration_unit IN ('day','week','month','year')),
    start_date TEXT NOT NULL DEFAULT (datetime('now')),
    end_date TEXT NOT NULL,  -- تُحسب وقت الإدخال بناءً على duration
    CHECK(
      (source_type = 'sale' AND invoice_item_id IS NOT NULL
       AND maintenance_operation_id IS NULL AND maintenance_request_id IS NULL)
      OR
      (source_type = 'maintenance' AND invoice_item_id IS NULL
       AND ((maintenance_operation_id IS NOT NULL AND maintenance_request_id IS NULL)
         OR (maintenance_operation_id IS NULL AND maintenance_request_id IS NOT NULL)))
    )
);

-- جلسات الجرد: اسم الجلسة هو تاريخ فتحها، لكن عمرها لا يرتبط بمنتصف الليل.
-- تبقى جلسة واحدة فقط مفتوحة حتى يُقفلها المستخدم يدويًا.
CREATE TABLE IF NOT EXISTS daily_cash_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    count_date TEXT NOT NULL UNIQUE,
    opening_cash REAL NOT NULL DEFAULT 0,
    opening_cash_minor INTEGER NOT NULL DEFAULT 0 CHECK(opening_cash_minor >= 0),
    expected_cash REAL,
    expected_cash_minor INTEGER,
    actual_cash REAL,
    actual_cash_minor INTEGER CHECK(actual_cash_minor IS NULL OR actual_cash_minor >= 0),
    expected_visa REAL,
    expected_visa_minor INTEGER,
    actual_visa REAL,
    actual_visa_minor INTEGER CHECK(actual_visa_minor IS NULL OR actual_visa_minor >= 0),
    difference_cash REAL,
    difference_cash_minor INTEGER,
    difference_visa REAL,
    difference_visa_minor INTEGER,
    note TEXT,
    opened_by INTEGER REFERENCES users(id),
    opened_at TEXT,
    closed_by INTEGER REFERENCES users(id),
    closed_at TEXT,
    edited_by INTEGER REFERENCES users(id),
    edited_at TEXT
);

-- سحوبات الكاش (أكثر من سحبة باليوم الواحد)
CREATE TABLE IF NOT EXISTS cash_withdrawals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    daily_cash_count_id INTEGER NOT NULL REFERENCES daily_cash_counts(id) ON DELETE CASCADE,
    amount REAL NOT NULL,
    amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(amount_minor > 0),
    reason TEXT,
    created_by INTEGER REFERENCES users(id),
    voided_at TEXT,
    voided_by INTEGER REFERENCES users(id),
    void_reason TEXT,
    reversal_of_id INTEGER REFERENCES cash_withdrawals(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS daily_cash_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    daily_cash_count_id INTEGER NOT NULL REFERENCES daily_cash_counts(id),
    revision_type TEXT NOT NULL CHECK(revision_type IN ('close','edit')),
    before_snapshot TEXT,
    after_snapshot TEXT NOT NULL,
    reason TEXT,
    actor_user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TRIGGER IF NOT EXISTS daily_cash_revisions_immutable_update
BEFORE UPDATE ON daily_cash_revisions BEGIN SELECT RAISE(ABORT, 'daily cash revisions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS daily_cash_revisions_immutable_delete
BEFORE DELETE ON daily_cash_revisions BEGIN SELECT RAISE(ABORT, 'daily cash revisions are immutable'); END;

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
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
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
    amount REAL NOT NULL CHECK(amount >= 0),
    amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(amount_minor >= 0),
    payment_method TEXT NOT NULL CHECK(payment_method IN ('cash', 'visa')),
    reference_id INTEGER,
    daily_cash_count_id INTEGER REFERENCES daily_cash_counts(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id),
    movement_type TEXT NOT NULL CHECK(movement_type IN
      ('initial_stock','receive','sale','sale_return','maintenance_consumption',
       'maintenance_reversal','manual_adjustment','shrinkage','correction')),
    quantity_delta INTEGER NOT NULL CHECK(typeof(quantity_delta) = 'integer'),
    quantity_before INTEGER NOT NULL CHECK(quantity_before >= 0),
    quantity_after INTEGER NOT NULL CHECK(quantity_after >= 0),
    source_type TEXT,
    source_id INTEGER,
    batch_id TEXT,
    reason TEXT,
    actor_user_id INTEGER REFERENCES users(id),
    reversal_of_id INTEGER REFERENCES stock_movements(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK(typeof(quantity_before) = 'integer' AND typeof(quantity_after) = 'integer'),
    CHECK(quantity_after = quantity_before + quantity_delta)
);

CREATE TRIGGER IF NOT EXISTS stock_movements_immutable_update
BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT, 'stock_movements are immutable'); END;
CREATE TRIGGER IF NOT EXISTS stock_movements_immutable_delete
BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT, 'stock_movements are immutable'); END;

CREATE TABLE IF NOT EXISTS audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    action TEXT NOT NULL,
    before_snapshot TEXT,
    after_snapshot TEXT,
    reason TEXT,
    actor_user_id INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TRIGGER IF NOT EXISTS audit_events_immutable_update
BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events are immutable'); END;
CREATE TRIGGER IF NOT EXISTS audit_events_immutable_delete
BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events are immutable'); END;

-- فهارس لتسريع البحث بالباركود والفلترة بالحالة والتاريخ
CREATE INDEX IF NOT EXISTS idx_items_barcode ON items(barcode);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(created_at);
CREATE INDEX IF NOT EXISTS idx_maintenance_status ON maintenance_requests(status);
CREATE INDEX IF NOT EXISTS idx_daily_cash_date ON daily_cash_counts(count_date);
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(created_at);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item_date ON stock_movements(item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_returns_date ON returns(created_at);
CREATE INDEX IF NOT EXISTS idx_maintenance_received_date ON maintenance_requests(received_at);
CREATE INDEX IF NOT EXISTS idx_maintenance_delivered_date ON maintenance_requests(delivered_at);

-- فهارس المفاتيح الأجنبية المستخدَمة بـ JOIN/WHERE على كل شاشة تفاصيل وتقرير (فاتورة،
-- طلب صيانة، جرد يومي) - بدونها كل استعلام من هذا النوع بيعمل full table scan، وتأثيره
-- بيكبر مع الوقت كل ما تراكمت فواتير/طلبات أكتر. آمنة الإضافة على قاعدة موجودة لأن
-- db.exec(schemaSql) بينفَّذ كامل السكربت بكل إقلاع بغض النظر عن وجود الجداول أصلاً -
-- بعكس CREATE TABLE، فهارس CREATE INDEX IF NOT EXISTS مش محتاجة سطر بـ ADDED_COLUMNS.
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_item ON invoice_items(item_id);
CREATE INDEX IF NOT EXISTS idx_returns_invoice ON returns(original_invoice_id);
CREATE INDEX IF NOT EXISTS idx_returns_item ON returns(item_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_operations_request ON maintenance_operations(maintenance_request_id);
CREATE INDEX IF NOT EXISTS idx_warranties_invoice_item ON warranties(invoice_item_id);
CREATE INDEX IF NOT EXISTS idx_warranties_maintenance_request ON warranties(maintenance_request_id);
CREATE INDEX IF NOT EXISTS idx_cash_withdrawals_count ON cash_withdrawals(daily_cash_count_id);
