# Project Summary

## Overview
This project is a local-first Electron + React + TypeScript desktop management system for an electronics shop. The current application includes password authentication, a dashboard, inventory and category management, sales and returns, maintenance intake and delivery, a unified invoices screen, five reports with PDF/Excel export, manually opened daily-cash sessions, backup/restore, printing, settings, and light/dark themes. Data is stored in a local SQLite database through typed Electron IPC; the renderer has no direct Node or database access.

> **Current-state note (2026-08-06):** this file grew chronologically while the app was being built. The sections below now include the latest features, but the authoritative risk and quality review is [`APP_AUDIT_REPORT.md`](./APP_AUDIT_REPORT.md). Where an old test count or historical design note conflicts with the current-state sections, the current implementation and the audit report take precedence.

### Current feature snapshot

- **Authentication and shell:** password-only login against bcrypt hashes in SQLite; temporary lockout; protected React routes; eight-icon navigation rail; current account display; live clock; logout; persisted light/dark theme.
- **Dashboard:** active/latest cash-session status, session sales totals, low/out-of-stock counts, maintenance alerts, and shortcuts.
- **Inventory:** categories, create/edit/delete items, fuzzy Arabic name/barcode search, barcode auto-detection, stock receiving, low/out/available status, sensitive-price hold-to-reveal, item details, server-side counts, pagination, and configurable page size.
- **Sales and invoices:** retail/wholesale line pricing, invoice discount, cash/visa payment, per-line warranties, stock deduction, returns with stock restoration, printable invoice details, and a merged sale/maintenance invoice list.
- **Maintenance:** persisted intake draft, customer/device/issue data, minimum price and price type, status workflow, priced operations, linked spare-part consumption, delivery/payment, warranty, and printable request details.
- **Reports:** sales, profit, maintenance, inventory status, and top/bottom products; persisted date/filter choices; PDF and Excel export.
- **Daily cash:** one explicit open session at a time, opening cash, ledger-linked movements, withdrawals, close settlement, historical settlement edits, and a backup trigger after close.
- **Backup and data transfer:** local plus secondary/OneDrive destinations, automatic startup and post-close backups, manual backup, retention, history, custom destinations, full database export, validated import, and relaunch after import.
- **Shared UX:** toasts, confirm dialogs, reusable modals/filters/pickers, route code splitting, persisted drafts and filters, pagination, SVG icons, formatting utilities, and print-preview windows.

## Root Files
- `package.json`
  - Defines dependencies, devDependencies, and scripts.
  - Key scripts: `dev`, `build`, `preview`, `typecheck`, `build:win`, `postinstall`.
  - Uses `electron-vite` for development and building.
  - Uses `electron-builder` for packaging the app.

- `README.md`
  - Contains the Arabic project overview, requirements, development/build commands, architecture, security notes, and manual verification commands.

- `electron.vite.config.ts`
  - Electron Vite configuration file.

- `electron-builder.json5`
  - Electron Builder configuration file.

- `tsconfig.json`
  - TypeScript configuration for the renderer and shared code.

- `tsconfig.node.json`
  - TypeScript config for Node/Electron main process code.

- `index.html`
  - The HTML entrypoint loaded by the renderer, used by Vite.

## Electron Main Process
Electron main process code lives under `electron/main`.

- `electron/main/index.ts`
  - App startup file.
  - Creates the main BrowserWindow and configures `preload`.
  - Handles application lifecycle events (`ready`, `activate`, `window-all-closed`).
  - Loads a development URL when `ELECTRON_RENDERER_URL` exists, otherwise loads the compiled renderer HTML.
  - Initializes the database and IPC handlers before creating the window.
  - Enables `sandbox`, `contextIsolation`, and disables Node integration in the renderer.
  - Restricts new windows to the system browser and starts the daily automatic backup after the first renderer load.

- `electron/main/db/connection.ts`
  - Creates and returns a `better-sqlite3` database instance.
  - Uses `app.isPackaged` to choose database path.
  - Enables WAL journaling and foreign key support.

- `electron/main/db/migrate.ts`
  - Executes SQL schema migrations from `schema.sql`.
  - Seeds a default user (password `admin123`) on first run.
  - Uses bcrypt for password hashing.
#### Adding a column to an existing table — the required pattern for every future module
**هذا نمط عام للمشروع كله، مش تفصيل خاص بوحدة الصيانة.** أول من احتاجه كانت الصيانة، لكن أي وحدة لاحقة (تقارير، جرد يومي، إدارة مستخدمين...) تحتاج توسيع جدول موجود لازم تمشي بنفس الطريق.

**المشكلة**: `schema.sql` كله `CREATE TABLE IF NOT EXISTS`. قاعدة بيانات موجودة عند مستخدم فيها الجدول أصلاً **بتتخطى التعريف الجديد بالكامل**، فأي عمود بتضيفه على جدول قائم ما رح يظهر عندها أبداً — بس رح يشتغل تمام عندك لو قاعدتك جديدة. هاد الفرق بين "شغّال عندي" و"مكسور عند الفريق".

**الحل**: `addMissingColumns(db)` في `migrate.ts`، بتنفّذ بعد `db.exec(schemaSql)` مباشرة. بتمر على مصفوفة `ADDED_COLUMNS`، وبتقرأ `PRAGMA table_info(<table>)` لكل عمود، وبتنفّذ `ALTER TABLE ... ADD COLUMN` بس للناقص. آمنة للتشغيل بكل إقلاع (idempotent)، والصفوف الموجودة بتاخد قيمة `DEFAULT`.

**الخطوات لأي عمود جديد على جدول موجود:**
1. عدّل تعريف الجدول في `schema.sql` (لقواعد البيانات الجديدة).
2. ضيف سطر في `ADDED_COLUMNS` بـ `migrate.ts` (لقواعد البيانات القائمة).
3. حدّث الأنواع في `electron/main/ipc/*.ts` و`src/types/*.ts`.

**القيد الذي لا يمكن تجاوزه**: كل مُدخَل في `ADDED_COLUMNS` لازم يكون إضافة آمنة — nullable، أو `NOT NULL` مع `DEFAULT`. و`ALTER TABLE ADD COLUMN` في SQLite **لا يستطيع** إضافة أو تعديل قيد `CHECK` أو `UNIQUE` على جدول قائم؛ هذا يتطلب إعادة بناء الجدول كاملاً (إنشاء جدول جديد → نسخ الصفوف → حذف القديم → إعادة تسمية). لذلك أي تغيير على قيم `CHECK` مسموحة هو قرار أثقل بكثير من إضافة عمود — وهذا بالضبط سبب عدم إضافة حالة صيانة جديدة (انظر Design decisions في Maintenance Module).

المصفوفة تحمل حالياً **11 عموداً**: أربعة للصيانة (`maintenance_requests.issue_description`, `.price_type`, `.min_price`, و`warranties.maintenance_request_id`)، اثنان للنسخ الاحتياطي (`backups_log.file_path` و`.error_message`)، وأربعة لأثر جلسة الجرد (`daily_cash_counts.opened_by`, `.opened_at`, `.edited_by`, `.edited_at`) بالإضافة إلى `transactions.daily_cash_count_id`. بعد الإضافات، `migrateDailyCashSessions(db)` يربط الحركات القديمة بصفوف الجرد، يقفل الجلسات القديمة الزائدة، وينشئ فهرساً جزئياً فريداً يضمن جلسة مفتوحة واحدة فقط.

- `electron/main/db/schema.sql`
  - SQLite schema definitions for all tables: `users`, `settings`, `categories`, `items`, `invoices`, `invoice_items`, `returns`, `maintenance_requests`, `maintenance_operations`, `warranties`, `daily_cash_counts`, `cash_withdrawals`, `backups_log`, `transactions`.

### Inventory Tables

#### `categories`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `name` | TEXT NOT NULL UNIQUE | |

Seeded on first run with four default categories: اكسسوارات كمبيوتر، أسلاك وكوابل، بطاريات ومحولات، عدة تصليح.

#### `items`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `barcode` | TEXT UNIQUE | nullable — بعض الأصناف بدون باركود |
| `name` | TEXT NOT NULL | |
| `category_id` | INTEGER NOT NULL → categories(id) | |
| `purchase_price` | REAL NOT NULL DEFAULT 0 | |
| `wholesale_price` | REAL NOT NULL DEFAULT 0 | |
| `retail_price` | REAL NOT NULL DEFAULT 0 | |
| `quantity` | INTEGER NOT NULL DEFAULT 0 | |
| `min_quantity` | INTEGER NOT NULL DEFAULT 0 | |
| `last_received_at` | TEXT | ISO date، يتحدث عند كل استلام كمية |
| `notes` | TEXT | nullable |
| `created_at` | TEXT NOT NULL DEFAULT datetime('now') | |
| `updated_at` | TEXT NOT NULL DEFAULT datetime('now') | |

**حالة الصنف لا تُخزَّن**، تُحسب دائماً في الكود عبر `getItemStatus(item)`:
- `quantity === 0` → `'out'` (منتهي)
- `quantity <= min_quantity` → `'low'` (قارب على الانتهاء)
- غير ذلك → `'available'` (متوفر)

### Sales Tables
كل الكتابة على هذه الجداول تمر حصراً عبر `electron/main/ipc/sales.ipc.ts` (انظر قسم **Sales Module** أدناه).

#### `invoices`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `invoice_number` | TEXT NOT NULL UNIQUE | بصيغة `INV-YYYYMMDD-NNNN`، يُولَّد داخل `sales.ipc.ts` |
| `default_price_type` | TEXT NOT NULL CHECK(`wholesale`/`retail`) | نوع الزبون للفاتورة ككل |
| `payment_method` | TEXT NOT NULL CHECK(`cash`/`visa`) | |
| `discount_amount` | REAL NOT NULL DEFAULT 0 | خصم مبلغ ثابت على كامل الفاتورة |
| `total_amount` | REAL NOT NULL DEFAULT 0 | الصافي بعد الخصم — نفس المبلغ الذي يُسجَّل في `transactions` |
| `created_by` | INTEGER → users(id) | يُملأ الآن من `AuthUser.id` (الواجهة تمرره صراحةً بحمولة `sales:createInvoice`) — انظر قرارات التصميم في **Sales Module** |
| `created_at` | TEXT NOT NULL DEFAULT datetime('now') | |

#### `invoice_items`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `invoice_id` | INTEGER NOT NULL → invoices(id) ON DELETE CASCADE | |
| `item_id` | INTEGER NOT NULL → items(id) | **لا يتكرر ضمن نفس الفاتورة** (يفرضه `sales.ipc.ts`) |
| `quantity` | INTEGER NOT NULL | |
| `price_type` | TEXT NOT NULL CHECK(`wholesale`/`retail`) | قد يخالف `default_price_type` (استثناء يدوي لسطر واحد) |
| `unit_price` | REAL NOT NULL | يُقرأ من صف `items` وقت البيع حسب `price_type`، لا يأتي من الواجهة |
| `discount_amount` | REAL NOT NULL DEFAULT 0 | خصم السطر — **يبقى 0 دائماً حالياً**، الخصم مطبَّق على مستوى الفاتورة فقط |
| `line_total` | REAL NOT NULL | `quantity × unit_price` |

#### `returns`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `original_invoice_id` | INTEGER → invoices(id) | |
| `item_id` | INTEGER NOT NULL → items(id) | لا بد أن يكون أحد بنود الفاتورة الأصلية |
| `quantity` | INTEGER NOT NULL | لا يتجاوز المتبقي (المُباع ناقص ما أُرجع سابقاً) |
| `price_type` | TEXT NOT NULL CHECK(`wholesale`/`retail`) | منسوخ من بند الفاتورة الأصلي |
| `amount` | REAL NOT NULL | حصة الكمية المرتجعة من صافي البند بعد توزيع خصم الفاتورة بالتناسب |
| `created_by` | INTEGER → users(id) | يُملأ الآن من `AuthUser.id`، لنفس آلية `invoices.created_by` |
| `created_at` | TEXT NOT NULL DEFAULT datetime('now') | |

صف واحد في `returns` لكل صنف مُرجَع، لكن **عملية الإرجاع الواحدة تُنتج صف `transactions` واحداً فقط** بمجموع المبالغ.

### Maintenance Tables
كل الكتابة على هذه الجداول تمر حصراً عبر `electron/main/ipc/maintenance.ipc.ts` (انظر قسم **Maintenance Module** أدناه).

#### `maintenance_requests`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `customer_name` | TEXT | nullable — يُعرض "غير معروف" إذا كان فارغاً |
| `customer_phone` | TEXT | nullable |
| `device_name` | TEXT NOT NULL | الحقل الإلزامي الوحيد في نموذج الاستلام |
| `issue_description` | TEXT | **عمود مُضاف في يوم الصيانة** — وصف العطل كما وصفه الزبون |
| `price_type` | TEXT NOT NULL DEFAULT `'retail'` CHECK(`wholesale`/`retail`) | **عمود مُضاف** — يحدد من أي سعر في `items` تُشتق تكلفة قطع الغيار |
| `min_price` | REAL NOT NULL DEFAULT 0 | **عمود مُضاف** — الحد الأدنى المتفق عليه وقت الاستلام، يُفحص وقت التسليم |
| `status` | TEXT NOT NULL DEFAULT `'in_progress'` CHECK(`in_progress`/`repaired`/`failed`/`delivered`) | القيم كما هي في المخطط الأصلي — لم تُضف حالة جديدة (انظر قرارات التصميم) |
| `payment_method` | TEXT CHECK(`cash`/`visa`) | يبقى `NULL` حتى لحظة التسليم |
| `total_amount` | REAL NOT NULL DEFAULT 0 | يبقى `0` حتى التسليم، ثم يُثبَّت على المبلغ النهائي — نفس المبلغ في `transactions` |
| `received_at` | TEXT NOT NULL DEFAULT datetime('now') | لحظة الاستلام |
| `delivered_at` | TEXT | `NULL` حتى التسليم |
| `created_by` | INTEGER → users(id) | يُملأ الآن من `AuthUser.id`، لنفس آلية `invoices.created_by` |

#### `maintenance_operations`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `maintenance_request_id` | INTEGER NOT NULL → maintenance_requests(id) ON DELETE CASCADE | |
| `description` | TEXT NOT NULL | مثال: "تغيير شاشة" |
| `price` | REAL NOT NULL | تكلفة الإجراء — تُشتق من صف `items` إذا كان مرتبطاً بقطعة ولم تُرسل قيمة صريحة |
| `notes` | TEXT | nullable |
| `linked_item_id` | INTEGER → items(id) | nullable — قطعة الغيار المستهلكة |
| `linked_item_quantity` | INTEGER | nullable — الكمية المخصومة من المخزون |
| `created_at` | TEXT NOT NULL DEFAULT datetime('now') | يُعرض بـ `formatDateTime` في سجل العمليات |

**عكس بنود الفاتورة، يجوز تكرار نفس `linked_item_id` على أكثر من عملية** في الطلب الواحد — لا يوجد مفهوم "مرتجع" في الصيانة يحتاج مطابقة السطر بالصنف، فالسبب الذي منع التكرار في `invoice_items` غير موجود هنا.

#### `warranties` (مسار الصيانة)
الجدول مشترك بين البيع والصيانة عبر `source_type`. أُضيف له عمود `maintenance_request_id INTEGER → maintenance_requests(id)`، فصارت ثلاثة مسارات ربط منفصلة:

| العمود | المصدر | الحالة |
|--------|--------|--------|
| `invoice_item_id` | ضمان على بند بيع | **مستخدم** (منذ 2026-07-28) — يُكتب داخل معاملة `sales:createInvoice` لو أُرسل ضمان لهاد السطر |
| `maintenance_request_id` | ضمان على طلب صيانة ككل | **مستخدم**، يُكتب لحظة التسليم عبر `maintenance:markDelivered` |
| `maintenance_operation_id` | ضمان على عملية صيانة واحدة | محجوز لتفصيل مستقبلي، يُكتب `NULL` دائماً حالياً |

`start_date` و`end_date` يُخزَّنان بصيغة `YYYY-MM-DD` (وليس `datetime`) حتى يقرأهما `src/utils/warranty.ts` كتوقيت محلي بدون انزياح يوم.

> **الأعمدة الأربعة المُضافة في يوم الصيانة** — `maintenance_requests.issue_description` (لم يكن هناك مكان لوصف العطل أصلاً)، `.price_type` (لتحديد مصدر تسعير قطع الغيار)، `.min_price` (لفحص الحد الأدنى عند التسليم)، و`warranties.maintenance_request_id` (لأن الجدول كان يربط الصيانة بـ `maintenance_operation_id` فقط، ولا مكان لضمان على مستوى الطلب ككل). كلها إضافات آمنة (nullable أو `NOT NULL` مع `DEFAULT`)، ومسجَّلة في `ADDED_COLUMNS` بـ `migrate.ts` — انظر "Adding a column to an existing table" في قسم Electron Main Process، فهذا النمط عام لكل الوحدات لا خاص بالصيانة.

### Daily Cash Tables
كل الكتابة على هذين الجدولين تمر حصراً عبر `electron/main/ipc/dailyCash.ipc.ts`. الجرد صار **جلسة تُفتح وتُقفل يدويًا**؛ تاريخ `count_date` هو اسم يوم الفتح، لكنه لا يحدد نهاية الجلسة. أضيفت أعمدة الفتح وأثر التعديل التاريخي عبر `ADDED_COLUMNS`، مع ترحيل يربط الحركات القديمة بصفوف جردها ويحافظ على جلسة مفتوحة واحدة فقط.

#### `daily_cash_counts`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `count_date` | TEXT NOT NULL UNIQUE | `YYYY-MM-DD` — **يوم واحد = صف واحد**. القيد مسجَّل أصلاً في خريطة الرسائل العربية بـ `helpers.ts` (`تم إغلاق الجرد لهذا اليوم مسبقًا`) منذ اليوم الأول، فلم يُضَف له سطر جديد |
| `opening_cash` | REAL NOT NULL DEFAULT 0 | يُدخَل أول اليوم عبر قناته المستقلة، ويبقى قابلاً للتعديل **حتى لحظة الإقفال** |
| `expected_cash` | REAL | `NULL` قبل الإقفال — المتوقع يُحسب لحظياً من `transactions` عند كل قراءة، ولا يُخزَّن إلا لحظة الإقفال كلقطة مؤرشفة |
| `actual_cash` | REAL | `NULL` حتى الإقفال — العدّ اليدوي للدرج |
| `expected_visa` | REAL | `NULL` قبل الإقفال، نفس منطق `expected_cash` |
| `actual_visa` | REAL | `NULL` حتى الإقفال — من كشف جهاز الفيزا |
| `difference_cash` | REAL | `actual_cash − expected_cash`، تُحسب وتُخزَّن لحظة الإقفال |
| `difference_visa` | REAL | `actual_visa − expected_visa`، تُحسب وتُخزَّن لحظة الإقفال |
| `note` | TEXT | ملاحظة الفرق. **إلزامية عند وجود أي فرق ≠ صفر** (يفرضها `dailyCash:closeDay` بالباك اند)، واختيارية غير ذلك. لاحظ أن اسم العمود `note` مفرداً وليس `notes` كبقية الجداول |
| `opened_by` | INTEGER → users(id) | المستخدم الذي فتح الجلسة |
| `opened_at` | TEXT | لحظة الفتح اليدوي؛ وجودها مع غياب `closed_at` يعني أن الجلسة مفتوحة |
| `closed_by` | INTEGER → users(id) | يُملأ من `AuthUser.id`، بنفس آلية `invoices.created_by` |
| `closed_at` | TEXT | لحظة الإقفال اليدوي؛ تغيّر التاريخ أو عبور منتصف الليل لا يملأها |
| `edited_by` | INTEGER → users(id) | آخر مستخدم عدّل تسوية جرد تاريخي |
| `edited_at` | TEXT | وقت آخر تعديل تاريخي |

**الصف يُنشأ فقط بكبسة فتح الجرد.** `opened_at != NULL AND closed_at = NULL` هي الجلسة المفتوحة، ويوجد فهرس جزئي فريد يمنع وجود جلستين مفتوحتين معًا. قراءة تاريخ قديم لا تنشئ صفًا.

#### `cash_withdrawals`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `daily_cash_count_id` | INTEGER NOT NULL → daily_cash_counts(id) ON DELETE CASCADE | **`NOT NULL`** — ما في سحبة بلا صف يوم يحملها، وهذا بالضبط سبب تنفيذ قناة السحب داخل `db.transaction(...)` (انظر Design decisions) |
| `amount` | REAL NOT NULL | موجب دائماً (`> 0` مفروض بـ `BusinessError`)؛ الإشارة السالبة تظهر بالحساب لا بالعمود، نفس قاعدة `transactions.amount` |
| `reason` | TEXT | nullable — يُخزَّن `NULL` إذا تُرك فارغاً أو مسافات |
| `created_at` | TEXT NOT NULL DEFAULT datetime('now') | يُعرض بـ `formatDateTime` في قائمة سحوبات اليوم |

**كل سحبة صف مستقل** (لا مجموع واحد يُحدَّث)، فيبقى سجل السحوبات مفصَّلاً بالوقت والملاحظة. الربط باليوم يتم بالمفتاح الأجنبي لا بمقارنة تاريخ `created_at`.

### The `transactions` Table — Mandatory Shared Ledger
`transactions` is the single unified record of every cash-moving event in the shop. It exists because the daily cash count (`الجرد اليومي`) computes its "expected" cash/visa totals automatically by summing this table for a given day/date-range, split by `payment_method` — it does **not** and must not re-derive totals by separately querying `invoices`, `returns`, and `maintenance_requests`.

- `id INTEGER PRIMARY KEY AUTOINCREMENT`
- `type TEXT NOT NULL CHECK(type IN ('sale', 'return', 'maintenance_delivery'))`
- `amount REAL NOT NULL` — always positive; `type` determines the sign in any calculation, the row itself never stores a negative amount.
- `payment_method TEXT NOT NULL CHECK(payment_method IN ('cash', 'visa'))`
- `reference_id INTEGER` — the invoice id (for `sale`/`return`) or the maintenance request id (for `maintenance_delivery`); intentionally **not** a strict foreign key, because one column points at two different tables depending on `type`.
- `daily_cash_count_id INTEGER REFERENCES daily_cash_counts(id)` — جلسة الجرد التي كانت مفتوحة لحظة الحركة؛ هذا هو أساس تجميع الجرد، لا تاريخ `created_at`.
- `created_at TEXT NOT NULL DEFAULT (datetime('now'))`

