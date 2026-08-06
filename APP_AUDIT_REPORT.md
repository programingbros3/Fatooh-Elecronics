# Fatooh Electronics — Current Application Audit

Audit date: 2026-08-06

Scope: current working tree, including uncommitted and untracked implementation files

Repository size reviewed: about 18,500 lines under `src/` and `electron/`

## Executive summary

The app is a substantial, coherent local desktop POS/repair system. Its major workflows are implemented, the TypeScript projects compile, the production bundle builds, SQL values are parameterized, database writes that span tables are generally transactional, and Electron isolation settings are better than average.

It is not ready for a security-sensitive or financially authoritative production release yet. The largest problems are not TypeScript errors; they are trust-boundary and accounting issues:

1. Login is enforced only by React state. The Electron main process has no authenticated session and authorizes every IPC call regardless of login.
2. The renderer exposes a generic `transactions:record` write API, so it can add arbitrary financial movements without a sale, return, or maintenance record.
3. Profit reporting is approximate and becomes wrong with discounted returns; it also recalculates old cost of goods using the item's current purchase price.
4. SQLite timestamps are UTC but are parsed and displayed as local time without a UTC marker, shifting displayed times by the local offset and assigning after-midnight activity to the wrong business day.
5. Database import can proceed even if its claimed safety backup failed and replaces the live file non-atomically.
6. The installed Electron/build toolchain has current high/critical advisories.

These should be fixed before treating the app as a trustworthy accounting record.

## Current application map

| Area | Current behavior |
|---|---|
| Authentication | Password-only bcrypt login, global temporary lockout, renderer-memory session, self-service password change |
| Dashboard | Cash-session state and sales, stock alerts, maintenance alerts, shortcuts |
| Inventory | Categories, item CRUD, fuzzy Arabic search, barcode lookup, receive stock, status calculation, details, pagination |
| Sales | Retail/wholesale pricing, invoice discount, cash/visa, stock deduction, line warranties, printable details |
| Returns | Partial/full line returns, proportional refund, stock restoration, ledger entry |
| Maintenance | Intake, statuses, operations, linked parts, delivery/payment, warranties, printing |
| Invoices | Merged sales and delivered-maintenance list, search/date filters, pagination, details |
| Reports | Sales, profit, maintenance, inventory snapshot, top/bottom products; Excel/PDF export |
| Daily cash | Explicit open session, opening cash, ledger movements, withdrawals, close, historical settlement edit |
| Backup/data | Startup and post-close backup, manual backup, retention, local/secondary destinations, export/import |
| Shell/UX | RTL UI, route splitting, shared components, persisted drafts/filters, light/dark theme, SVG icons |

