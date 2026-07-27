# Project Summary

## Overview
This project is an Electron + React application written in TypeScript. It is a desktop management system for an electronics shop, with authentication, settings storage, and a sidebar navigation layout. The UI uses React Router for page navigation and Electron IPC for secure communication between the renderer and main processes.

## Root Files
- `package.json`
  - Defines dependencies, devDependencies, and scripts.
  - Key scripts: `dev`, `build`, `preview`, `typecheck`, `build:win`, `postinstall`.
  - Uses `electron-vite` for development and building.
  - Uses `electron-builder` for packaging the app.

- `README.md`
  - Currently contains the project title only.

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

- `electron/main/db/connection.ts`
  - Creates and returns a `better-sqlite3` database instance.
  - Uses `app.isPackaged` to choose database path.
  - Enables WAL journaling and foreign key support.

- `electron/main/db/migrate.ts`
  - Executes SQL schema migrations from `schema.sql`.
  - Seeds a default `admin` user on first run.
  - Uses bcrypt for password hashing.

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

### The `transactions` Table — Mandatory Shared Ledger
`transactions` is the single unified record of every cash-moving event in the shop. It exists because the daily cash count (`الجرد اليومي`) computes its "expected" cash/visa totals automatically by summing this table for a given day/date-range, split by `payment_method` — it does **not** and must not re-derive totals by separately querying `invoices`, `returns`, and `maintenance_requests`.

- `id INTEGER PRIMARY KEY AUTOINCREMENT`
- `type TEXT NOT NULL CHECK(type IN ('sale', 'return', 'maintenance_delivery'))`
- `amount REAL NOT NULL` — always positive; `type` determines the sign in any calculation, the row itself never stores a negative amount.
- `payment_method TEXT NOT NULL CHECK(payment_method IN ('cash', 'visa'))`
- `reference_id INTEGER` — the invoice id or maintenance request id; intentionally not a strict foreign key since those reference tables don't exist yet.
- `created_at TEXT NOT NULL DEFAULT (datetime('now'))`