**The rule every team member must follow:**
- **Sales module**: every successful sale inserts a `type='sale'` row; every return inserts a `type='return'` row (same positive `amount` — the daily cash module subtracts it because it's a `return`, not because the value is negative).
- **Maintenance module**: a `type='maintenance_delivery'` row is inserted **only** at the moment "تم التسليم" (delivered) is pressed — never at intake, never mid-repair. **هذه القاعدة مطبَّقة ومختبَرة فعلياً الآن**: `maintenance:createRequest` و`maintenance:addOperation` لا يلمسان جدول `transactions` إطلاقاً، والصف الوحيد يُكتب داخل معاملة `maintenance:markDelivered`.
- **Daily cash module**: computes "expected" by summing/subtracting rows carrying the selected `daily_cash_count_id`. `recordTransaction` refuses any financial movement when no session is open، so nothing falls silently outside a count.

**🔒 It is mandatory for both the Sales and Maintenance modules to write through this table instead of computing their own totals.** Any module that bypasses `transactions` and does its own cash-total math will silently desync from the daily cash count.

## Electron IPC and Preload
The IPC layer is split between main handlers and the renderer-safe preload bridge.

- `electron/main/ipc/index.ts`
  - Central register function for IPC handlers.
  - Calls `registerAuthIpc`, `registerSettingsIpc`, `registerTransactionsIpc`, `registerInventoryIpc`, `registerSalesIpc`, `registerMaintenanceIpc`, `registerReportsIpc`, `registerDailyCashIpc`, `registerBackupIpc`, and `registerPrintIpc`.

- `electron/main/ipc/auth.ipc.ts`
  - Handles `auth:login` IPC requests from the renderer, wrapped in `IpcResult` via `handleIpc`.
  - `registerAuthIpc(db)` — يأخذ اتصال قاعدة البيانات لأن التحقق يقرأ من جدول `users`.
  - يستقبل `{ password }`، يقرأ **كل** الحسابات الفعّالة من جدول `users` (`is_active = 1` - لم يعد `LIMIT 1`، انظر "Users Module" أدناه)، ثم يطابق كلمة السر بـ **`bcrypt.compareSync` مع `password_hash`** لكل حساب حتى أول تطابق. لا توجد أي مقارنة نص صريح في أي مسار.
  - يُرجع `{ success, user?, message? }` حيث `user` هو `{ id, full_name }` — **`password_hash` لا يغادر الـ main process إطلاقاً**.
  - **رسالة فشل واحدة لكل الحالات** (`كلمة السر غير صحيحة`) سواء كان الحساب غير موجود أو معطَّلاً أو كلمة السر خاطئة. ولنفس السبب يُنفَّذ `bcrypt.compareSync` على هاش وهمي عند عدم وجود حساب فعّال، حتى يبقى زمن الرد متقارباً.
  - يستخدم `compareSync` لا `compare` غير المتزامنة، لأن `handleIpc` في المشروع كله متزامن (مثل `better-sqlite3`)؛ تحويله لغير متزامن يمس كل الوحدات لا هذا الملف وحده.
  - **🔁 (يوم 8) `auth:changePassword(id, newPassword)`** — تستقبل معرف الحساب من `AuthContext` وكلمة السر الجديدة، ولا تطلب الكلمة القديمة. تستهلكها شاشة الإعدادات؛ ولأن الـ main process لا يثبت جلسة المستخدم حالياً، يجب عدم اعتبار معرف الريندرر حدّاً أمنياً (انظر `APP_AUDIT_REPORT.md`).
  - > 🔐 **هذا الملف يستاهل مراجعة أمنية دورية — كان فيه ثغرة تجاوز مصادقة كاملة.** التفاصيل الكاملة في "Security incident" ضمن Important Notes. لا تضِف أي ثابت كلمة سر ولا مسار تحقق بديل هنا ولو "مؤقتاً للتطوير".

- `electron/main/ipc/settings.ipc.ts`
  - Handles `settings:get` and `settings:set` IPC requests.
  - Stores settings values in the `settings` table.
  - Uses SQLite `ON CONFLICT` to update existing values.
  - Wrapped in `IpcResult` via `handleIpc`.

- `electron/main/ipc/transactions.ipc.ts`
  - Handles `transactions:record` and `transactions:getByDateRange` IPC requests against the shared `transactions` table (see the "The `transactions` Table" section above).
  - `transactions:record(type, amount, paymentMethod, referenceId)` inserts one row.
  - `transactions:getByDateRange(from, to)` returns every row with `created_at` between the two bounds (inclusive), for the daily cash count and reports to sum.
  - Exports the `Transaction`, `TransactionType`, and `TransactionPaymentMethod` types used by `preload/index.ts`.
  - Wrapped in `IpcResult` via `handleIpc`.
  - **`recordTransaction(db, type, amount, paymentMethod, referenceId)` — exported plain function, the single INSERT site for this table.** The `transactions:record` handler is now just a thin `handleIpc` wrapper around it, and both `sales.ipc.ts` and `maintenance.ipc.ts` call it directly so the ledger row lands **inside the same `db.transaction(...)`** as the sale/return/delivery itself (an `ipcMain.handle` callback can't be invoked from another main-process module, and even if it could it would commit separately).
  - **Now wired to two real screens**: Sales (`sale` / `return`) and Maintenance (`maintenance_delivery`). Daily cash remains the only planned consumer that reads it.

- `electron/main/ipc/inventory.ipc.ts`
  - Handles all inventory-related IPC channels. All handlers are wrapped via `handleIpc`.
  - Exports `Category`, `Item`, `ItemStatus`, `ItemFilters`, `CreateItemData`, `UpdateItemData` — imported by `preload/index.ts`.
  - **`inventory:getCategories`** → `Category[]` sorted by name.
  - **`inventory:createCategory(name)`** → inserts a new row into `categories` and returns it (`id` + `name`). Relies on the existing `categories.name` UNIQUE constraint (already mapped to a friendly Arabic message in `helpers.ts`) for duplicate-name rejection — no separate manual duplicate check. Throws `BusinessError` if `name` is empty/whitespace-only. Two consumers now: the inline "+ إضافة تصنيف جديد" flow inside `ItemFormModal`, and the standalone `CategoriesModal` (see below).
  - **`inventory:updateCategory(id, name)`** → renames a category (`UPDATE categories SET name = ?`) and returns the updated row. Same trim/empty validation as `createCategory`; the same `categories.name` UNIQUE mapping in `helpers.ts` rejects a rename onto an existing name.
  - **`inventory:deleteCategory(id)`** → deletes a category row, but only if no `items` row still references it (`SELECT COUNT(*) FROM items WHERE category_id = ?`); otherwise throws `BusinessError('لا يمكن حذف الفئة لارتباطها بأصناف موجودة')`. Mirrors `inventory:deleteItem`'s referential-integrity-guard pattern one level up.
  - **`inventory:getItems(filters?)`** → `Item[]` with optional dynamic filtering and optional `limit`/`offset` pagination:
    - `categoryId` — exact match on `category_id`.
    - `search` — بحث مرن ومرتّب حسب الصلة على `name` (يدعم الكلمات غير المتجاورة أو مختلفة الترتيب، وتوحيد اختلافات الكتابة العربية، والخطأ البسيط بحرف أو حرفين) مع إبقاء البحث الجزئي/التام في `barcode`.
    - `status` — computed filter translated to SQL via the exported `itemStatusCondition(status)` helper: `'out'` → `quantity = 0`; `'low'` → `quantity > 0 AND quantity <= min_quantity`; `'available'` → `quantity > min_quantity`.
  - **`inventory:getItemsCount(filters?)`** → total matching rows without pagination; used by the inventory page.
  - **`inventory:getItemByBarcode(barcode)`** → `Item | null`.
  - **`inventory:createItem(data)`** → inserts a new row, setting `last_received_at = date('now')` at creation time (a brand-new item's initial quantity counts as an intake), and returns the created `Item`.
  - **`inventory:updateItem(id, data)`** → updates only the supplied fields (never touches `quantity`) and auto-sets `updated_at = datetime('now')`. Returns the updated `Item`.
  - **`inventory:receiveStock(id, addedQuantity)`** → increments `quantity` by `addedQuantity`, sets `last_received_at = date('now')` and `updated_at`. Throws `BusinessError` if `addedQuantity <= 0`. Returns the updated `Item`.
  - **`inventory:deleteItem(id)`** → deletes the item only if it has no linked `invoice_items` or `maintenance_operations` rows; otherwise throws a descriptive `BusinessError` (see `helpers.ts`).
  - **Exported plain functions — the only entry point other modules may use to touch the `items` table** (they are not IPC channels; they're imported directly by other main-process modules so they run inside the caller's `db.transaction(...)`):
    - **`getItemById(db, id): Item | null`** — single-row read. Sales uses it to resolve the authoritative `wholesale_price`/`retail_price` at sale time.
    - **`adjustItemQuantity(db, id, delta): Item`** — the one and only quantity mutation path outside inventory itself. `delta` is negative on a sale and positive on a return. Throws `BusinessError` if the item is missing, or if the result would go below zero (`الكمية المتوفرة من "..." غير كافية`) — this is what makes overselling impossible. Also refreshes `updated_at`; it deliberately does **not** touch `last_received_at` (that belongs to `inventory:receiveStock` only).
    - **`itemStatusCondition(status): string`** — the `status` → SQL-condition translation above, extracted so `reports:getInventoryStatus` (see "Reports Module — Shared Foundation") can reuse it instead of duplicating the available/low/out logic.
    - **`itemStatusOf(item): ItemStatus`** — same classification as a per-row function instead of a SQL predicate; used by the reports module to tally a status breakdown after fetching, without a separate query per status.
  - **Rule for every future module**: no module outside `inventory.ipc.ts` may write its own `SELECT`/`UPDATE` against `items` — go through these functions (or an existing IPC channel) instead.

#### BusinessError (helpers.ts)
`BusinessError extends Error` is exported from `helpers.ts`. When thrown inside any `handleIpc` callback, its message is passed through to the renderer as-is (in Arabic) instead of being replaced by the generic fallback. Use it for business-rule violations like referential-integrity guards in `deleteItem` or invalid input checks in `receiveStock`. Do **not** use it for unexpected or unknown errors — those should throw plain `Error` and let the fallback message fire.

- `electron/main/ipc/sales.ipc.ts`
  - Handles five `sales:*` channels (invoice creation, listing, list count, details, returns). All handlers are wrapped via `handleIpc`, and the two write channels run their whole body inside a `db.transaction(...)`.
  - Exports `Invoice`, `InvoiceItem`, `InvoiceItemDetails`, `InvoiceDetails`, `ReturnRecord`, `ReturnRecordDetails`, `InvoiceFilters`, `CreateInvoiceData`, `CreateInvoiceItemData`, `CreateReturnItemData` — imported and re-exported by `preload/index.ts`.
  - **Full documentation of the channels, payload shapes and design decisions is in the dedicated "Sales Module" section below.**

- `electron/main/ipc/maintenance.ipc.ts`
  - Handles seven `maintenance:*` channels (intake, listing, list count, details, operations, status, delivery). All handlers are wrapped via `handleIpc`, and the two write channels that touch more than one table (`addOperation`, `markDelivered`) run their whole body inside a `db.transaction(...)`.
  - Exports `MaintenanceRequest`, `MaintenanceOperation`, `MaintenanceOperationDetails`, `MaintenanceRequestDetails`, `MaintenanceStatus`, `MaintenanceFilters`, `WarrantyRecord`, `CreateMaintenanceRequestData`, `CreateMaintenanceOperationData`, `CreateWarrantyData`, `DeliverMaintenanceData` — imported and re-exported by `preload/index.ts`.
  - **Full documentation of the channels, payload shapes and design decisions is in the dedicated "Maintenance Module" section below.**

- `electron/main/ipc/reports.ipc.ts`
  - Handles the two shared export channels (`exportPdf`, `exportExcel`) and all five report data channels: inventory status, profit, sales, maintenance, and top/bottom products.
  - **Full documentation is in the dedicated "Reports Module — Shared Foundation" section below.**

- `electron/main/ipc/dailyCash.ipc.ts`
  - Handles nine `dailyCash:*` channels: `getSummary`, `getActiveSummary`, `getLatestSummary`, `openDay`, `setOpeningCash`, `addWithdrawal`, `deleteWithdrawal`, `closeDay`, and `updateClosedDay`.
  - Exports the session/open/close/update payloads and summary types consumed by the preload and renderer.
  - **The only module in the project that *reads* the shared `transactions` ledger**, and the only place the "expected cash/visa" formula exists.
  - **Full documentation of the channels, payload shapes and design decisions is in the dedicated "Daily Cash Module" section below.**

- `electron/main/ipc/backup.ipc.ts`
  - Handles seven `backup:*` channels: run now, history, destination configuration, choose/reset destination, full database export, and full database import.
  - ⚠️ نجاح غلاف `IpcResult` في `backup:runNow` يعني "التشغيل تم" لا "المقصدان نجحا" — انظر "Backup System".

- `electron/main/ipc/print.ipc.ts`
  - Handles `print:html`, opens an isolated preview window with print/close controls, and delegates the final print/PDF choice to the operating-system print dialog.

- `electron/main/restore.ts`
  - Exports a consistent database snapshot to a user-selected file.
  - Validates SQLite integrity and required tables before import, takes a pre-import backup, closes the live connection, replaces the database, and relaunches the app.

- `electron/main/backup.ts`
  - ليس ملف IPC: منطق النسخ الاحتياطي الفعلي (`runBackup`, `getBackupHistory`, `hasSuccessfulAutoBackupToday`, `runAutoBackupIfNeeded`) والكتابة على `backups_log`، بنفس نمط `electron/main/utils/warranty.ts`.
  - Exports `BackupType`, `BackupDestination`, `BackupStatus`, `BackupLogEntry`, `BackupAttemptResult`, `BackupHistory`, `BackupRunResult` — imported and re-exported by `preload/index.ts`.
  - **Full documentation is in the dedicated "Backup System" section below.**

- `electron/preload/index.ts`
  - Exposes a secure `window.api` object to the renderer.
  - Provides the explicit typed bridge for auth, settings, transactions, inventory, sales, maintenance, reports, daily cash, backup/import/export, and HTML printing.
  - Uses `contextBridge` and `ipcRenderer.invoke`.
  - Every method is typed to resolve `Promise<IpcResult<T>>`.
  - Re-exports the sales and maintenance types (`export type { Invoice, ..., MaintenanceRequest, ... }`) alongside `Api`.

## IPC Response Convention
Every IPC handler in this project follows one unified response shape, so the renderer can handle success and failure the same way regardless of which feature module (auth, inventory, sales, maintenance, reports, daily cash, ...) it belongs to.

- `electron/main/ipc/types.ts`
  - Defines `IpcResult<T>`, the shared response envelope: `{ success: true; data: T }` or `{ success: false; error: string }`.
  - This is a transport-level contract only ("did the handler run without throwing"). It is separate from any feature-specific success/failure fields a handler's own data may carry (e.g. `LoginResult.success` for wrong credentials is still a normal, expected outcome, not an exception).

- `electron/main/ipc/helpers.ts`
  - Exports `handleIpc<T>(fn: () => T): IpcResult<T>`, the required wrapper for every `ipcMain.handle` callback.
  - Runs `fn()` and returns `{ success: true, data }` on success.
  - Catches any thrown exception (e.g. a `better-sqlite3` `UNIQUE` constraint violation) and returns `{ success: false, error }` with a clear Arabic message, instead of letting the app crash or leaking a raw driver message like `UNIQUE constraint failed: items.barcode`.
  - Maps known `UNIQUE` constraints (`items.barcode`, `categories.name`, `invoices.invoice_number`, `daily_cash_counts.count_date`) to friendly Arabic messages, with a generic Arabic fallback for anything unrecognized.
  - **الوحدات المضافة حديثاً لم تُضِف أي قيد `UNIQUE` جديد**: وحدة الصيانة لا تولّد رقم طلب متسلسل (بعكس `invoices.invoice_number`)، والأعمدة الثلاثة المضافة لـ `maintenance_requests` كلها بلا قيد تفرّد — لذلك لا يوجد سطر جديد في هذه الخريطة. أي عمود `UNIQUE` يُضاف مستقبلاً يجب أن يُسجَّل هنا وإلا ظهرت الرسالة العامة للمستخدم.
  - Handlers stay synchronous, matching the rest of the codebase's use of `better-sqlite3`'s synchronous API. **Exception**: `handleIpc` has an async overload (`fn: () => Promise<T>`) added for `reports:exportPdf`/`reports:exportExcel`, since those need `dialog`/`BrowserWindow` async work — it resolves/rejects into the same `IpcResult<T>` shape instead of duplicating the wrapper. Every other handler in the project stays synchronous and is unaffected.

- `src/utils/ipcResult.ts`
  - Renderer-side counterpart. Declares the same `IpcResult<T>` shape (intentionally duplicated, since `src` and `electron` are separate TypeScript projects and renderer code must not import main-process files).
  - Exports `unwrapOrThrow(result)`: returns `result.data` on success, or throws `new Error(result.error)` on failure, so React components/hooks can use plain `try/catch` instead of checking `.success` everywhere.

- Usage pattern for every `window.api.*` call:
  ```ts
  const data = unwrapOrThrow(await window.api.someModule.someMethod(...))
  ```

- **This convention is mandatory for all new IPC work.** Every team member adding a new handler must wrap it with `handleIpc`, type its preload method as `Promise<IpcResult<T>>`, and add any new `UNIQUE` column to the Arabic error-mapping table in `helpers.ts` (or accept the generic fallback message).

## Renderer / React Application
Renderer source is under `src`.

- `src/main.tsx`
  - React entrypoint.
  - Renders `App` into `#root` and imports global CSS.

- `src/App.tsx`
  - Sets up React Router with hash routing.
  - Wraps the app in `ThemeProvider`, `ToastProvider`, and `AuthProvider`.
  - Defines routes for `/login`, `/dashboard`, `/inventory`, `/sales`, `/maintenance`, `/invoices`, `/reports`, `/daily-cash`, and `/settings`.
  - Lazily loads every route; `MainLayout` has a content-level `Suspense` boundary so the rail and top bar remain visible during page loading.
  - Wraps private routes with `ProtectedRoute` and `MainLayout`.

### Authentication and Context
- `src/context/AuthContext.tsx`
  - Defines `AuthContext` and `AuthProvider`.
  - Manages current user state.
  - Implements `login(password)` using `window.api.auth.login`. `setUser` تُغذّى حصراً من `result.user` العائد من الـ IPC — المكوّن لا يبني كائن مستخدم من عنده أبداً.
  - Implements `logout` to clear state.

- `src/context/ThemeContext.tsx`
  - Chooses the saved theme or the operating-system preference on first use, writes `data-theme` on the root element, persists the choice in `localStorage`, and exposes `toggleTheme()`.

- `src/routes/ProtectedRoute.tsx`
  - Checks authentication state.
  - Redirects unauthenticated users to `/login`.

### Layout and Navigation
- `src/layouts/MainLayout.tsx`
  - Main app layout wrapper with a compact icon rail and top bar.
  - Loads `shop_name` from settings, falling back to `فتوح للإلكترونيات`.
  - Nav items: الرئيسية، المخزون، المبيعات، الصيانة، الفواتير، التقارير، الجرد اليومي، الإعدادات.
  - Displays user full name and local date/time.
  - Includes SVG icons from `src/components/shared/icons.tsx`, a light/dark theme toggle, and logout.

- `src/layouts/MainLayout.css`
  - Styles the sidebar, header, content area, navigation links, and logout button.

### Pages
كل صفحات التطبيق صارت شاشات حقيقية موصولة بالـ IPC — **ما ضل ولا placeholder واحد**.

- `src/pages/Login/Login.tsx`
  - Single centered login card with the shop brand (logo mark, "فتوح للإلكترونيات", tagline) above a password field (plus a show/hide toggle for the password).
  - الدخول بكلمة سر واحدة مشتركة فقط، دون أي حقل تعريف إضافي — النظام يفترض حساباً فعّالاً واحداً (`is_active = 1`) بجدول `users`.
  - Uses `useAuth` from context, calling `login(password)`.
  - On successful login, navigates to `/dashboard`. عند الفشل تظهر رسالة الخادم العربية في `.login-error`.

- `src/pages/Login/Login.css`
  - Styles the login page: a centered card on the app background, with the brand mark/name/tagline, a divider, then the form — following the design system in `src/styles/theme.css`.

- `src/pages/Dashboard/Dashboard.tsx` / `.css`
  - شاشة "نظرة سريعة" حقيقية على يوم العمل الحالي (خمس كتل)، موصولة بقنوات قائمة فقط بلا أي قناة IPC أو جدول جديد.
  - **الموثَّق كاملاً في قسم "Dashboard (الرئيسية)" بالأسفل** — هو المرجع لهذه الصفحة ولمصادر بياناتها.

- `src/pages/Inventory/Inventory.tsx`
  - The real inventory list screen, wired to `window.api.inventory.getCategories` and `window.api.inventory.getItems` (no more mock data).
  - Toolbar: `SearchInput` (debounced name/barcode search, placeholder now "بحث بالاسم أو الباركود...") + a category `<select>` populated from `getCategories` + `StatusFilterSelect` (available/low/out) + **"الفئات"** button (opens `CategoriesModal`, see below — this replaced the old "استلام بضاعة" toolbar button, since receiving stock is now a per-row action) + an "إضافة صنف جديد" button. Any filter change re-triggers `getItems({ search, categoryId, status })` — filtering by category/status/search all happen server-side in the IPC handler, not client-side.
  - **مسح باركود بخانة البحث**: `useBarcodeAutoScan(search, ...)` (see Hooks below) watches the search field; once its value settles it calls `inventory:getItemByBarcode`, and on a match opens `ItemFormModal` in edit mode directly for that item instead of relying on the user to find it in the filtered table. A miss is silently ignored — the normal text search over the table is still there as the fallback.
  - Table columns: barcode, name, category name (looked up from `getCategories` by `category_id`), purchase/wholesale/retail price (each rendered via the `PriceCell` helper — see `useHoldToReveal` under Hooks), quantity (`formatQuantity`), status badge (`getItemStatus` + local `STATUS_LABEL`/`STATUS_VARIANT` maps, using the `available | low | out` union from `src/types/inventory.ts`), last-received date (`formatDate`), and a row-actions cell.
  - **Row actions — three buttons per row**: "تعديل" opens `ItemFormModal` in edit mode (unchanged); "استلام" opens `ReceiveStockModal` **for that specific item** (the modal no longer has its own item picker — see below); "حذف" opens the shared `ConfirmDialog` and, on confirm, calls `window.api.inventory.deleteItem(id)` (already existed as an IPC channel, but this is its first UI entry point) — the confirm message explicitly reminds the user the delete is refused if the item still has linked invoices or maintenance operations.
  - The "إضافة صنف جديد" button and each row's "تعديل" button both open `ItemFormModal` (`mode: 'create'` / `mode: 'edit'` respectively — see `components/ItemFormModal.tsx` below).
  - A `reloadToken` counter (bumped after a successful create/edit, receive, or delete) sits in the items-fetch effect's dependency array purely to force a re-fetch, without otherwise touching the current search/category/status filters.
  - Search/category/status and page size persist in `localStorage`; rows are fetched with `limit`/`offset`, the total comes from `inventory:getItemsCount`, and `Pagination` renders previous/next controls.
  - Clicking a row opens `ItemDetailsModal`, which shows the complete item record and supports printing the details.
  - Shows a loading state while a fetch is in flight and a "لا يوجد نتائج" state when the filtered result is empty; fetch failures surface through `useToast().showError`.

- `src/pages/Inventory/components/ItemFormModal.tsx`
  - The single modal used for **both** adding and editing an item — driven by a `mode: 'create' | 'edit'` prop plus an optional `item` (required in practice whenever `mode === 'edit'`). Not a separate page/route, just a modal `Inventory.tsx` opens. Rendered with `<Modal size="lg">` (see the shared `Modal` below) since this form has more fields than the default `md` width comfortably fits.
  - Fields, in the same order as the `items` table in this doc: باركود، اسم الصنف، الفئة (`<select>` from the `categories` prop), سعر الشراء/الجملة/المفرد، الكمية المتوفرة، الحد الأدنى للكمية، ملاحظات، then a read-only "تاريخ آخر استلام" line (never an editable input here).
  - **Barcode / "المسح المباشر"**: the barcode input auto-focuses on open only in `create` mode (so a USB HID barcode scanner, which types the digits then sends Enter, lands straight in it). Its `onKeyDown` intercepts `Enter`, calls `getItemByBarcode`, and either shows an inline warning (`"هذا الباركود مستخدم مسبقًا للصنف ..."`) if another item already owns that code, or moves focus to the name field. This is a proactive UX check only — it does not block Save by itself; the authoritative guard is still the `items.barcode` UNIQUE constraint (already mapped to a friendly message by `helpers.ts`), caught in the submit handler.
  - **Validation** (client-side, before any IPC call): name and category are required; purchase/wholesale/retail price are required and must be `>= 0`; min-quantity must be a non-negative integer; quantity must be a non-negative integer **in `create` mode only**. Each error renders inline under its field in Arabic (the form uses `noValidate` so the browser's native English validation bubbles never show).
  - **Non-blocking price warning**: if سعر المفرد `<=` سعر الشراء, an inline warning shows under the retail-price field — informational only, does not prevent saving.
  - **Quantity in edit mode is a disabled/read-only input**, matching `inventory.ipc.ts`'s `updateItem` (which intentionally never accepts `quantity`) — a hint explains it's only changed through "استلام بضاعة" (`inventory:receiveStock`, wired to `ReceiveStockModal` — see below). Same read-only treatment for the "تاريخ آخر استلام" line: in `create` mode it just says the date will be set automatically on save; in `edit` mode it shows the item's current `last_received_at` (or "ما في استلام مسجّل بعد") with the same "only via استلام بضاعة" note.
  - **Save**: `create` calls `window.api.inventory.createItem`, `edit` calls `window.api.inventory.updateItem(item.id, data)`. On success, calls the parent's `onSaved()` then `onClose()`. On failure (e.g. a duplicate barcode slipping past the pre-check), shows the backend's Arabic error message inside the modal via a `submitError` banner and leaves the modal open — it does **not** close or call `onSaved`.
  - **Adding a category inline**: the الفئة `<select>` has a fixed trailing `"+ إضافة تصنيف جديد"` option (`NEW_CATEGORY_OPTION` sentinel value). Picking it does **not** set `categoryId` — it only flips `addingCategory` to `true`, so the `<select>` (still controlled by the unchanged `categoryId`) visually snaps back to whatever was previously selected while a small inline box (text input + إلغاء/تأكيد buttons, `Enter` also confirms like the barcode field) appears right under the dropdown. This inline flow still exists **alongside** the standalone `CategoriesModal` (see below) — it's the fast path for "I'm adding an item and the category doesn't exist yet", `CategoriesModal` is the full management screen (rename/delete included).
    - Confirming calls `window.api.inventory.createCategory(name)`. On success: the new category is merged into the modal's own `categoryOptions` state (seeded from the `categories` prop each time the modal opens, independent of prop updates while it stays open, so an in-progress edit is never reset from under the user), the new category is auto-selected as the current item's `categoryId`, a success toast fires via `useToast`, and the parent is notified through the required `onCategoryCreated(category)` prop — `Inventory.tsx` uses it to merge the category into its own `categories` state immediately (via the shared `sortCategories` helper, now in `src/utils/inventory.ts` rather than defined locally here), so the toolbar's category filter reflects it right away without waiting for a reload.
    - On failure (e.g. duplicate name), the error shows inline right under the inline box (not the modal-wide `submitError` banner), and the box stays open with the typed name intact.

- `src/pages/Inventory/components/ReceiveStockModal.tsx` / `.css`
  - The "استلام بضاعة" flow: a modal opened from each table row's "استلام" button in `Inventory.tsx` (not a toolbar button anymore), built on the shared `Modal`. Takes the target `item: Item | null` as a prop instead of picking one itself — **the `ItemPicker` field it used to embed was removed**, since the item is already known from the row the user clicked. `ItemPicker` remains a shared component used elsewhere (`NewSale`, `AddOperationModal`).
  - Title includes the item's name (`استلام بضاعة: <name>`) so it's unambiguous which item is being received. Fields: just "الكمية المضافة" (a plain positive-integer input, auto-focused on open). No source field at all — receiving stock from a supplier vs. an individual is handled identically, there is nothing in the form or the IPC call that distinguishes them.
  - Shows a read-only "الكمية الحالية" hint (the item's current `quantity`) so the user can sanity-check before adding more.
  - **Validation** (client-side): the added quantity must be a positive integer (`> 0`) — mirrors the same rule `inventory:receiveStock` enforces server-side via `BusinessError`.
  - **Save**: calls `window.api.inventory.receiveStock(item.id, addedQuantity)`. On success, calls the parent's `onReceived()` (which bumps `Inventory.tsx`'s `reloadToken` and shows a success toast, the same pattern `ItemFormModal`'s `onSaved` uses) then `onClose()`. On failure, shows the backend's Arabic error message inline via a `submitError` banner and leaves the modal open.

- `src/pages/Inventory/components/CategoriesModal.tsx` / `.css`
  - The full category-management screen: a modal opened by the toolbar's "الفئات" button in `Inventory.tsx`, built on the shared `Modal` (default `md` size). Add, rename, and delete — all three from one place, instead of only the add-only inline flow inside `ItemFormModal`.
  - **Add**: a small form at the top (text input + "+ إضافة" button). Calls `inventory:createCategory`, then reports the new, sorted category list back to the parent via the required `onCategoriesChange(categories)` prop (same `sortCategories` helper from `src/utils/inventory.ts` `ItemFormModal` now also uses).
  - **List**: every category as a row with "تعديل"/"حذف" buttons. "تعديل" swaps the row into an inline edit state (text input + إلغاء/حفظ) — calls `inventory:updateCategory(id, name)` on save.
  - **Delete**: "حذف" opens the shared `ConfirmDialog`, whose message explicitly warns the delete only succeeds if no items reference the category — matches the `BusinessError` `inventory:deleteCategory` throws when it does.
  - Every add/rename/delete success shows a toast via `useToast` and immediately reports the updated category array to the parent (`Inventory.tsx`'s `handleCategoriesChange` — see above — also resets the toolbar's category filter back to "all" if the currently-selected category was the one just deleted).

- `src/pages/Sales/Sales.tsx` + `src/pages/Sales/components/`
  - The sale-creation screen — just `NewSale.tsx` now, no tabs. **Browsing past invoices moved out of this page entirely**, into the new unified `/invoices` route (see "Invoices Module" below); the old `بيع جديد` / `الفواتير` tab shell and `InvoicesList.tsx` are gone.
  - **Fully documented in the "Sales Module" section above** — that section is the reference for this page and its IPC layer.

- `src/pages/Maintenance/Maintenance.tsx` + `src/pages/Maintenance/components/`
  - The real maintenance screens: a two-tab shell (`استلام جهاز` / `طلبات الصيانة`) over `NewMaintenanceRequest.tsx`, `MaintenanceRequests.tsx`, `MaintenanceRequestDetailsModal.tsx`, `AddOperationModal.tsx` and `DeliverRequestModal.tsx`, plus a shared `status.ts` label/variant map.
  - **Fully documented in the "Maintenance Module" section above** — that section is the reference for both these pages and their IPC layer.

- `src/pages/Invoices/Invoices.tsx` + `src/pages/Invoices/components/`
  - The unified invoices screen at `/invoices`: every sale invoice plus every **delivered** maintenance request, in one table (`InvoicesTable.tsx`).
  - **Fully documented in the dedicated "Invoices Module" section below** — that section is the reference for this page.

- `src/pages/Reports/Reports.tsx` + `src/pages/Reports/components/`
  - The reports screen shell: five tabs (المبيعات، الأرباح، أفضل/أسوأ المنتجات، حالة المخزون، الصيانة) over `SalesReport.tsx`, `ProfitReport.tsx`, `TopProductsReport.tsx`, `InventoryStatusReport.tsx` and `MaintenanceReport.tsx` — same shell pattern as `Sales.tsx`/`Maintenance.tsx` since the router defines a single `/reports` path. All five tab components are now fully implemented, each holding its own `DateRangeFilter` (no cross-tab shared filter state — see design decision below).
  - **Fully documented in the "Reports Module — Shared Foundation" section below** — that section is the reference for the shared building blocks every actual report screen must reuse.

- `src/pages/DailyCash/DailyCash.tsx` / `.css`
  - The real daily cash count screen (single screen, no tabs): date picker, opening cash, live "expected" cash/visa read from `transactions`, cash withdrawals, and the close/count flow.
  - **Fully documented in the "Daily Cash Module" section below** — that section is the reference for both this page and its IPC layer.

- `src/pages/Settings/Settings.tsx` / `.css`
  - Account details, password change, logout, backup history/run-now controls, local/secondary destination selection, database export, and destructive database import with confirmation.

- `src/components/PlaceholderPage.tsx`
  - مكوّن placeholder عام كان يُستخدم للصفحات غير المبنية. **بلا أي مستهلك الآن** بعد ما صارت `Dashboard` شاشة حقيقية (كانت آخر من يستورده) — الملف موجود ولم يُحذف، لكن لا تبنِ عليه شاشة جديدة.

### Shared Components
`src/components/shared/` holds generic UI building blocks meant to be reused by every feature module (inventory, sales, maintenance, reports, daily cash). **Reusing these is mandatory** — no module should hand-roll its own modal, badge, search box, or notification system. `src/pages/Inventory/Inventory.tsx` is the worked example of how to consume them.

- `src/components/shared/Modal.tsx` / `Modal.css`
  - Generic overlay + content modal, rendered via a `react-dom` portal to `document.body`.
  - Props: `isOpen`, `onClose`, `title`, `children`, `size?: 'md' | 'lg'` (defaults to `'md'`, `min(480px, 90vw)`; `'lg'` is `min(760px, 96vw)`, first used by `ItemFormModal` for its wider form).
  - Closes on Escape and on a click outside the content area.
  - Every modal in the app (including `ConfirmDialog`) must be built on top of this component.

- `src/components/shared/Badge.tsx` / `Badge.css`
  - Small colored status pill. Props: `label`, `variant: 'success' | 'warning' | 'danger' | 'neutral'`.
  - Fully generic — no knowledge of inventory/maintenance/warranty status. Each module maps its own domain status to a `variant` at the call site (see `STATUS_VARIANT` in `Inventory.tsx`).

- `src/components/shared/ConfirmDialog.tsx` / `ConfirmDialog.css`
  - Yes/cancel confirmation modal built on `Modal`. Props: `isOpen`, `message`, `onConfirm`, `onCancel`.
  - For any destructive or irreversible action (deletes, etc.). Dismissing (Escape/outside click) always cancels, never confirms.

- `src/components/shared/SearchInput.tsx` / `SearchInput.css`
  - Search field with a built-in debounce (default 300ms, overridable via `debounceMs`). Props: `value`, `onChange`, `placeholder?`, `debounceMs?`.
  - Pressing `Enter` flushes the current value to `onChange` immediately, bypassing the debounce timer — for a barcode scanner or an impatient user who doesn't want to wait out the debounce window.

- `src/components/shared/Toast.tsx` / `Toast.css` + `src/context/ToastContext.tsx`
  - Success/error notification system. `useToast()` returns `{ showSuccess(msg), showError(msg) }`.
  - Appears in the bottom-left corner and auto-dismisses after 3 seconds.
  - The unified replacement for `alert()` or scattered error messages — every save/delete success or failure in any module should go through `useToast()`.
  - `ToastProvider` wraps the app in `src/App.tsx`.

- `src/components/shared/StatusFilterSelect.tsx` / `StatusFilterSelect.css`
  - Generic dropdown for filtering by status. Takes `options: { value; label }[]` as a prop, with an "all" option prepended automatically.
  - Used by the inventory status filter and the maintenance request status filter (which passes `allLabel="كل الحالات"` and its own `STATUS_OPTIONS` from `src/pages/Maintenance/status.ts`); still reusable for a warranty status filter later.

- `src/components/shared/ItemPicker.tsx` / `ItemPicker.css`
  - A generic manual item search/select field — **not** inventory-specific logic, meant to be reused anywhere an item from the shared `items` table needs to be picked. Two consumers today: adding a cart line without a barcode (`NewSale`), and linking a spare part to a maintenance operation (`AddOperationModal`). **`ReceiveStockModal` no longer uses it** — receiving stock moved to a per-row action in `Inventory.tsx` where the item is already known, so its embedded `ItemPicker` was removed (see `ReceiveStockModal` above).
  - Free-text input, debounced (~300ms, overridable via `debounceMs` like `SearchInput`) against `window.api.inventory.getItems({ search })`, showing a dropdown of matches (name + barcode/quantity) while typing. Closes on selection, on Escape, or on an outside click.
  - Props: `onSelect(item: Item)` (called on pick), optional `placeholder`, optional `debounceMs`. After a pick, the input keeps showing the selected item's name; the caller renders any further selected-item detail itself (see `NewSale` for the pattern).
  - Any future module wiring an action to an inventory item should reuse this instead of hand-rolling its own search+dropdown.

- `src/components/shared/DateRangeFilter.tsx` / `.css`
  - The unified period filter for all five report screens. Four selectable modes (day/month/year/custom range), always normalizing to the same `{ from: string; to: string }` (`YYYY-MM-DD`) output regardless of mode. **Fully documented in the "Reports Module — Shared Foundation" section below.**

- `src/components/shared/Pagination.tsx` / `.css` and `PageSizeSelect.tsx` / `.css`
  - Shared server-side paging controls used by inventory, maintenance requests, and the merged invoices list. Page-size choices are 25/50/100.

- `src/components/shared/icons.tsx`
  - Dependency-free SVG icon set used by navigation, search, user, theme, and logout controls.

### Hooks
`src/hooks/` holds generic renderer-side hooks meant to be reused across feature modules, the same way `src/components/shared/` holds generic components.

- `src/hooks/useHoldToReveal.ts`
  - `useHoldToReveal(delayMs = 500)` — a generic "press-and-hold to reveal" hook: returns `{ isRevealed, onMouseDown, onMouseUp, onMouseLeave }` to spread onto any element that hides a sensitive value (e.g. `"••••"`) behind a hold gesture.
  - `onMouseDown` starts a `setTimeout(delayMs)`; `isRevealed` only flips to `true` once that timer actually fires. `onMouseUp`/`onMouseLeave` clear the pending timeout and immediately set `isRevealed` back to `false`, so releasing or dragging off before the delay elapses never reveals the value.
  - First consumer is `PriceCell` in `src/pages/Inventory/Inventory.tsx` (hides `purchase_price`/`wholesale_price`/`retail_price`); written generic so any future screen hiding a price or other sensitive figure can reuse it instead of re-implementing the same timer logic.

- `src/hooks/useBarcodeAutoScan.ts`
  - `useBarcodeAutoScan(value: string, onScan: (value: string) => void, delayMs = 200)` — a generic "settle and fire" hook for any barcode-shaped input: watches `value`, and once it stops changing for `delayMs` it calls `onScan(value.trim())`. Built around the assumption that a USB-HID barcode scanner types the whole code within a few dozen milliseconds — far faster than any human typing — so a short settle delay reliably tells a scan apart from manual typing without depending on the scanner sending `Enter` afterward (not every scanner is configured to).
  - `onScan` is kept in a `ref` (not a `useEffect` dependency) so callers can pass an inline closure without re-arming the timer on every render; an empty/whitespace-only `value` never fires.
  - Two consumers today: `Inventory.tsx`'s search field (a settled value that matches a barcode opens that item for edit) and `NewSale.tsx`'s barcode field (a settled match is added to the cart automatically, with `Enter` still available as an explicit "I'm done typing" fallback that also surfaces a "no such barcode" error — the auto-scan path stays silent on a miss so it doesn't interrupt manual typing).

- `src/hooks/usePersistedState.ts`
  - Generic `useState` wrapper that initializes JSON values from `localStorage` and writes every change back. It preserves sales and maintenance drafts, active tabs, list filters, date ranges, page sizes, and other UI choices across route changes and restarts.

### Styles
- `src/styles/theme.css`
  - The main source of the app's design tokens: black/ink structural colors, an orange accent, semantic success/warning/danger colors, surfaces, borders, text, radii, shadows, layout sizes, and transitions.
  - Defines both light variables and `:root[data-theme='dark']` overrides; `ThemeContext` controls the active set.
  - Each interactive color has a matching hover step. New reusable colors should normally be added as tokens here; a number of component styles currently still contain literal white/rgba values, listed as a cleanup item in `APP_AUDIT_REPORT.md`.
  - `--color-danger-soft` (`#fca5a5`) — **أُضيف بمراجعة التناسق البصري (يوم 6)**، وهو المتغيّر الوحيد الذي أضافته تلك المراجعة. درجة حمراء فاتحة للنص التحذيري **فوق خلفية داكنة**، لأن `--color-danger` نفسه غير مقروء على `--color-primary`. مستهلكه الوحيد اليوم نص زر "تسجيل خروج" بالشريط الجانبي. لا تستعمله كخلفية شريط خطأ — لذلك نمط مختلف موثَّق أدناه.
  - **درجات شفافة من لون موجود لا تُضاف كمتغيّر جديد**: استخدم `color-mix(in srgb, var(--color-X) N%, transparent)` بدل كتابة `rgba(...)` بالقيم الخام. هذا هو النمط المعتمد بكل الملفات بعد مراجعة يوم 6 (خلفيات أشرطة الخطأ، تدرّجات الأبيض بالشريط الجانبي، طبقة تعتيم المودال).
  - **النص فوق أي خلفية لونية معبّأة (accent/danger/success/primary) هو `var(--color-surface)`** لا `#fff` — نفس القيمة، ومتغيّر موجود أصلاً، فلا داعي لمتغيّر `on-accent` منفصل.
  - Also defines a two-step radius scale (`--radius`, `--radius-sm`), a shadow scale (`--shadow-sm/md/lg`), and a shared `--transition` timing used for hover/focus states app-wide.
  - Sets base styling for `html`, `body`, and form elements, including a consistent `:focus-visible` ring using the accent color, and a shared `line-height: 1.2` on `button`/`input`/`select` (without it a `button` renders visibly taller than an `input`/`select` of the same `font-size`/`padding` next to it in the same row — first noticed in the reports filter bars).
  - Configures RTL direction and font settings.
  - **Any new page or component must consume these variables rather than introducing its own colors** — this is what keeps the UI visually unified.

### Design Consistency Review (يوم 6)
مراجعة فحص فقط لكل ملفات `.css` تحت `src/` وكل شاشة ومودال — بلا أي تعديل على منطق IPC أو سلوك وظيفي، تعديلات بصرية/CSS/نص حصراً. النتيجة: **الأساس كان سليماً، والمخالفات كانت متركّزة بالشاشات الأقدم لا الأحدث.**

**ما كان نظيفاً أصلاً (فحص بلا مخالفات):**
- **لا وحدة بنت مودال أو توست أو بحث خاص فيها.** `createPortal` موجود بمكانين فقط (`Modal.tsx`, `Toast.tsx`)، ولا استدعاء `alert()` واحد بالمشروع، وكل المودالات مبنية على `Modal` المشترك.
- **التباعد وأحجام الخط متطابقة عبر الشاشات الخمس**: عنوان الشاشة `20px` + `margin: 0 0 20px`، التبويبات `10px 20px` بـ`gap: 8px`، شريط الأدوات `gap: 12px` + `margin-bottom: 16px`. `DailyCash` والـ Backup modal — أحدث شاشتين — التزمتا بالأنماط التي رسّختها `Inventory`، بل هما **أنظف من الأقدم** (صفر hex صريح، كل الألوان من الثيم).
- **RTL سليم بالكامل**: لا `direction: ltr`، ولا أيقونة/سهم يفترض LTR. `border-right` على بند الشريط الجانبي و`left` بالتوست مقصودان وموثّقان (التوست أسفل اليسار بالتصميم).
- **نصوص الحالات موحّدة**: `جارٍ التحميل...` و`لا يوجد نتائج` بنفس الصياغة بـ 13 شاشة/مكوّن، وكل الوحدات تمر بـ`useToast` ونمط `submitError` الموثّق.

**المخالفات المكتشَفة والمُصلَحة وقت هذه المراجعة التاريخية:**
1. **قيم اللون الصريحة أُزيلت وقتها، لكن هذا الادعاء لم يعد صحيحاً في الشجرة الحالية.** إعادة التصميم اللاحقة أعادت عدداً من `#fff/#ffffff/rgba(...)` خارج `theme.css`; راجع مراجعة 2026-08-06 في `APP_AUDIT_REPORT.md` بدل اعتبار الأرقام التالية فحصاً حالياً:
   - `#fff` بـ 14 موضعاً (`MainLayout`, `Badge`, `Toast`, `ConfirmDialog`, `Login`, `Inventory`, مودالَي المخزون، وخمس شاشات تقارير) — غلطة نسخ-لصق عن قيمة موجودة أصلاً بالثيم، لا حاجة لمتغيّر جديد → `var(--color-surface)`.
   - نسخ خام من ألوان الثيم بـ`rgba()`: `rgba(15,23,42,0.5)` بطبقة تعتيم المودال، `rgba(13,148,136,·)` بالشريط الجانبي وشعار الدخول، `rgba(220,38,38,·)` بزر الخروج، وستة تدرّجات `rgba(255,255,255,·)` بالشريط الجانبي → كلها `color-mix` على المتغيّر المقابل.
   - `#fca5a5` (نص زر الخروج) — الحالة الوحيدة التي كانت فعلاً درجة جديدة غير موجودة بالثيم → أُضيفت كمتغيّر `--color-danger-soft`.
2. **شريط الخطأ كان بنمطين متضاربين.** 11 موضعاً حديثاً يستعمل `color-mix(in srgb, var(--color-danger) 8%, transparent)` بحد `var(--color-danger)`، مقابل 3 مواضع قديمة (`Login`, `ItemFormModal`, `ReceiveStockModal`) بـ`#fef2f2`/`#fecaca` ثابتتين. الثلاثة حُوِّلت للنمط الأول، فصار شريط الخطأ شكلاً واحداً بكل التطبيق.
3. **`DailyCash` بنت badge يدوياً** (`.daily-cash__closed-badge`) بدل `Badge` المشترك — المخالفة الوحيدة لقاعدة إعادة الاستخدام الإلزامية. استُبدلت بـ`<Badge variant="neutral">` وحُذف الـ CSS الخاص.
4. **`لا يوجد بيانات`** بـ`DailyCash.tsx` مقابل `لا يوجد نتائج` بكل الشاشات الأخرى → وُحِّدت.
5. **فروق تباعد صغيرة بحالة التحميل**: `daily-cash__state` كان `32px 0` مقابل `48px 0` بالشاشات الأربع الأخرى، و`backup__state` كان `24px 0` مقابل `32px 0` بمودالَي التفاصيل. وُحِّدا (وفُصل `.daily-cash__empty` عن `.daily-cash__state` لأنه حالة فارغة داخل قسم فيبقى أصغر).

**التحقق بعد التعديل**: `typecheck` نظيف، و`e2e-temp.cjs` 91/91 و`dailycash-verify.cjs` 45/45 و`backup-verify.cjs` 49/49 كلها ناجحة كاملة، مع فحص بصري للشاشات الخمس والمودالات (بما فيها شريط خطأ الدخول بعد تحويله).

### Types
- `src/types/global.d.ts`
  - Declares any global TypeScript types used by the app.
  - Declares `AuthUser` as `{ id, full_name }` — مطابق لما يُرجعه `auth.ipc.ts` بعد إصلاح المصادقة.
  - Declares the `window.api` shape (`auth`, `settings`, `transactions`, `inventory`, `sales`, `maintenance`, `reports`, `dailyCash`) consumed by renderer components — kept in sync by hand with `electron/preload/index.ts` since `src` and `electron` are separate TypeScript projects. **Adding an IPC channel means editing three files: the handler, `preload/index.ts`, and this one.**
  - Imports the per-module types from `./inventory`, `./sales`, `./maintenance`, `./reports` and `./dailyCash` for typing each `window.api.*` namespace.

- `src/types/inventory.ts`
  - `Category` — mirrors the `categories` table row (`id`, `name`).
  - `Item` — mirrors the `items` table row in `snake_case` (all columns including nullable `barcode`, `last_received_at`, `notes`).
  - `ItemStatus` — union type `'available' | 'low' | 'out'`. Never stored in the DB; always computed from `quantity` vs `min_quantity` via `getItemStatus()`.

- `src/types/sales.ts`
  - Renderer-side mirror of the sales row/payload shapes returned by `electron/main/ipc/sales.ipc.ts` (`Invoice`, `InvoiceItem`, `InvoiceItemDetails`, `InvoiceDetails`, `ReturnRecord`, `ReturnRecordDetails`, `InvoiceFilters`, `CreateInvoiceData`, `CreateInvoiceItemData`, `CreateReturnItemData`), in `snake_case` like the DB rows.
  - Intentionally duplicated across the process boundary for the same reason as `src/types/inventory.ts`.
  - **Imports `PriceType` and `PaymentMethod` from `./shared` rather than redefining them** — the mandatory rule for sales and maintenance.

- `src/types/maintenance.ts`
  - Renderer-side mirror of the maintenance row/payload shapes returned by `electron/main/ipc/maintenance.ipc.ts` (`MaintenanceRequest`, `MaintenanceOperation`, `MaintenanceOperationDetails`, `MaintenanceRequestDetails`, `MaintenanceStatus`, `MaintenanceFilters`, `WarrantyRecord`, `CreateMaintenanceRequestData`, `CreateMaintenanceOperationData`, `CreateWarrantyData`, `DeliverMaintenanceData`), in `snake_case` like the DB rows.
  - Intentionally duplicated across the process boundary for the same reason as `src/types/sales.ts`.
  - **Imports `PriceType`, `PaymentMethod` and `Warranty` from `./shared` rather than redefining them** — the mandatory rule for sales and maintenance. `CreateWarrantyData` is derived as `Pick<Warranty, 'durationValue' | 'durationUnit'>` instead of being written out again.
  - Also exports `toWarranty(record: WarrantyRecord): Warranty` — the one place that converts a `warranties` DB row into the shared `Warranty` shape, so screens can feed it straight to `getWarrantyStatus`/`getWarrantyRemaining` without hand-mapping fields.

- `src/types/reports.ts`
  - Renderer-side mirror of `electron/main/ipc/reports.ipc.ts`'s report-data shapes (`InventoryStatusFilters`, `InventoryStatusItem`, `InventoryStatusSummary`, `InventoryStatusResult`, `ProfitReportBucket`, `ProfitReportResult`, `SalesReportBucket`, `SalesReportResult`, `MaintenanceReportStatusBreakdown`, `MaintenanceReportResult`), intentionally duplicated across the process boundary for the same reason as `sales.ts`/`maintenance.ts`. `InventoryStatusItem extends Item` from `./inventory`; `MaintenanceReportStatusBreakdown` is `Record<MaintenanceStatus, number>` importing `MaintenanceStatus` from `./maintenance` rather than redefining the four values. The top/bottom-products report type gets added here once that report is built.

- `src/types/dailyCash.ts`
  - Renderer-side mirror of `electron/main/ipc/dailyCash.ipc.ts`'s shapes (`CashWithdrawal`, `DailyCashCount`, `DailyCashMovement`, `DailyCashSummary`, `CreateWithdrawalData`, `CloseDailyCashData`), intentionally duplicated across the process boundary for the same reason as `reports.ts`/`sales.ts`/`maintenance.ts`. `snake_case` for DB-row fields, `camelCase` for computed values that have no column in the schema (`expectedCash`, `withdrawalsTotal`, ...).

- `src/types/models.ts`
  - TypeScript types mirroring the SQLite schema (`schema.sql`) row shapes exactly, in `snake_case`.
  - This is where `PriceType` (`'wholesale' | 'retail'`) and `PaymentMethod` (`'cash' | 'visa'`) are originally defined, alongside the DB-row `Warranty` interface (with `id`, `source_type`, `duration_value`, etc.).
  - Also defines `TransactionType` (`'sale' | 'return' | 'maintenance_delivery'`) and the `Transaction` row interface, mirroring the shared `transactions` table.

- `src/types/shared.ts`
  - **The shared, cross-module concept file for sales and maintenance.** Re-exports `PriceType` and `PaymentMethod` from `models.ts` (so there is exactly one definition of each, not a duplicate copy), and defines the UI-facing `WarrantyUnit` (`'day' | 'week' | 'month' | 'year'`) and `Warranty` (`{ durationValue, durationUnit, startDate }`, camelCase, no DB id/source fields — the form-level shape used before a warranty is persisted).
  - **Mandatory**: both the Sales module and the Maintenance module must import `PriceType`, `PaymentMethod`, and `Warranty` from here instead of redefining their own versions. `PriceType` drives the wholesale/retail toggle in Sales and the minimum-price logic in Maintenance; `PaymentMethod` is the exact same cash/visa choice in both; `Warranty` is the exact same shape whether it comes from a sale or a maintenance ticket.

## Utils
`src/utils/` holds renderer-side helper modules shared across every feature module.

- `src/utils/inventory.ts`
  - `getItemStatus(item: Item): ItemStatus` — the **mandatory, unified** function for computing item availability. Rule: `quantity === 0` → `'out'`; `quantity <= min_quantity` → `'low'`; otherwise `'available'`. Every screen that shows item status (inventory table, search results, sales item picker, low-stock alerts) must call this instead of hand-rolling the same condition.
  - `sortCategories(categories: Category[]): Category[]` — alphabetical sort by `name` (`localeCompare`), moved here from a private helper inside `ItemFormModal.tsx` so both `ItemFormModal` and the new `CategoriesModal` (see Inventory pages above) share one definition instead of two copies.

- `src/utils/warranty.ts`
  - **The mandatory, unified reference for any screen that displays a warranty counter** — no module should hand-roll its own end-date math or remaining-time text. Consumed by both `MaintenanceRequestDetailsModal` and `InvoiceDetailsModal` (the sales side, since 2026-07-28).
  - **تنبيه**: منطق حساب تاريخ الانتهاء مكرَّر في `computeWarrantyEndDate` داخل `electron/main/ipc/maintenance.ipc.ts` (لأن الـ main process لا يستورد من `src`). أي تعديل هنا يجب أن يقابله تعديل هناك.
  - `getWarrantyStatus(warranty: Warranty): 'active' | 'expired'` — compares the computed end date (`startDate` + `durationValue`/`durationUnit`) against now.
  - `getWarrantyRemaining(warranty: Warranty): string` — ready-to-display Arabic text, e.g. `"باقي 3 أشهر"`, or `"منتهي"` once expired.

- `src/utils/export.ts`
  - **The mandatory, unified reference for exporting a report to Excel or PDF** — no report screen should open its own save dialog or write a file directly (the renderer has no filesystem access anyway). `exportToExcel(filename, sheets)` and `exportToPdf(filename, htmlContent)`. **Fully documented in the "Reports Module — Shared Foundation" section below.**

- `src/utils/format.ts`
  - **The mandatory, unified reference for displaying prices, dates, and quantities on every screen** (inventory, sales, maintenance, reports, daily cash). No module should hand-roll its own `toLocaleString`/`toFixed`/manual date formatting — use these functions instead, the same way `handleIpc` and the shared components are mandatory conventions elsewhere in this doc.
  - `formatCurrency(amount: number): string` — formats an amount with at most 2 decimal places (no trailing zeros for whole numbers) plus a currency symbol. **Contains a `TODO` comment in the code flagging that the currency symbol (`"₪"` default) is a placeholder until the team confirms the actual currency with the client** — check that TODO before shipping.
  - `formatDate(date, format?: 'short' | 'long')` — `'short'` for tables (`26/07/2026`), `'long'` for reports/details (`26 يوليو 2026`), with Arabic month names for `'long'`. Builds the string manually (not via `toLocaleDateString`) so digits stay Western, and parses bare `YYYY-MM-DD` strings as local dates to avoid a timezone-driven off-by-one-day bug.
  - `formatDateTime(date)` — date (short format) + `HH:MM` time, for places like last-received timestamps or maintenance operation logs.
  - `formatQuantity(qty: number): string` — rounds to a whole number for display (quantities are always integers, no decimals).

## Sales Module
The second fully implemented feature module after Inventory. It owns the `invoices`, `invoice_items` and `returns` tables (documented under "Sales Tables" above), and is one of the two required writers of the shared `transactions` ledger.

### `electron/main/ipc/sales.ipc.ts`
Registered from `ipc/index.ts` via `registerSalesIpc(db)`. Every handler is wrapped in `handleIpc`, so the renderer always receives `IpcResult<T>`.

Type re-use: `PaymentMethod` is re-exported from `transactions.ipc.ts`'s `TransactionPaymentMethod` (one definition of `'cash' | 'visa'` in the main process, never a second copy); `PriceType` (`'wholesale' | 'retail'`) is defined here for the main-process side.

#### **`sales:createInvoice(data: CreateInvoiceData)`** → `InvoiceDetails`
Input:

| field | type | notes |
|-------|------|-------|
| `items` | `CreateInvoiceItemData[]` | each: `{ item_id, quantity, price_type }` — **no `unit_price`**, the server derives it |
| `payment_method` | `'cash' \| 'visa'` | |
| `default_price_type` | `'wholesale' \| 'retail'` | نوع الزبون |
| `discount_amount` | `number?` | fixed amount off the whole invoice, defaults to `0` |

The whole body runs in one `db.transaction(...)`, in this order:
1. Validates: non-empty `items`; every `quantity` a positive integer; **no duplicate `item_id`**; `discount_amount >= 0` and `<= subtotal`.
2. Resolves each line's `unit_price` from the live `items` row via `getItemById` (wholesale vs retail per that line's `price_type`), computes `line_total = quantity × unit_price`, then `total_amount = Σ line_total − discount_amount`. All money values pass through a `roundMoney` helper (2 decimals) because the columns are `REAL`. **Exported** (unlike `maintenance.ipc.ts`'s separate copy) so `reports.ipc.ts`'s profit report can reuse it instead of duplicating it — see "Profit Report" under Reports Module.
3. Inserts the `invoices` row (`invoice_number` from the generator below), then all `invoice_items` rows.
4. Calls `adjustItemQuantity(db, item_id, -quantity)` per line — this is what rejects an oversell, with an Arabic `BusinessError`.
5. Calls `recordTransaction(db, 'sale', total_amount, payment_method, invoiceId)`.

Any failure in any step rolls the **entire** operation back: no invoice row, no stock movement, no ledger row. Returns the same `InvoiceDetails` shape as `sales:getInvoiceById`.

#### **`sales:getInvoices(filters?: InvoiceFilters)`** → `Invoice[]`
Dynamic filtering built the same way as `inventory:getItems` — all of it in SQL, never client-side:
- `from` / `to` — `date(created_at) >= ?` / `<= ?`, both inclusive, `YYYY-MM-DD`.
- `search` — `LIKE` on `invoice_number`.

Sorted `created_at DESC, id DESC` (newest first).

#### **`sales:getInvoiceById(id)`** → `InvoiceDetails`
`{ invoice, items, returns }`:
- `items: InvoiceItemDetails[]` — the `invoice_items` row **plus** `item_name` (JOIN on `items`) and `returned_quantity` (correlated `SUM` over `returns` for the same invoice + item). `returned_quantity` is what the UI turns into "المتبقي" for the return flow.
- `returns: ReturnRecordDetails[]` — the `returns` rows plus `item_name`, oldest first.
- Throws `BusinessError('الفاتورة غير موجودة')` for an unknown id.

#### **`sales:createReturn(invoiceId, items: CreateReturnItemData[])`** → `InvoiceDetails`
`items` is `{ item_id, quantity }[]`. Also fully inside one `db.transaction(...)`:
1. Validates: invoice exists; non-empty list; no duplicate `item_id`; each `quantity` a positive integer; each item is actually a line on that invoice; each `quantity <= line.quantity − line.returned_quantity` (message names the item and the exact remaining amount).
2. Inserts one `returns` row per item, copying `price_type` from the original line.
3. Calls `adjustItemQuantity(db, item_id, +quantity)` to restock.
4. Calls `recordTransaction(db, 'return', Σ amount, invoice.payment_method, invoiceId)` — **one** ledger row for the whole return operation, with the **positive** total, and the same payment method the customer originally paid with.

Returns the refreshed `InvoiceDetails` so the modal can re-render updated `returned_quantity` values without a second round trip.

### Design decisions (read before changing anything here)
- **Invoice number** — `INV-YYYYMMDD-NNNN`, sequential *within the day*, generated by reading the highest existing number for today's prefix and adding 1. It uses `date('now')` (UTC) deliberately, to stay on the same clock as every `created_at DEFAULT (datetime('now'))` in the schema. The `invoices.invoice_number` UNIQUE constraint (already mapped to `رقم الفاتورة مستخدم مسبقًا` in `helpers.ts`) is the real guard; the generator is just the happy path.
- **Refund amount is proportional to the invoice discount, not the raw price.** Since `discount_amount` lives on the invoice and not on the lines, returning a unit refunds `(line_total / line.quantity) × returned_quantity × (invoice.total_amount / Σ line_total)`. Example: invoice of 80 with a 5 discount (total 75); returning 1 of a 2×20 line refunds `20 × 0.9375 = 18.75`, not 20. Refunding the raw price would leak money whenever a discounted invoice is partially returned.
- **The same `item_id` may not appear on two lines of one invoice** (`BusinessError`, and the UI merges a re-added item into the existing line instead). Reason: returns are matched back to a line by `item_id`, so two lines for one item would make `returned_quantity` ambiguous. If per-line pricing exceptions for the same item are ever needed, the return matching has to move to `invoice_item_id` first.
- **`unit_price` is always derived server-side** from the current `items` row, never trusted from the renderer.
- **`created_by` يُملأ الآن من `AuthUser.id` على `invoices` و`returns`.** بعد إصلاح ثغرة المصادقة (2026-07-27) صار `id` متاحاً بالجلسة، فـ`CreateInvoiceData.created_by?: number` و`sales:createReturn`'s الوسيط الثالث الاختياري ينقلانه من `useAuth()` بالواجهة (`NewSale.tsx`، `InvoiceDetailsModal.tsx`) حتى الـ`INSERT`. الحقل يبقى اختيارياً بالتوقيع — لو ما انبعث، القيمة المكتوبة `NULL` كـ fallback فقط، مش المسار الطبيعي. ما في عرض جديد لهالحقل بالواجهة بعد. ينطبق نفس الشيء على `returns.created_by` و`maintenance_requests.created_by`.
- **`invoice_items.discount_amount` is written as `0` and never read back into any UI.** The column exists in the schema for a per-line discount, but today only the invoice-level discount is exposed. If a per-line discount is added later, it has to be subtracted in `line_total` **and** the refund formula above has to keep working (it already does, since it divides `line_total` by quantity).
- **No cash math anywhere in this module.** Totals shown on screen are per-invoice only; anything resembling a daily/period cash figure is the daily cash module's job, computed from `transactions`.

### `src/pages/Sales/`
`Sales.tsx` is the route component for `/sales`. **Simplified — no tabs anymore**: it just renders `NewSale` (the create-invoice form) directly. Browsing invoices used to be a second tab here (`InvoicesList.tsx`); that whole flow was pulled out into the unified `/invoices` route (see "Invoices Module" below), so `Sales.tsx` no longer needs `useState` for a tab or a reload-token to keep an invoices list in sync.

- `src/pages/Sales/components/NewSale.tsx` / `.css`
  - The create-an-invoice screen (the "cart"). **`onInvoiceCreated` is now an optional prop** (`NewSaleProps = {}` default) — `Sales.tsx` renders it with no callback at all, while the new "فاتورة بيع جديدة" flow inside `Invoices.tsx` passes one to return to the invoices list after a sale. Same component, two call sites.
  - **Adding items, two ways**: a shared `ItemPicker` (name search) and a barcode field. Barcode lookup now runs through the shared `useBarcodeAutoScan` hook (see Hooks above) via `lookupAndAddByBarcode` — a settled value adds the match to the cart automatically and stays silent on a miss (so it doesn't error while the user is still mid-scan/mid-typing); pressing `Enter` still works too and, unlike the auto-scan path, shows an error toast on a miss (`notifyIfMissing`) since it's an explicit "I'm done" signal. Adding an item that's already in the cart increments its quantity instead of opening a second line (mirrors the backend's no-duplicates rule). Adding an item with `quantity === 0`, or incrementing past the available stock, is refused with an error toast.
  - **`PriceType`**: one invoice-level toggle (نوع الزبون: جملة/مفرد) that also rewrites every existing line, plus a per-line toggle that acts as a manual exception afterwards — matching `invoices.default_price_type` vs `invoice_items.price_type` in the schema.
  - Each line shows the item's status badge (`getItemStatus` + local `STATUS_LABEL`/`STATUS_VARIANT` maps, exactly like `Inventory.tsx`), available quantity, unit price, an editable quantity input capped at stock, and the line total.
  - Footer: `PaymentMethod` toggle (كاش/فيزا), subtotal, discount input, and the final total — all money through `formatCurrency`.
  - **Validation before the IPC call** (same rules the backend enforces, so the user gets them without a round trip): at least one line; every quantity a positive integer within stock; discount `>= 0` and `<= subtotal`. Errors render in an inline banner above the actions.
  - On success: a toast with the new `invoice_number`, the cart resets, and the parent's `onInvoiceCreated?.()` fires if one was passed. On failure the backend's Arabic message shows in the same inline banner and the cart is left untouched.

- `src/pages/Sales/components/InvoiceDetailsModal.tsx` / `.css`
  - Built on the shared `Modal`. Driven by an `invoiceId: number | null` prop (`null` = closed); it fetches `sales:getInvoiceById` whenever that id changes. **Now consumed from two places**: nothing inside `Sales.tsx` anymore (that page has no invoice list), and `InvoicesTable.tsx` under the new `/invoices` route (see "Invoices Module" below).
  - Header block: date, price type, payment method badge, discount, total. Then each line as a compact card (name, line total, `quantity × unit_price · نوع السعر`, and `مرتجع: N` when some of it was already returned) — a card list rather than a table because the shared `Modal` is `min(480px, 90vw)` wide.
  - **Return flow**: every line has a "كمية الإرجاع" input capped at its remaining quantity (disabled once fully returned). "إرجاع" validates locally, then opens the shared `ConfirmDialog`; only on confirm does it call `sales:createReturn`. The response replaces the modal's state in place, so the updated `returned_quantity` and the new مرتجعات rows appear immediately, and `onReturned()` tells the caller to reload and shows the success toast.
  - A previous returns log renders under the lines when `details.returns` is non-empty.

**`src/pages/Sales/components/InvoicesList.tsx` / `.css` no longer exist** — both files were deleted; their functionality (search/date-filtered invoice browsing) now lives in `InvoicesTable.tsx` under `src/pages/Invoices/components/` (see "Invoices Module" below), merged together with delivered maintenance requests.

### Warranty — منجَز على مستوى بند الفاتورة (invoice_item_id، 2026-07-28)
مسار ضمان المبيعات صار مكتملاً ومستقلاً تماماً عن مسار الصيانة (`maintenance_request_id`)، رغم مشاركة نفس جدول `warranties` عبر `source_type`.

- **الكتابة**: `sales:createInvoice` بيقبل `warranty?: { durationValue, durationUnit }` اختياري على كل عنصر بـ `items` (`CreateInvoiceItemData.warranty` بـ `sales.ipc.ts` وبـ `src/types/sales.ts` معاً). فور إدراج كل صف `invoice_items`، لو أُرسل ضمان لهاد السطر بينكتب صف `warranties` (`source_type='sale'`, `invoice_item_id = <id السطر المُدرَج للتو>`) **داخل نفس** `db.transaction(...)` تبع `createInvoice` — فشل أي خطوة (بما فيها فحص الضمان) يرجّع كل شيء، ما في ضمان يتيم ولا فاتورة ناقصة.
- **التحقق**: نفس منطق `markDelivered` بوحدة الصيانة بالضبط (`durationValue` عدد صحيح موجب، `durationUnit` من `day|week|month|year`، نفس الرسائل العربية) — كود مكرَّر عن قصد بمكانين، مش دالة تحقق مشتركة، حتى تضل كل وحدة مستقلة عن الثانية.
- **حساب `end_date`**: عبر `computeWarrantyEndDate`، اللي انتقلت إلى ملف مشترك جديد `electron/main/utils/warranty.ts` بدل ما تبقى معرَّفة فقط بـ `maintenance.ipc.ts` — الآن `sales.ipc.ts` و`maintenance.ipc.ts` كلاهما يستوردها من هناك، فما عاد فيه تكرارها مرتين داخل الـ main process نفسه. التكرار الوحيد المتبقي المقصود يبقى بينها وبين `src/utils/warranty.ts` (main لا يستورد من renderer، نفس التنبيه أعلى ذاك الملف).
- **القراءة**: `sales:getInvoiceById` بيرجّع `warranty: WarrantyRecord | null` على كل عنصر بـ `InvoiceItemDetails` (LEFT JOIN على `warranties` بـ `invoice_item_id`، مقيَّد بـ `source_type='sale'`).
- **العرض**: `InvoiceDetailsModal.tsx` بيعرض ضمان كل بند بنفس نمط `MaintenanceRequestDetailsModal.tsx` بالضبط — Badge (ضمان ساري/منتهي) عبر `getWarrantyStatus`، المدة المتبقية عبر `getWarrantyRemaining`، والتواريخ عبر `formatDate`، كلها من `src/utils/warranty.ts` بدون أي حساب تواريخ يدوي. التحويل من صف قاعدة البيانات لشكل `Warranty` المشترك يمر عبر `toWarranty` بـ `src/types/sales.ts` — نسخة مستقلة عمداً عن `toWarranty` بـ `src/types/maintenance.ts` (نفس منطق فصل الوحدتين، وحدة المبيعات ما بتستورد من وحدة الصيانة).
- **الإدخال**: `NewSale.tsx` فيه صندوق "ضمان" اختياري **لكل سطر بالسلة على حدة** (checkbox + مدة + وحدة، بنفس الشكل البصري لصندوق الضمان بـ `DeliverRequestModal.tsx`) — مش للفاتورة ككل، لأن الضمان مربوط بـ `invoice_item_id`.
- **الاختبار**: مرحلة مخصصة بـ `e2e-temp.cjs` (بعد مرحلة الصيانة) بتبيع صنف بضمان 6 أشهر عبر الواجهة الفعلية، وتتحقق من صف `warranties` (`source_type='sale'`, `invoice_item_id` الصحيح، `maintenance_request_id` فاضي) ومن نص `getWarrantyRemaining` المعروض فعليًا بالواجهة ("باقي 6 أشهر").

راجع القسم الفرعي **"Warranty — كلا المسارين منجَزان ومستقلان"** داخل قسم Maintenance Module — فيه جدول مقارنة صريح يوضّح إن المسارين لا يتقاطعان بأي عمود ولا أي دالة رغم أن الاثنين صارا منجَزين الآن.

## Maintenance Module
The third fully implemented feature module, after Inventory and Sales. It owns the `maintenance_requests` and `maintenance_operations` tables (documented under "Maintenance Tables" above), is the **first module to actually write and display a warranty**, and is the second required writer of the shared `transactions` ledger.

### `electron/main/ipc/maintenance.ipc.ts`
Registered from `ipc/index.ts` via `registerMaintenanceIpc(db)`. Every handler is wrapped in `handleIpc`, so the renderer always receives `IpcResult<T>`.

Type re-use: `PaymentMethod` is re-exported from `transactions.ipc.ts`'s `TransactionPaymentMethod` (one definition of `'cash' | 'visa'` in the main process); `PriceType` (`'wholesale' | 'retail'`) is defined here for the main-process side, exactly as `sales.ipc.ts` does.

**Payload-shape convention** (same rule as Sales): a channel takes positional arguments when it has two or fewer, and a single `data` object when it carries more — `sales:createInvoice(data)` vs `sales:createReturn(invoiceId, items)`. Hence `createRequest(data)`, `addOperation(requestId, data)`, `markDelivered(requestId, data)`. All object fields are `snake_case` like the DB rows, except the warranty sub-object which is `camelCase` because it mirrors `Warranty` in `src/types/shared.ts`.

**كل قناة كتابة تُرجع `MaintenanceRequestDetails` كاملة ومحدَّثة** (وليس الصف المُعدَّل فقط)، فالمودال يعيد الرسم فوراً بدون طلب ثانٍ — نفس ما يفعله `sales:createReturn`.

#### **`maintenance:createRequest(data: CreateMaintenanceRequestData)`** → `MaintenanceRequestDetails`
Input:

| field | type | notes |
|-------|------|-------|
| `device_name` | `string` | الحقل الإلزامي الوحيد — يُرفض إذا كان فارغاً أو مسافات فقط |
| `customer_name` | `string?` | يُخزَّن `NULL` إذا كان فارغاً |
| `customer_phone` | `string?` | يُخزَّن `NULL` إذا كان فارغاً |
| `issue_description` | `string?` | وصف العطل |
| `min_price` | `number?` | الحد الأدنى، افتراضياً `0`، يجب أن يكون `>= 0` |
| `price_type` | `'wholesale' \| 'retail'?` | افتراضياً `'retail'` |

ينشئ الصف بحالة `'in_progress'` و`received_at = datetime('now')`. **لا يلمس `transactions` ولا `items` إطلاقاً** — الاستلام ليس عملية مالية ولا حركة مخزون. لا يحتاج `db.transaction(...)` لأنه `INSERT` واحد.

#### **`maintenance:getRequests(filters?: MaintenanceFilters)`** → `MaintenanceRequest[]`
Dynamic filtering built the same way as `inventory:getItems` — all of it in SQL, never client-side:
- `status` — exact match on `status`.
- `search` — `LIKE` on `customer_name` **أو** `customer_phone` **أو** `device_name` (البحث الواحد يغطي الثلاثة).
- `from` / `to` — **`date(delivered_at) >= ?` / `<= ?`** (`YYYY-MM-DD`, both inclusive). **قصداً على `delivered_at` لا `received_at`** — أُضيف هذان الحقلان لأجل شاشة "الفواتير" الموحّدة (انظر "Invoices Module" أدناه)، اللي بتفلتر طلبات الصيانة المُسلَّمة بنفس منطق تاريخ الفاتورة الفعلي (لحظة التسليم/الدفع)، لا لحظة استلام الجهاز.

Sorted `received_at DESC, id DESC` (newest first).

#### **`maintenance:getRequestById(id)`** → `MaintenanceRequestDetails`
`{ request, operations, warranty }`:
- `operations: MaintenanceOperationDetails[]` — صفوف `maintenance_operations` **مع** `item_name` عبر `LEFT JOIN` على `items` (يبقى `null` للعمليات بلا قطعة غيار)، مرتبة من الأقدم للأحدث.
- `warranty: WarrantyRecord | null` — أحدث ضمان `source_type='maintenance'` مربوط بهذا الطلب.
- Throws `BusinessError('طلب الصيانة غير موجود')` for an unknown id.

#### **`maintenance:addOperation(requestId, data: CreateMaintenanceOperationData)`** → `MaintenanceRequestDetails`
`data` is `{ description, price?, notes?, linked_item_id?, linked_item_quantity? }`. Fully inside one `db.transaction(...)`:
1. يرفض الإضافة إذا كان الطلب `delivered`، ويرفض وصفاً فارغاً.
2. **مع قطعة غيار** (`linked_item_id`): الكمية افتراضياً `1` ويجب أن تكون عدداً صحيحاً موجباً؛ يُقرأ الصنف عبر `getItemById`؛ وإذا لم تُرسل `price` تُشتق من `wholesale_price`/`retail_price` حسب `price_type` **الخاص بالطلب** مضروبة بالكمية.
3. **بلا قطعة غيار**: `price` إلزامية (`BusinessError` بدونها) — لا يوجد ما يُشتق منه السعر.
4. `adjustItemQuantity(db, linked_item_id, -quantity)` — هذا ما يمنع استهلاك قطعة غير متوفرة، برسالة عربية من وحدة المخزون.
5. يُدرج صف العملية، ثم يعيد حالة الطلب إلى `'in_progress'` إذا كانت `repaired` أو `failed`.

أي فشل في أي خطوة يُرجِع **العملية كاملة**: لا صف عملية، ولا حركة مخزون. **ولا يلمس `transactions` إطلاقاً.**

#### **`maintenance:updateStatus(requestId, status)`** → `MaintenanceRequestDetails`
قناة صغيرة أُضيفت لأن حالتَي `repaired` و`failed` لا يمكن الوصول إليهما بغير ذلك (`createRequest` تنشئ `in_progress` و`markDelivered` تنتقل إلى `delivered` مباشرة). ترفض تغيير حالة طلب مُسلَّم، وترفض `'delivered'` صراحةً برسالة `التسليم بيتم من زر "تم التسليم" مش من تغيير الحالة` — حتى لا يوجد مسار ثانٍ يقفل الطلب دون كتابة صف الدفتر.

#### **`maintenance:markDelivered(requestId, data: DeliverMaintenanceData)`** → `MaintenanceRequestDetails`
`data` is `{ final_amount, payment_method, warranty? }` حيث `warranty` هي `{ durationValue, durationUnit }`. Fully inside one `db.transaction(...)`:
1. يرفض طلباً مُسلَّماً مسبقاً؛ يتحقق أن `final_amount` رقم `>= 0`.
2. **فحص الحد الأدنى**: يرفض `final_amount < min_price` برسالة تذكر الرقم — **إلا إذا كانت الحالة `failed`**، فالجهاز يعود للزبون بلا تصليح ولا التزام بالحد الأدنى (تسليم بصفر مسموح).
3. يتحقق من الضمان قبل أي كتابة: `durationValue` عدد صحيح موجب و`durationUnit` من `day|week|month|year`.
4. يُحدِّث الطلب: `status='delivered'`, `payment_method`, `total_amount = final_amount`, `delivered_at = datetime('now')`.
5. يُدرج صف `warranties` إذا أُرسل ضمان (`source_type='maintenance'`, `maintenance_request_id`, `start_date = date('now')`, و`end_date` محسوبة).
6. `recordTransaction(db, 'maintenance_delivery', final_amount, payment_method, requestId)`.

أي فشل في أي خطوة يُرجِع كل شيء: لا تغيير حالة، لا ضمان، لا صف دفتر.

### دورة حياة الطلب — القيم الأربع الفعلية للحالة
قيم `maintenance_requests.status` الأربع هي **بالضبط** ما يسمح به قيد `CHECK` في المخطط (لم تُضَف ولم تُحذَف أي قيمة):

| القيمة في قاعدة البيانات | النص المعروض | `BadgeVariant` | من ينقل الطلب إليها ومتى |
|---|---|---|---|
| `in_progress` | قيد التصليح | `warning` | **تلقائياً عند الاستلام** (`createRequest` تكتبها صراحةً، وهي أيضاً `DEFAULT` المخطط). وتلقائياً كذلك من `addOperation` إذا كان الطلب `repaired` أو `failed` — أي عملية جديدة تعني أن الشغل استُؤنف. |
| `repaired` | جاهز للتسليم | `success` | **يدوياً فقط** عبر `maintenance:updateStatus`. لا شيء ينقل الطلب إليها تلقائياً — إضافة عملية لا تعني أن الجهاز جهز، الموظف وحده يقرر ذلك. |
| `failed` | تعذّر التصليح | `danger` | **يدوياً فقط** عبر `maintenance:updateStatus`. لها أثر حقيقي: الطلب `failed` معفي من فحص الحد الأدنى عند التسليم. |
| `delivered` | مُسلَّم | `neutral` | **حصرياً** عبر `maintenance:markDelivered`. `updateStatus` ترفض هذه القيمة صراحةً برسالة `التسليم بيتم من زر "تم التسليم" مش من تغيير الحالة`، حتى لا يوجد مسار ثانٍ يقفل الطلب دون كتابة صف الدفتر. حالة نهائية: بعدها تُرفض العمليات الجديدة وتغيير الحالة والتسليم مرة ثانية. |

**الانتقال إلى `repaired` و`failed` يدوي بالكامل، وله زر مخصص في الواجهة.** `MaintenanceRequestDetailsModal` يعرض كتلة `تغيير الحالة` مستقلة تماماً عن زر "إضافة عملية" وزر "تم التسليم"، فيها زر لكل قيمة في `MANUAL_STATUS_OPTIONS` (`in_progress`, `repaired`, `failed` — `delivered` مستثناة عمداً). زر الحالة الحالية معطَّل ومميَّز بصرياً، والكتلة كلها تختفي بعد التسليم. هذا محقَّق بالاختبار الفعلي على الواجهة، لا بالباك اند وحده.

### Design decisions (read before changing anything here)

| القرار | السبب |
|---|---|
| **`recordTransaction` بدل `INSERT` مباشر** | قيد إلزامي بلا استثناء — الشرح الكامل تحت الجدول. |
| **صف الدفتر عند التسليم فقط** | الاستلام حركة عهدة لا حركة نقد، والتصليح لم يُقبض بعد. `createRequest` و`addOperation` لا يذكران `transactions` في سطر واحد من كودهما. |
| **لم تُضَف حالة `'received'` منفصلة** | المخطط يعرّف أربع قيم بقيد `CHECK`، وإضافة قيمة خامسة في SQLite تتطلب إعادة بناء الجدول بالكامل (إنشاء → نسخ → حذف → إعادة تسمية) — أثقل وأخطر من أن يُنفَّذ لأجل تسمية. البديل المطبَّق: لحظة الاستلام مسجَّلة في `received_at`، والطلب يبدأ `in_progress`، والحالة الرابعة المعروضة هي `failed` وهي حالة حقيقية مفيدة كانت موجودة أصلاً. **قرار واعٍ لا سهو** — إذا أراد الفريق الفصل لاحقاً فالتكلفة معروفة وموثّقة. |
| **`price_type` يحكم التسعير و`min_price` هو الحد الصارم** | يعملان معاً: `price_type` يحدد من أي عمود سعر في `items` تُشتق تكلفة قطع الغيار (تماماً كما تشتق المبيعات `unit_price`)، وهذه التكاليف تبني المبلغ المقترح عند التسليم؛ و`min_price` هو الأرضية التي يرفض الباك اند النزول تحتها. فـ `PriceType` هنا ليس مفتاح جملة/مفرد للفاتورة كما في المبيعات، بل مُدخَل تسعير لقطع الغيار — **نفس النوع، دور مختلف، وهذا مقصود**. |
| **استثناء `failed` من الحد الأدنى** | الجهاز يعود للزبون بلا تصليح، فلا معنى لإلزامه بحد أدنى اتُّفق عليه مقابل تصليح لم يحدث. تسليم بصفر مسموح في هذه الحالة وحدها. |
| **تكلفة قطعة الغيار تُشتق في السيرفر** | نفس قاعدة `unit_price` في المبيعات — لا تُصدَّق قيمة قادمة من الواجهة. الواجهة تعرض القيمة المشتقّة وتسمح بتعديلها يدوياً، لكن ترك الحقل فارغاً يعني "احسبها أنت" ولا يعني صفراً. |
| **يجوز تكرار نفس الصنف على أكثر من عملية** | بعكس منع التكرار في `invoice_items` — المنع هناك سببه مطابقة المرتجعات بـ `item_id`، ولا مرتجعات في الصيانة. |
| **حساب `end_date` مشترك بالـ main process، مكرَّر مع src فقط** | `computeWarrantyEndDate` بـ `electron/main/utils/warranty.ts` (نُقلت من هون بعد ما صار مسار المبيعات محتاجها كمان، بدل تكرارها مرتين جوّا electron) بنفس منطق `src/utils/warranty.ts` حرفياً (`setMonth`/`setFullYear` لا ضرب بعدد أيام تقريبي). التكرار المتبقي مع `src` مقصود لنفس سبب تكرار الأنواع: `src` و`electron` مشروعان منفصلان. **أي تعديل على منطق المدة يجب أن يقع بالمكانين (هون وبـ src).** |
| **لم يُلمَس `helpers.ts`** | القاعدة تقول: أي قيد `UNIQUE` جديد يُضاف لخريطة الرسائل العربية. وحدة الصيانة **لم تُضِف أي قيد `UNIQUE`** — لا رقم طلب متسلسل (بعكس `invoices.invoice_number`)، والأعمدة الثلاثة المضافة بلا تفرّد. فلا يوجد ما يُسجَّل، وعدم التعديل هنا التزام بالقاعدة لا تجاهل لها. |
| **`created_by` يُملأ من `AuthUser.id`** | نفس آلية `invoices.created_by` بالضبط: `CreateMaintenanceRequestData.created_by?: number` بينبعث من `useAuth()` بـ `NewMaintenanceRequest.tsx` وينكتب بالـ `INSERT` بدل الثابت `NULL`. |
| **لا حساب مجاميع نقدية إطلاقاً** | المبالغ المعروضة لكل طلب على حدة؛ أي رقم يومي أو دوري هو شغل وحدة الجرد اليومي من `transactions`. |

**تفصيل قرار `recordTransaction`:** `ipcMain.handle` callback لا يمكن استدعاؤه من وحدة أخرى في الـ main process، ولو أمكن لكان سيُنفَّذ ويُثبَّت (commit) في معاملة منفصلة عن معاملة التسليم. استدعاء الدالة المصدَّرة مباشرة يجعل صف الدفتر يقع **داخل نفس `db.transaction(...)`** مع تحديث الطلب وإدراج الضمان، فيصير الثلاثة ذرّة واحدة: إما تنجح كلها أو لا يبقى أثر لأي منها. ولو كتبت كل وحدة `INSERT` خاصاً بها لصار لجدول الدفتر أكثر من نقطة كتابة، وأول اختلاف بينها (عمود جديد، تقريب مختلف، شرط منسي) يعني انفصالاً صامتاً عن الجرد اليومي. نفس السبب حرفياً الذي جعل المبيعات تستدعيها.

### Warranty — كلا المسارين منجَزان ومستقلان (اكتمل مسار المبيعات 2026-07-28)
هذه الوحدة كانت **أول من يكتب ويعرض ضماناً فعلياً** في المشروع: `src/utils/warranty.ts` و`Warranty` في `src/types/shared.ts` كانا جاهزين منذ يوم المبيعات لكن بلا مستهلك، لحد ما بنت الصيانة مسارها. مسار المبيعات صار منجَزاً هو كمان لاحقاً (انظر قسم "Warranty" بآخر Sales Module) — **بنفس القواعد بالضبط**، لكن **بدون** أي كود مشترك بين المسارين غير `computeWarrantyEndDate` (نُقلت لملف `electron/main/utils/warranty.ts` المشترك بالـ main process فقط، لتفادي تكرارها هناك — التحقق وبقية المنطق لسا مكرَّرين عمداً بكل وحدة لحالها).

**الفصل بين المسارين — اقرأ هذا قبل أي دمج مستقبلي:**

| | ضمان الصيانة (منجَز) | ضمان المبيعات (منجَز) |
|---|---|---|
| عمود الربط | `warranties.maintenance_request_id` | `warranties.invoice_item_id` |
| `source_type` | `'maintenance'` | `'sale'` |
| وحدة الربط | الطلب ككل | بند فاتورة واحد |
| نقطة الإدخال | مودال "تم التسليم" (`DeliverRequestModal.tsx`) | سلة البيع، صندوق ضمان لكل سطر (`NewSale.tsx`) |
| العرض | `MaintenanceRequestDetailsModal.tsx` | `InvoiceDetailsModal.tsx` |
| `toWarranty` | `src/types/maintenance.ts` | `src/types/sales.ts` (نسخة مستقلة، ليست استيراداً) |
| الحالة | يعمل ويُعرض | يعمل ويُعرض |

المساران **لا يتقاطعان في أي عمود ولا في أي دالة**، رغم أن الاثنين صارا منجَزين. كل وحدة عندها نسخة مستقلة من `WarrantyRecord` و`toWarranty` (بـ `src/types/maintenance.ts` و`src/types/sales.ts` على التوالي) ومن التحقق من مدخلات الضمان (بـ `markDelivered` وبـ `createInvoice`) — عن قصد، حتى تضل وحدة المبيعات ما بتستورد من وحدة الصيانة ولا العكس. الجدول مشترك، لكن `source_type` وعمود الربط يفصلان الصفوف فصلاً تاماً — ولهذا استعلام `getRequestDetails` يقيّد بـ `source_type='maintenance' AND maintenance_request_id = ?` معاً وليس بأحدهما، ونفس الشيء بالضبط لاستعلام `getInvoiceLines` مع `source_type='sale' AND invoice_item_id = ii.id`.

**دمج المسارين ليس مطلوباً ولم يُطلب.** إذا قرر الفريق لاحقاً توحيد عرض الضمانات في شاشة واحدة، فالمكان الطبيعي هو دالة قراءة مشتركة تُميّز بـ `source_type`، لا تغيير في أي من المسارين.

نقطتا الإدخال المطلوبتان لإنجاز ضمان المبيعات موثّقتان في جدول **"Warranty — deliberately not implemented (TODO)"** في نهاية قسم Sales Module. وحدة الصيانة أثبتت أن مسار الكتابة والعرض في جدول `warranties` سليم من طرف لطرف، لكنها **لم تنجز أي جزء من ذلك الـ TODO**.

### `src/pages/Maintenance/`
`Maintenance.tsx` هي مكوّن المسار `/maintenance`. تعرض غلافاً بتبويبين (`استلام جهاز` / `طلبات الصيانة`) بدل مسار ثانٍ، لأن الراوتر يعرّف مساراً واحداً للصيانة — نفس بنية `Sales.tsx` تماماً. تحتفظ بعدّاد `requestsReloadToken` يزيد بعد كل استلام ناجح، **وتبدّل التبويب تلقائياً إلى قائمة الطلبات** بعد الاستلام حتى يرى الموظف الطلب الذي أنشأه للتو. التبويب الافتراضي عند فتح الشاشة هو قائمة الطلبات (وليس الاستلام)، لأن متابعة الأجهزة الموجودة أكثر تكراراً من استلام جهاز جديد.

- `src/pages/Maintenance/status.ts`
  - خرائط العرض الخاصة بالوحدة في ملف واحد، لأن القائمة والتفاصيل ومودال التسليم تعرض نفس القيم: `STATUS_LABEL`, `STATUS_VARIANT` (تحويل حالة الصيانة إلى `BadgeVariant`), `STATUS_OPTIONS` (جاهزة لـ `StatusFilterSelect`), `MANUAL_STATUS_OPTIONS`, `PRICE_TYPE_LABEL`, `PAYMENT_METHOD_LABEL`, `WARRANTY_UNIT_LABEL`.
  - `MANUAL_STATUS_OPTIONS` تستثني `'delivered'` عمداً — التسليم له مساره الخاص لأنه يلمس المبلغ والدفع وسجل `transactions`.
  - `Badge` نفسه يبقى عاماً بلا أي معرفة بحالات الصيانة، تماماً كما ينص قسم Shared Components.

- `src/pages/Maintenance/components/NewMaintenanceRequest.tsx` / `.css`
  - نموذج استلام الجهاز: اسم الزبون، الهاتف، الجهاز (إلزامي، `autoFocus`)، الحد الأدنى للسعر، مبدّل نوع السعر (جملة/مفرد بنفس شكل مبدّل `NewSale`)، ووصف العطل في `textarea` بعرض كامل.
  - تحت كل من الحد الأدنى ونوع السعر سطر تلميح يشرح أثره الفعلي (المبلغ لا ينزل تحته / منه تُحسب تكلفة قطع الغيار) — لأن أثر الحقلين يظهر لاحقاً في شاشة أخرى.
  - **Validation** (client-side, `noValidate` فلا تظهر فقاعات المتصفح الإنجليزية): اسم الجهاز مطلوب؛ الحد الأدنى إن كُتب فرقم `>= 0`. الأخطاء تظهر أسفل حقولها بالعربي.
  - عند النجاح: توست باسم الجهاز، تفريغ الحقول، ثم `onRequestCreated()`. عند الفشل: رسالة الباك اند العربية في شريط `submitError` والحقول تبقى كما هي.

- `src/pages/Maintenance/components/MaintenanceRequests.tsx` / `.css`
  - تبويب الطلبات: `SearchInput` (مؤجَّل، يبحث في اسم الزبون أو رقمه أو الجهاز) + `StatusFilterSelect` (بـ `allLabel="كل الحالات"`). كل تغيير فلتر يعيد استدعاء `maintenance:getRequests` — **الفلترة كلها في السيرفر**، لا شيء يُفلتر في المكوّن.
  - أعمدة الجدول: الجهاز، الزبون (`'غير معروف'` عند الفراغ)، الهاتف، تاريخ الاستلام (`formatDateTime`)، الحالة كـ `Badge`، المبلغ، طريقة الدفع، وزر "تفاصيل".
  - المبلغ وطريقة الدفع يظهران `—` قبل التسليم — لأنهما فعلاً غير موجودين في قاعدة البيانات قبلها، لا لأنهما مخفيان.
  - يحتفظ بـ `localReloadToken` (يزيد بعد أي تعديل من مودال التفاصيل) إضافة إلى `reloadToken` القادم من `Maintenance.tsx` (بعد الاستلام)، فالحدثان يحدّثان القائمة — نفس نمط `InvoicesTable` (سابقاً `InvoicesList` قبل نقلها لشاشة الفواتير الموحّدة).

- `src/pages/Maintenance/components/MaintenanceRequestDetailsModal.tsx` / `.css`
  - مبني على `Modal` المشترك، مقاد بـ `requestId: number | null` (`null` = مغلق) ويجلب `maintenance:getRequestById` عند تغيّره.
  - كتلة معلومات: الزبون، الهاتف، تاريخ الاستلام، الحالة (Badge)، نوع السعر، الحد الأدنى — وعند التسليم تُضاف تاريخ التسليم وطريقة الدفع والمبلغ المدفوع.
  - وصف العطل في كتلة منفصلة إذا كان مسجَّلاً.
  - **تغيير الحالة**: أزرار `MANUAL_STATUS_OPTIONS` (الحالة الحالية معطّلة ومميّزة)، تختفي كلها بعد التسليم.
  - **سجل العمليات**: بطاقة لكل عملية بالوصف والتكلفة و`formatDateTime(created_at)` واسم قطعة الغيار وكميتها إن وُجدت والملاحظات، يتبعها صف "مجموع العمليات". بطاقات لا جدول، لنفس سبب `InvoiceDetailsModal`: عرض `Modal` المشترك `min(480px, 90vw)`.
  - **الضمان**: يُعرض عبر `getWarrantyStatus` (Badge ساري/منتهي) و`getWarrantyRemaining` (النص العربي الجاهز) و`formatDate` للتاريخين — بلا أي حساب تواريخ محلي. التحويل من صف قاعدة البيانات إلى شكل `Warranty` المشترك يمر عبر `toWarranty()` من `src/types/maintenance.ts`.
  - كل عملية ناجحة تستبدل حالة المودال بالـ `MaintenanceRequestDetails` العائدة من الباك اند وتستدعي `onChanged()` لتحديث القائمة خلفه.

- `src/pages/Maintenance/components/AddOperationModal.tsx` / `.css`
  - مودال صغير فوق مودال التفاصيل (التداخل يعمل لأن `Modal` يرسم عبر portal، تماماً كما يُستخدم `ConfirmDialog` داخل `InvoiceDetailsModal`).
  - الحقول: وصف العملية، `ItemPicker` اختياري لقطعة غيار، التكلفة، وملاحظات.
  - عند اختيار قطعة تظهر بطاقتها: `Badge` حالة المخزون (`getItemStatus` + نفس خرائط `STATUS_LABEL`/`STATUS_VARIANT` المستخدمة في `Inventory.tsx` و`NewSale.tsx`)، الكمية المتوفرة، السعر حسب نوع سعر الطلب، وحقل الكمية المستخدمة.
  - **التكلفة تُعبَّأ تلقائياً** من سعر القطعة × الكمية وتُحدَّث مع تغيّر الكمية، إلا إذا عدّلها المستخدم يدوياً (`costEdited`) فلا يُدهس ما كتبه. ترك الحقل فارغاً مع وجود قطعة يعني أن الباك اند هو من يشتق السعر.
  - **Validation**: الوصف مطلوب؛ مع قطعة → كمية صحيحة موجبة ضمن المتوفر؛ بلا قطعة → التكلفة مطلوبة؛ والتكلفة إن كُتبت فرقم `>= 0`. نفس قواعد الباك اند تماماً.

- `src/pages/Maintenance/components/DeliverRequestModal.tsx` / `.css`
  - **المكان الوحيد في كل الواجهة الذي يؤدي إلى كتابة صف في `transactions` من جهة الصيانة.**
  - يعرض ملخصاً (الجهاز، مجموع العمليات، الحد الأدنى)، ثم المبلغ النهائي **مُعبَّأً مسبقاً** بـ `max(مجموع العمليات, min_price)`، ومبدّل طريقة الدفع (كاش/فيزا)، وحقول ضمان اختيارية (صندوق تفعيل + المدة + الوحدة) مع تلميح "يبدأ من تاريخ التسليم".
  - القيمة المقترحة تُقرأ **مرة واحدة عند الفتح فقط** (`isOpen` وحدها في اعتماديات التأثير) حتى لا تدهس مبلغاً كتبه المستخدم.
  - **Validation** تعكس الباك اند حرفياً، بما فيها إعفاء الطلب `failed` من فحص الحد الأدنى.
  - بعد اجتياز الفحص يفتح `ConfirmDialog` المشترك برسالة تذكر المبلغ وطريقة الدفع وتنبّه أن الطلب يُقفل نهائياً — **ولا يُستدعى `maintenance:markDelivered` إلا بعد التأكيد**، لأن العملية لا رجعة فيها.

### Test coverage
**`e2e-temp.cjs` (جذر المشروع) — اختبار E2E على التطبيق الحقيقي.** يشغّل نافذة Electron فعلية بنفس `out/preload/index.js` و`out/renderer/index.html` المبنيين، وبنفس `runMigrations`/`registerIpcHandlers` من الكود المصدري، على قاعدة بيانات ملف مؤقتة جديدة (لا يلمس `shop.db`). يقود الواجهة بالضغط على الأزرار والكتابة في الحقول عبر `executeJavaScript`، فيغطي السلسلة كاملة: DOM → React → `window.api` → preload → `ipcMain` → SQLite.

التشغيل (بعد `npm run build`): `./node_modules/.bin/electron ./e2e-temp.cjs` — النتيجة الحالية **91/91 ناجح** (كانت 41/41 لما كانت التغطية تقتصر على الصيانة وحدها، قبل ما تُضاف مراحل ضمان المبيعات والمخزون وتدفق المبيعات الكامل).

الملف مقسوم لخمس مراحل بجلسة نافذة واحدة (الدخول بالمرحلة 1 يبقى ساري لباقي المراحل، وكل مرحلة لاحقة بس بتنقّل بـ `location.hash` بدل ما تعيد تسجيل الدخول): **1) المصادقة** (regression test لثغرة تجاوز المصادقة — انظر Security incident في Important Notes — بما فيها القفل المؤقت بعد محاولات فاشلة متتالية)، **2) موديول الصيانة**، **3) ضمان المبيعات**، **4) المخزون**، **5) تدفق المبيعات الكامل**.

المسار المغطّى في مرحلة الصيانة: تسجيل دخول → استلام جهاز → فتح التفاصيل → إضافة عملية بقطعة غيار عبر `ItemPicker` → نقل يدوي إلى `repaired` → محاولة تسليم مرفوضة تحت الحد الأدنى → تسليم بـ 450 فيزا مع ضمان 3 شهور بعد `ConfirmDialog`.

أهم ما أثبته على الواجهة نفسها لا على الباك اند وحده: **خصم كمية قطعة الغيار فعلياً من `items` (5 → 3)**؛ اشتقاق التكلفة من `price_type` وتحديثها مع الكمية (200 → 400)؛ **عدم كتابة أي صف `transactions` عند الاستلام ولا عند إضافة العملية ولا بعد الرفض ولا قبل تأكيد `ConfirmDialog`**، ثم صف واحد بالضبط بعد التأكيد بالنوع والمبلغ وطريقة الدفع والمرجع الصحيحة؛ ظهور نص الضمان المولَّد من `getWarrantyStatus`/`getWarrantyRemaining` في DOM فعلياً (`ضمان ساري` و`باقي 3 أشهر`)؛ ووجود زر `جاهز للتسليم` كعنصر مستقل، واختفاء أزرار التعديل كلها بعد التسليم.

**مرحلة ضمان المبيعات**: بيع صنف بضمان 6 أشهر عبر الواجهة الفعلية (`NewSale.tsx`، صندوق ضمان لكل سطر بالسلة)، ثم تحقق من صف `warranties` (`source_type='sale'`, `invoice_item_id` مطابق لسطر الفاتورة المُدرَج، `maintenance_request_id` فاضي) ومن نص `getWarrantyRemaining`/`getWarrantyStatus` المعروض فعليًا بـ `InvoiceDetailsModal.tsx` (`ضمان ساري`، `باقي 6 أشهر`) — تفصيل المسار كامل بقسم "Warranty" آخر Sales Module.

**مرحلة المخزون (2026-07-28)** — أول وحدة انبنت بالمشروع، ما كان إلها تغطية E2E موثّقة قبل هيك؛ 20 فحصًا. المسار المغطّى: فتح شاشة المخزون → التحقق من الفئات الأربعة الافتراضية بفلتر الفئة → إضافة صنف جديد (باركود/اسم/فئة/الأسعار الثلاثة/كمية/حد أدنى) → إضافة فئة جديدة inline من جوا فورم الإضافة → محاولة إضافة صنف بباركود مكرر (مرتين: التحذير الفوري بعد Enter، ثم الرفض الفعلي عند الحفظ) → استلام بضاعة لنفس الصنف عبر `ItemPicker` → تعديل الحد الأدنى ليصير مساوٍ للكمية → محاكاة الضغط المطوّل على خانة سعر مخفية.

أهم ما أثبتته على الواجهة والقاعدة معًا لا بافتراضات: **الفئات الأربعة المزروعة بـ `migrate.ts` (`seedDefaultCategories`) تظهر بالضبط بفلتر الفئة** — مقارنة مباشرة مع صفوف `categories` بالقاعدة، لا بأسماء مكتوبة يدويًا بالاختبار؛ الصنف الجديد يُكتب بكل حقوله بقاعدة البيانات ويظهر بحالة "متوفر" بالجدول فورًا؛ فئة مُضافة inline (`+ إضافة تصنيف جديد`) تنكتب فعليًا بقاعدة البيانات وتُختار تلقائيًا كفئة الصنف الحالي بالفورم **وتظهر فورًا بفلتر الفئة بالصفحة الأم كمان** (`onCategoryCreated`) بدون أي إعادة تحميل؛ باركود مكرر يُرفض على مرحلتين منفصلتين — تحذير فوري بعد Enter يذكر اسم الصنف الأصلي (`getItemByBarcode`)، ثم رسالة `"الباركود مستخدم مسبقًا"` الفعلية عند الحفظ من قيد `UNIQUE` عبر `helpers.ts` — **والفورم يبقى مفتوحًا ولا صف تاني ينكتب**؛ استلام بضاعة يجمع الكمية المضافة على الموجودة فعليًا (10 → 15) ويحدّث `last_received_at` لتاريخ اليوم بالقاعدة؛ الـ Badge يتحوّل تلقائيًا لـ"قارب على الانتهاء" بمجرد ما `min_quantity` يوصل للكمية — **بدون أي عمود حالة مخزَّن**، `getItemStatus` بس محسوبة ديناميكيًا؛ وخانة السعر المخفي (`useHoldToReveal`) أثبتت الحالات الأربع بالـ DOM فعليًا: نقاط افتراضيًا، لسا نقاط قبل انتهاء الـ 500ms، الرقم الفعلي (`formatCurrency`) بعد تجاوزها، ونقاط فورًا عند إفلات الماوس.

**مرحلة تدفق المبيعات الكامل (2026-07-28)** — 16 فحصًا، تكمّل مرحلة ضمان المبيعات بتغطية بقية `sales.ipc.ts`/`NewSale.tsx`/`InvoiceDetailsModal.tsx` اللي ما لمستها تلك المرحلة. المسار المغطّى: إضافة صنف عبر `ItemPicker` + صنف ثانٍ عبر باركود مباشر (Enter) مع إعادة مسح نفس الباركود للتأكد من الدمج بسطر واحد بدل سطر جديد → تبديل نوع السعر (جملة/مفرد) على مستوى الفاتورة كاملة ثم استثناء سطر واحد يدويًا → خصم مبلغ ثابت → إتمام البيع بفيزا → محاولة تجاوز بيع (oversell) → إرجاع جزئي محسوب بالتناسب مع الخصم → محاولة إرجاع أكبر من المتبقي.

أهم ما أثبته: مسح نفس الباركود مرتين زاد كمية نفس السطر (1 → 2) بدل ما يفتح سطر ثانٍ؛ تبديل نوع السعر على مستوى الفاتورة حدّث كل الأسطر فعليًا (Badge نشِط + سعر الوحدة معروض)، والاستثناء اليدوي لسطر واحد بعدها بقي مستقلاً تمامًا عن باقي الفاتورة؛ الإجمالي المعروض بالواجهة يعكس الخصم فعليًا (`44 − 10 = 34`)؛ رقم الفاتورة انكتب بصيغة `INV-YYYYMMDD-NNNN`، والكمية انخصمت من `items` **لكل صنف على حدة**، وانكتب صف `transactions` واحد بالضبط بنوع `sale` وبنفس المبلغ الصافي وطريقة الدفع؛ **رفض تجاوز البيع اختُبر عند `adjustItemQuantity` مباشرة عبر `window.api.sales.createInvoice` (لا عبر الفورم)** لأن فورم الواجهة يرفض محليًا قبل ما يوصل الطلب أصلاً فما بيوصل لحارس الباك اند الحقيقي بالتفاعل العادي — الرسالة تذكر الاسم والمتوفر الفعلي بالضبط، وما انكتب أي صف فاتورة أو دفتر ولا تغيّرت الكمية؛ الإرجاع الجزئي رجّع الكمية لـ`items`، وكتب صف `transactions` من نوع `return` بنفس طريقة الدفع الأصلية، وحسب المبلغ **بنفس صيغة التناسب مع الخصم** الموثّقة بقسم Design decisions (`(line_total/quantity) × returned_quantity × (invoice.total/Σ line_total)` — محسوبة بالاختبار من القيم الفعلية بالقاعدة لا بأرقام جاهزة)، وظهر بالواجهة فورًا بدون إعادة تحميل؛ ومحاولة إرجاع أكبر من المتبقي رُفضت محليًا برسالة تذكر الرقم الصحيح المتبقي (`1`) دون أي كتابة إضافية.

**اختبارات إضافية على مستوى الوحدة** (بتشغيل الـ handlers الفعلية مُجمَّعة مع `ipcMain` وهمي، لا بإعادة كتابة منطقها) غطّت ما يصعب الوصول إليه من الواجهة: تراجع كامل (rollback) عند فشل خصم قطعة غير متوفرة — لا صف عملية ولا حركة مخزون؛ رفض التسليم مرتين؛ رفض إضافة عملية بعد التسليم؛ رفض `updateStatus` لقيمة `delivered`؛ إعفاء الطلب `failed` من الحد الأدنى؛ وصحة حساب تاريخ انتهاء الضمان. كما جرى التحقق من أن مايغريشن الأعمدة يعمل على قاعدة بيانات قديمة، وأنه قابل لإعادة التشغيل بأمان، وأن الصفوف الموجودة تنجو بقيم `DEFAULT`.

## Invoices Module
A renderer-only screen — **there is no `invoices.ipc.ts`**, it composes the existing `sales:*` and `maintenance:*` channels instead of adding a new IPC module. Route `/invoices`, nav item "الفواتير" added to `MainLayout`'s `NAV_ITEMS` right after "الصيانة".

الدافع: قبل هيك كان تصفّح فواتير البيع تبويباً داخل `Sales.tsx` ("الفواتير")، وطلبات الصيانة المُسلَّمة ما كان إلها أي عرض موحّد بشكل "فاتورة" مطلقاً (بس تبويب "طلبات الصيانة" العام بكل الحالات). هاي الشاشة توحّد الاثنين: **كل فاتورة بيع + كل طلب صيانة مُسلَّم** بجدول واحد، لأنهما الاثنين الوحيدان اللي عندهما مبلغ نهائي فعلي وطريقة دفع حقيقية.

- `src/pages/Invoices/Invoices.tsx`
  - Three internal views (`list` / `new-sale` / `new-maintenance`) switched by local state — same one-route-many-views pattern as `Sales.tsx`/`Maintenance.tsx`/`Reports.tsx`, since the router only exposes one `/invoices` path.
  - **List view**: title + a "+ إضافة فاتورة" button that opens a small dropdown menu (closed by an outside-click listener on a `ref`, same pattern as any dropdown in the app) with two options — "فاتورة بيع" switches to `new-sale` and renders the existing `NewSale` component (with an `onInvoiceCreated` callback, using the prop it just gained — see "Sales Module" above), "فاتورة صيانة" switches to `new-maintenance` and renders the existing `NewMaintenanceRequest` component (with `onRequestCreated`). **No new form was built** — both "create" flows reuse the exact components Sales and Maintenance already have.
  - Either sub-form succeeding calls `handleCreated`, which bumps a `reloadToken` and switches back to `list` — so the just-created invoice/request appears immediately at the top of the table.
  - Each "new" view also shows a "← رجوع للفواتير" back button to cancel without creating anything.

- `src/pages/Invoices/components/InvoicesTable.tsx` / `.css`
  - Fetches `window.api.sales.getInvoices(saleFilters)` and `window.api.maintenance.getRequests({ ...maintenanceFilters, status: 'delivered' })` **in parallel** (`Promise.all`), then merges both arrays into one `InvoiceRow` discriminated union (`{ type: 'sale'; date; data: Invoice } | { type: 'maintenance'; date; data: MaintenanceRequest }`) sorted by date descending — `invoice.created_at` for a sale row, `request.delivered_at ?? request.received_at` for a maintenance row (always defined in practice since the query already filters `status: 'delivered'`).
  - **Why `status: 'delivered'` only**: a request still `in_progress`/`repaired`/`failed` has no final `total_amount` and no real `payment_method` yet — it isn't an invoice until it's delivered. This is exactly why `maintenance.ipc.ts`'s `MaintenanceFilters` gained `from`/`to` (filtered on `delivered_at`, not `received_at`) — see "Maintenance Module" above — so this table's date filter lines up with the moment the maintenance side actually became a paid invoice.
  - Toolbar: shared `SearchInput` (one search box, its value is passed to **both** `saleFilters.search` — matched against `invoice_number` — **and** `maintenanceFilters.search` — matched against customer name/phone/device name — simultaneously) + `from`/`to` date inputs + a "مسح التاريخ" reset button, same shape as the old `InvoicesList.tsx` toolbar it replaced.
  - Table columns: النوع (`Badge`, "بيع" success / "صيانة" warning), المرجع (`invoice_number` for a sale row, `device_name` for a maintenance row), التاريخ (`formatDateTime`), طريقة الدفع (`Badge`, or `—` — never null in practice since a delivered request always has one), الإجمالي (`formatCurrency(total_amount)` — same column name on both `Invoice` and `MaintenanceRequest`), and a "تفاصيل" button.
  - **"تفاصيل" reuses the existing detail modals rather than building a third one**: a sale row opens `InvoiceDetailsModal` (from `src/pages/Sales/components/`, see "Sales Module" above), a maintenance row opens `MaintenanceRequestDetailsModal` (from `src/pages/Maintenance/components/`, see "Maintenance Module" above) — both driven by a selected id, exactly like their original consumer pages did.
  - A return on a sale row or any change on a maintenance request (via those same modals) bumps a local `reloadToken` so the table refreshes without a full page reload.
  - **This does not replace the Maintenance module's own "طلبات الصيانة" tab** — that tab still shows requests in every status for managing the repair workflow; this table only ever shows the delivered subset, framed as invoices.

## Reports Module — Shared Foundation
البنية المشتركة لخمس شاشات التقارير (المبيعات، الأرباح، أفضل/أسوأ المنتجات، حالة المخزون، الصيانة)، بُنيت قبل أي منطق تقرير فعلي عمداً حتى تلتزم البرومبتات الخمسة اللاحقة (كل تقرير ببرومبت منفصل) بنفس القواعد بدل ما كل واحد يعيد اختراعها. **التقارير الخمسة كلها مبنية فعليًا الآن: "حالة المخزون"، "الأرباح"، "المبيعات"، "الصيانة"، و"أفضل/أسوأ المنتجات"** (انظر الأقسام الفرعية بالأسفل) — ما ضل ولا placeholder بموديول التقارير. **تقرير الصيانة منفصل تمامًا عن دخل تقرير المبيعات رغم أن الاثنين يكتبان بنفس آلية `transactions`** — لا تُخلط أرقامهما، انظر القسم الفرعي "Maintenance Report".

### `src/components/shared/DateRangeFilter.tsx` / `.css`
فلتر الفترة الموحّد الإلزامي لكل شاشات التقارير — **لا يجوز لأي تقرير يبني منطق فترة خاص فيه**.

- أربعة أوضاع قابلة للتبديل عبر أزرار تبويب صغيرة (نفس نمط `.new-sale__toggle` بـ `NewSale.tsx`)، بتسميات مختصرة **يوم / شهر / سنة / مخصص** (كانت "يوم محدد"/"شهر محدد"/"سنة محددة"/"فترة مخصصة" — قُصِّرت لاحقاً لتوفير المساحة بجانب أزرار التصدير): يوم (`<input type="date">`)، شهر (`<input type="month">`)، سنة (`<select>` من السنة الحالية وعشر سنوات ماضية — **كان `<input type="number">` حراً، صار قائمة اختيار** حتى لا يكتب المستخدم سنة خارج نطاق البيانات الفعلية)، مخصص (حقلي "من تاريخ"/"إلى تاريخ" بنفس نمط `InvoicesTable.tsx` — سابقاً `InvoicesList.tsx`).
- **الخرج موحّد دائماً بغض النظر عن الوضع**: `{ from: string; to: string }` بصيغة `YYYY-MM-DD` — يوم محدد يعطي `from === to`؛ شهر محدد يحسب أول وآخر يوم بالشهر؛ سنة محددة تعطي `01-01` إلى `12-31`؛ فترة مخصصة تمرر القيمتين كما هما.
- Props: `value: { from; to } | null` و`onChange(range)`. الوضع المختار وقيم كل بيكر (اليوم/الشهر والسنة/السنة/الفترة المخصصة) حالة داخلية بالمكوّن نفسه — الغرض من `value` هو معرفة إن كان الأب لسا ما استلم قيمة أولى (يساوي `null`)، فبهاد الحالة بس يُنادى `onChange` تلقائياً عند التركيب بحدود الشهر الحالي (الافتراضي المطلوب عند أول ظهور). التبديل بين الأوضاع بعدها بيحتفظ بآخر قيمة اختارها المستخدم بكل وضع.
- كل تقرير يملك نسخته المستقلة من حالة الفترة (`useState<DateRange | null>(null)` + مكوّن `DateRangeFilter` خاص فيه) — **لا فترة مشتركة بين التبويبات**، حتى يقدر المستخدم يشوف مبيعات هالشهر وأرباح السنة كلها بنفس الجلسة بدون ما يتقاطعوا.
- تأكَّد فعليًا عبر تشغيل التطبيق الحقيقي (لا بافتراض): الافتراضي عند فتح أي تبويب هو وضع "شهر محدد" بقيمة الشهر الحالي، وكل تبويب يحافظ على حالته الخاصة عند التنقل بين التبويبات.

### `src/utils/export.ts`
المرجع الموحّد الإلزامي لتصدير أي تقرير — **لا يجوز لأي تقرير يفتح حوار حفظ أو يكتب ملف بنفسه**، الاثنان يمرّان من هون:

- `exportToExcel(filename, sheets: { name; headers: string[]; rows: (string|number)[][] }[]): Promise<void>` — يبني ملف `.xlsx` بورقة أو أكثر عبر مكتبة `exceljs` (تشتغل بالـ renderer عبر بناء `dist/exceljs.min.js` المتوفر بحقل `"browser"` بـ `package.json` تبعها — تأكّد فعليًا بالبناء إن Vite بيحزمها صح للـ renderer، لا Node)، ثم يرسل البايتات الجاهزة (`workbook.xlsx.writeBuffer()`) لقناة `reports:exportExcel`.
- `exportToPdf(filename, htmlContent: string): Promise<void>` — يستدعي قناة `reports:exportPdf` مباشرة بمحتوى HTML جاهز (كل تقرير مسؤول عن بناء الـ HTML الخاص فيه).
- كلا الدالتين تفكّان `IpcResult` عبر `unwrapOrThrow` متل بقية استدعاءات `window.api.*` بالمشروع.

### `electron/main/ipc/reports.ipc.ts`
قناتا تصدير مشتركتان، مسجَّلتان عبر `registerReportsIpc(db)` من `ipc/index.ts`. وقنوات قراءة بيانات التقارير الخمسة كلها بنفس الملف: `reports:getInventoryStatus`، `reports:getProfitReport`، `reports:getSalesReport`، `reports:getMaintenanceReport`، و`reports:getTopBottomProducts` (انظر الأقسام الفرعية بالأسفل). `resolveGranularity`/`bucketKeyOf` (منطق التجميع اليومي/الشهري المشترك) مُستخرجتان كدالتين مشتركتين يستخدمهما تقريرا الأرباح والمبيعات (تقريرا الصيانة وأفضل/أسوأ المنتجات لا يستخدمانهما - لا تجميع زمني فيهما، بس ملخص لفترة واحدة).

- **`reports:exportPdf(filename, htmlContent)`**: يفتح `dialog.showSaveDialog` بامتداد `.pdf` افتراضي بنفس `filename`؛ لو ألغى المستخدم يرجع بهدوء بدون خطأ؛ غير هيك ينشئ `BrowserWindow({ show: false })`، يحمّل `htmlContent` عبر `loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(...))`، يستدعي `webContents.printToPDF({})`، يكتب الناتج على المسار المختار، ويدمّر النافذة المخفية (بـ `finally` حتى لو فشل التصدير).
- **`reports:exportExcel(filename, buffer: ArrayBuffer)`**: نفس فكرة حوار الحفظ لكن بامتداد `.xlsx`، ثم يكتب البايتات القادمة من الـ renderer مباشرة (`fs.writeFileSync(filePath, Buffer.from(buffer))`) — الـ renderer هو من بنى الملف فعليًا عبر `exceljs`، هاي القناة بس نافذة الحفظ + الكتابة، لأن الـ renderer ما إله صلاحية كتابة ملفات مباشرة.
- **كلا القناتين ملفوفتان بـ `handleIpc`** رغم كونهما async — راجع الحمولة الزائدة (overload) الجديدة على `handleIpc` بقسم "IPC Response Convention" أعلاه، أُضيفت خصيصاً لهاد الاستخدام بدل ما تُكتب نسخة موازية من الدالة.

### `src/pages/Reports/Reports.tsx` والخمس مكوّنات الفرعية
غلاف خمس تبويبات فوق `src/pages/Reports/components/{SalesReport,ProfitReport,TopProductsReport,InventoryStatusReport,MaintenanceReport}.tsx` — نفس بنية `Sales.tsx`/`Maintenance.tsx` بالضبط (تبويبات بمسار `/reports` واحد، لأن الراوتر ما بيعرّف مسار لكل تقرير). **الخمسة كلها منجَزة الآن** (انظر الأقسام الفرعية بالأسفل): كل واحد فيه فترته الخاصة عبر `DateRangeFilter`، واستعلام IPC خاص فيه، وعرض بيانات، وتصدير Excel/PDF فعلي.

**شريط التبويبات صار يُبنى بـ `Reports.tsx` لكن يُرسَم داخل كل مكوّن تقرير**، لا فوق الخمسة مباشرة: `Reports.tsx` يبني عنصر `tabsBar` (نفس أزرار `role="tablist"` القديمة، بلا تغيير بصري) ويمرّره كـ `tabs: ReactNode` prop لأي مكوّن التقرير الظاهر حالياً. كل مكوّن يقرّر مكان `{tabs}` ضمن ترتيبه الداخلي الخاص — والترتيب المطلوب بكل الخمسة هو: توليبار الفلتر/التصدير الثابت أولاً، ثم `{tabs}`، ثم المحتوى. **السبب**: قبل هذا التغيير كانت التبويبات تُرسَم فوق توليبار كل تقرير دائماً؛ المطلوب صار العكس — عناصر التحكم الخاصة بالتقرير (الفترة، الفئة، التصدير) أول شي تحت العنوان، والتبويبات بعدها. **قاعدة لأي تقرير مستقبلي**: استقبل `tabs: ReactNode` كـ prop وارسمه بعد توليبارك الخاص، لا قبله.

**🔒 قاعدة إلزامية لكل برومبت تقرير لاحق**: أي تقرير من الخمسة (مبيعات/أرباح/أفضل-أسوأ منتجات/حالة مخزون/صيانة) لازم يستخدم `DateRangeFilter` المشترك لفلتر الفترة و`src/utils/export.ts` (`exportToExcel`/`exportToPdf`) للتصدير — **لا تنفيذ محلي مكرَّر لأي من الاثنين بأي تقرير**. نفس القاعدة العامة بالمشروع (`handleIpc`، `Modal`/`Badge`/`SearchInput`/`Toast`، `format.ts`) تنطبق هون بالضبط.

### Inventory Status Report
أول تقرير فعلي من الخمسة. "لقطة حالية" (snapshot) للمخزون — أصناف وكمياتها **الحالية الحقيقية**، وليس سجلاً تاريخياً؛ لا يوجد جدول يسجل الكمية يوم بيوم بهذا المشروع.

**⚠️ قرار تصميم واعٍ حول فلتر الفترة (مؤقت لسد فجوة، مش تأكيد نهائي من الزبون):** الملخص الشامل الأصلي ينص على أن كل التقارير بدون استثناء تستخدم `DateRangeFilter`، لكن ما في بيانات تاريخية فعلية لحالة المخزون تصلح لفلترتها بفترة. الحل المطبَّق: الفترة تُطبَّق على `items.last_received_at` فقط (أي **"الأصناف المستلمة بهالفترة"**)، بينما `quantity` المعروضة بالجدول والملخص تبقى دائماً القيمة الحقيقية الحالية بقاعدة البيانات — لا كمية وهمية محسوبة بأثر رجعي، لأنها غير موجودة أصلاً. الواجهة تنبّه لهذا صراحة بسطر تلميح تحت الفلتر ("الفلتر يعرض الأصناف المستلمة بهالفترة... الكمية المعروضة دايمًا الكمية الحالية الفعلية"). **إذا احتاج الفريق تأكيداً من الزبون على هذا التفسير لاحقاً، ارجعوا لهذا القرار.**

#### Backend
- **`reports:getInventoryStatus(filters?: { from?; to?; categoryId?; status? })`** بـ `electron/main/ipc/reports.ipc.ts` → `{ items: (Item & { category_name })[]; summary }`.
  - `items i JOIN categories c ON c.id = i.category_id` — `JOIN` عادي لا `LEFT JOIN` (نفس منطق `invoice_items JOIN items` بـ `sales.ipc.ts`)، لأن `items.category_id` عمود `NOT NULL`.
  - `from`/`to` معًا فقط (كما يُصدرهما `DateRangeFilter` دائمًا) → `i.last_received_at BETWEEN ? AND ?`. `categoryId` → `i.category_id = ?`. `status` → عبر `itemStatusCondition` (انظر تحت) بدل تكرار شرط SQL.
  - **`summary` مبني من نفس الصفوف المفلترة تمامًا** (بما فيها فلتر `status` نفسه لو مُرسَل) — `{ totalItems, availableCount, lowCount, outCount, totalValue }` حيث `totalValue = Σ quantity × purchase_price` مقرَّبة بـ `roundMoney` (مستوردة من `sales.ipc.ts` — انظر "Profit Report" بالأسفل لتفاصيل هذا الاستيراد). لو فُلترت الحالة لواحدة معيّنة، الملخص يعكس هذا الفلتر أيضاً (مش أرقاماً إجمالية مستقلة عنه) — قراءة حرفية لـ"كل الأصناف المفلترة".
- **`itemStatusCondition(status): string`** و**`itemStatusOf(item): ItemStatus`** — استُخرجتا الآن من `inventory.ipc.ts` (كانت `itemStatusCondition` منطقاً inline جوّا `inventory:getItems` فقط) وصارتا مُصدَّرتين، حتى يستوردهما `reports.ipc.ts` بدل ما يكرر ترجمة available/low/out. `inventory:getItems` نفسها عُدِّلت لتستدعي `itemStatusCondition` بدل الشرط المكرَّر — **لا تغيير بالسلوك**، فقط استخراج. `itemStatusOf` جديدة كليًا (تصنيف صف بدل شرط SQL)، تُستخدم لحساب توزيع الحالات بالملخص بعد الجلب بدل استعلام SQL إضافي لكل حالة.

#### Frontend — `src/pages/Reports/components/InventoryStatusReport.tsx` / `.css`
- التوليبار: `DateRangeFilter` (+ سطر تلميح `last_received_at` تحته) + `<select>` فئة (نفس نمط `Inventory.tsx`، خيار "كل الفئات" مضاف يدويًا) + `StatusFilterSelect` المشترك (`allLabel="كل الحالات"`) + زرّي "تصدير Excel"/"تصدير PDF".
- كتلة ملخص من خمس بطاقات صغيرة (عدد الأصناف، قيمة المخزون عبر `formatCurrency`، ثم توزيع الحالات الثلاث) — تُقرأ مباشرة من `summary` العائد من الباك اند، بدون إعادة حسابها بالواجهة.
- الجدول: نفس أعمدة `Inventory.tsx` بالضبط + عمود الفئة من `category_name` (بدون حاجة لخريطة `categoryNameById` محلية لأنها جاية جاهزة عبر الـ JOIN). `STATUS_LABEL`/`STATUS_VARIANT` و`PriceCell` (عبر `useHoldToReveal` المشترك) **نسخ محلية داخل هذا الملف** — لم تُستخرج من `Inventory.tsx` لأنها معرَّفة محلياً هناك أصلاً وليست مكوّنات مشتركة (نفس سبب تكرار `STATUS_LABEL`/`STATUS_VARIANT` بين `Inventory.tsx` و`NewSale.tsx`). حالة كل صف تُحسب بـ `getItemStatus` من `src/utils/inventory.ts` (المرجع الموحّد الإلزامي) لا بمنطق محلي.
- **التصدير**: `exportToExcel` بورقة واحدة بنفس أعمدة الجدول (الأسعار كأرقام خام لا نصوص منسَّقة، حتى تبقى صالحة للحساب داخل Excel)، و`exportToPdf` ببناء HTML محلي بسيط (RTL، عنوان + سطر الفترة + سطر الملخص + جدول) مع تهريب (`escapeHtml`) لاسم الصنف/الفئة/الباركود قبل حقنها بالـ HTML. لا توست نجاح بعد التصدير عمداً — قناتا `reports:exportPdf/exportExcel` ترجعان نجاحاً حتى لو ألغى المستخدم حوار الحفظ (انظر توثيق القناتين أعلاه)، فتوست "تم التصدير" كان سيظهر حتى بعد إلغاء فعلي؛ حوار الحفظ نفسه هو التأكيد المرئي الوحيد حاليًا.
- **تحقّق فعلي** (سكربت تحقق يدوي مبني على نفس بنية `e2e-temp.cjs`، **لم يُدمَج بالملف الدائم**): فلترة الفترة/الفئة/الحالة صحيحة على مستوى الـ IPC مباشرة، الملخص يطابق الحساب اليدوي، الواجهة تعرض نفس الأرقام وتتفاعل مع تبديل فلتر الحالة، وتصدير Excel/PDF فعليًا (بحقن `dialog.showSaveDialog` وهمي محليًا للتحقق) أنتج ملفين حقيقيين بتوقيعي `PK`/`%PDF` صحيحين. **لم يُضَف كتغطية دائمة بـ `e2e-temp.cjs`** — نقطة مفتوحة لو أراد الفريق تثبيتها لاحقاً.

### Profit Report
ثاني تقرير فعلي من الخمسة. يحسب صافي ربح المبيعات ضمن فترة، اعتمادًا على `invoice_items`, `invoices`, و`returns`.

**⚠️ قيد تصميم معروف ومقصود — `purchase_price` الحالي لا التاريخي:** `items.purchase_price` هو سعر الشراء **الحالي فقط**؛ `invoice_items` لا يخزّن سعر الشراء وقت البيع (فقط `unit_price` وهو سعر البيع). فحساب الربح هون يستخدم `purchase_price` الحالي كتقريب لكل عمليات البيع ضمن الفترة، **مش السعر الفعلي وقت كل عملية بيع تاريخيًا** (اللي ممكن يكون تغيّر لاحقًا). المخطط الحالي لا يسمح بغير هذا بدون عمود جديد. **موثَّق بوضوح بثلاثة أماكن**: تعليق أعلى `computeProfitReport` بـ `reports.ipc.ts`، تعليق أعلى مكوّن `ProfitReport.tsx`، وسطر تنويه رمادي واضح تحت العنوان بالواجهة نفسها (شفافية للمستخدم مباشرة، مش تعليق كود بس). **الحل المستقبلي إن احتاج الفريق دقة تاريخية**: عمود جديد `invoice_items.purchase_price_at_sale` يُملأ وقت `sales:createInvoice` (نفس نمط "Adding a column to an existing table" بقسم Electron Main Process) — **تغيير غير منفَّذ الآن**، موثَّق فقط كخيار مستقبلي.

#### Backend
- **`computeProfitReport(db, from, to): ProfitReportResult`** بـ `electron/main/ipc/reports.ipc.ts` — دالة واحدة مغلَّفة وقابلة للاختبار بمعزل عن `ipcMain` (نفس نمط `getItemById`/`computeWarrantyEndDate`)، يستدعيها `reports:getProfitReport(from, to)` عبر `handleIpc`.
- **مصادر البيانات** (كلها بفلتر `date(created_at) >= ?/<= ?` — نفس أسلوب `sales:getInvoices` بالضبط):
  - `invoices` بالفترة → `discount_amount`, `total_amount` (لحساب `totalDiscounts` و`netSales`، وهما إجمالي فواتير الفترة مباشرة لا استنتاجًا).
  - `invoice_items JOIN invoices JOIN items` بالفترة → `line_total`, `quantity × purchase_price الحالي` (لحساب `grossRevenue` و`cogs`).
  - `returns JOIN invoice_items ON invoice_id+item_id JOIN items` — **مفلترة بتاريخ صف `returns` نفسه لا بتاريخ الفاتورة الأصلية** (مرتجع بهالفترة على فاتورة من فترة سابقة لازم يقلّل ربح هالفترة، لأن الاسترجاع صار فعليًا الآن). `unit_price` يُقرأ من سطر `invoice_items` الأصلي (المطابقة بـ `invoice_id`+`item_id` غير ملتبسة أبدًا، بفضل قاعدة "نفس `item_id` ما بيتكرر بسطرين بنفس الفاتورة" الموثّقة بـ Design decisions أعلاه) — **وليس من `returns.amount`**، لأن `returns.amount` موزَّع تناسبيًا مع خصم الفاتورة (صيغة "Refund amount is proportional to the invoice discount" أعلاه)، وهذا التصحيح البسيط هون يتعمّد تجاهل ذاك التوزيع مقابل البساطة.
- **صيغة الحساب**: `grossRevenue = Σ line_total`، `totalDiscounts = Σ invoices.discount_amount`، `netSales = Σ invoices.total_amount`، `cogs = Σ purchase_price × quantity`، `returnsCorrection = Σ (unit_price الأصلي − purchase_price الحالي) × quantity المرتجعة`، و**`netProfit = netSales − cogs − returnsCorrection`**. كل مبلغ يمرّ عبر `roundMoney` **المستوردة من `sales.ipc.ts`** (صارت `export function roundMoney` هناك خصيصًا لهذا الاستيراد) **لا نسخة مكرَّرة جديدة** — أول استخدام لهذا النمط بين وحدتين، بعكس `maintenance.ipc.ts` اللي لسا فيها نسخة محلية منفصلة (لم تُلمَس، خارج نطاق هذا التغيير).
- **التجميع الزمني (`buckets`)**: `granularity` تلقائي — `'month'` لو الفترة أطول من 31 يومًا، غير هيك `'day'`. كل `bucket` = `{ period, revenue, cogs, profit }` محسوبة **على مستوى الفاتورة لا السطر** (`revenue` = مجموع `invoices.total_amount` لفواتير هالفترة الفرعية، `cogs` من مجموع تكلفة أسطرها، وتصحيح مرتجعات هالفترة الفرعية بتاريخها الخاص) — هذا مقصود ومهم: **مجموع أرباح كل الـ buckets يساوي دائمًا `netProfit` الإجمالي بالضبط** (تحقَّق فعليًا بالاختبار)، لأن `revenue` على مستوى الفاتورة يشمل الخصم من البداية، بعكس لو جُمِّع على مستوى السطر (كان راح يفوّت أثر الخصم على كل bucket).

#### Frontend — `src/pages/Reports/components/ProfitReport.tsx` / `.css`
- سطر تنويه رمادي صريح تحت العنوان مباشرة (`.profit-report__disclaimer`) يشرح للمستخدم نفسه — لا للمطوّر بس — إن الربح محسوب على سعر الشراء الحالي لا التاريخي.
- التوليبار: `DateRangeFilter` + زرّي "تصدير Excel"/"تصدير PDF".
- كتلة ملخص من أربع بطاقات فقط (الإيراد الإجمالي، صافي المبيعات، تكلفة البضاعة، صافي الربح) — `totalDiscounts` محسوبة بالباك اند ومُصدَّرة لكنها لا تظهر كبطاقة خامسة (لم تُطلب)، تظهر فقط بملخص التصدير (Excel/PDF).
- جدول تفصيلي اختياري تحت الملخص (فترة/إيراد/تكلفة/ربح) لكل `bucket` راجع من الباك اند — يظهر فقط لو `buckets.length > 0`، وعنوان عموده الأول يذكر نوع التجميع (يومي/شهري) الفعلي القادم من `granularity`.
- **التصدير**: `exportToExcel` بورقتين ("الملخص" بالأرقام الخمسة الكاملة بما فيها الخصومات، و"التفصيل" بصفوف الـ buckets) — أول استخدام فعلي لتعدد الأوراق بـ `exportToExcel` (`InventoryStatusReport` استخدم ورقة واحدة بس). `exportToPdf` ببناء HTML محلي (نفس نمط `InventoryStatusReport`، مع `escapeHtml` وتنويه سعر الشراء الحالي مكرَّر داخل الـ PDF نفسه كمان). لا توست نجاح بعد التصدير، لنفس سبب `InventoryStatusReport` (قناتا التصدير ترجعان نجاحاً حتى عند إلغاء حوار الحفظ).
- **تحقّق فعلي** (سكربت تحقق يدوي، **لم يُدمَج بـ `e2e-temp.cjs`**): بيانات فواتير/مرتجعات مُدرَجة يدويًا بأرقام معروفة مسبقًا (فاتورتان بهالشهر بخصم وبدونه، فاتورة قبل شهرين، ومرتجع جزئي)، ثم مقارنة `computeProfitReport` مباشرة والـ IPC والواجهة بالأرقام المحسوبة يدويًا — تطابق تام لكل من `grossRevenue`/`totalDiscounts`/`netSales`/`cogs`/`netProfit`، ولتبديل `granularity` بين `day`/`month` حسب طول الفترة، ولتطابق مجموع أرباح الـ buckets مع الإجمالي، وللتصدير الفعلي (ملفا `.xlsx`/`.pdf` حقيقيان بتوقيعين صحيحين).

### Sales Report
ثالث تقرير فعلي من الخمسة. يجمّع `invoices`/`returns` ضمن فترة: عدد الفواتير، إجمالي المبيعات، إجمالي الخصومات، متوسط قيمة الفاتورة، توزيع كاش/فيزا، وصافي المبيعات بعد المرتجعات.

**🔒 قرار تصميم صريح — يقرأ من `invoices`/`returns` مباشرة، لا من `transactions`:** رغم إن `transactions` هو "الدفتر الموحّد الإلزامي" (راجع "The `transactions` Table" أعلى هذا الملف) الذي **سيعتمد عليه الجرد اليومي مستقبلاً حصرًا** لحساب "المتوقع نقدًا/فيزا"، هذا التقرير يقرأ من `invoices`/`returns` مباشرة بدل `transactions` **عن قصد**: `transactions` جدول دفتر مبسّط (`type`/`amount`/`payment_method`/`reference_id` فقط) مصمَّم بالضبط لحساب مجموع/طرح بسيط بالجرد اليومي، وما يكفي لهذا التقرير الذي يحتاج تفاصيل غير موجودة فيه إطلاقًا — **عدد الفواتير** و**متوسط قيمة الفاتورة** تحديدًا، وأيضًا **الخصومات** (`transactions.amount` هو `total_amount` بعد الخصم، لا الخصم نفسه). لو حُسب هذا من `transactions` لاحتجنا أصلاً الرجوع لـ `invoices` عبر `reference_id` لكل صف — نفس القراءة بالضبط لكن بخطوة إضافية بلا فائدة. **الجرد اليومي (لاحقًا) هو من سيقرأ `transactions` حصرًا** لأن كل ما يحتاجه هو "المتوقع نقدًا/فيزا" البسيط، لا هذه التفاصيل. موثَّق بتعليق واضح أعلى `computeSalesReport` بـ `reports.ipc.ts` كمان.

#### Backend
- **`computeSalesReport(db, from, to): SalesReportResult`** بـ `electron/main/ipc/reports.ipc.ts` — دالة واحدة مغلَّفة وقابلة للاختبار (نفس نمط `computeProfitReport`)، يستدعيها `reports:getSalesReport(from, to)` عبر `handleIpc`.
- **مصادر البيانات**: `invoices` بفلتر `date(created_at) >= ?/<= ?` (نفس أسلوب `sales:getInvoices` و`computeProfitReport` بالضبط) → `discount_amount`, `total_amount`, `payment_method`؛ و`returns` بفلتر مطابق **على تاريخ صف `returns` نفسه لا تاريخ الفاتورة الأصلية** — نفس قرار `computeProfitReport` بالحرف: مرتجع بهالفترة على فاتورة من فترة سابقة لازم يقلّل صافي مبيعات هالفترة، لأن الاسترجاع صار فعليًا الآن.
- **صيغة الحساب**: `invoiceCount = عدد الصفوف`، `totalSales = Σ total_amount`، `totalDiscounts = Σ discount_amount`، `averageInvoiceValue = totalSales / invoiceCount` (صفر لو ما في فواتير، لا قسمة على صفر)، `cashTotal`/`visaTotal` = `Σ total_amount` مقسَّمة حسب `payment_method`، `totalReturns = Σ returns.amount`، و**`netSales = totalSales − totalReturns`**. كل مبلغ عبر `roundMoney` المستوردة من `sales.ipc.ts` (نفس استيراد `computeProfitReport`، لا نسخة ثالثة).
- **التجميع الزمني (`buckets`)**: يستخدم **نفس** `resolveGranularity`/`bucketKeyOf` المُستخرجتين الآن من منطق `computeProfitReport` (بدل تكرارهما) — `'month'` لو الفترة أطول من 31 يومًا، غير هيك `'day'`. كل `bucket` = `{ period, invoiceCount, totalSales }` على مستوى الفاتورة (`totalSales` = مجموع `total_amount` لفواتير هالفترة الفرعية) — **أبسط من buckets تقرير الأرباح عمداً** (بدون تصحيح مرتجعات لكل bucket على حدة)، لأن المطلوب هون "اتجاه المبيعات بمرور الوقت" فقط لا واجهة ربح كاملة؛ مجموع `totalSales`/`invoiceCount` بكل الـ buckets يساوي الإجماليين الكليين دائمًا (تحقَّق فعليًا بالاختبار).

#### Frontend — `src/pages/Reports/components/SalesReport.tsx` / `.css`
- التوليبار: `DateRangeFilter` + زرّي "تصدير Excel"/"تصدير PDF".
- كتلة ملخص من خمس بطاقات (عدد الفواتير، إجمالي المبيعات، إجمالي الخصومات، صافي بعد المرتجعات، متوسط الفاتورة) ثم قسم منفصل بعنوان "توزيع طريقة الدفع" فيه بطاقتا كاش/فيزا — سبع بطاقات إجمالاً، بالضبط كما طُلب.
- جدول تفصيلي اختياري (الفترة/عدد الفواتير/إجمالي المبيعات) لكل `bucket`، يظهر فقط لو `buckets.length > 0`، وعنوان عموده الأول يذكر نوع التجميع الفعلي (يومي/شهري).
- **التصدير**: `exportToExcel` بورقتين ("الملخص" بالأرقام الثمانية كاملة بما فيها المرتجعات والكاش/فيزا، و"التفصيل" بصفوف الـ buckets)، و`exportToPdf` بنفس نمط `ProfitReport`/`InventoryStatusReport` (HTML محلي + `escapeHtml`). لا توست نجاح بعد التصدير، لنفس سبب التقريرين السابقين.
- **تحقّق فعلي** (سكربت تحقق يدوي، **لم يُدمَج بـ `e2e-temp.cjs`**): فاتورتان بهالشهر (كاش بخصم، فيزا بدونه) وفاتورة قبل شهرين (كاش)، ومرتجع جزئي بهالشهر — تطابق تام بين `computeSalesReport` مباشرة، الـ IPC، والواجهة لكل من `invoiceCount`/`totalSales`/`totalDiscounts`/`averageInvoiceValue`/`cashTotal`/`visaTotal`/`totalReturns`/`netSales`، ولتبديل `granularity` وتطابق مجموع الـ buckets مع الإجماليين، وللتصدير الفعلي (ملفا `.xlsx`/`.pdf` حقيقيان بتوقيعين صحيحين). 30/30 فحص ناجح.

### Maintenance Report
رابع تقرير فعلي من الخمسة. **منفصل تمامًا عن دخل `SalesReport`** — لا يُجمَع أو يُقارَن أي رقم هون مع تقرير المبيعات بأي واجهة أو تصدير مستقبلي، رغم أن كلا الوحدتين تكتبان بنفس آلية `transactions` (`type='sale'/'return'` مقابل `type='maintenance_delivery'`).

**⚠️⚠️ أدق نقطة بهذا التقرير — فلترتان مختلفتان بفترتين مختلفتين تمامًا:**

| المقياس | يُفلتَر بـ | لماذا |
|---|---|---|
| عدد الطلبات المستلمة، توزيع الحالات الأربع | `received_at` | "كم طلب استُلم بهالفترة، وشو حالته **الحالية** الآن؟" بغض النظر متى دخل هالحالة أو هل تسلَّم أصلاً. |
| عدد الطلبات المُسلَّمة، الإيراد، توزيع كاش/فيزا، متوسط تكلفة الإصلاح | `delivered_at` | الدفعة الفعلية (والقيد بـ `transactions`) تصير **وقت التسليم لا وقت الاستلام**. طلب استُلم الشهر الماضي وتسلَّم هالشهر → إيراده يظهر بتقرير **هالشهر**، لا الماضي. |

**هاتان المجموعتان لسن نفس الطلبات بالضرورة**: طلب مستلم ومُسلَّم بنفس الفترة يظهر بكليهما؛ طلب مستلم بفترة سابقة ومُسلَّم بهالفترة يظهر بمقاييس التسليم فقط (**ولا يُحسب** ضمن عدد المستلَم ولا توزيع الحالات لهالفترة)؛ وطلب مستلم بهالفترة ولسا ما تسلَّم يظهر بمقاييس الاستلام فقط (كجزء من `in_progress`/`repaired`/`failed`). **لو فُلتر الإيراد بـ `received_at` بدل `delivered_at`** كان النتيجة رقمين خاطئين بنفس الوقت: إظهار "إيراد" لطلبات لسا ما تسلَّمت أصلاً (`total_amount` لسا `0`)، وإخفاء إيراد طلبات تسلَّمت فعليًا بهالفترة لكنها استُلمت بفترة سابقة. موثَّق بتعليق مطوَّل أعلى `computeMaintenanceReport` بـ `reports.ipc.ts` كمان — **لا تفترض لاحقًا إن الفلترتين نفس الشيء**.

#### Backend
- **`computeMaintenanceReport(db, from, to): MaintenanceReportResult`** بـ `electron/main/ipc/reports.ipc.ts` — دالة واحدة مغلَّفة وقابلة للاختبار (نفس نمط باقي التقارير)، يستدعيها `reports:getMaintenanceReport(from, to)` عبر `handleIpc`. **لا يستخدم `resolveGranularity`/`bucketKeyOf`** (المشتركتين بين تقريري الأرباح والمبيعات) — لا تجميع زمني بهذا التقرير، ملخص فترة واحدة بس.
- **مصدرا البيانات منفصلان تمامًا بالاستعلام**: استعلام أول `WHERE date(received_at) >= ?/<= ?` لعدّ الطلبات وتوزيع `status` الحالي (`Record<MaintenanceStatus, number>` مستوردة من `maintenance.ipc.ts`، لا مُعرَّفة من جديد)؛ استعلام ثانٍ منفصل `WHERE status = 'delivered' AND date(delivered_at) >= ?/<= ?` لكل مقاييس الإيراد.
- **صيغة الحساب**: `receivedCount`/`statusBreakdown` من الاستعلام الأول مباشرة؛ `failedCount = statusBreakdown.failed`؛ `failureRate = (failedCount / receivedCount) × 100` (صفر لو ما في استلام، لا قسمة على صفر)؛ من الاستعلام الثاني: `deliveredCount`، `totalRevenue = Σ total_amount`، `cashTotal`/`visaTotal` مقسَّمة حسب `payment_method`، و`averageRepairCost = totalRevenue / deliveredCount` (صفر لو ما في تسليم بالفترة). كل مبلغ عبر `roundMoney` المستوردة من `sales.ipc.ts` (نفس استيراد بقية تقارير هذا الملف).

#### Frontend — `src/pages/Reports/components/MaintenanceReport.tsx` / `.css`
- التوليبار: `DateRangeFilter` + زرّي "تصدير Excel"/"تصدير PDF".
- كتلة ملخص من خمس بطاقات (عدد الطلبات المستلمة، عدد الطلبات المُسلَّمة، إجمالي الإيراد، متوسط تكلفة الإصلاح، وبطاقة "تعذّر التصليح" تجمع العدد والنسبة معًا `N (X%)`) ثم قسم منفصل بعنوان **"توزيع طريقة الدفع (طلبات مُسلَّمة بالفترة)"** — العنوان نفسه يذكّر المستخدم إن هذا القسم بفلتر `delivered_at` لا `received_at` — فيه بطاقتا كاش/فيزا.
- جدول توزيع الحالات الأربع: يستورد `STATUS_LABEL`/`STATUS_VARIANT` من `src/pages/Maintenance/status.ts` مباشرة (**لا تكرار إطلاقاً** لخرائط العرض)، ويرسم `Badge` المشترك بنفس الألوان الظاهرة بشاشة الصيانة نفسها. عنوان العمود الأول يذكر "(طلبات مستلمة بالفترة)" توضيحًا لفلتر `received_at`.
- **التصدير**: `exportToExcel` بورقتين ("الملخص" بالأرقام الثمانية، و"توزيع الحالات" بأربعة صفوف حسب `STATUS_LABEL`)، و`exportToPdf` بنفس نمط بقية التقارير + سطر تنويه صريح تحت الملخص يشرح فرق `received_at`/`delivered_at` داخل الـ PDF نفسه كمان. لا توست نجاح بعد التصدير، لنفس سبب بقية تقارير هذا القسم.
- **تحقّق فعلي** (سكربت تحقق يدوي، **لم يُدمَج بـ `e2e-temp.cjs`**): خمسة طلبات مُدرَجة يدويًا — طلب A (استُلم وتسلَّم هالشهر، كاش)، B (استُلم هالشهر، `repaired` بلا تسليم)، **C (استُلم قبل شهرين، لكن تسلَّم هالشهر، فيزا)** — الحالة الحاسمة لاختبار الفرق، D (استُلم هالشهر، `failed`)، E (استُلم هالشهر، `in_progress`). تحقَّق فعليًا: C **مستثناة** من `receivedCount`/`statusBreakdown` هالشهر (استُلمت بفترة سابقة) لكنها **مُحتسَبة** ضمن `deliveredCount`/`totalRevenue` هالشهر (تسلَّمت فعليًا هلق) — بالضبط الفرق المطلوب توثيقه. تطابق تام بين `computeMaintenanceReport` مباشرة، الـ IPC، والواجهة (بما فيها ألوان/تسميات `Badge` من `status.ts`)، وللتصدير الفعلي (ملفا `.xlsx`/`.pdf` حقيقيان بتوقيعين صحيحين). 31/31 فحص ناجح.

### Top/Bottom Products Report
خامس وآخر تقرير بالموديول — **يكتمل فيه موديول التقارير (خمسة من خمسة)**. يجيب "الأكثر مبيعًا" و"الأقل مبيعًا" ضمن فترة، مع الإيراد والربح لكل صنف، من `invoice_items JOIN invoices JOIN items JOIN categories` مفلترة **بتاريخ الفاتورة** (`date(invoices.created_at)`)، مع طرح المرتجعات.

**🔒 قرار تصميم — حقل واحد مرتَّب مقصوص من الطرفين، لا `topByQuantity`/`topByRevenue`:** الخرج `{ limit, totalProducts, top, bottom }` — `top` و`bottom` من **نفس المصفوفة المرتبة**، لا قائمتان "أعلى" بمعيارين مختلفين. السبب: المطلوب بالواجهة جدولا "الأكثر مبيعًا" و"الأقل مبيعًا"، وقائمتان للأعلى بمعيارين ما بتخدمان "الأقل" إطلاقًا. **معيار الترتيب الوحيد هو `quantitySold`** (وعند التساوي: `revenue` تنازليًا ثم الاسم، فالترتيب حتمي لا عشوائي)؛ `revenue`/`profit` معروضان بكل صف كمعلومة مرافقة لا كمعيار ترتيب، والواجهة تذكر المعيار صراحةً بعنوان عمود الكمية. `bottom` هو ذيل نفس المصفوفة معكوسًا (**الأسوأ أولاً**).

**قراران متفرعان عن الترتيب، موثَّقان بالكود وبالواجهة:**

| الحالة | القرار | لماذا |
|---|---|---|
| صنف ما إله أي حركة بالفترة | **لا يظهر إطلاقًا** (لا بالأعلى ولا بالأدنى) | "الأقل مبيعًا" هون تعني الأقل **بين اللي انباع فعلاً**، لا الأصناف الراكدة كليًا — ذاك سؤال تاني بيلزمه `LEFT JOIN` من `items` وما هو المطلوب. الواجهة تنبّه لهذا بسطر تلميح صريح. |
| عدد الأصناف المتحرّكة أقل من ضعف `limit` | **تقاطع مقصود** — نفس الصنف يظهر بالجدولين | كل قائمة بتجاوب سؤالاً مستقلاً على نفس المجموعة الصغيرة؛ إخفاء التكرار كان بيقصّر إحدى القائمتين بلا سبب مفهوم للمستخدم. |

**⚠️ نفس قيد `purchase_price` الحالي لا التاريخي** الموثَّق بقسم "Profit Report" بالحرف — `items.purchase_price` هو السعر الحالي فقط و`invoice_items` ما بيخزّن سعر الشراء وقت البيع، فالربح هون تقريب. نفس الحل المستقبلي (`invoice_items.purchase_price_at_sale`) وهو **غير منفَّذ**. التنويه مكرَّر بثلاثة أماكن كتقرير الأرباح: تعليق أعلى `computeTopBottomProductsReport`، تعليق أعلى مكوّن `TopProductsReport.tsx`، وسطر داخل الـ PDF المُصدَّر نفسه.

**⚠️ المرتجعات تُفلتَر بتاريخ صف `returns` نفسه لا بتاريخ الفاتورة الأصلية** — نفس قرار `computeProfitReport`/`computeSalesReport` بالحرف: مرتجع بهالفترة على فاتورة من فترة سابقة لازم يقلّل كمية/إيراد/ربح **هالفترة**. **نتيجة مباشرة مقصودة**: صنف مرتجَع بهالفترة على فاتورة قديمة (بلا أي بيع بهالفترة) بيظهر بكمية/إيراد/ربح **سالبة** ويصير الأسوأ — لأن حركته الصافية بهالفترة فعلاً سالبة، وإخفاؤه كان بيخلّي مجاميع هذا التقرير غير متسقة مع تقرير الأرباح لنفس الفترة.

#### Backend
- **`computeTopBottomProductsReport(db, from, to, limit?): TopBottomProductsResult`** بـ `electron/main/ipc/reports.ipc.ts` — دالة واحدة مغلَّفة وقابلة للاختبار بمعزل عن `ipcMain` (نفس نمط `computeProfitReport`/`computeSalesReport`/`computeMaintenanceReport`)، يستدعيها `reports:getTopBottomProducts(from, to, limit?)` عبر `handleIpc`. **لا يستخدم `resolveGranularity`/`bucketKeyOf`** — لا تجميع زمني (buckets) بهذا التقرير، نفس قرار تقرير الصيانة.
- **مصدرا البيانات استعلامان منفصلان بفلترتين مختلفتين، يُدمجان بالذاكرة على `item_id`** (لا `GROUP BY`، لأن الفلترتين مختلفتان): الأول `invoice_items JOIN invoices JOIN items JOIN categories` بفلتر `date(inv.created_at) >= ?/<= ?`؛ والثاني `returns JOIN invoice_items ON invoice_id+item_id JOIN items JOIN categories` بفلتر `date(r.created_at) >= ?/<= ?`. `unit_price` للمرتجع يُقرأ من سطر `invoice_items` الأصلي **لا من `returns.amount`** (الأخير موزَّع تناسبيًا مع خصم الفاتورة) — نفس تبسيط `computeProfitReport` بالضبط، فالرقمان متسقان.
- **صيغة الحساب لكل صنف**: `quantitySold = Σ المباع − Σ المرتجع`، `revenue = Σ line_total − Σ (unit_price × الكمية المرتجعة)`، و`profit = revenue − purchase_price الحالي × quantitySold` (وهي جبريًا نفس صيغة `computeProfitReport`: `الربح الإجمالي − (unit_price − purchase_price) × المرتجع`). كل مبلغ عبر `roundMoney` **المستوردة من `sales.ipc.ts`** لا نسخة جديدة (نفس استيراد بقية تقارير هذا الملف).
- **`revenue` مبني على `Σ line_total` (قبل خصم الفاتورة) لا على `invoices.total_amount`**: خصم الفاتورة على الفاتورة ككل، وتوزيعه على صنف واحد بيلزمه توزيع تناسبي اختياري تعمّد هذا التقرير تجنّبه. **النتيجة الحسابية المتوقعة والمُتحقَّق منها فعليًا**: `Σ profit` لكل الأصناف = `netProfit` **+** `totalDiscounts` تبع تقرير الأرباح لنفس الفترة، لا `netProfit` وحده — لا تعتبر هذا الفرق خطأً لاحقًا.
- **`limit`** اختياري، افتراضيه `10` (`DEFAULT_TOP_BOTTOM_LIMIT`)، ويُقصَر بحد أدنى `1` (`Math.max(1, Math.floor(...))`) حتى `limit=0` ما يرجّع قائمتين فاضيتين. `totalProducts` (عدد الأصناف المتحرّكة قبل القصّ) مُصدَّر كمان لتعرضه الواجهة.

#### Frontend — `src/pages/Reports/components/TopProductsReport.tsx` / `.css`
- التوليبار: `DateRangeFilter` المشترك + `<select>` لعدد الأصناف بكل قائمة (5/10/20، الافتراضي 10) + زرّي "تصدير Excel"/"تصدير PDF". تبديل الـ `limit` يعيد الطلب فعليًا (جزء من `useEffect` dependencies).
- سطر تلميح تحت التوليبار يذكر معيار الترتيب (الكمية صافيةً بعد المرتجعات)، وإن الأصناف بلا حركة ما بتظهر، وعدد الأصناف المتحرّكة بالفترة (`totalProducts`).
- **جدولان فوق بعض لا جنب بعض** (`flex-direction: column`): خمسة أعمدة × جدولين ما بتسع بعرض الشاشة بدون قصّ عمود الربح — **تأكَّد بصريًا بلقطة من التطبيق الفعلي، لا بافتراض**. أعمدة الجدولين: الصنف / الفئة / **الكمية المباعة (صافي بعد المرتجعات)** / الإيراد / الربح — عنوان عمود الكمية نفسه هو اللي بيوضّح معيار الترتيب. **بدون `Badge`** لأنه ما في حالة (status) بهذا التقرير.
- **التصدير**: `exportToExcel` بورقتين ("الأكثر مبيعًا" و"الأقل مبيعًا") بنفس أعمدة الجدول والأرقام خامًا لا نصوصًا منسَّقة (حتى تبقى صالحة للحساب داخل Excel)، و`exportToPdf` ببناء HTML محلي بنفس نمط بقية التقارير (RTL، عنوان + سطر الفترة + سطر عدد الأصناف + تنويه سعر الشراء الحالي + الجدولان) مع `escapeHtml` لاسم الصنف والفئة وعناوين الأعمدة. لا توست نجاح بعد التصدير، لنفس سبب بقية تقارير هذا القسم (قناتا التصدير ترجعان نجاحاً حتى عند إلغاء حوار الحفظ).
- **تحقّق فعلي** (سكربت تحقق يدوي مبني على نفس بنية `e2e-temp.cjs`، **لم يُدمَج بـ `e2e-temp.cjs`**): عشرة أصناف وأربع فواتير ومرتجعان مُدرَجة يدويًا بأرقام معروفة مسبقًا — منها **إرجاع جزئي على صنف واحد (4 من أصل 10 مباعة)** تحقَّق إنه انطرح صح من الكمية (`12 − 4 = 8`) ومن الإيراد (`300 − 25×4 = 200`) ومن الربح (`120`) معًا؛ **صنف مباع بفاتورة من فترة سابقة فقط + مرتجع بهالفترة** ظهر بكمية/إيراد/ربح سالبة (`−2` / `−6` / `−4`) كما هو مقصود؛ **صنف ما انباع إطلاقًا** ما ظهر بأي من القائمتين؛ وصنف من فئة ثانية للتأكد من وصول `category_name` عبر الـ JOIN. تحقَّق كمان: `limit=5` يقصّ من الطرفين وينتج التقاطع المقصود، `limit=0` يُقصَر على 1، `limit` أكبر من عدد الأصناف يرجع الكل، فترة سابقة تعطي أرقامًا مختلفة تمامًا، والاتساق الحسابي مع تقرير الأرباح (`Σ ربح = 327 = netProfit 322 + totalDiscounts 5`، و`Σ إيراد = 542 = grossRevenue 648 − إيراد المرتجعات 106`). **تطابق تام بين الدالة مباشرة والـ IPC والواجهة** (مقارنة `JSON.stringify` كاملة + قراءة صفوف الجدولين من الـ DOM الفعلي بنفس التنسيق)، وتصدير فعلي أنتج `.xlsx` بتوقيع `PK` وبورقتين بالاسمين الصحيحين و`.pdf` بتوقيع `%PDF`. **31/31 فحص ناجح.**

## Daily Cash Module
رابع وحدة منجَزة فعلياً بعد المخزون والمبيعات والصيانة (وموديول التقارير). تملك جدولَي `daily_cash_counts` و`cash_withdrawals` (موثَّقان تحت "Daily Cash Tables" أعلاه)، وهي **القارئ الوحيد لجدول `transactions`** بالمشروع — كل وحدة أخرى كاتبة فيه لا قارئة منه.

> **النموذج الحالي (جلسات يدوية):** المستخدم يفتح جرد اليوم بكبسة مع الكاش الافتتاحي، وتُربط كل حركة مالية لاحقة بمعرّف هذا الجرد حتى لو عبرت منتصف الليل. لا تُفتح جلسة جديدة تلقائيًا، ولا تُقبل حركة مالية بلا جلسة مفتوحة. الإقفال يدوي، ويمكن اختيار جرد مُقفل قديم وتعديل الكاش الافتتاحي/الفعلي/الفيزا/الملاحظة؛ يعيد الباك اند حساب المتوقع والفروقات ويحفظ `edited_by/edited_at`. القنوات الجديدة الأساسية: `getActiveSummary`, `getLatestSummary`, `openDay`, `updateClosedDay`, و`deleteWithdrawal`. أي وصف قديم أدناه يعتمد `date(created_at)` أو يعتبر اليوم غير الموجود «مفتوحًا» تجاوزه هذا النموذج.

الفكرة كلها بسطر واحد: النظام يعرف كم **يُفترض** أن يكون بالدرج وبجهاز الفيزا (من الدفتر)، والموظف يُدخل كم **يوجد فعلاً** (من العدّ اليدوي وكشف الجهاز)، والفرق بينهما لا يُحفظ أبداً بلا تفسير مكتوب.

### Design decisions (read before changing anything here)

| القرار | السبب |
|---|---|
| **المتوقع يُقرأ من `transactions` حصراً، ولا يُعاد اشتقاقه من `invoices`/`returns`/`maintenance_requests`** | كل حركة جديدة تحمل `daily_cash_count_id` وتُجمَّع عبر `computeSessionMovement`; التاريخ يُستخدم فقط كمسار توافق للحركات القديمة غير المرتبطة. |
| **⚠️ تسليم الصيانة يُضاف للكاش المتوقع ولا يُطرح منه** | خطة العمل الأصلية صاغت المعادلة بصيغة تُوحي بطرح تسليمات الصيانة (`مبيعات كاش − مرتجعات كاش − تسليمات صيانة كاش`). **نُفِّذت بإشارة موجبة عمداً**، لأن صف `type='maintenance_delivery'` يُكتب لحظة **قبض** الزبون للمبلغ عند التسليم (انظر `maintenance:markDelivered`)، فهو دخل داخل للدرج تماماً كالبيع. القاعدة العامة بالمشروع أن `amount` موجب دائماً و`type` هو من يحدد الإشارة، و**النوع الوحيد الذي يُطرح هو `return`**. طرحه كان سيُظهر عجزاً وهمياً بقيمة ضِعف إيراد الصيانة كل يوم فيه تسليم كاش. مذكور أيضاً كتعليق فوق `computeDailyCashSummary`. |
| **الفرق ≠ صفر بلا ملاحظة مرفوض في الباك اند لا في الواجهة وحدها** | الواجهة تجعل الحقل مطلوباً بصرياً وترفض محلياً، لكن الحارس الفعلي هو `dailyCash:closeDay`: نداء مباشر على القناة بملاحظة فارغة أو مسافات فقط يُرفض بنفس الرسالة العربية. فرق بلا تفسير مكتوب ممنوع يُحفظ بأي مسار. |
| **الجلسة تُفتح صراحةً ولا تُنشأ ضمنياً** | `dailyCash:openDay` وحدها تنشئ الصف، وتشترط اسم تاريخ اليوم وعدم وجود جلسة مفتوحة أو صف سابق بنفس التاريخ. السحب وتعديل الافتتاحي يرفضان أي جرد غير مفتوح. |
| **جلسة واحدة مفتوحة حتى لو عبرت منتصف الليل** | `recordTransaction` يربط الحركة بمعرّف الجلسة النشطة، والفهرس الجزئي `idx_daily_cash_one_open` يمنع جلستين مفتوحتين معاً. |
| **التعديل التاريخي لا يعيد فتح الجرد** | `updateClosedDay` يعيد حساب المتوقع والفروقات ويحفظ آخر محرر ووقت التعديل، مع إبقاء `closed_at` والحركات كما هي. |
| **المتوقع لا يُخزَّن قبل الإقفال** | `expected_cash`/`expected_visa` تبقيان `NULL` حتى الإقفال، ويُحسبان لحظياً عند كل قراءة. لو خُزِّنا مبكراً لصارا يكذبان على أنفسهما مع كل فاتورة جديدة تُسجَّل بعدهما. لحظة الإقفال هي الوحيدة التي يصير فيها المتوقع لقطة مؤرشفة يُقارَن بها الفعلي. |
| **`roundMoney` مستوردة من `sales.ipc.ts`** | لا نسخة جديدة — نفس ما تفعله كل تقارير `reports.ipc.ts`. الأعمدة `REAL`، وكل مبلغ يمر من هنا (المتوقع، السحوبات، الفعلي، الفرق) حتى لا يظهر فرق وهمي بقيمة `0.0000001` يُفعّل إلزامية الملاحظة بلا سبب. |
| **السحوبات تُطرح من الكاش وحده** | الفيزا لا تُسحب من درج نقد؛ لا علاقة لها بـ `cash_withdrawals` إطلاقاً، فالمعادلتان مستقلتان تماماً كل عملة على حدة. |

### `electron/main/ipc/dailyCash.ipc.ts`
مسجَّل من `ipc/index.ts` عبر `registerDailyCashIpc(db)` بنفس نمط باقي `register*Ipc`. كل القنوات ملفوفة بـ `handleIpc`، وقنوات الكتابة تنفّذ جسمها داخل `db.transaction(...)`.

يصدّر `CashWithdrawal`, `DailyCashCount`, `DailyCashMovement`, `DailyCashSummary`, `CreateWithdrawalData`, `CloseDailyCashData` — تستوردها وتعيد تصديرها `preload/index.ts`.

قنوات القراءة الثلاث هي `getSummary`, `getActiveSummary`, و`getLatestSummary`. قنوات الكتابة الست هي `openDay`, `setOpeningCash`, `addWithdrawal`, `deleteWithdrawal`, `closeDay`, و`updateClosedDay`; كل قناة كتابة ترجع `DailyCashSummary` محدَّثة.

#### **`computeDailyCashSummary(db, date): DailyCashSummary`** — الدالة المصدَّرة
دالة واحدة مغلَّفة وقابلة للاختبار بمعزل عن `ipcMain` (نفس نمط `compute*Report` بـ `reports.ipc.ts`)، وهي **المكان الوحيد بالمشروع الذي تُحسب فيه معادلة "المتوقع"**:

```
كاش متوقع بالدرج = opening_cash + (مبيعات كاش − مرتجعات كاش + تسليمات صيانة كاش) − Σ سحوبات اليوم
فيزا متوقعة      = مبيعات فيزا − مرتجعات فيزا + تسليمات صيانة فيزا        (بلا خصم سحوبات)
```

مصدر الحدود الستة هو استعلام واحد على `transactions` مفلتر بـ `daily_cash_count_id = ?` ومجمَّع بـ `GROUP BY type, payment_method`. فقط عند قراءة تاريخ لا يملك صف جرد يُستخدم fallback تاريخي للحركات القديمة ذات `daily_cash_count_id IS NULL`.

#### **`dailyCash:getSummary(date)`** → `DailyCashSummary`
قراءة صرفة: التاريخ، الكاش الافتتاحي المحفوظ إن وُجد، المتوقع (كاش/فيزا) محسوباً لحظياً، تفصيل الحركة الستة، قائمة السحوبات ومجموعها، `isClosed`، والصف المحفوظ `count` بفروقه وملاحظته إن كان اليوم مُقفلاً (`null` إذا لم يُلمَس اليوم أصلاً). **لا تنشئ ولا تعدّل أي صف** — تصفّح يوم قديم لا يولّد له صفاً فارغاً.

#### **`dailyCash:openDay(date, data)` / `setOpeningCash(date, openingCash)`** → `DailyCashSummary`
`openDay` يفتح جلسة اليوم صراحةً مع `opened_by/opened_at`; `setOpeningCash` يعدّل جلسة مفتوحة موجودة فقط. كلاهما يتحقق من المبلغ ويقرّبه.

#### **`dailyCash:addWithdrawal(date, data)`** → `DailyCashSummary`
`data` هي `{ amount, reason? }`. داخل `db.transaction(...)`:
1. يرفض يوماً مُقفلاً، ويرفض `amount` غير رقمي أو `<= 0` برسالة `مبلغ السحب لازم يكون رقم أكبر من صفر`.
2. يرفض السحب إذا تجاوز الكاش المتوقع الموجود بالدرج.
3. يُدرج صف `cash_withdrawals` مرتبطاً بمعرّف الجلسة المفتوحة. `deleteWithdrawal` يحذف سحبة من نفس الجلسة فقط ثم يعيد الحساب.

#### **`dailyCash:closeDay(date, data)`** → `DailyCashSummary`
`data` هي `{ opening_cash, actual_cash, actual_visa, note?, closed_by? }`. داخل `db.transaction(...)`:
1. يرفض يوماً مُقفلاً مسبقاً (`تم إغلاق الجرد لهذا اليوم مسبقًا، ما بينعدّل`)، ويتحقق أن المبالغ الثلاثة أرقام `>= 0`.
2. يثبّت `opening_cash` أولاً بـ upsert، **ثم** يستدعي `computeDailyCashSummary` — فالمتوقع يُحسب من القيمة المحفوظة فعلاً، لا من رقم مرَّرته الواجهة بحساب موازٍ.
3. يحسب `difference_cash = actual_cash − expected_cash` و`difference_visa = actual_visa − expected_visa` (كلاهما عبر `roundMoney`).
4. **إذا كان أي من الفرقين ≠ صفر و`note` فارغة/مسافات → `BusinessError('في فرق بالجرد - لازم تكتب ملاحظة تفسّر الفرق قبل الحفظ')` قبل أي كتابة.**
5. يكتب المتوقع والفعلي والفرق والملاحظة و`closed_by` و`closed_at = datetime('now')`.

بعد نجاح المعاملة، يشغّل `runBackup(db, 'auto')` كنسخة تلقائية إضافية بعد الإقفال. فشل النسخة يُسجَّل في السجل/الـ console ولا يلغي الإقفال.

أي فشل بأي خطوة يُرجِع كل شيء: لا كاش افتتاحي معدَّل، ولا إقفال.

### `src/pages/DailyCash/DailyCash.tsx` / `.css`
شاشة واحدة بلا تبويبات (الراوتر يعرّف `/daily-cash` واحداً، ولا يوجد إلا سياق واحد هنا بعكس المبيعات والصيانة).

**🔒 لا يوجد أي حساب لـ"المتوقع" في هذا الملف.** كل الأرقام تصل جاهزة من `dailyCash:getSummary`، وبعد كل عملية كتابة تُستبدل حالة الشاشة بالـ `DailyCashSummary` العائدة من نفس القناة — فالمعروض دائماً هو المحسوب بالسيرفر لا نسخة موازية. الاستثناء الوحيد هو **عرض** الفرق قبل الحفظ (طرح بسيط بين ما كتبه المستخدم والمتوقع القادم من الباك اند)، والقيمة المخزَّنة يعيد الباك اند حسابها من جديد وقت الإقفال.

- **اختيار التاريخ**: محفوظ عبر `usePersistedState`. تاريخ اليوم غير الموجود يعرض نموذج فتح الجرد؛ الجرد المفتوح يبقى قابلاً للوصول عبر زر حتى عند تصفح تاريخ آخر.
- **الكاش الافتتاحي**: يدخل مع فتح الجلسة، ويبقى قابلاً للتصحيح أثناء الفتح. بعد الإقفال يتحول لسطر عرض، ويمكن دخول وضع تعديل تسوية تاريخية صريح.
- **المتوقع**: بطاقتان (كاش/فيزا) + **جدول تفصيل من خمسة صفوف** (الكاش الافتتاحي، مبيعات، مرتجعات، تسليمات صيانة، سحوبات) يُظهر من أين جاء الرقم بدل مجموع واحد بلا مصدر — الصفوف المطروحة بالسالب وبلون `--color-danger`. يتحدّث لحظياً مع كل سحبة جديدة.
- **سحوبات الكاش**: نموذج صغير (مبلغ + ملاحظة اختيارية) بنفس نمط نماذج المشروع مع validation محلي (مبلغ موجب)، وجدول بالسحوبات (`formatDateTime` + `formatCurrency`) وصف مجموع.
- **الإقفال**: حقلا الفعلي (كاش/فيزا)، بطاقتا الفرق تتحوّلان لـ `--color-danger` عند أي فرق ≠ صفر، شريط تحذير بـ `--color-warning`، وحقل الملاحظة يصير مُعلَّماً "(إلزامية)" بحدّ تحذيري. الحفظ يمر عبر `ConfirmDialog` المشترك برسالة تذكر الأرقام والفروق وتنبّه أن اليوم يُقفل نهائياً — **ولا يُستدعى `dailyCash:closeDay` إلا بعد التأكيد**، نفس نمط تسليم الصيانة.
- **بعد الإقفال**: يظهر الملخص المحفوظ وزر تعديل تاريخي؛ التعديل يعيد حساب المتوقع والفروق ويحفظ `edited_by/edited_at` ولا يعيد فتح الجلسة.
- كل التنسيق عبر `formatCurrency`/`formatDate`/`formatDateTime`، وكل الألوان من متغيرات `theme.css` (**لم يُضَف أي متغيّر لون جديد** — `--color-danger` و`--color-warning` كانا موجودين). الإشعارات عبر `useToast`، وفك `IpcResult` عبر `unwrapOrThrow`.

### Test coverage
**`dailycash-verify.cjs` (جذر المشروع) — سكربت تحقق يدوي بنفس بنية `e2e-temp.cjs` بالضبط** (تطبيق Electron فعلي، نفس `out/preload/index.js` و`out/renderer/index.html` المبنيين، نفس `runMigrations`/`registerIpcHandlers` من الكود المصدري، قاعدة بيانات ملف مؤقتة جديدة لا تلمس `shop.db`، قيادة الواجهة بالضغط والكتابة عبر `executeJavaScript`). **لم يُدمَج بـ `e2e-temp.cjs`** — نفس قرار سكربتات تحقق التقارير.

التشغيل (بعد `npm run build`): `./node_modules/.bin/electron ./dailycash-verify.cjs` — النتيجة **45/45 ناجح**.

**كل صفوف `transactions` بالسكربت مكتوبة من وحدتَي المبيعات والصيانة نفسيهما** عبر `window.api.sales.*` و`window.api.maintenance.*` — لا `INSERT` يدوي واحد على `transactions`، تماماً كما بالتطبيق الفعلي. البيانات المزروعة بأرقام معروفة مسبقاً: فاتورة كاش 200، فاتورة فيزا 150، إرجاع كاش 100، تسليم صيانة كاش 150، تسليم صيانة فيزا 90، **وفاتورة إضافية 50 نُقل صف دفترها ليوم أمس** (التعديل اليدوي الوحيد بالسكربت) للتأكد من فلترة التاريخ.

أهم ما أثبته على الواجهة وقاعدة البيانات معاً لا بافتراضات:
- **أعمدة الجدولين الفعلية** بعد المايغريشن الحقيقي تطابق الموثَّق أعلاه بالضبط، **بلا أي عمود مضاف**، وقيد `count_date UNIQUE` موجود.
- **المتوقع يطابق الحساب اليدوي من `transactions` تماماً**: الكاش `500 + (200 − 100 + 150) = 750` والفيزا `150 − 0 + 90 = 240`، محسوبان بالسكربت من صفوف الدفتر نفسها لا من أرقام مكتوبة مسبقاً، ومقارَنان بنص الـ DOM الفعلي. وصف الدفتر المؤرَّخ أمس مستثنى، وجرد أمس يرى فاتورته وحدها (50) ولا يرى حركة اليوم إطلاقاً.
- **تسليم الصيانة زاد الكاش المتوقع ولم يطرحه** — فحص صريح لقرار الإشارة الموثَّق أعلاه.
- **السحب يقلّل الكاش المتوقع فوراً بالواجهة** بدون إعادة تحميل (`750 → 630 → 600` بسحبتين)، **والفيزا لا تتأثر** (تبقى 240)؛ السحبتان صفّان مستقلان مربوطان بصف اليوم، والملاحظة الفارغة انحفظت `NULL`. سحب بصفر مرفوض بالواجهة، وسحب سالب مرفوض بالباك اند مباشرة عبر الجسر، وكلاهما لم يكتب أي صف.
- **الفرق يُحسب صح ويمنع الحفظ بدون ملاحظة**: فرق كاش `−30` وفرق فيزا `0`، ظهور التحذير البصري، تلوّن بطاقة الكاش وحدها بلون الخطر، وتعليم حقل الملاحظة كمطلوب. الضغط على الحفظ بلا ملاحظة **لم يفتح حتى مودال التأكيد** ولم يكتب شيئاً؛ والنداء المباشر على `dailyCash:closeDay` بملاحظة مسافات فقط رُفض بنفس الرسالة العربية.
- **الإقفال يمر عبر `ConfirmDialog`**: لا شيء يُكتب قبل التأكيد؛ وبعده انحفظ الصف بـ `expected_cash=600`, `expected_visa=240`, `actual_cash=570`, `difference_cash=−30`, `difference_visa=0`, الملاحظة، و`closed_by` من المستخدم المسجَّل دخوله فعلاً.
- **يوم واحد = صف واحد بالضبط** رغم تعدد الحفظات قبل الإقفال (كاش افتتاحي + سحبتان + إقفال).
- **بعد الإقفال**: السحب وتعديل الكاش الافتتاحي وإعادة الإقفال كلها مرفوضة بنفس الرسالة، والصف المحفوظ لم يتغيّر؛ والواجهة تعرض المحفوظ للقراءة فقط بعد اختفاء كل النماذج وبلا أي شريط خطأ معلّق.
- **يوم بلا حركة** يرجع أصفاراً بلا سحوبات و`count === null`، **وقراءته لم تنشئ له صفاً**؛ وتاريخ بصيغة غير صالحة مرفوض برسالة عربية.
- **دليل بصري**: لقطتا شاشة فعليتان (أعلى الصفحة وأسفلها) على نافذة مرئية — `win.show()` قبل `capturePage` لأن اللقطة على نافذة مخفية ترجع آخر إطار مرسوم لا الحالة الحالية.

**`e2e-temp.cjs` أُعيد تشغيله بعد هذه الوحدة: 91/91 لا يزال ناجحاً** (الوحدة لمست `ipc/index.ts` و`preload/index.ts` المشتركين، فالتأكد من عدم انكسار المسجَّل سابقاً جزء من التحقق).

## Backup System
نظام النسخ الاحتياطي لقاعدة البيانات: نسخة تلقائية يومية عند الإقلاع، نسخة تلقائية إضافية بعد إقفال الجرد، وزر نسخ يدوي. كل تشغيل ينسخ إلى مقصدين مستقلين: مجلد محلي ووجهة ثانوية/OneDrive. شاشة الإعدادات تدعم أيضاً تصدير ملف قاعدة كامل واستيراد ملف مع تحقق ونسخة أمان وإعادة تشغيل.

الفكرة بسطر واحد: صاحب المحل ما بيقدر يخسر بياناته لأن التطبيق نفسه بيعمل النسخة بلا ما يتذكرها حدا، وكل محاولة — نجحت أو فشلت — مكتوبة بصف يقدر يشوفه بالواجهة.

### `backups_log` — الأعمدة الفعلية
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `backup_type` | TEXT NOT NULL CHECK(`'auto'`/`'manual'`) | من المخطط الأصلي. `auto` = النسخة اليومية عند الإقلاع، `manual` = ضغطة زر "نسخ الآن" |
| `location` | TEXT NOT NULL | **المقصد** (`'local'` أو `'onedrive'`) **لا مسار الملف**. عمود من المخطط الأصلي واسمه العام كان يحتمل المعنيين، فحُسم لصالح المقصد لأنه `NOT NULL` ولازم يكون له قيمة حتى بصف الفشل — بينما مسار الملف غير موجود أصلاً عند الفشل |
| `status` | TEXT NOT NULL CHECK(`'success'`/`'failed'`) | من المخطط الأصلي، **لكل مقصد على حدة** لا للتشغيل ككل |
| `file_path` | TEXT | **عمود مضاف** — المسار الكامل لملف النسخة عند النجاح، `NULL` عند الفشل |
| `error_message` | TEXT | **عمود مضاف** — رسالة عربية تشرح سبب الفشل، `NULL` عند النجاح |
| `created_at` | TEXT NOT NULL DEFAULT datetime('now') | يُعرض بـ `formatDateTime`، وهو مرجع فحص "نسخة اليوم" عبر `date(created_at) = date('now')` |

**العمودان المضافان دخلا بالطريق الإلزامي كاملاً**: تعريف الجدول في `schema.sql` (للقواعد الجديدة) **و**سطران في `ADDED_COLUMNS` بـ `migrate.ts` (للقواعد القائمة)، وكلاهما nullable فالإضافة آمنة. **ولم يُضَف قيد `CHECK` على `location`** رغم أن قيمه محصورة بقيمتين: `ALTER TABLE ADD COLUMN` لا يستطيع إضافة `CHECK` لقاعدة قائمة، فإضافته في `schema.sql` وحده كانت ستجعل القواعد الجديدة تفرض قيداً لا تفرضه القديمة — انحصار القيم مضمون بالكود (`BackupDestination`) بدل القيد. لم تُلمس `helpers.ts` لأن الوحدة لم تُضِف أي قيد `UNIQUE`.

**قاعدة ثابتة: كل تشغيل = صفّان بالضبط**، واحد لكل مقصد، مهما كانت النتيجة. لا يوجد تشغيل يخلّف صفاً واحداً.

### Design decisions (read before changing anything here)

| القرار | السبب |
|---|---|
| **🔒 استقلالية المقصدين: فشل OneDrive لا يلغي نجاح النسخة المحلية** | المقصدان يُنفَّذان في `try/catch` منفصلين داخل `runBackup`، وكل واحد يكتب صفه الخاص. غياب OneDrive (غير مثبَّت/غير مسجَّل دخول) حالة **متوقعة** تُسجَّل كفشل **بهذا المقصد تحديداً** برسالة عربية، لا استثناء عام يوقف النسخ المحلي. والأهم: **`backup:runNow` يرجع `success: true` رغم فشل OneDrive** — نجاح غلاف `IpcResult` هنا يعني "التشغيل تم" لا "المقصدان نجحا"، والواجهة تقرأ حالة كل مقصد على حدة وتُظهر توست نجاح وتوست خطأ معاً. لو رُفع فشل OneDrive كاستثناء لصار نجاح المحلي مخفياً خلف رسالة فشل واحدة. |
| **`db.backup(path)` من better-sqlite3، لا نسخ ملف خام** | القاعدة تعمل بوضع WAL (`connection.ts`). نسخ `shop.db` وحده ينتج ملفاً ناقصاً (آخر المعاملات لا تزال في `-wal`)، ونسخ الثلاثة (`db`/`-wal`/`-shm`) ينتج لقطة **غير متسقة** لأنها تُنسخ في لحظات مختلفة والكتابة جارية. `db.backup` هي الطريقة الموثَّقة للحصول على نسخة متسقة أثناء تشغيل قاعدة WAL — تمر على صفحات القاعدة بلقطة واحدة وترجع `Promise`. مُتحقَّق منه فعلياً: صف كُتب **قبل** النسخة موجود داخلها، وصف كُتب **بعدها** غير موجود. |
| **النسخة الناتجة تُحوَّل لوضع `DELETE` وتُفحص بـ `integrity_check` فور إنشائها (`finalizeAndVerify`)** | `db.backup` تنسخ الصفحات كما هي فترث النسخة وضع WAL، ما يعني أن أول فتح لها يولّد `-wal` و`-shm` بجانبها — وملف نسخة احتياطية يجب أن يكون **ملفاً واحداً مكتفياً بذاته** يُنسخ على OneDrive أو فلاشة بلا مرافقات. التحويل لا يؤثر على الاستعادة لأن `connection.ts` يضبط WAL بنفسه عند فتح `shop.db`. و`integrity_check` يجعل النسخة **تتحقق من نفسها**: نسخة تالفة تُسجَّل فشلاً صريحاً بدل أن تبقى "ناجحة" حتى يوم الحاجة إليها. وأي فشل في هذه المرحلة (أو في `db.backup` نفسها) **يحذف الملف الناقص** قبل رمي الخطأ، فلا يبقى في مجلد النسخ ملف باسم وحجم صحيحين يبدو نسخة صالحة والسجل يقول إنه فشل. |
| **نسخة OneDrive نسخٌ خام (`copyFileSync`) للملف المحلي، لا `db.backup` ثانية** | الملف المحلي بعد `finalizeAndVerify` لقطة ثابتة لا أحد يكتب عليها وبلا `-wal`، فالنسخ الخام آمن هنا وأسرع ويضمن تطابق الملفين بايت ببايت. الفرق الجوهري: نسخ خام لملف **حي** خطأ، ونسخ خام للقطة **جاهزة** صحيح. |
| **🐛→✅ (يوم 8) `copyToOneDrive` صارت تمرّ باسم الوجهة عبر `uniqueFilePath` كمان، لا `path.join` خام بالاسم المحلي** | خلل كامن سابق انكشف أثناء تشديد `backup-verify.cjs`: تشغيلات يدوية متتالية سريعة (نفس الثانية) تجعل `pruneOldBackups` يحذف ملفاً محلياً قديماً **أثناء** الحلقة نفسها، فيتحرَّر اسمه، وتشغيل لاحق بنفس الثانية يأخذ **نفس الاسم** محلياً. بلا حماية بجهة OneDrive، هذا الاسم المُعاد استخدامه كان يدعس صمتاً على ملف OneDrive **أقدم** صفه لسا موجود بـ`backups_log` (لسا ما اتنظَّف)؛ وحين يتنظَّف ذاك الصف القديم لاحقاً يُحذف الملف الفعلي - الذي صار محتواه الآن نسخة **أحدث** يُفترض الاحتفاظ بها - فتختفي نسخة "محتفَظ بها" من القرص صمتاً رغم أن صفها بالسجل سليم تماماً. نفس حل الجهة المحلية بالضبط: لا تكتفِ باسم مطابق للملف المحلي، بل تحقّق من عدم وجوده أولاً بمجلد الوجهة. |
| **فشل النسخة المحلية يُسجَّل معه صف OneDrive فاشل بسبب صريح** | نسخة OneDrive نسخةٌ من الملف المحلي، فبلا ملف محلي لا شيء يُنسخ. يُكتب الصف رغم ذلك (`ما انعملت نسخة OneDrive لأن النسخة المحلية نفسها فشلت`) حفاظاً على قاعدة "كل تشغيل صفّان"، وحتى لا يختفي المقصد من السجل بصمت فيظن القارئ أنه لم يُحاوَل. |
| **معيار "نسخة اليوم موجودة" = نسخة **محلية** **تلقائية** ناجحة اليوم** | لو اشتُرط نجاح OneDrive أيضاً، لصار جهاز بلا OneDrive يعيد النسخ كل إقلاع بلا فائدة. ولو أُسقط شرط `backup_type='auto'` لصارت نسخة يدوية واحدة تُلغي النسخة التلقائية لليوم. `date('now')` هو نفس مرجع التاريخ في كل المشروع. |
| **اسم الملف بالثانية + لاحقة رقمية عند التعارض (`uniqueFilePath`)** | الطابع الزمني بدقة الثانية يعني أن نسختين في الثانية نفسها (ضغط "نسخ الآن" مرتين بسرعة) كانتا ستدعسان بعضهما بصمت فيبقى صفّان بالسجل يشيران لملف واحد. اللاحقة (`...-1.db`) تضمن أن كل صف له ملفه. |
| **رسالة الفشل المخزَّنة عربية للمستخدم لا نص تقني** | جدول السجل معروض بالواجهة مباشرة، فتُطبَّق قاعدة `helpers.ts` نفسها: رسائل `BusinessError` تُحفظ كما هي، وأي خطأ غير متوقع يُحفظ برسالة عامة ويُطبع خاماً في `console.error` للفني. |
| **`electron/main/backup.ts` منفصل عن `ipc/backup.ipc.ts`** | المنطق يُستدعى من مسارين: قناة IPC يدوية **و**الإقلاع التلقائي في `index.ts` — و`ipcMain.handle` لا يمكن مناداته من موديول آخر في الـ main process. نفس نمط `electron/main/utils/warranty.ts`: المنطق القابل لإعادة الاستخدام خارج `ipc/`، وملف `ipc/` غلاف رفيع فوقه بلا أي منطق نسخ. |
| **🔁 (يوم 7) سياسة تنظيف (`pruneOldBackups`) — حذف ملف لا حذف صف** | كانت الملفات تتراكم بلا حد بـ`userData/backups` وOneDrive (فجوة موثَّقة سابقاً بـ"Recommended Next Steps"). بعد كل تشغيل ناجح، يحتفظ كل مقصد بآخر `retentionCount()` (افتراضياً 30) نسخة ناجحة على القرص **لحاله** — نفس استقلالية المقصدين بكل مكان آخر بالملف. الأقدم من ذلك: يُحذف ملفها الفعلي (`fs.rmSync`)، ويُصفَّر `file_path` بصفها بـ`backups_log` إلى `NULL` — **الصف نفسه يبقى** كأرشيف (القرار الصريح بين "حذف الصفوف أو إبقائها كسجل" المطروح سابقاً: أُبقيت). `backup:getHistory`/شاشة الإعدادات أصلاً يتعاملان مع `file_path: null` (نفس حالة صف فاشل) فما احتاج الأمر أي تعديل بالواجهة. أي خطأ حذف (ملف مقفول...) يُبلَع ويكمل للصف التالي - تنظيف "أفضل جهد" لا يجوز أن يُفشل نسخة اليوم. |
| **🔁 (يوم 8) مساران مخصَّصان يدوياً من شاشة الإعدادات (`backup_local_dir`/`backup_onedrive_dir` بجدول `settings`)** | كانت النقطة المفتوحة الوحيدة المتبقية بـ"Recommended Next Steps": مستخدم نقل مجلد OneDrive لمسار غير قياسي بلا ضبط متغيّر بيئة كان يرى النسخة المحلية تنجح وOneDrive يفشل دائماً. كل مقصد له الآن مفتاح `settings` اختياري يُقرأ لحظة كل نسخة (`localBackupsDir(db)`/`oneDriveTargetDir(db)`) — لو موجوداً يُستخدم **مباشرة كمسار الحفظ نفسه بلا مجلد فرعي إضافي** (بعكس الافتراضي: `userData/backups` محلياً، و`<OneDrive>/FatoohElectronics/backups` للمقصد الآخر)، لأنه المسار الذي اختاره المستخدم صراحةً كوجهة. مجلد مخصَّص محذوف من القرص لاحقاً (قرص خارجي انفصل مثلاً) يُسجَّل **فشلاً واضحاً** (`assertExistingDirectory`) لا إعادة إنشاء مجلد فارغ بصمت بمسار قد يكون غير مقصود. `FATOOH_ONEDRIVE_DIR` (تجاوز الاختبار) يبقى له **الأولوية القصوى** فوق الإعداد المخصَّص، فسكربت التحقق يبقى يعمل بلا أي تغيير بمنطقه. |
| **🔁 (يوم 8) نسخة تلقائية إضافية تُطلَق فور إقفال جرد اليوم، بمعزل عن `hasSuccessfulAutoBackupToday`** | النسخة التلقائية عند الإقلاع تصير صباحاً غالباً **قبل** أي بيع/صيانة، فلا تحمي فعلياً حركة اليوم. `dailyCash:closeDay` (`electron/main/ipc/dailyCash.ipc.ts`) صار يستدعي `runBackup(db, 'auto')` مباشرة (بلا `await`، أخطاؤها مبلوعة بالكامل) فور نجاح الإقفال — **بلا** المرور بـ`runAutoBackupIfNeeded`/`hasSuccessfulAutoBackupToday`، لأن `assertNotClosed` أصلاً يمنع إقفال نفس اليوم مرتين، فهذا الاستدعاء يصير مرة واحدة بالضبط لكل يوم يُقفل بغض النظر عن نسخة الإقلاع. النتيجة: يوم فيه إقفال جرد قد يحمل **صفّين auto** بـ`backups_log` (إقلاع + إقفال)، وهذا مقصود لا خطأ. |

### `electron/main/backup.ts`
- **مسار النسخ المحلي**: `app.getPath('userData')/backups/` دائماً — حتى في وضع التطوير حيث `shop.db` في جذر المشروع (`connection.ts` يفرّق بين المسارين بـ `app.isPackaged`)، لأن `userData` هو المجلد المضمون بقاءه بعد التحديث أو إعادة التثبيت. اسم الملف: `shop-backup-YYYY-MM-DD_HH-mm-ss.db` بالتوقيت المحلي.
- **مسار OneDrive**: يُجرَّب بالترتيب `%OneDrive%` ← `%OneDriveConsumer%` ← `%OneDriveCommercial%` ← `os.homedir()/OneDrive`، وأول مسار **موجود فعلاً كمجلد** يفوز؛ وإلا `BusinessError` برسالة عربية. النسخة تُوضع في مجلد فرعي خاص بالتطبيق: `<OneDrive>/FatoohElectronics/backups/` (بالإنجليزية عمداً لتفادي مشاكل ترميز أسماء المجلدات في مزامنة OneDrive).
  - **`FATOOH_ONEDRIVE_DIR`**: متغيّر بيئة يتجاوز كل المرشحين ويصير المسار الوحيد بلا رجوع — موجود **للتحقق فقط** (نفس سابقة `AUTH_LOCKOUT_DURATION_MS` في `auth.ipc.ts`)، ليتمكن سكربت التحقق من محاكاة وجود OneDrive وغيابه. يُقرأ لحظة كل استدعاء لا لحظة الاستيراد، فيمكن تغييره بين تشغيل وآخر. غير مضبوط في الإنتاج.
- **`runBackup(db, type)`** → `BackupRunResult { type, local, onedrive, history }` — نقطة الدخول الوحيدة، يستدعيها المساران اليدوي والتلقائي. يعيد السجل المحدَّث ضمن النتيجة فلا يحتاج الـ renderer نداءً ثانياً بعد "نسخ الآن". بعد تسجيل صفّي المقصدين، يستدعي `pruneOldBackups(db, destination)` لكل مقصد **نجح فقط** — انظر سطر التنظيف بجدول Design decisions أعلاه.
- **`pruneOldBackups(db, destination)`** — يحذف ملفات النجاحات الأقدم من `retentionCount()` (`FATOOH_BACKUP_RETENTION_COUNT` تجاوز **للتحقق فقط**، نفس نمط `FATOOH_ONEDRIVE_DIR`) ويصفّر `file_path` لصفوفها. لا يُصدَّر لـ`preload` - داخلي بالكامل لـ`backup.ts`.
- **`getBackupHistory(db, limit?)`** → `BackupHistory { entries, lastLocalSuccessAt, lastOneDriveSuccessAt }`. الافتراضي 10 والحد الأقصى 200. **"آخر نجاح" يُقرأ باستعلام مستقل على الجدول كله لا من `entries` المقصوصة**، وإلا اختفى "آخر نسخة ناجحة" من الواجهة لمجرد أن آخر عشر محاولات كلها فاشلة.
- **`hasSuccessfulAutoBackupToday(db)`** و**`runAutoBackupIfNeeded(db)`** — الثانية تغطي نسخة الإقلاع اليومية. مسار الإقفال يستدعي `runBackup(db, 'auto')` مباشرةً لأنه نسخة ثانية مقصودة لنهاية الجلسة، لا إعادة استخدام لشرط نسخة الإقلاع.
- **🔁 (يوم 8) `getBackupPathsConfig(db)`** → `BackupPathsConfig { local, onedrive }` — قراءة صرفة لحالة مساري الوجهتين الحاليين (المسار المخصَّص المحفوظ إن وُجد، المسار الفعلي، ورسالة عربية إن تعذّر الوصول له حالياً)، بلا تنفيذ أي نسخة. **`setBackupDestinationDir(db, destination, dir)`**/**`clearBackupDestinationDir(db, destination)`** — حفظ/مسح المسار المخصَّص بجدول `settings` (`backup_local_dir`/`backup_onedrive_dir`)؛ لا تحقق من وجود المجلد بالحفظ لأنه جاء من `dialog.showOpenDialog` أصلاً، والتحقق الفعلي وقت الاستخدام.
- يصدّر `BackupType`, `BackupDestination`, `BackupStatus`, `BackupLogEntry`, `BackupAttemptResult`, `BackupHistory`, `BackupRunResult`, `BackupPathsConfig` — مستوردة ومُعاد تصديرها من `preload/index.ts`.

### `electron/main/ipc/backup.ipc.ts`
غلاف رفيع بسبع قنوات، مسجَّل عبر `registerBackupIpc(db)` في `ipc/index.ts`:
- **`backup:runNow()`** → `BackupRunResult` — نسخة يدوية فورية (`type = 'manual'`).
- **`backup:getHistory(limit?)`** → `BackupHistory` — قراءة صرفة.
- **🔁 (يوم 8) `backup:getPathsConfig()`** → `BackupPathsConfig` — قراءة صرفة لحالة مساري الوجهتين.
- **🔁 (يوم 8) `backup:chooseDestinationDir(destination)`** → `BackupPathsConfig` — القناة الوحيدة هنا التي تلمس `dialog` (نفس نمط `reports:exportPdf`/`exportExcel`): تفتح `dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })`، وتحفظ المسار المختار عبر `setBackupDestinationDir` إن لم يُلغَ الحوار.
- **🔁 (يوم 8) `backup:resetDestinationDir(destination)`** → `BackupPathsConfig` — يمحي المسار المخصَّص فيرجع المقصد لسلوكه الافتراضي.
- **`backup:exportToFile()`** → `FilePickerResult` — يفتح حوار حفظ ويستخدم `db.backup()` لإنشاء ملف مستقل مع `integrity_check`.
- **`backup:importFromFile()`** → `FilePickerResult` — يفتح حوار ملف، يتحقق من SQLite والجداول الأساسية، يأخذ نسخة أمان، يستبدل `shop.db`، ثم يعيد تشغيل التطبيق. المنطق الفعلي في `electron/main/restore.ts`.

### الإقلاع التلقائي — `electron/main/index.ts`
`createWindow()` صارت ترجع `BrowserWindow` بدل `void`، وتُستدعى `runAutoBackupIfNeeded(db)` من `win.webContents.once('did-finish-load')` **بلا `await`** — فلا تؤخّر الإقلاع ولا تؤجّل ظهور الواجهة. التسجيل على النافذة الأولى فقط (خارج `createWindow`) حتى لا يعيد حدث `activate` تشغيله بلا داعٍ.

### Frontend — قسم "النسخ الاحتياطي" بشاشة `/settings` (`src/pages/Settings/Settings.tsx`)
**🔁 تحديث (يوم 8): انتقل من مودال الشريط الجانبي لقسم داخل شاشة إعدادات حقيقية.** القرار الموثَّق سابقاً (مودال لا صفحة، لأن "لا توجد شاشة إعدادات بالمشروع أصلاً") انتفى شرطه: أُضيفت شاشة `/settings` (انظر قسم **Settings Page** أدناه) تجمع الحساب (خروج + تغيير كلمة السر) والنسخ الاحتياطي معاً - فعاد النسخ الاحتياطي لمكانه الطبيعي كقسم إعدادات نظام لا بند تنقّل مستقل ولا مودال منفصل. `src/components/BackupModal.tsx`/`.css` والزر `sidebar__backup` **حُذفا بالكامل**؛ منطق العرض (البطاقتان، جدول المحاولات، أزرار النسخ) انتقل كما هو لملف الصفحة الجديد مع إبقاء كل أصناف CSS (`backup__*`) بلا تغيير حتى لا يلزم تحديث أي مكان آخر بالمشروع كان يعتمد عليها (أهمها `backup-verify.cjs`).

- مبني فوق `Badge` المشترك فقط الآن (لا `Modal`، لأنه قسم صفحة لا نافذة منبثقة) — **لا مكوّن جديد يكرر موجوداً**. الإشعارات عبر `useToast`، وكل التواريخ عبر `formatDateTime`، وفك `IpcResult` عبر `unwrapOrThrow`، وكل الألوان من متغيرات `theme.css` (**لم يُضَف أي متغيّر لون جديد**).
- **بطاقتان**: آخر نسخة محلية ناجحة وآخر نسخة OneDrive ناجحة — **كل مقصد لحاله**، فيظهر فوراً أن المحلي شغّال حتى لو OneDrive متوقف.
- **زر "نسخ الآن"** بحالة تحميل (`جارٍ النسخ...` + `disabled`)، ويحدّث الجدول من نتيجة النداء نفسه.
- **🔁 (يوم 8) "مواقع الحفظ"**: صف لكل مقصد (`backup-paths__row`) بمساره الفعلي الحالي، شارة "مخصَّص" إن وُجد إعداد يدوي محفوظ، تحذير نصي إن تعذّر الوصول للمسار حالياً، وزرَّي "اختيار مجلد..." (`backup:chooseDestinationDir`) و"إرجاع للافتراضي" (`backup:resetDestinationDir`، يظهر فقط إن وُجد مخصَّص). `backup:chooseDestinationDir` هي القناة الوحيدة هنا التي تفتح حواراً حقيقياً بنظام التشغيل، فما بينقدر أي سكربت تحقق آلي يضغطها — `backup-verify.cjs` يختبر بدلاً منها الدوال الصرفة (`setBackupDestinationDir`/`clearBackupDestinationDir`) مباشرة من موديول `backup.ts`، والقناتين الأخريين (`getPathsConfig`/`resetDestinationDir`) عبر `window.api` كالعادة.
- **جدول آخر 10 محاولات**: التاريخ والوقت / النوع (تلقائي-يدوي) / الوجهة (محلي-OneDrive) / الحالة بـ `Badge` (`success` أو `danger`). **سبب الفشل يُعرض بسطر بعرض الجدول كله تحت صفه** (`backup__error-row`) لا في عمود خامس ضيق: هو النص الوحيد الطويل والوحيد الذي يجب أن يُقرأ كاملاً، وعمود خامس كان يضغط بقية الأعمدة أو يُخرج شريط تمرير أفقي. الحاوية `backup__table-wrap` (`overflow-x: auto`) هي بديل `.modal__body` القديم بعد إزالة المودال.
- **استيراد/تصدير قاعدة البيانات**: قسم مستقل تحت النسخ الاحتياطي. الاستيراد يمر عبر `ConfirmDialog` برسالة استبدال كامل قبل فتح اختيار الملف.
- `src/types/backup.ts` — نسخة الـ renderer من الأشكال (بما فيها `BackupPathsConfig` المضافة يوم 8)، مكرَّرة عن قصد لنفس سبب `src/types/dailyCash.ts`. و`BackupLog` في `src/types/models.ts` (مرآة المخطط) حُدِّث بالعمودين الجديدين و`BackupDestination`.

### Test coverage
**`backup-verify.cjs` (جذر المشروع) — سكربت تحقق يدوي بنفس بنية `dailycash-verify.cjs`** (تطبيق Electron فعلي، نفس `out/preload/index.js` و`out/renderer/index.html` المبنيين، نفس `runMigrations`/`registerIpcHandlers`/`backup.ts` من الكود المصدري، قاعدة بيانات ملف مؤقتة لا تلمس `shop.db`). يُحوَّل `app.getPath('userData')` لمجلد مؤقت عبر `app.setPath` فلا يلوّث بيانات التطبيق الحقيقية، ويُحاكى OneDrive بمجلدين عبر `FATOOH_ONEDRIVE_DIR`: واحد موجود وآخر غير موجود.

التشغيل (بعد `npm run build`): `./node_modules/.bin/electron ./backup-verify.cjs` — النتيجة **66/66 ناجح** (49 أصلية + 6 لسياسة التنظيف يوم 7 + 11 يوم 8: مسارات مخصَّصة من الإعدادات ونسخة الإقفال التلقائية). فحص التنقّل (القسم 4) يضغط بند "الإعدادات" بالشريط الجانبي بدل زر `sidebar__backup` القديم المحذوف.

أهم ما أثبته على الواجهة وقاعدة البيانات والملفات الفعلية معاً:
- **أعمدة `backups_log` الفعلية** بعد المايغريشن تطابق الموثَّق أعلاه بلا عمود زائد، والعمودان الجديدان nullable. وقاعدة **قديمة** أُنشئ فيها الجدول بتعريفه الأصلي (بلا العمودين) أخذتهما فعلاً عبر `ADDED_COLUMNS` — أي أن الفخ الموثَّق في "Adding a column to an existing table" مُختبَر لا مفترَض.
- **نسخة تلقائية عند إقلاع وهمي**: صفّان `auto` ناجحان، ملفان فعليان في المجلدين، **متطابقان بايت ببايت**، والصفوف تحمل `file_path` و`error_message = NULL`. وإقلاع ثانٍ بنفس اليوم **لم يشغّل نسخة ثانية ولم يكتب أي صف**.
- **ملف النسخة قاعدة SQLite سليمة لا بايتات**: يُفتح بـ `better-sqlite3`، `integrity_check = ok`، كل جداول المخطط موجودة، وصف كُتب **قبل** النسخة موجود داخلها **رغم وضع WAL وبلا أي ملف `-wal` مرافق**، وصف كُتب **بعدها** غير موجود. ووضع journal للنسخة `delete` لا `wal`، ومجلد النسخ يحوي ملفات `.db` فقط **حتى بعد فتح النسخة** — أثر `finalizeAndVerify` مباشرة.
- **نسخة يدوية بالضغط الفعلي على الزر بالواجهة** (فتح المودال من `.sidebar__backup` ثم ضغط "نسخ الآن"): صفّان `manual` ناجحان، **ملف جديد مستقل لم يدعس ملف النسخة التلقائية**، والملف سليم ويحوي الصف الذي كُتب بعد النسخة التلقائية، وتوست نجاح لكل مقصد.
- **محاكاة غياب مسار OneDrive**: **النسخة المحلية نجحت وانسجّلت وملفها سليم**، وفشل OneDrive انسجّل بصفه وحده برسالة `ما لقينا مجلد OneDrive على الجهاز...` وبلا `file_path`، ولم يُكتب أي ملف في مجلد OneDrive السابق. وعلى الواجهة: شارة "فاشلة" مع سبب الفشل بسطره الكامل + شارة "ناجحة" للمحلي **في التشغيل نفسه**، وتوست خطأ وتوست نجاح معاً. و**`backup:runNow` أرجع `success: true` رغم فشل OneDrive** — فحص صريح لقرار استقلالية المقصدين على مستوى العقد.
- **"آخر نجاح" لكل مقصد يُقرأ من الجدول كله**: بعد الفشل بقي `lastOneDriveSuccessAt` مثبَّتاً على صف النجاح اليدوي السابق بالضبط، بينما تقدّم `lastLocalSuccessAt` لصف النجاح المحلي الجديد.
- **فشل OneDrive المتكرر لا يلغي اعتبار النسخة التلقائية اليومية منجَزة** (المعيار نسخة محلية تلقائية ناجحة).
- **الاتجاه المعاكس أيضاً — فشل النسخة المحلية نفسها** (بتحويل مجلد النسخ لمسار مستحيل بينما OneDrive متوفر): انكتب صفّان لا صف واحد، صف المحلي فاشل برسالة عامة بالعربي **بلا أي نص تقني مسرَّب** (`ENOTDIR` ظهر في `console.error` وحده)، وصف OneDrive فاشل بسبب صريح `ما انعملت نسخة OneDrive لأن النسخة المحلية نفسها فشلت`، ولم يُكتب أي ملف في OneDrive رغم توفره، **ولم يبقَ ملف يتيم في مجلد النسخ المحلي**.
- **المجموع النهائي 10 صفوف من خمس تشغيلات، وكل تشغيل صفّان** — لا تشغيل خلّف مقصداً بلا صف.
- **لا تمرير أفقي في المودال** حتى مع أطول رسالة فشل، **ولقطة شاشة فعلية** للمودال على نافذة مرئية.

**تحقّق إضافي على التطبيق الحقيقي**: شُغِّل التطبيق المبني فعلياً (`electron .`) على جهاز فيه OneDrive حقيقي، فكتب عند الإقلاع صفّي `auto` ناجحين، وملفاً في `%APPDATA%/electronics-shop/backups/` وآخر في `C:\Users\<user>\OneDrive\FatoohElectronics\backups\` — أي أن كشف مسار OneDrive الحقيقي (بلا أي تجاوز بيئي) والربط في `index.ts` يعملان فعلاً لا في المحاكاة فقط. الملف الناتج `integrity_check = ok` و`journal_mode = delete`.

**`e2e-temp.cjs` و`dailycash-verify.cjs` أُعيد تشغيلهما بعد هذه الوحدة: 91/91 و45/45 لا يزالان ناجحين** (الوحدة لمست `ipc/index.ts` و`preload/index.ts` و`MainLayout` المشتركين).

**🔁 (يوم 7) إضافة سياسة التنظيف — 6 فحوص جديدة بنفس `backup-verify.cjs`**: `FATOOH_BACKUP_RETENTION_COUNT=3` ثم ثلاث نسخ يدوية إضافية فوق الأربع الناجحة الموجودة أصلاً. أثبتت: بالضبط 3 ملفات متبقية فعلياً على القرص لكل مقصد (محلي وOneDrive **مستقلَّين**، نفس نتيجة 3 لكليهما رغم عدد نجاحات سابق مختلف)؛ صفوف `backups_log` **لم تُحذف** (العدد الكلي زاد بالضبط 6 = 3 تشغيلات × مقصدين، ما نقص)؛ الصفوف المتبقية ضمن الحد `file_path` فيها غير `NULL` والباقي `NULL`؛ و`backup:getHistory` يرجع طبيعياً على صف مُنظَّف بلا أي كسر.

## Users Module — أُضيفت يوم 7، **أُزيلت يوم 8 بطلب صريح**
كانت هذه شاشة كاملة لإدارة حسابات الدخول (`/users`: إضافة/تفعيل/تعطيل حساب، `electron/main/ipc/users.ipc.ts`، `src/types/users.ts`، `users-verify.cjs`). أُزيلت بالكامل - لا `Route`، لا قناة IPC، لا جدول جديد كان أصلاً (كانت كلها فوق `users` الموجود من أول يوم، فلا شيء بالمخطط يحتاج تراجعاً). الحساب الوحيد الموجود اليوم هو المزروع بـ `migrate.ts` (`SEED_PASSWORD`)، ولا واجهة لإضافة حساب ثانٍ.

**ما بقي من إرثها**:
- `auth.ipc.ts`'s `login()` ما زالت تتحقق من *كل* الحسابات الفعّالة (`WHERE is_active = 1`, بلا `LIMIT 1`) لا حساب واحد فقط - لم يُرجَع هذا التعديل، لأنه صحيح ومُختبَر بغض النظر عن وجود شاشة إدارة: لو أُضيف حساب ثانٍ يدويًا لقاعدة البيانات مستقبلاً، الدخول سيتحقق منه بشكل صحيح فورًا. راجع تعليق "تعدد المستخدمين" أعلى `login()` بالكود.
- **`users:changePassword` انتقلت إلى `auth:changePassword(id, newPassword)`** بنفس `auth.ipc.ts` - قناة واحدة فقط تغيّر كلمة سر *الحساب الحالي* (لا حساب آخر تختاره، بعكس الشاشة القديمة)، تستهلكها شاشة الإعدادات حصراً - انظر قسم **Settings Page**.
- **`ChangePasswordModal.tsx`** انتقل مع تعديل بسيط إلى `src/pages/Settings/components/` (بدل `src/pages/Users/components/`)، ويستدعي `auth:changePassword` بدل `users:changePassword`. `NewUserModal.tsx` (إضافة حساب) **حُذف بلا بديل** - لا شاشة تحتاجه بعد إزالة `/users`.

## Settings Page (يوم 8)
أول شاشة إعدادات حقيقية بالمشروع، بمسار `/settings` (`src/pages/Settings/Settings.tsx` + `.css`) - بند ثامن وأخير بـ`NAV_ITEMS`. تجمع **الحساب** و**النسخ الاحتياطي** و**استيراد/تصدير قاعدة البيانات**.

- **قسم الحساب**: اسم الحساب الحالي (`useAuth().user?.full_name`)، زر "تغيير كلمة السر" يفتح `ChangePasswordModal` (`src/pages/Settings/components/`، `user={user}` مباشرة من `useAuth()` - `AuthUser` بحقلين فقط يطابق شكل `ChangePasswordModalProps.user` الأدنى)، وزر "تسجيل خروج" (نفس منطق `handleLogout` بـ `MainLayout.tsx`: `logout()` ثم `navigate('/login')`). التغيير الفعلي يمر عبر قناة **`auth:changePassword(id, newPassword)`** بـ `auth.ipc.ts` - انظر "Users Module" أعلاه لتفاصيل انتقالها من `users:changePassword` المحذوفة.
- **قسم النسخ الاحتياطي**: مطابق تماماً لما كان بـ `BackupModal.tsx` القديم (بطاقتان + زر نسخ فوري + جدول آخر 10 محاولات، بنفس أصناف CSS `backup__*`) مع إضافة "مواقع الحفظ" - انظر التفاصيل الكاملة بقسم **Backup System**.
- **قسم نقل البيانات**: تصدير لقطة SQLite سليمة إلى ملف يختاره المستخدم، واستيراد يستبدل كل البيانات بعد تأكيد صريح ويعيد تشغيل التطبيق. القناتان `backup:exportToFile` و`backup:importFromFile`، والمنطق في `electron/main/restore.ts`.
- **لا `Route` جديدة إلا `/settings` نفسها** بـ `App.tsx` (`lazy` مثل بقية الصفحات)، ولا تغيير على `ProtectedRoute`.
- زر الخروج السريع (`sidebar__logout`) بقي أيضاً بأسفل الشريط الجانبي كما كان - قرار واعٍ لسهولة الوصول من أي شاشة بلا المرور بشاشة الإعدادات كل مرة، رغم أن الإعدادات تحوي زر خروج مكافئ له.

### Test coverage
لا سكربت تحقق مستقل لهذه الشاشة - `backup-verify.cjs` (القسم 4 فصاعداً) هو من يغطّيها فعلياً: يتنقّل إليها عبر بند "الإعدادات"، ويتحقق من كل عناصرها (البطاقتان، زر النسخ، الجدول، ومسارات الحفظ المخصَّصة) - انظر "Test coverage" بقسم Backup System. **تغيير كلمة السر وتسجيل الخروج غير مُغطَّيين آليًا حالياً** - كانا يُختبَران سابقاً عبر `users-verify.cjs` (المحذوف مع Users Module، انظر أعلاه)؛ لو أراد الفريق تغطيتهما مجدداً، مرحلة جديدة تضغط "تغيير كلمة السر" بالإعدادات وتتحقق أن الدخول اللاحق يقبل الجديدة ويرفض القديمة، بنفس أسلوب الفحوص المحذوفة.

## Dashboard (الرئيسية)
شاشة `/dashboard` — أول شاشة يشوفها الموظف بعد الدخول، وهي **نظرة سريعة على يوم العمل الحالي فقط**: مبيعات اليوم، حالة جرد اليوم، تنبيهات المخزون، تنبيهات الصيانة، واختصارات للشاشات الأكثر استخدامًا.

**🔒 ما في أي قناة IPC ولا جدول قاعدة بيانات خاص بهذه الشاشة.** كل بياناتها تجي من قنوات كانت موجودة أصلاً لوحدات أخرى، والشاشة قراءة صرفة — لا تكتب شيئًا ولا تلمس `transactions`.

### Design decisions (read before changing anything here)

| القرار | السبب |
|---|---|
| **مبيعات اليوم من `dailyCash:getSummary(date).movement` لا من `sales:getInvoices`** | `movement` هو تفصيل حركة اليوم كما حسبه الباك اند من دفتر `transactions` (`salesCash`/`salesVisa` جاهزتان)، فأخذها منه يعني إن رقم الرئيسية **هو نفسه رقم شاشة الجرد بالضبط** بلا مصدر ثانٍ يمكن أن ينفصل عنه بصمت. جمع الفواتير بالواجهة كان بيصير حسابًا موازيًا لمعادلة موجودة أصلاً بالباك اند — نفس القاعدة اللي تمنع أي وحدة من إعادة اشتقاق مجاميع النقد بنفسها (انظر "The `transactions` Table"). |
| **الأعداد الأربعة = `.length` لقوائم راجعة من قنوات الفلترة الموجودة** | `inventory:getItems({ status })` و`maintenance:getRequests({ status })` تفلتران بالسيرفر أصلاً (`itemStatusCondition` و`status = ?`)، فطول القائمة الراجعة هو العدد المطلوب بلا قناة عدّ جديدة. القرار واعٍ: قناة `count` مخصصة كانت أخفّ على الشبكة نظريًا، لكنها قناة IPC جديدة + تعديل `preload/index.ts` + `global.d.ts` مقابل فرق غير محسوس بتطبيق محلي على SQLite. |
| **تاريخ اليوم مبني يدويًا (`YYYY-MM-DD`) لا `toISOString`** | نفس `todayLocal()` بـ `DailyCash.tsx` حرفيًا: `toISOString` تحوّل لـ UTC فينزاح اليوم بالمناطق الزمنية السالبة، فتعرض الرئيسية مبيعات يوم غير اليوم اللي بتعرضه شاشة الجرد. التكرار البسيط بين الشاشتين مقبول (دالة سطرين محلية بكل ملف) ولم تُستخرج لـ `src/utils/format.ts` لأنها ليست تنسيقًا. **التاريخ يُثبَّت بـ `useState(todayLocal)` مرة واحدة** فلا يعاد بناؤه بكل render ولا يُدخل الـ effect بحلقة. |
| **الخمس استدعاءات بـ `Promise.all` وحالة تحميل واحدة** | ما في اعتماد بين أي اثنين منها، فتشغيلها بالتتابع كان بيضاعف زمن فتح أول شاشة بعد الدخول بلا فايدة. وفشل أي واحد منها يسقط الشاشة كلها لحالة `لا يوجد نتائج` + توست خطأ عبر `useToast().showError` — نظرة سريعة ناقصة صامتة أسوأ من رسالة خطأ صريحة. |
| **رسالة إيجابية بدل بطاقتَي مخزون بصفرين** | بطاقتان بقيمة `0` بلونين تحذيريين بتشدّان النظر لتنبيه غير موجود. لما يكون العددان صفرًا تُعرض سطر واحد (`المخزون تمام - ...`) بلون النجاح. تنبيهات الصيانة **لا** تتبع هذا النمط عن قصد: "قيد التصليح" رقم تشغيلي مفيد حتى لو صفر، مش تنبيهًا. |
| **"جاهزة للتسليم" هي التنبيه المُبرَز بصريًا** | هي وحدها تعني **زبون مستني جهازه**، بعكس "قارب على الانتهاء" (شغل مشتريات يحتمل التأخير) و"قيد التصليح" (الوضع الطبيعي). الإبراز (حدّ + خلفية `color-mix` بلون النجاح + سطر تلميح) يظهر **فقط لما العدد > 0**، فلا يصير الإبراز دائمًا فيفقد معناه. |

### Frontend — `src/pages/Dashboard/Dashboard.tsx` / `.css`
مكوّن واحد بلا مكوّنات فرعية ولا تبويبات (الراوتر يعرّف `/dashboard` واحدًا، وما في إلا سياق واحد هون — نفس منطق `DailyCash.tsx`). كل الأرقام المالية عبر `formatCurrency`، والتاريخ المعروض عبر `formatDate(today, 'long')`، وفك `IpcResult` عبر `unwrapOrThrow`، والإشعارات عبر `useToast`، والتنقل عبر `useNavigate` من `react-router-dom`. حالة التحميل بنص `جارٍ التحميل...` وحالة الفشل بنص `لا يوجد نتائج` — نفس صياغة بقية الشاشات.

الكتل الخمس ومصدر بيانات كل واحدة:

| الكتلة | المعروض | المصدر |
|---|---|---|
| **1. مبيعات الجرد المفتوح** | بطاقتان: مبيعات كاش وفيزا للجلسة النشطة، وأصفار إن لم توجد جلسة | `dailyCash.getActiveSummary()?.movement` |
| **2. حالة الجرد** | `مفتوح` فقط عند وجود جلسة نشطة، وإلا `مُقفل` لآخر جلسة أو `لم يُفتح بعد` عند عدم وجود أي سجل | `dailyCash.getActiveSummary()` + `dailyCash.getLatestSummary()` |
| **3. تنبيهات المخزون** | بطاقتا عدد: "أصناف قاربت على الانتهاء" بـ `--color-warning`، "أصناف منتهية" بـ `--color-danger`؛ أو رسالة إيجابية واحدة لو العددان صفر. وزر "عرض المخزون" → `/inventory` | `inventory.getItems({ status: 'low' }).length` و`inventory.getItems({ status: 'out' }).length` |
| **4. تنبيهات الصيانة** | بطاقتا عدد: "طلبات جاهزة للتسليم" بـ `--color-success` (**مُبرَزة بحدّ وخلفية وسطر تلميح لما تكون > 0**)، "طلبات قيد التصليح" بلون محايد (`--color-text-muted`). وزر "عرض طلبات الصيانة" → `/maintenance` | `maintenance.getRequests({ status: 'repaired' }).length` و`maintenance.getRequests({ status: 'in_progress' }).length` |
| **5. اختصارات سريعة** | صف من ثلاثة أزرار كبيرة: "بيع جديد" → `/sales`، "استلام جهاز صيانة" → `/maintenance`، "الجرد اليومي" → `/daily-cash` | لا بيانات — تنقّل فقط |

- **أزرار الاختصارات نصية بلا أيقونات**: `lucide-react` (أو أي مكتبة أيقونات) **ليست من تبعيات المشروع** — انظر "Key Dependencies" — فلم تُضَف تبعية جديدة لأجل ثلاث أيقونات بشاشة واحدة.
- **`Badge` المشترك مستخدَم كما هو** (لا badge محلي — نفس المخالفة التي أُصلحت بـ `DailyCash` في مراجعة يوم 6)، والتحويل من "مُقفل/مفتوح" إلى `BadgeVariant` يقع عند نقطة الاستخدام كما ينص قسم Shared Components.
- **`Dashboard.css`: صفر قيمة لون صريحة** — كل الألوان من متغيرات `theme.css` (**لم يُضَف أي متغيّر لون جديد**)، والشفافية عبر `color-mix(in srgb, var(--color-X) N%, transparent)` لا `rgba()` (نمط ما بعد مراجعة يوم 6). RTL كامل بلا أي `direction: ltr`.
- **التباعد وأحجام العناوين مطابقة لبقية الشاشات** كما هو موثَّق بـ "Design Consistency Review": عنوان الشاشة `20px` + `margin: 0 0 20px`، عنوان القسم `15px` + `margin: 0 0 14px`، بطاقة القسم `16px 18px` + `margin-bottom: 20px`، البطاقات `gap: 12px`، وحالة الشاشة `48px 0`.
- **`MainLayout.tsx` و`App.tsx` لم يُلمَسا** — المسار `/dashboard` وبند التنقل كانا موجودين أصلاً، والتغيير كله محصور بملفَّي هذه الصفحة.

### Test coverage
**لا تغطية آلية لهذه الشاشة** (لا مرحلة بـ `e2e-temp.cjs` ولا سكربت تحقق مستقل مثل `dailycash-verify.cjs`/`backup-verify.cjs`) — **نقطة مفتوحة موثَّقة، ليست تغطية مفترضة.** التحقق المُنفَّذ: `typecheck` نظيف و`npm run build` نظيف (الشاشة تُحزَّم فعلاً بحزمة الـ renderer). الشاشة قراءة صرفة على قنوات مغطّاة أصلاً بسكربتات وحداتها (`dailyCash:getSummary` بـ `dailycash-verify.cjs`، و`inventory:getItems`/`maintenance:getRequests` بمرحلتَي المخزون والصيانة بـ `e2e-temp.cjs`)، فالمخاطرة محصورة بالعرض لا بالبيانات — لكن أي فريق يريد تثبيتها يضيف مرحلة تقرأ الأعداد من الـ DOM وتقارنها بصفوف القاعدة، بنفس أسلوب بقية السكربتات.

## Project Behavior and Flow
1. Electron starts and opens the main window.
2. The main process initializes the SQLite database, applies the `schema.sql` migrations, then runs the additive-column step (`addMissingColumns`) so an existing database picks up columns added to tables it already has.
3. IPC handlers are registered for auth, settings, transactions, inventory, sales, maintenance, reports, daily cash, and backup operations.
4. The main window loads the React renderer.
5. **بعد انتهاء تحميل النافذة** (`did-finish-load`) يُشغَّل فحص النسخة الاحتياطية التلقائية في الخلفية بلا `await`: إذا لم تكن هناك نسخة محلية تلقائية ناجحة اليوم، تُنفَّذ نسخة إلى المقصدين وتُسجَّل في `backups_log`. لا توقف الإقلاع ولا تؤخّر ظهور الواجهة، ولا ترمي أي خطأ للأعلى — انظر "Backup System".
6. The renderer app provides login flow and protected routes.
7. `window.api` is the renderer-safe interface for invoking IPC methods.
8. After login, the app displays the main layout and page navigation, with a sidebar "نسخ احتياطي" button available from every screen.

## Key Dependencies
- `electron` and `electron-vite` for desktop app development.
- `react`, `react-dom`, and `react-router-dom` for the UI and routing.
- `better-sqlite3` for local database storage.
- `bcrypt` (v6، N-API) for password hashing — لا يحتاج `electron-rebuild` (انظر "Performance & Security Hardening").
- `exceljs` for building `.xlsx` files in the renderer (reports Excel export — see "Reports Module — Shared Foundation").
- `electron-builder` for packaging the app.

## Important Notes
- Authentication is local and stored in SQLite. الدخول يتطلب **كلمة سر فقط** (بلا اسم مستخدم)، ويُتحقق منها مقابل **كل** الحسابات الفعّالة (`is_active = 1`) بجدول `users` عبر bcrypt - أول تطابق يحدّد هوية الداخل (انظر "Users Module" و"🔁 تحديث (يوم 7)" أسفل Security incident).
- `migrate.ts` seeds a default row (password `admin123`) into the `users` table on first run — وهذه هي كلمة السر الفعلية لدخول التطبيق.

### 🔐 Security incident — تجاوز مصادقة كامل (اكتُشف وأُصلح 2026-07-27)
**لا تحذف هذا القسم.** موثَّق عمداً حتى يعرف أي مطوّر لاحق أن `auth.ipc.ts` ملف يستاهل مراجعة أمنية دورية، وأن هذا النوع من "الاختصارات المؤقتة" حصل فعلاً في هذا المشروع.

| | |
|---|---|
| **الثغرة** | `auth.ipc.ts` كان يقارن كلمة السر المُدخلة بثابت مكتوب بالكود `const LOGIN_PASSWORD = '123'`، ويُرجع مستخدماً ملفَّقاً `{ full_name: 'الإدارة' }`. جدول `users` و`password_hash` و bcrypt لم تكن مستخدمة في مسار الدخول إطلاقاً. |
| **الأثر** | أي شخص يعرف/يخمّن `123` يدخل النظام كاملاً. كلمة سر المدير الحقيقية المخزَّنة مهشَّرة في `users` كانت بلا أي أثر — تغييرها لا يغيّر شيئاً. |
| **متى دخلت** | **ليست موجودة في أول commit.** النسخة الأصلية `a8aed8b` (2026-07-26) كانت تنفّذ التحقق الصحيح: بحث حقيقي عن الحساب بجدول `users` + فحص `is_active` + `bcrypt.compareSync`، وتُرجع `{ id, full_name }`. الـ commit `da6e9ba` (2026-07-27، "Add inventory management feature with shared UI kit and IPC backend"، المدموج عبر PR #1) **حذف كل ذلك** واستبدله بالثابت. `git blame` يُظهر السطور المسؤولة بوضوح. |
| **كيف اكتُشفت** | صدفة، أثناء كتابة اختبار E2E لموديول الصيانة: فشل الدخول بكلمة السر `admin123` الموثَّقة في هذا الملف، وتتبّع السبب كشف الثابت. **الوثيقة كانت تصف السلوك الصحيح والكود يفعل شيئاً آخر** — وهذا بالضبط ما جعل الثغرة تمر: من يقرأ السمري يفترض أن التحقق سليم. |
| **الإصلاح** | استُعيد التحقق الحقيقي (users + `is_active` + `bcrypt.compareSync`) مع الإبقاء على غلاف `handleIpc` الذي كان إضافة صحيحة من نفس الـ commit. حُذف `LOGIN_PASSWORD` نهائياً ولم يبقَ أي مسار تحقق بديل. أُعيد `id` إلى `AuthUser`. صار الدخول عبر `auth.login(password)` بكلمة سر واحدة مشتركة (دون أي حقل تعريف إضافي) في preload وAuthContext، مع رسالة فشل موحَّدة ومعادلة زمن الرد. |
| **الحماية من التكرار** | المرحلة الأولى من `e2e-temp.cjs` هي **regression test** دائم: تثبت أن كلمة السر `admin123` تدخل، وأن كلمة السر القديمة الوهمية `123` **مرفوضة**، وأن كلمة السر الخاطئة والفارغة مرفوضتان برسالة عربية موحَّدة، وأن `password_hash` لا يتسرب للـ renderer، وأن المخزَّن هاش bcrypt فعلي لا نص صريح. |
| **القفل المؤقت بعد محاولات فاشلة (أُضيف 2026-07-28)** | `auth.ipc.ts` بيحتفظ بعدّاد محاولات فاشلة متتالية + وقت انتهاء قفل، كلاهما `let` على مستوى الموديول (ذاكرة الـ main process، بلا جدول أو IPC إضافي — منسجم مع كون الجلسة أصلاً بالذاكرة فقط). بعد 5 محاولات فاشلة متتالية (`MAX_FAILED_ATTEMPTS`) بيتفعّل قفل 60 ثانية (`LOCKOUT_DURATION_MS`، القيمة الافتراضية) وبيترصفر العدّاد، فتبلش دورة جديدة من الصفر بعد انتهاء القفل. أي محاولة دخول ناجحة تصفّر العدّاد والقفل فورًا. أثناء القفل كل المحاولات — ولو بكلمة السر الصحيحة — بترجع نفس رسالة القفل (`تم قفل الدخول مؤقتًا، حاول بعد <مدة تقريبية>`) دون لمس `bcrypt` أو `equalizeTiming` إطلاقًا، وبدون أي تفصيل تقني (رقم المحاولات، IP، حالة الحساب). `LOCKOUT_DURATION_MS` قابلة للتجاوز عبر `process.env.AUTH_LOCKOUT_DURATION_MS` **فقط** حتى يقدر `e2e-temp.cjs` يختبر انتهاء القفل بثوانٍ قليلة بدل دقيقة فعلية (يُضبط المتغيّر أول الملف قبل تحميل حزمة الـ IPC، لأنه يُقرأ مرة وحدة لحظة الاستيراد)؛ بالإنتاج المتغيّر غير مضبوط فترجع القيمة الافتراضية دايمًا. |

**مسح المشروع بعد الإصلاح**: بحث شامل عن أي ثابت كلمة سر أو مفتاح أو مسار تحقق بديل لم يُظهر أي حالة أخرى. `bcrypt` تُستخدم بمكانين: `migrate.ts` (`hashSync` للزرع)، و`auth.ipc.ts` (`compareSync` للتحقق بـ`login()`، و`hashSync` بـ`changePassword()` — راجع "Users Module" أدناه لتاريخ انتقال هذه القناة). لا يوجد حفظ جلسة في `localStorage`/`sessionStorage`، و`AuthContext` لا يبني كائن مستخدم من عنده إطلاقاً — `setUser` تُغذّى حصراً من نتيجة `auth:login`، و`ProtectedRoute` يعتمد على تلك الحالة وحدها.

**🔁 تحديث (يوم 7): الدخول صار يدعم أكثر من حساب فعّال حقيقةً.** `login()` كانت تقرأ `SELECT * FROM users WHERE is_active = 1 LIMIT 1` — أي حساب فعّال **واحد فقط** (الأول بترتيب الإدراج، بلا `ORDER BY`)، فحتى لو أُضيف حساب ثانٍ لجدول `users` ما كان أي مسار موجود يتحقق من كلمة سره إطلاقاً. صار الاستعلام `SELECT * FROM users WHERE is_active = 1` (بلا `LIMIT`)، وبيمر `bcrypt.compareSync` على كل صف حتى أول تطابق — **أول تطابق يحدّد الهوية**، لا ترتيب معيّن. شاشة الدخول نفسها لم تتغيّر (حقل كلمة سر واحد بلا اسم مستخدم)؛ الفرق كله بالباك اند. بصمة التوقيت الجديدة موثّقة بتعليق `login()` بالكود مباشرة: كلمة سر خاطئة الآن تفحص بعدد الحسابات الفعّالة كلها بدل حساب واحد ثابت، وهذا مقبول لأن عدد الحسابات الفعّالة مش سرّ (يديره نفس مالك المحل عبر شاشة المستخدمين) وكل محاولة خاطئة تفحص نفس العدد بغض النظر عن كلمة السر المُدخلة.

**مخاطر متبقية معروفة (لم تُعالَج، مقصود):** الجلسة في الذاكرة فقط فتنتهي بإغلاق التطبيق (لا "تذكرني" ولا استرجاع تلقائي) — هذا صحيح الآن لكل حساب فعّال، ليس فقط الحساب المزروع، بعد أن صار للتطبيق أكثر من مستخدم فعلي حقيقةً (انظر التحديث أعلاه و"Users Module"). في تطبيق سطح مكتب محلي بقاعدة SQLite على نفس الجهاز، من يملك وصولاً للملفات يستطيع ما هو أكثر من التخمين، لذلك اعتُبرت أولوية أقل. (تحديد عدد محاولات الدخول الفاشلة عولج فوق بقفل مؤقت 5 محاولات/60 ثانية.)
- `Inventory`, `Sales` and `Maintenance` are the three real, IPC-wired feature modules. `Inventory` covers list/filter/search, create/edit, and receiving stock; `Sales` covers invoice creation (barcode or search, wholesale/retail, discount, cash/visa), the invoice list with date/number filtering, invoice details, and partial or full returns; `Maintenance` covers device intake, request list with status/search filtering, an operations log with optional spare-part consumption, manual status transitions, and delivery with payment and an optional warranty — all with stock movements and `transactions` ledger rows handled atomically per operation.
- **دورة دفتر `transactions` مرتبطة بجلسة الجرد.** المبيعات تكتب `sale`/`return`، والصيانة تكتب `maintenance_delivery` عند التسليم، و`recordTransaction` يربط الصف بـ `daily_cash_count_id` المفتوح أو يرفض الحركة إن لم يوجد جرد مفتوح. `DailyCash` تجمع حسب معرّف الجلسة، لذلك منتصف الليل لا يقسم الجرد.
- **الضمان صار مطبَّقاً بالمسارين معاً (الصيانة والمبيعات).** المساران منفصلان تماماً (`maintenance_request_id` مقابل `invoice_item_id`)، بلا أي كود مشترك بينهما غير `computeWarrantyEndDate` بـ `electron/main/utils/warranty.ts` — انظر جدول المقارنة في قسم "Maintenance Module". لا تفترض أن تعديل أحد المسارين يمس الثاني.
- **إضافة عمود إلى جدول موجود لا تكفي بتعديل `schema.sql` وحده**، لأن كل تعريفاته `CREATE TABLE IF NOT EXISTS` فتتخطاها قاعدة البيانات القائمة. يجب إضافة العمود أيضاً إلى `ADDED_COLUMNS` في `migrate.ts`، مع الانتباه إلى أن `ALTER TABLE ADD COLUMN` لا يستطيع إضافة قيد `CHECK` أو `UNIQUE`.
- **`Dashboard` is now a real screen — no placeholder route remains.** It is a read-only operational overview showing the active cash session (or the latest closed one), that session's cash/visa sales, low/out-of-stock counts, ready-for-pickup/in-repair counts, and shortcuts. It reuses the daily-cash, inventory-count, and maintenance-count channels. `src/components/PlaceholderPage.tsx` still exists but is unused. **`DailyCash` is a real, IPC-wired session workflow** (manual open, opening cash, session-linked expected cash/visa, withdrawals, close/count, and historical settlement edits) — see "Daily Cash Module". **`Reports` is complete (five of five):** its shared foundation (`DateRangeFilter`, `src/utils/export.ts`, `reports.ipc.ts`, the five-tab shell) plus `InventoryStatusReport`, `ProfitReport`, `SalesReport`, `MaintenanceReport`, and `TopProductsReport` — see "Reports Module — Shared Foundation".
- Settings are stored in SQLite and can be read/written through secure IPC.

## Recommended Next Steps for Developers
- **كل الوحدات المخطَّطة منجَزة الآن** (مخزون، مبيعات، صيانة، تقارير خمسة من خمسة، جرد يومي، نسخ احتياطي، إعدادات، والرئيسية) — ما ضل ولا placeholder. شاشة إدارة المستخدمين أُنجزت يوم 7 ثم أُزيلت يوم 8 بطلب صريح (انظر قسم **Users Module**). النقاط المتبقية أدناه تحسينات وقرارات مؤجَّلة لا وحدات ناقصة.
- **تغطية آلية للرئيسية**: هي الشاشة الوحيدة بلا مرحلة بـ `e2e-temp.cjs` ولا سكربت تحقق مستقل (انظر "Test coverage" بقسم "Dashboard (الرئيسية)"). لو أراد الفريق تثبيتها: مرحلة تقرأ الأعداد وأرقام المبيعات من الـ DOM وتقارنها بصفوف القاعدة، بنفس أسلوب `dailycash-verify.cjs`.
- Consider whether the "Inventory Status Report" period-filter decision (filtering on `last_received_at` since there's no historical quantity table) needs explicit client confirmation — flagged as a conscious placeholder, not a final decision, in that section.
- Consider whether "Profit Report"'s use of the *current* `purchase_price` (instead of the price at time of sale) needs a schema change — the documented future option is adding `invoice_items.purchase_price_at_sale`, not implemented yet.
- Consider whether "مستلم" needs to become a real `status` value distinct from `in_progress` — it deliberately was not added, because changing the `CHECK` constraint requires a full table rebuild (see Design decisions in the Maintenance Module).
- **شاشة إدارة المستخدمين (`/users`) أُنجزت يوم 7 ثم أُزيلت يوم 8 بطلب صريح** — انظر قسم **Users Module** لتفاصيل ما بقي (تغيير كلمة السر الذاتي عبر `auth:changePassword`) وما حُذف بلا بديل (إضافة/تفعيل/تعطيل حسابات). `auth:login` ما زال يتحقق من كل الحسابات الفعّالة لا حساباً واحداً فقط - لم يُرجَع هذا الجزء.
- **النسخ الاحتياطي منجَز** (تلقائي يومي + عند إقفال الجرد + يدوي، محلي + OneDrive، مسارات مخصَّصة — انظر "Backup System" و"Settings Page")، والنقاط المتروكة مفتوحة عمداً:
  - **✅ (يوم 8) مسارات مخصَّصة مُنجَزة** — كانت هذه النقطة الوحيدة المفتوحة هنا ("حقل مسار قابل للتعديل يُحفَظ في جدول settings ويسبق الكشف التلقائي"). صار كل مقصد يقبل مجلداً مختاراً يدوياً من شاشة `/settings` (`backup_local_dir`/`backup_onedrive_dir`)، مع تحذير واضح لو انفصل القرص/المجلد لاحقاً بدل فشل صامت أو إنشاء مجلد غير مقصود — انظر جدول Design decisions بقسم Backup System.
  - **✅ (يوم 7) سياسة تنظيف النسخ القديمة مُنجَزة** — `pruneOldBackups` تحتفظ بآخر 30 نسخة ناجحة لكل مقصد وتحذف الأقدم (الصف نفسه يبقى كأرشيف، `file_path` فقط يُصفَّر) — انظر جدول Design decisions بقسم Backup System.
  - **✅ (يوم 8) نسخة تلقائية عند إقفال الجرد اليومي مُنجَزة** — إضافة على النسخة التلقائية عند الإقلاع، لا بديل عنها، فيوم فيه إقفال جرد قد يحمل صفّي `auto` (إقلاع + إقفال).
  - **✅ الاستيراد/الاستعادة داخل التطبيق مُنجَز** عبر قسم نقل البيانات في `/settings` (`backup:importFromFile` + `electron/main/restore.ts`).
- **🔁 (يوم 8) شاشة الإعدادات (`/settings`) مُنجَزة الآن** — أول شاشة إعدادات حقيقية بالمشروع: تجمع الحساب (تسجيل خروج + تغيير كلمة السر الخاصة، بلا كلمة سر قديمة) والنسخ الاحتياطي (سجل + نسخ فوري + مسارات مخصَّصة) بمكان واحد — انظر قسم **Settings Page**. زر الخروج السريع بقي أيضاً بأسفل الشريط الجانبي لسهولة الوصول.
- **الأمان**: راجع `auth.ipc.ts` دورياً — انظر Security incident في Important Notes (قفل محاولات الدخول الفاشلة صار مطبَّقاً، والجلسة بالذاكرة فقط تبقى نقطة مفتوحة موثّقة بـ"مخاطر متبقية معروفة"، وتعدد المستخدمين صار حقيقياً فعلاً - يوم 7).
- Add better error handling and state persistence for user sessions.
- Keep `README.md` and this summary synchronized with runtime requirements and the audit report; the README is no longer title-only.

## Performance & Security Hardening (يوم 7)
هذه فقرة تاريخية تصف حالة يوم 7 وليست تدقيق الاعتماديات الحالي. التدقيق الحالي بتاريخ 2026-08-06 موجود في `APP_AUDIT_REPORT.md`; `npm audit` اليوم لم يعد نظيفاً، و`users-verify.cjs` لم يعد موجوداً.

- **التبعيات**: `bcrypt` من `5.1.1` إلى `6.0.0` - يحذف كامل سلسلة `@mapbox/node-pre-gyp`/`tar`/`rimraf`/`glob` الضعيفة (كانت تظهر بـ `npm audit` كـ critical/high، لكنها فعليًا build-time فقط لا runtime). `bcrypt@6` يستخدم `node-gyp-build` + prebuilds بصيغة N-API (`napi`) - **لم يعد يحتاج `electron-rebuild` إطلاقًا** لأن N-API ثابتة عبر إصدارات Node/Electron، فحُذفت `-w bcrypt` من سكربت `postinstall` (تركها كانت رح تكسر `npm install` على أي جهاز بلا مُصرّف C++، لأن `electron-rebuild -f` كانت تحاول تجميعها من المصدر رغم عدم الحاجة). `react-router-dom` حُدِّثت لأحدث `6.x` (`6.30.4`) عبر `npm audit fix`. **`exceljs`/`archiver` تُركت كما هي عمدًا**: الثغرات المُبلَّغة كلها بسلسلة `archiver` (Node-only، تستخدم `fs`/streams)، لكن الـ renderer يحمّل نسخة `exceljs` المتصفحية (`browser` field بـ`package.json`، `dist/exceljs.min.js` عبر `jszip` لا `archiver`) - تحقَّق فعليًا: `grep -c archiver` على حزمة `renderer` المبنية = **صفر**. فرض ترقية عبر `overrides` كان مخاطرة بلا فائدة حقيقية لثغرة غير مُستغَلة أصلاً بهذا المسار.
- **`sandbox: true`** على `BrowserWindow` الرئيسية (كانت `false`) ونافذة تصدير PDF المعزولة بـ `reports.ipc.ts` (كانت بلا `webPreferences` إطلاقًا، تعتمد على افتراضيات Electron الآمنة ضمنيًا - صارت صريحة). `preload/index.ts` يستخدم `contextBridge`/`ipcRenderer` فقط فما احتاج أي تعديل ليتوافق مع sandbox.
- **فهارس قاعدة بيانات إضافية** بـ `schema.sql`: أعمدة المفاتيح الأجنبية المستخدَمة بـ `JOIN`/`WHERE` بشاشات التفاصيل والتقارير (`invoice_items.invoice_id`/`.item_id`، `returns.original_invoice_id`/`.item_id`، `maintenance_operations.maintenance_request_id`، `warranties.invoice_item_id`/`.maintenance_request_id`، `cash_withdrawals.daily_cash_count_id`) لم يكن عليها فهرس. إضافتها آمنة على قاعدة قائمة بلا أي سطر بـ `ADDED_COLUMNS` - `db.exec(schemaSql)` ينفَّذ كاملاً بكل إقلاع بغض النظر عن وجود الجداول (بعكس `CREATE TABLE IF NOT EXISTS`)، فـ `CREATE INDEX IF NOT EXISTS` يلحق القواعد الموجودة تلقائيًا.
- **تقسيم الحزمة (code splitting) على مستوى المسار**: كل صفحة بـ `App.tsx` صارت `React.lazy()` بدل استيراد مباشر، مع `Suspense` **داخل `MainLayout` حول `<Outlet />` تحديدًا** لا حول `<Routes>` كلها بـ `App.tsx` - قرار مهم: Suspense بمستوى `App.tsx` وحده كان يُخفي الشريط الجانبي كامل مع كل تنقّل بين الصفحات (السلوك الافتراضي: أي عنصر يُعلَّق يُخفي الشجرة كلها حتى أقرب حدّ Suspense أعلاه). حزمة `renderer` الرئيسية نزلت من **1.92MB إلى 289KB** - أثقل صفحة (`Reports`، بسبب `exceljs`) صارت حزمة منفصلة 1.45MB تُحمَّل فقط عند فتح شاشة التقارير فعليًا.
- **`escapeHtml` بمكوّنات التقارير الخمسة** (كانت تُهرِّب `&`/`<`/`>` فقط) صارت تُهرِّب `"`/`'` أيضًا - تحصين إضافي (defense in depth) لا إصلاح ثغرة فعلية: كل استخدام حالي داخل عقدة نص HTML (`<td>`) لا سمة (attribute)، فغياب تهريب علامات الاقتباس لم يكن قابلاً للاستغلال بالاستخدام الحالي، لكنه كان سيصبح كذلك لو أُعيد استخدام الدالة داخل سمة مستقبلاً.
- **مُدقَّق ولم يُغيَّر**: كل استعلامات SQL بالمشروع بارامترية (`?` عبر `better-sqlite3`) حتى ببناء `WHERE` الديناميكي (`inventory:getItems`/`maintenance:getRequests`/`sales:getInvoices` وغيرها) - شروط الجملة ثوابت مكتوبة بالكود، والقيم وحدها بمصفوفة `params` منفصلة. `reports:exportPdf`/`exportExcel` يكتبان فقط على مسار يختاره المستخدم عبر `dialog.showSaveDialog` (حوار نظام تشغيل حقيقي)، لا مسار قادم من الـ renderer مباشرة - لا ثغرة اجتياز مسارات (path traversal).