## Validation performed

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm run build` | Pass |
| Production bundle | Pass; main 92.53 kB, preload 5.50 kB, main renderer 289.01 kB |
| Reports route bundle | 1,455.87 kB, mainly because ExcelJS is bundled in the renderer route |
| `npm audit --omit=dev` | 4 moderate advisories, 0 high, 0 critical |
| Full `npm audit` | 21 affected packages: 1 critical, 14 high, 6 moderate |
| Query-plan spot check | `date(created_at)` performs a full index scan; range comparisons use an indexed search |
| GUI integration scripts | Not rerun: they require an Electron display and this environment has no `xvfb-run` |

Historical pass counts in `project summery.md` and README are useful history, but they are not proof against the present working tree until those scripts are rerun in a GUI-capable CI environment.

## What is done well

- The main window uses `sandbox: true`, `contextIsolation: true`, and `nodeIntegration: false` (`electron/main/index.ts:26`).
- The renderer has an explicit preload allow-list rather than raw `ipcRenderer` access.
- `index.html` defines a Content Security Policy.
- SQL input values are parameterized. Dynamic `WHERE` fragments come from fixed code paths rather than user text.
- Sale, return, maintenance delivery, and related stock/ledger changes use SQLite transactions.
- Inventory prices used for a sale are read in the main process rather than trusted from the renderer.
- Stock cannot be decremented below zero through `adjustItemQuantity`.
- Backups use SQLite's backup API rather than copying a live WAL database file.
- Backup copies receive `integrity_check`, and the local/secondary results are tracked separately.
- Error envelopes avoid showing raw SQLite errors to end users.
- Route-level code splitting prevents ExcelJS from delaying login and ordinary pages.
- The code has clear domain comments and reusable components/utilities.

## P0 — release blockers

### 1. Authentication is not enforced at the actual security boundary

Evidence:

- `AuthContext` stores the user only in renderer memory (`src/context/AuthContext.tsx:14`).
- `ProtectedRoute` only redirects React routes (`src/routes/ProtectedRoute.tsx:4`).
- Main-process handlers do not check a session, authenticated sender, or capability before reading/writing data.
- Caller identity is accepted from payloads such as `CreateInvoiceData.created_by`, `createdBy`, `opened_by`, `closed_by`, and `edited_by`.
- `auth:changePassword` accepts any numeric user id from the renderer (`electron/main/ipc/auth.ipc.ts:164`).

Impact: any code running in the renderer context can call inventory, sales, maintenance, reports, backup/import, settings, printing, or password-change APIs before login and can spoof audit user ids. React route protection is UX, not authorization.

Fix: create a main-process session after successful login, bind it to the trusted main frame/webContents, remove identity ids from renderer payloads, and derive `created_by/opened_by/...` from that session. Reject every protected IPC call when no session exists. Validate the sender frame/origin as a second layer.

### 2. The renderer can write arbitrary ledger entries

Evidence: `transactions:record` is registered in `electron/main/ipc/transactions.ipc.ts:44` and exposed as `window.api.transactions.record` in `electron/preload/index.ts:75`.

Impact: a renderer call can create a sale/return/maintenance cash movement with any amount, payment method, and reference without a corresponding domain record. Daily cash then treats it as real money. This defeats the documented rule that the ledger is written only inside the sale/return/delivery transaction.

Fix: remove `transactions:record` from IPC and preload. Keep `recordTransaction` as a main-process-only function called by sales and maintenance. If ledger inspection is needed, expose a read-only, authenticated API.

### 3. The Electron/runtime toolchain is behind security fixes

The full audit reports one critical and fourteen high advisories. Directly relevant packages include Electron 33.4.11, electron-builder 25.1.8, Vite 5.4.21, and React Router 6.30.4. Electron is a dev dependency in npm terms but is the runtime shipped to users, so its advisories cannot be dismissed as build-only.

Fix: upgrade on a branch, starting with a supported Electron release and electron-builder 26.15.3 or later, then Vite/electron-vite and React Router. Rerun native rebuild, Windows packaging, all GUI flows, printing, backup/import, and CSP checks. Do not apply `npm audit fix --force` blindly.

## P1 — high priority correctness and data risks

### 4. Profit reporting is not financially correct

`computeProfitReport` uses the current `items.purchase_price` for every historical line (`electron/main/ipc/reports.ipc.ts:91`) and handles a return using `(original unit price - current purchase price) × quantity` (`:120`). It does not use the actual proportional refund stored in `returns.amount`.

Consequences:

- Changing an item's purchase price rewrites the apparent profit of old periods.
- A discounted return reverses pre-discount margin rather than the actual refunded margin.
- `cogs` is gross sold COGS, not net COGS after returned stock.
- Top/bottom product revenue and profit also ignore invoice-level discount allocation.
- The profit report excludes maintenance revenue and the cost/value of parts consumed by maintenance, so its title can be read as “shop profit” while it is merchandise-sales profit only.

Fix: store `purchase_price_at_sale` on every invoice line and allocate invoice discount deterministically to lines. For returns, store/reuse the exact refunded revenue and historical returned COGS. Either include maintenance contribution or rename/scope the report clearly.

### 5. UTC/local-time handling shifts timestamps and business dates

SQLite writes `datetime('now')`/`date('now')` in UTC. `format.ts` passes timestamp strings like `YYYY-MM-DD HH:MM:SS` to `new Date()` (`src/utils/format.ts:36`), which treats them as local time. In Asia/Gaza, a stored UTC `12:00` is displayed as local `12:00`, three hours earlier than the actual local `15:00`.

The same mismatch affects invoice numbering and all report filters that call `date(created_at)`: activity between local midnight and UTC midnight is assigned to the preceding business date. Startup backup “today” checks also use UTC while filenames/session names use local dates.

Fix: choose one policy and use it everywhere. Recommended: store ISO UTC with `Z`, parse explicitly as UTC, convert only for display, and compute business-day bounds in the configured shop timezone. Alternatively store local wall time consistently, but document DST behavior.

### 6. Import is not fail-safe or atomic

`importDatabaseFrom` calls `runBackup` but ignores whether both destinations failed (`electron/main/restore.ts:77`). It then closes the only DB connection, deletes WAL/SHM files, and copies directly over the live database (`:79-85`).

Risks:

- Import proceeds with no recoverable safety copy.
- A copy failure leaves the running process with a closed database connection.
- Power loss during direct overwrite can corrupt the live database.
- Selecting the live database itself as the source is not rejected.
- Validation checks only five table names and `integrity_check`; it does not validate columns, app/schema version, `foreign_key_check`, or incompatible triggers/views.

Fix: require at least one verified pre-import backup, validate a schema-version marker and required columns, run foreign-key checks, copy to a sibling staging file, verify the staging file, then atomically rename with rollback. Reject source=destination. Ensure any failure either reopens the old database or forces a safe relaunch.

### 7. Default credentials and password policy are weak

- Fresh installs always seed `admin123` (`electron/main/db/migrate.ts:5`).
- README publishes it.
- There is no forced first-login password change.
- Minimum password length is four characters.
- Password change does not request the old password and, because main auth is absent, trusts a renderer-provided user id.
- The lockout is global, resets on restart, and can lock every local account because login has no username.

Fix: generate a one-time setup flow, require a stronger password, mark the seeded credential as needing change, verify the current password or a main session for changes, and decide whether named users are required for meaningful audit identity.

### 8. Main-process validation is incomplete

Inventory create/update trusts the renderer for trimmed non-empty names, finite non-negative prices, integer quantities, valid IDs, and barcode normalization (`electron/main/ipc/inventory.ipc.ts:322-365`). `receiveStock` checks only `<= 0`, so it lacks explicit finite/integer validation (`:369`). Update/receive/delete operations often do not check `result.changes`; a nonexistent id can return `{ success: true, data: undefined }`.

Sales similarly needs explicit finite validation for discount and enum validation before relying on database CHECK errors. Pagination limits/offsets, date ranges, settings keys/values, print/export payload sizes, and backup destinations should be validated at IPC boundaries.

Fix: treat every IPC argument as untrusted runtime data, regardless of TypeScript types. Add shared validators and friendly `BusinessError`s. Add database CHECK constraints during a versioned table-rebuild migration where feasible.

### 9. A persisted sales cart can display stale prices and stock

`NewSale` persists complete `Item` objects in `localStorage` (`src/pages/Sales/components/NewSale.tsx:71`). If an item price changes, the reopened cart still displays and totals the old price. The main process correctly re-reads the current price, so the saved invoice can charge a different total from the one the cashier saw before pressing submit.

Fix: persist only item ids and editable cart fields, rehydrate current item data on mount/focus, and revalidate immediately before confirmation. If price changed, show the old/new values and require acknowledgement.

### 10. Inventory and financial audit trails are insufficient

Inventory quantity is a mutable number. Receiving stock, sales, returns, and maintenance consumption do not create a general stock-movement journal. A mistaken maintenance operation cannot be edited/reversed, and there is no supported stock adjustment/shrinkage workflow. Historical inventory reports are therefore impossible.

Daily-cash withdrawals can be deleted, and closed settlements can be overwritten while only the most recent editor/time is retained. Original values and deletion events are lost. Returns have no reason and no batch id linking their line rows to the one combined ledger transaction.

Fix: add immutable stock and financial audit-event tables, use reversal entries instead of destructive deletion, record reasons, and retain before/after values plus authenticated actor ids.

### 11. Backups are unencrypted and “OneDrive success” only means local copy success

Database files contain customer phone numbers, sales, repairs, and password hashes. Backups are stored as plain SQLite files. A secondary destination reports success after copying into a local synced folder; it cannot prove cloud upload completed.

Fix: document the threat model, restrict file permissions, offer encrypted exports/backups with key recovery guidance, rename the status to “copied to OneDrive folder,” and optionally surface sync/provider status separately.

### 12. Multiple app instances are not prevented

There is no `app.requestSingleInstanceLock()`. Multiple processes can open the same SQLite database, race invoice-number generation, run retention/import concurrently, and confuse the single-open-cash-session workflow.

Fix: enforce a single application instance and focus the existing window on a second launch. Also serialize backup/import operations inside the main process.

## P2 — medium priority

### 13. Refund rounding can leave a residual amount

Each partial return independently rounds its proportional refund (`electron/main/ipc/sales.ipc.ts:392`). Repeated partial returns can total one cent less or more than the invoice's paid amount. On the final return of a line/invoice, calculate the remaining refundable balance rather than rounding the same ratio again.

### 14. Maintenance state transitions are too permissive

`markDelivered` accepts any non-delivered state, including `in_progress`, and allows a warranty on a failed repair. `addOperation` on `failed`/`repaired` silently returns the request to `in_progress`. Some of this may be intentional, but the rules need explicit confirmation and backend enforcement. Consider requiring `repaired` or `failed` before delivery and disallowing a warranty for failed work unless a reason is recorded.

### 15. Money uses SQLite REAL and JavaScript floating point

Rounding helpers reduce visible errors but cannot provide exact accounting invariants. Store minor currency units as integers (agorot/cents) or use a decimal library and migrate carefully.

### 16. Date validation is mostly format-only

Daily cash accepts any string matching `YYYY-MM-DD`, including impossible dates, for reads. Reports accept empty, invalid, and reversed ranges and silently return empty/stale-looking data. Validate real calendar dates and require `from <= to` in the main process and UI.

### 17. Failed report reloads can show and export stale results

The five report components leave the previous `report/items/summary` in state when a new filtered request fails. Once loading ends, old data reappears under the new filter and export filename. Clear or mark results stale when starting a request, and show a persistent error state that disables export.

The inventory, maintenance, and invoices lists have a similar stale-row behavior on reload failure.

### 18. Persisted state is unversioned, unvalidated, shared across users, and may contain customer data

`usePersistedState` casts parsed JSON directly to `T`. Old/incompatible or manually modified values can produce invalid tabs, page sizes, filters, and cart shapes. Sales carts and maintenance intake drafts remain on disk after logout and are visible to the next user on the workstation.

Fix: add schemas/versioning, reset invalid values, namespace by authenticated user where appropriate, and define which drafts must be cleared on logout or expiry.

### 19. Several database invariants exist only in application code

Examples: positive quantities/money, one warranty per invoice line/request, exactly one correct link for each warranty source, valid `is_active`, and valid transaction reference type. Add CHECK/UNIQUE constraints through versioned migrations where SQLite supports them, and validation for the remaining polymorphic relationships.

### 20. Migration management is ad hoc

There is no schema version or migrations table. `schema.sql`, `ADDED_COLUMNS`, and a special daily-cash migration run on every startup, and the complete migration sequence is not one transaction. This makes drift and partial upgrades hard to diagnose.

Fix: introduce ordered, idempotent, transaction-wrapped versioned migrations and set `PRAGMA user_version` or a migration history table.

### 21. Date indexes are not used efficiently

Queries use `WHERE date(created_at) ...`, so `idx_invoices_date(created_at)` is scanned rather than searched. The same pattern appears across reports and maintenance. Use half-open timestamp ranges (`created_at >= start AND created_at < nextDay`) or add expression indexes. Add missing return/received/delivered date indexes based on measured plans.

### 22. Fuzzy inventory search will degrade with catalog size

The custom JavaScript SQLite function scores every candidate and is evaluated in both filtering and ordering. Pagination does not avoid the full scoring/sort. Cache normalized text, use FTS5/trigram search, or provide an exact indexed barcode fast path before fuzzy name search.

### 23. Dashboard and merged invoices fetch more data than needed

Dashboard downloads full low/out item and maintenance-request rows just to use `.length`, even though count endpoints now exist. The merged invoice page fetches the first `page × pageSize` rows from both sources for every deep page. Use count endpoints on Dashboard and consider a main-process `UNION ALL` query/view for unified invoices.

### 24. Backup jobs are fire-and-forget

Startup and post-close backups are not awaited. Immediate app exit can terminate an in-progress copy and leave an incomplete file without a completed log row. Track active jobs, prevent overlapping backup/import, clean orphaned partial files at startup, and delay quit briefly or show completion state.

### 25. External URL opening accepts every scheme

`setWindowOpenHandler` forwards any requested URL to `shell.openExternal` (`electron/main/index.ts:40`). Allow-list `https:`/`http:` (and perhaps `mailto:` if needed) and reject file/custom protocols. Set deny-by-default permission and navigation handlers on all windows.

### 26. Accessibility is incomplete

- `Modal` lacks `role="dialog"`, `aria-modal`, labelled title linkage, focus trap, focus restore, and background inertness.
- Toasts lack `aria-live`/status or alert roles and use a clickable non-keyboard div.
- Clickable table rows are not keyboard-operable.
- Tab lists do not implement arrow-key tab behavior.
- The password visibility button has `tabIndex={-1}` and is skipped by keyboard users.
- Hold-to-reveal prices have no touch/keyboard equivalent.

### 27. No application-level error boundary or user-facing startup failure

React render failures can produce a blank content area. Main startup failures are only logged to the console; migration/database errors can leave the user with no actionable window. Add React route/app error boundaries and a minimal native error dialog/log location for startup failures.

### 28. No persistent diagnostic logging

Unexpected errors go to `console.error`, which packaged users rarely see. Add rotating local logs with sensitive-data redaction and an “open diagnostics folder” action.

## P3 — smaller issues and polish

1. README says Node 18+, but installed `@electron/rebuild@4.2.0` requires Node >=22.12 and `better-sqlite3@12.11.1` supports Node 20/22+, not Node 18.
2. `src/types/models.ts` is stale: it uses `out_of_stock`, makes `category_id` nullable, omits newer maintenance fields, and omits `maintenance_request_id` on `Warranty`.
3. `electron/main/db/schema.sql:108` still says sale warranties are TODO even though they are implemented.
4. `src/components/PlaceholderPage.tsx` is unused.
5. `addcategorybutton.patch` is an untracked development artifact; decide whether to delete/archive it.
6. `tsconfig.node.tsbuildinfo` is tracked and modified even though it is generated; add `*.tsbuildinfo` to `.gitignore` and remove it from version control in a dedicated cleanup.
7. Manual verification scripts are not exposed as npm scripts, and there is no `test`, `lint`, formatter, or CI workflow.
8. Historical test descriptions in `project summery.md` contain stale selectors and counts (for example references to the removed backup modal).
9. The currency symbol is hard-coded to `₪` with a TODO. Make currency a validated setting before deployment outside that assumption.
10. Warranty month/year arithmetic uses JavaScript rollover: one month after January 31 may land in March. Define end-of-month policy explicitly.
11. Warranty status becomes expired at the start of the displayed `end_date`; confirm whether warranty should remain valid through that calendar day.
12. Invoice numbering sorts the zero-padded sequence as text. After invoice 10,000 in one UTC day, `9999` sorts above `10000`, so the generator can repeatedly collide on 10000.
13. Duplicate startup instances can race `nextInvoiceNumber`; the single-instance fix also resolves this normal case.
14. `formatQuantity` rounds values, which can hide a corrupted fractional stock quantity instead of exposing it.
15. Category/item text has no maximum lengths. Large values can damage layouts, printouts, search performance, and backup size.
16. Sales invoices have no customer field, return reason, return policy/authorization, or damaged-return/no-restock option. Confirm business requirements rather than assuming every return is resellable.
17. Payment supports only cash or visa and no split payment. Confirm that this matches real operations.
18. The settings table supports `shop_name`, but there is no UI to edit it.
19. Backup history can say a file succeeded even if the user later deleted it; cleaned history also retains success with `file_path = NULL`. Distinguish “created successfully” from “file currently available.”
20. The “OneDrive” destination can be any custom folder, so its type/label is misleading for Google Drive, network disks, or USB media. Rename it to secondary/cloud destination.
21. The Windows package has no configured application icon, code signing, publisher/author metadata, update strategy, or release-channel policy; version remains `0.1.0`.
22. Many component CSS files again contain literal `#fff/#ffffff/rgba(...)`, contradicting the old summary claim that theme tokens are the only explicit colors.
23. Tables rely on horizontal overflow inconsistently; test 1024×700 and large text/customer values on the actual target Windows scaling settings.
24. The top/bottom report intentionally overlaps lists when few products move; explain that clearly to users or deduplicate if they interpret the two lists as exclusive.
25. The inventory period report is a current snapshot filtered by last receipt date, not historical inventory. Its label should keep this limitation prominent in exports as well as the screen.