**The rule every team member must follow:**
- **Sales module**: every successful sale inserts a `type='sale'` row; every return inserts a `type='return'` row (same positive `amount` — the daily cash module subtracts it because it's a `return`, not because the value is negative).
- **Maintenance module**: a `type='maintenance_delivery'` row is inserted **only** at the moment "تم التسليم" (delivered) is pressed — never at intake, never mid-repair.
- **Daily cash module**: computes "expected" by summing/subtracting `transactions` rows for the target date, split by `payment_method` (cash and visa computed independently).

**🔒 It is mandatory for both the Sales and Maintenance modules to write through this table instead of computing their own totals.** Any module that bypasses `transactions` and does its own cash-total math will silently desync from the daily cash count.

## Electron IPC and Preload
The IPC layer is split between main handlers and the renderer-safe preload bridge.

- `electron/main/ipc/index.ts`
  - Central register function for IPC handlers.
  - Calls `registerAuthIpc`, `registerSettingsIpc`, and `registerTransactionsIpc`.

- `electron/main/ipc/auth.ipc.ts`
  - Handles `auth:login` IPC requests from the renderer.
  - Validates username and password against the `users` table.
  - Returns `success`, `user`, and `message` fields, wrapped in `IpcResult` via `handleIpc`.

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
  - **Not wired to any screen yet** — Sales and Maintenance are still placeholders. This module exists purely as the shared foundation both of them are required to call into once built.

- `electron/main/ipc/inventory.ipc.ts`
  - Handles all inventory-related IPC channels. All handlers are wrapped via `handleIpc`.
  - Exports `Category`, `Item`, `ItemStatus`, `ItemFilters`, `CreateItemData`, `UpdateItemData` — imported by `preload/index.ts`.
  - **`inventory:getCategories`** → `Category[]` sorted by name.
  - **`inventory:createCategory(name)`** → inserts a new row into `categories` and returns it (`id` + `name`). Relies on the existing `categories.name` UNIQUE constraint (already mapped to a friendly Arabic message in `helpers.ts`) for duplicate-name rejection — no separate manual duplicate check. Throws `BusinessError` if `name` is empty/whitespace-only. **There is no standalone category-management screen** — this handler exists solely to back the inline "+ إضافة تصنيف جديد" flow inside `ItemFormModal` (see below).
  - **`inventory:getItems(filters?)`** → `Item[]` with optional dynamic filtering:
    - `categoryId` — exact match on `category_id`.
    - `search` — case-insensitive LIKE on `name` or `barcode`.
    - `status` — computed filter translated to SQL: `'out'` → `quantity = 0`; `'low'` → `quantity > 0 AND quantity <= min_quantity`; `'available'` → `quantity > min_quantity`.
  - **`inventory:getItemByBarcode(barcode)`** → `Item | null`.
  - **`inventory:createItem(data)`** → inserts a new row, setting `last_received_at = date('now')` at creation time (a brand-new item's initial quantity counts as an intake), and returns the created `Item`.
  - **`inventory:updateItem(id, data)`** → updates only the supplied fields (never touches `quantity`) and auto-sets `updated_at = datetime('now')`. Returns the updated `Item`.
  - **`inventory:receiveStock(id, addedQuantity)`** → increments `quantity` by `addedQuantity`, sets `last_received_at = date('now')` and `updated_at`. Throws `BusinessError` if `addedQuantity <= 0`. Returns the updated `Item`.
  - **`inventory:deleteItem(id)`** → deletes the item only if it has no linked `invoice_items` or `maintenance_operations` rows; otherwise throws a descriptive `BusinessError` (see `helpers.ts`).

#### BusinessError (helpers.ts)
`BusinessError extends Error` is exported from `helpers.ts`. When thrown inside any `handleIpc` callback, its message is passed through to the renderer as-is (in Arabic) instead of being replaced by the generic fallback. Use it for business-rule violations like referential-integrity guards in `deleteItem` or invalid input checks in `receiveStock`. Do **not** use it for unexpected or unknown errors — those should throw plain `Error` and let the fallback message fire.

- `electron/preload/index.ts`
  - Exposes a secure `window.api` object to the renderer.
  - Provides `auth.login`, `settings.get`, `settings.set`, `transactions.record`, `transactions.getByDateRange`, and the full `inventory.*` API (see below).
  - Uses `contextBridge` and `ipcRenderer.invoke`.
  - Every method is typed to resolve `Promise<IpcResult<T>>`.

## IPC Response Convention
Every IPC handler in this project follows one unified response shape, so the renderer can handle success and failure the same way regardless of which feature module (auth, inventory, sales, maintenance, reports, daily cash, ...) it belongs to.

- `electron/main/ipc/types.ts`
  - Defines `IpcResult<T>`, the shared response envelope: `{ success: true; data: T }` or `{ success: false; error: string }`.
  - This is a transport-level contract only ("did the handler run without throwing"). It is separate from any feature-specific success/failure fields a handler's own data may carry (e.g. `LoginResult.success` for wrong credentials is still a normal, expected outcome, not an exception).

- `electron/main/ipc/helpers.ts`
  - Exports `handleIpc<T>(fn: () => T): IpcResult<T>`, the required wrapper for every `ipcMain.handle` callback.
  - Runs `fn()` and returns `{ success: true, data }` on success.
  - Catches any thrown exception (e.g. a `better-sqlite3` `UNIQUE` constraint violation) and returns `{ success: false, error }` with a clear Arabic message, instead of letting the app crash or leaking a raw driver message like `UNIQUE constraint failed: items.barcode`.
  - Maps known `UNIQUE` constraints (`users.username`, `items.barcode`, `categories.name`, `invoices.invoice_number`, `daily_cash_counts.count_date`) to friendly Arabic messages, with a generic Arabic fallback for anything unrecognized.
  - Handlers stay synchronous, matching the rest of the codebase's use of `better-sqlite3`'s synchronous API.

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
  - Wraps the whole app in `ToastProvider` (outermost) and `AuthProvider`.
  - Defines routes for `/login`, `/dashboard`, `/inventory`, `/sales`, `/maintenance`, `/reports`, and `/daily-cash`.
  - Wraps private routes with `ProtectedRoute` and `MainLayout`.

### Authentication and Context
- `src/context/AuthContext.tsx`
  - Defines `AuthContext` and `AuthProvider`.
  - Manages current user state.
  - Implements `login` using `window.api.auth.login`.
  - Implements `logout` to clear state.

- `src/routes/ProtectedRoute.tsx`
  - Checks authentication state.
  - Redirects unauthenticated users to `/login`.

### Layout and Navigation
- `src/layouts/MainLayout.tsx`
  - Main app layout wrapper with sidebar navigation and header.
  - Loads shop name from settings via `window.api.settings.get('shop_name')`.
  - Displays user full name and local date/time.
  - Includes a logout button.

- `src/layouts/MainLayout.css`
  - Styles the sidebar, header, content area, navigation links, and logout button.

### Pages
The app includes several page components. Most are currently placeholders.

- `src/pages/Login/Login.tsx`
  - Single centered login card with the shop brand (logo mark, "فتوح للإلكترونيات", tagline) above a password field (plus a show/hide toggle for it).
  - Uses `useAuth` from context.
  - On successful login, navigates to `/dashboard`.

- `src/pages/Login/Login.css`
  - Styles the login page: a centered card on the app background, with the brand mark/name/tagline, a divider, then the form — following the design system in `src/styles/theme.css`.

- `src/pages/Dashboard/Dashboard.tsx`
  - Shows a placeholder page titled `الرئيسية`.

- `src/pages/Inventory/Inventory.tsx`
  - The real inventory list screen, wired to `window.api.inventory.getCategories` and `window.api.inventory.getItems` (no more mock data).
  - Toolbar: `SearchInput` (debounced name/barcode search) + a category `<select>` populated from `getCategories` + `StatusFilterSelect` (available/low/out) + an "إضافة صنف جديد" button. Any filter change re-triggers `getItems({ search, categoryId, status })` — filtering by category/status/search all happen server-side in the IPC handler, not client-side.
  - Table columns: barcode, name, category name (looked up from `getCategories` by `category_id`), purchase/wholesale/retail price (each rendered via the `PriceCell` helper — see `useHoldToReveal` under Hooks), quantity (`formatQuantity`), status badge (`getItemStatus` + local `STATUS_LABEL`/`STATUS_VARIANT` maps, using the `available | low | out` union from `src/types/inventory.ts`), last-received date (`formatDate`), and an edit button.
  - The "إضافة صنف جديد" button and each row's edit button both open `ItemFormModal` (`mode: 'create'` / `mode: 'edit'` respectively — see `components/ItemFormModal.tsx` below).
  - A `reloadToken` counter (bumped in the `onSaved` callback passed to `ItemFormModal`) sits in the items-fetch effect's dependency array purely to force a re-fetch after a successful create/edit, without otherwise touching the current search/category/status filters.
  - Shows a loading state while a fetch is in flight and a "لا يوجد نتائج" state when the filtered result is empty; fetch failures surface through `useToast().showError`.

- `src/pages/Inventory/components/ItemFormModal.tsx`
  - The single modal used for **both** adding and editing an item — driven by a `mode: 'create' | 'edit'` prop plus an optional `item` (required in practice whenever `mode === 'edit'`). Not a separate page/route, just a modal `Inventory.tsx` opens.
  - Fields, in the same order as the `items` table in this doc: باركود، اسم الصنف، الفئة (`<select>` from the `categories` prop), سعر الشراء/الجملة/المفرد، الكمية المتوفرة، الحد الأدنى للكمية، ملاحظات، then a read-only "تاريخ آخر استلام" line (never an editable input here).
  - **Barcode / "المسح المباشر"**: the barcode input auto-focuses on open only in `create` mode (so a USB HID barcode scanner, which types the digits then sends Enter, lands straight in it). Its `onKeyDown` intercepts `Enter`, calls `getItemByBarcode`, and either shows an inline warning (`"هذا الباركود مستخدم مسبقًا للصنف ..."`) if another item already owns that code, or moves focus to the name field. This is a proactive UX check only — it does not block Save by itself; the authoritative guard is still the `items.barcode` UNIQUE constraint (already mapped to a friendly message by `helpers.ts`), caught in the submit handler.
  - **Validation** (client-side, before any IPC call): name and category are required; purchase/wholesale/retail price are required and must be `>= 0`; min-quantity must be a non-negative integer; quantity must be a non-negative integer **in `create` mode only**. Each error renders inline under its field in Arabic (the form uses `noValidate` so the browser's native English validation bubbles never show).
  - **Non-blocking price warning**: if سعر المفرد `<=` سعر الشراء, an inline warning shows under the retail-price field — informational only, does not prevent saving.
  - **Quantity in edit mode is a disabled/read-only input**, matching `inventory.ipc.ts`'s `updateItem` (which intentionally never accepts `quantity`) — a hint explains it's only changed through "استلام بضاعة" (`inventory:receiveStock`, wired to `ReceiveStockModal` — see below). Same read-only treatment for the "تاريخ آخر استلام" line: in `create` mode it just says the date will be set automatically on save; in `edit` mode it shows the item's current `last_received_at` (or "ما في استلام مسجّل بعد") with the same "only via استلام بضاعة" note.
  - **Save**: `create` calls `window.api.inventory.createItem`, `edit` calls `window.api.inventory.updateItem(item.id, data)`. On success, calls the parent's `onSaved()` then `onClose()`. On failure (e.g. a duplicate barcode slipping past the pre-check), shows the backend's Arabic error message inside the modal via a `submitError` banner and leaves the modal open — it does **not** close or call `onSaved`.
  - **Adding a category inline (no separate category-management screen exists anywhere in the app)**: the الفئة `<select>` has a fixed trailing `"+ إضافة تصنيف جديد"` option (`NEW_CATEGORY_OPTION` sentinel value). Picking it does **not** set `categoryId` — it only flips `addingCategory` to `true`, so the `<select>` (still controlled by the unchanged `categoryId`) visually snaps back to whatever was previously selected while a small inline box (text input + إلغاء/تأكيد buttons, `Enter` also confirms like the barcode field) appears right under the dropdown.
    - Confirming calls `window.api.inventory.createCategory(name)`. On success: the new category is merged into the modal's own `categoryOptions` state (seeded from the `categories` prop each time the modal opens, independent of prop updates while it stays open, so an in-progress edit is never reset from under the user), the new category is auto-selected as the current item's `categoryId`, a success toast fires via `useToast`, and the parent is notified through the required `onCategoryCreated(category)` prop — `Inventory.tsx` uses it to merge the category into its own `categories` state immediately, so the toolbar's category filter reflects it right away without waiting for a reload.
    - On failure (e.g. duplicate name), the error shows inline right under the inline box (not the modal-wide `submitError` banner), and the box stays open with the typed name intact.

- `src/pages/Inventory/components/ReceiveStockModal.tsx` / `.css`
  - The "استلام بضاعة" flow: a modal opened from a dedicated button in `Inventory.tsx`'s toolbar (next to "إضافة صنف جديد"), built on the shared `Modal`.
  - Fields: an `ItemPicker` (see `Shared Components` below) to find and select an existing item, plus "الكمية المضافة" (a plain positive-integer input). No source field at all — receiving stock from a supplier vs. an individual is handled identically, there is nothing in the form or the IPC call that distinguishes them.
  - Once an item is selected, shows a read-only "الكمية الحالية" hint (the selected item's current `quantity`) so the user can sanity-check before adding more.
  - **Validation** (client-side): an item must be selected, and the added quantity must be a positive integer (`> 0`) — mirrors the same rule `inventory:receiveStock` enforces server-side via `BusinessError`.
  - **Save**: calls `window.api.inventory.receiveStock(item.id, addedQuantity)`. On success, calls the parent's `onReceived()` (which bumps `Inventory.tsx`'s `reloadToken` and shows a success toast, the same pattern `ItemFormModal`'s `onSaved` uses) then `onClose()`. On failure, shows the backend's Arabic error message inline via a `submitError` banner and leaves the modal open.

- `src/pages/Sales/Sales.tsx`
  - Shows a placeholder page titled `المبيعات`.

- `src/pages/Maintenance/Maintenance.tsx`
  - Shows a placeholder page titled `الصيانة`.

- `src/pages/Reports/Reports.tsx`
  - Shows a placeholder page titled `التقارير`.

- `src/pages/DailyCash/DailyCash.tsx`
  - Shows a placeholder page titled `الجرد اليومي`.

- `src/components/PlaceholderPage.tsx`
  - Reusable placeholder component for unfinished pages.

### Shared Components
`src/components/shared/` holds generic UI building blocks meant to be reused by every feature module (inventory, sales, maintenance, reports, daily cash). **Reusing these is mandatory** — no module should hand-roll its own modal, badge, search box, or notification system. `src/pages/Inventory/Inventory.tsx` is the worked example of how to consume them.

- `src/components/shared/Modal.tsx` / `Modal.css`
  - Generic overlay + content modal, rendered via a `react-dom` portal to `document.body`.
  - Props: `isOpen`, `onClose`, `title`, `children`.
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

- `src/components/shared/Toast.tsx` / `Toast.css` + `src/context/ToastContext.tsx`
  - Success/error notification system. `useToast()` returns `{ showSuccess(msg), showError(msg) }`.
  - Appears in the bottom-left corner and auto-dismisses after 3 seconds.
  - The unified replacement for `alert()` or scattered error messages — every save/delete success or failure in any module should go through `useToast()`.
  - `ToastProvider` wraps the app in `src/App.tsx`.

- `src/components/shared/StatusFilterSelect.tsx` / `StatusFilterSelect.css`
  - Generic dropdown for filtering by status. Takes `options: { value; label }[]` as a prop, with an "all" option prepended automatically.
  - Used for the inventory status filter today; reusable for maintenance status and warranty status filters later.

- `src/components/shared/ItemPicker.tsx` / `ItemPicker.css`
  - A generic manual item search/select field — **not** inventory-specific logic, meant to be reused anywhere an item from the shared `items` table needs to be picked (receiving stock today; linking a maintenance operation to a part, or picking an item without a barcode in Sales, later).
  - Free-text input, debounced (~300ms, overridable via `debounceMs` like `SearchInput`) against `window.api.inventory.getItems({ search })`, showing a dropdown of matches (name + barcode/quantity) while typing. Closes on selection, on Escape, or on an outside click.
  - Props: `onSelect(item: Item)` (called on pick), optional `placeholder`, optional `debounceMs`. After a pick, the input keeps showing the selected item's name; the caller renders any further selected-item detail itself (see `ReceiveStockModal` above for the pattern).
  - First consumer is `ReceiveStockModal`; any future module wiring an action to an inventory item should reuse this instead of hand-rolling its own search+dropdown.

### Hooks
`src/hooks/` holds generic renderer-side hooks meant to be reused across feature modules, the same way `src/components/shared/` holds generic components.

- `src/hooks/useHoldToReveal.ts`
  - `useHoldToReveal(delayMs = 500)` — a generic "press-and-hold to reveal" hook: returns `{ isRevealed, onMouseDown, onMouseUp, onMouseLeave }` to spread onto any element that hides a sensitive value (e.g. `"••••"`) behind a hold gesture.
  - `onMouseDown` starts a `setTimeout(delayMs)`; `isRevealed` only flips to `true` once that timer actually fires. `onMouseUp`/`onMouseLeave` clear the pending timeout and immediately set `isRevealed` back to `false`, so releasing or dragging off before the delay elapses never reveals the value.
  - First consumer is `PriceCell` in `src/pages/Inventory/Inventory.tsx` (hides `purchase_price`/`wholesale_price`/`retail_price`); written generic so any future screen hiding a price or other sensitive figure can reuse it instead of re-implementing the same timer logic.

### Styles
- `src/styles/theme.css`
  - The single, unified source of the app's design system — every page and shared component reads its colors, radius, shadows, and transitions from these CSS variables instead of hardcoding values.
  - Palette: deep slate (`--color-primary`) for structural elements and headings, teal (`--color-accent`) for buttons/links/focus states, plus semantic success/warning/danger colors and neutral surface/border/text tones.
  - Also defines a two-step radius scale (`--radius`, `--radius-sm`), a shadow scale (`--shadow-sm/md/lg`), and a shared `--transition` timing used for hover/focus states app-wide.
  - Sets base styling for `html`, `body`, and form elements, including a consistent `:focus-visible` ring using the accent color.
  - Configures RTL direction and font settings.
  - **Any new page or component must consume these variables rather than introducing its own colors** — this is what keeps the UI visually unified.

### Types
- `src/types/global.d.ts`
  - Declares any global TypeScript types used by the app.
  - Declares the `window.api` shape (`auth`, `settings`, `transactions`, `inventory`) consumed by renderer components — kept in sync by hand with `electron/preload/index.ts` since `src` and `electron` are separate TypeScript projects.
  - Imports `Category`, `Item`, `ItemFilters`, `CreateItemData`, `UpdateItemData` from `./inventory` for typing `window.api.inventory`.

- `src/types/inventory.ts`
  - `Category` — mirrors the `categories` table row (`id`, `name`).
  - `Item` — mirrors the `items` table row in `snake_case` (all columns including nullable `barcode`, `last_received_at`, `notes`).
  - `ItemStatus` — union type `'available' | 'low' | 'out'`. Never stored in the DB; always computed from `quantity` vs `min_quantity` via `getItemStatus()`.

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

- `src/utils/warranty.ts`
  - **The mandatory, unified reference for any screen that displays a warranty counter** (Sales, and later Maintenance) — no module should hand-roll its own end-date math or remaining-time text.
  - `getWarrantyStatus(warranty: Warranty): 'active' | 'expired'` — compares the computed end date (`startDate` + `durationValue`/`durationUnit`) against now.
  - `getWarrantyRemaining(warranty: Warranty): string` — ready-to-display Arabic text, e.g. `"باقي 3 أشهر"`, or `"منتهي"` once expired.

- `src/utils/format.ts`
  - **The mandatory, unified reference for displaying prices, dates, and quantities on every screen** (inventory, sales, maintenance, reports, daily cash). No module should hand-roll its own `toLocaleString`/`toFixed`/manual date formatting — use these functions instead, the same way `handleIpc` and the shared components are mandatory conventions elsewhere in this doc.
  - `formatCurrency(amount: number): string` — formats an amount with at most 2 decimal places (no trailing zeros for whole numbers) plus a currency symbol. **Contains a `TODO` comment in the code flagging that the currency symbol (`"₪"` default) is a placeholder until the team confirms the actual currency with the client** — check that TODO before shipping.
  - `formatDate(date, format?: 'short' | 'long')` — `'short'` for tables (`26/07/2026`), `'long'` for reports/details (`26 يوليو 2026`), with Arabic month names for `'long'`. Builds the string manually (not via `toLocaleDateString`) so digits stay Western, and parses bare `YYYY-MM-DD` strings as local dates to avoid a timezone-driven off-by-one-day bug.
  - `formatDateTime(date)` — date (short format) + `HH:MM` time, for places like last-received timestamps or maintenance operation logs.
  - `formatQuantity(qty: number): string` — rounds to a whole number for display (quantities are always integers, no decimals).

## Project Behavior and Flow
1. Electron starts and opens the main window.
2. The main process initializes the SQLite database and applies schema migrations.
3. IPC handlers are registered for auth and settings operations.
4. The main window loads the React renderer.
5. The renderer app provides login flow and protected routes.
6. `window.api` is the renderer-safe interface for invoking IPC methods.
7. After login, the app displays the main layout and page navigation.

## Key Dependencies
- `electron` and `electron-vite` for desktop app development.
- `react`, `react-dom`, and `react-router-dom` for the UI and routing.
- `better-sqlite3` for local database storage.
- `bcrypt` for password hashing.
- `electron-builder` for packaging the app.

## Important Notes
- Authentication is local and stored in SQLite.
- Default admin user is seeded on first run: `admin` / `admin123`.
- Most feature pages (`Dashboard`, `Sales`, `Maintenance`, `Reports`, `DailyCash`) are placeholders, meaning the project is scaffolded and ready for future feature implementation. `Inventory` is the first real, IPC-wired feature screen (list/filter/search only for now — create/edit is still a placeholder modal).
- Settings are stored in SQLite and can be read/written through secure IPC.

## Recommended Next Steps for Developers
- Implement real page content for inventory, sales, reports, maintenance, and daily cash.
- Add additional IPC handlers for inventory, sales, and report operations.
- Expand settings persistence and user management.
- Add better error handling and state persistence for user sessions.
- Update `README.md` with setup instructions, usage, and packaging notes.