## Recommended implementation order

1. Main-process session/IPC authorization; remove renderer ledger writes and renderer-supplied actor ids.
2. Upgrade Electron and packaging dependencies; add a reproducible Windows smoke build.
3. Fix time policy and financial data model (`purchase_price_at_sale`, discount allocation, exact returns, maintenance scope).
4. Make import atomic and backup-dependent; add schema versioning and single-instance locking.
5. Add strict IPC validation and database invariants.
6. Add immutable stock/financial audit events.
7. Fix persisted-cart refresh, stale-result error states, and backup job serialization.
8. Add automated unit tests for calculations/migrations plus GUI CI for critical workflows.
9. Address accessibility, diagnostics, documentation, and packaging polish.

## Suggested test matrix after fixes

- Login/session: every protected IPC before login, after logout, from subframes, and with spoofed actor ids.
- Money: discounted partial returns, three-way rounding, full return balance, purchase-price changes, maintenance part costs, zero-total invoice.
- Time: 23:59/00:01 local, DST changes, invoice number date, report buckets, warranty start/end, backup “today.”
- Import: failed safety backup, corrupt file, wrong schema, foreign-key violations, same source/destination, power/copy failure simulation.
- Concurrency: second app instance, simultaneous sale attempts, backup + import, close-day + quit.
- Inventory: invalid IPC payloads, nonexistent ids, fractional/negative/NaN values, operation reversal, return without restock.
- UI: report reload failure, stale localStorage schemas, user switch/logout, keyboard-only modal/table/tab operation, Windows 125%/150% scaling.
