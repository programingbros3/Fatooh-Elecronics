import path from 'node:path'
import { pathToFileURL } from 'node:url'
import bcrypt from 'bcrypt'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type InvokeHandler = (event: any, ...args: any[]) => any

const electronHarness = vi.hoisted(() => {
  const handlers = new Map<string, InvokeHandler>()
  const exposed = new Map<string, unknown>()

  return {
    handlers,
    exposed,
    ipcMain: {
      handle: vi.fn((channel: string, handler: InvokeHandler) => {
        handlers.set(channel, handler)
      })
    },
    ipcRenderer: {
      invoke: vi.fn()
    },
    contextBridge: {
      exposeInMainWorld: vi.fn((key: string, value: unknown) => {
        exposed.set(key, value)
      })
    }
  }
})

vi.mock('electron', () => ({
  ipcMain: electronHarness.ipcMain,
  ipcRenderer: electronHarness.ipcRenderer,
  contextBridge: electronHarness.contextBridge
}))

import {
  hasSessionForWebContents,
  registerTrustedMainWindow
} from '../electron/main/auth/session'
import { runMigrations } from '../electron/main/db/migrate'
import { registerAuthIpc } from '../electron/main/ipc/auth.ipc'
import { registerMaintenanceIpc } from '../electron/main/ipc/maintenance.ipc'
import { registerSalesIpc } from '../electron/main/ipc/sales.ipc'
import { registerTransactionsIpc } from '../electron/main/ipc/transactions.ipc'
import { logoutWithLocalCleanup } from '../src/context/AuthContext'

let nextWebContentsId = 500

function trustedWindowFixture(): {
  window: any
  event: any
  destroy: () => void
  htmlPath: string
} {
  const id = nextWebContentsId++
  const htmlPath = path.resolve(`/tmp/fatooh-ipc-test-${id}/index.html`)
  const mainFrame = {
    processId: 40,
    routingId: 50,
    url: pathToFileURL(htmlPath).href
  }
  let destroyed = false
  let destroyedListener = (): void => undefined
  const webContents = {
    id,
    mainFrame,
    isDestroyed: () => destroyed,
    once: (_eventName: string, listener: () => void) => {
      destroyedListener = listener
    }
  }

  return {
    window: { webContents },
    event: { sender: webContents, senderFrame: mainFrame },
    htmlPath,
    destroy: () => {
      if (destroyed) return
      destroyed = true
      destroyedListener()
    }
  }
}

async function invoke<T>(channel: string, event: any, ...args: any[]): Promise<T> {
  const handler = electronHarness.handlers.get(channel)
  if (!handler) throw new Error(`IPC channel was not registered: ${channel}`)
  return await handler(event, ...args)
}

function addSecondUser(db: Database.Database): number {
  const result = db
    .prepare('INSERT INTO users (password_hash, full_name, is_active) VALUES (?, ?, 1)')
    .run(bcrypt.hashSync('second-pass', 4), 'المستخدم الثاني')
  return Number(result.lastInsertRowid)
}

function openCashSession(db: Database.Database, userId: number): number {
  const result = db
    .prepare(
      `INSERT INTO daily_cash_counts (count_date, opening_cash, opened_by, opened_at)
       VALUES ('2026-08-06', 0, ?, ?)`
    )
    .run(userId, new Date().toISOString())
  return Number(result.lastInsertRowid)
}

function addItem(db: Database.Database, name = 'صنف اختبار'): number {
  const category = db.prepare('SELECT id FROM categories ORDER BY id LIMIT 1').get() as { id: number }
  const result = db
    .prepare(
      `INSERT INTO items
         (name, category_id, purchase_price, wholesale_price, retail_price, quantity, min_quantity)
       VALUES (?, ?, 40, 70, 100, 5, 1)`
    )
    .run(name, category.id)
  return Number(result.lastInsertRowid)
}

describe('authenticated IPC and domain-owned ledger writes', () => {
  let db: Database.Database
  let trusted: ReturnType<typeof trustedWindowFixture>

  beforeEach(() => {
    electronHarness.handlers.clear()
    electronHarness.exposed.clear()
    electronHarness.ipcMain.handle.mockClear()
    electronHarness.ipcRenderer.invoke.mockReset()
    electronHarness.contextBridge.exposeInMainWorld.mockClear()

    db = new Database(':memory:')
    runMigrations(db)
    trusted = trustedWindowFixture()
    registerTrustedMainWindow(trusted.window, { productionHtmlPath: trusted.htmlPath })
  })

  afterEach(() => {
    trusted.destroy()
    db.close()
  })

  it('rejects a protected channel before login and after logout, while valid login enables it', async () => {
    registerAuthIpc(db)
    registerTransactionsIpc(db)

    const beforeLogin = await invoke<any>(
      'transactions:getByDateRange',
      trusted.event,
      '2026-01-01',
      '2026-12-31'
    )
    expect(beforeLogin.success).toBe(false)
    expect(beforeLogin.error).toContain('جلسة الدخول')

    const failedLogin = await invoke<any>('auth:login', trusted.event, { password: 'wrong' })
    expect(failedLogin).toMatchObject({ success: true, data: { success: false } })
    expect(hasSessionForWebContents(trusted.window.webContents.id)).toBe(false)

    const login = await invoke<any>('auth:login', trusted.event, { password: 'admin123' })
    expect(login).toMatchObject({ success: true, data: { success: true } })

    const afterLogin = await invoke<any>(
      'transactions:getByDateRange',
      trusted.event,
      '2026-01-01',
      '2026-12-31'
    )
    expect(afterLogin).toEqual({ success: true, data: [] })

    const malformedLogin = await invoke<any>('auth:login', trusted.event, null)
    expect(malformedLogin).toMatchObject({
      success: true,
      data: { success: false, message: 'كلمة السر غير صحيحة' }
    })
    expect(hasSessionForWebContents(trusted.window.webContents.id)).toBe(false)

    const afterMalformedLogin = await invoke<any>(
      'transactions:getByDateRange',
      trusted.event,
      '2026-01-01',
      '2026-12-31'
    )
    expect(afterMalformedLogin.success).toBe(false)

    await invoke('auth:login', trusted.event, { password: 'admin123' })
    expect((await invoke<any>('auth:logout', trusted.event)).success).toBe(true)
    expect(
      (
        await invoke<any>(
          'transactions:getByDateRange',
          trusted.event,
          '2026-01-01',
          '2026-12-31'
        )
      ).success
    ).toBe(false)
  })

  it('rejects subframes and other senders without creating a session', async () => {
    registerAuthIpc(db)

    const subframeEvent = {
      ...trusted.event,
      senderFrame: { ...trusted.event.senderFrame, routingId: 999 }
    }
    const subframe = await invoke<any>('auth:login', subframeEvent, { password: 'admin123' })
    expect(subframe.success).toBe(false)
    expect(subframe.error).toContain('إطار غير موثوق')

    const other = trustedWindowFixture()
    try {
      const otherSender = await invoke<any>('auth:login', other.event, { password: 'admin123' })
      expect(otherSender.success).toBe(false)
      expect(otherSender.error).toContain('نافذة غير موثوقة')
    } finally {
      other.destroy()
    }

    expect(hasSessionForWebContents(trusted.window.webContents.id)).toBe(false)
  })

  it('clears the authenticated session when the trusted webContents is destroyed', async () => {
    registerAuthIpc(db)
    registerTransactionsIpc(db)
    await invoke('auth:login', trusted.event, { password: 'admin123' })
    expect(hasSessionForWebContents(trusted.window.webContents.id)).toBe(true)

    trusted.destroy()

    expect(hasSessionForWebContents(trusted.window.webContents.id)).toBe(false)
    const afterDestroy = await invoke<any>(
      'transactions:getByDateRange',
      trusted.event,
      '2026-01-01',
      '2026-12-31'
    )
    expect(afterDestroy.success).toBe(false)
  })

  it('changes only the session user password even when a different user id is supplied', async () => {
    const currentUser = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get() as { id: number }
    const otherUserId = addSecondUser(db)
    const otherHashBefore = (
      db.prepare('SELECT password_hash FROM users WHERE id = ?').get(otherUserId) as {
        password_hash: string
      }
    ).password_hash

    registerAuthIpc(db)
    await invoke('auth:login', trusted.event, { password: 'admin123' })

    const changed = await invoke<any>(
      'auth:changePassword',
      trusted.event,
      'new-admin-password',
      otherUserId
    )
    expect(changed.success).toBe(true)

    const currentHash = (
      db.prepare('SELECT password_hash FROM users WHERE id = ?').get(currentUser.id) as {
        password_hash: string
      }
    ).password_hash
    const otherHashAfter = (
      db.prepare('SELECT password_hash FROM users WHERE id = ?').get(otherUserId) as {
        password_hash: string
      }
    ).password_hash
    expect(bcrypt.compareSync('new-admin-password', currentHash)).toBe(true)
    expect(otherHashAfter).toBe(otherHashBefore)

    const legacyTargetFirst = await invoke<any>(
      'auth:changePassword',
      trusted.event,
      otherUserId,
      'hacked-other-password'
    )
    expect(legacyTargetFirst.success).toBe(false)
    expect(
      (
        db.prepare('SELECT password_hash FROM users WHERE id = ?').get(otherUserId) as {
          password_hash: string
        }
      ).password_hash
    ).toBe(otherHashBefore)
  })

  it('ignores forged actor ids and records one ledger row only for sale, return, and delivery', async () => {
    const sessionUser = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get() as { id: number }
    const forgedUserId = addSecondUser(db)
    const cashSessionId = openCashSession(db, sessionUser.id)
    const itemId = addItem(db)

    registerAuthIpc(db)
    registerSalesIpc(db)
    registerMaintenanceIpc(db)
    await invoke('auth:login', trusted.event, { password: 'admin123' })

    const oversell = await invoke<any>('sales:createInvoice', trusted.event, {
      items: [{ item_id: itemId, quantity: 999, price_type: 'retail' }],
      payment_method: 'cash',
      default_price_type: 'retail',
      created_by: forgedUserId
    })
    expect(oversell.success).toBe(false)
    expect((db.prepare('SELECT COUNT(*) AS count FROM invoices').get() as { count: number }).count).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count).toBe(0)

    const sale = await invoke<any>('sales:createInvoice', trusted.event, {
      items: [{ item_id: itemId, quantity: 2, price_type: 'retail' }],
      payment_method: 'cash',
      default_price_type: 'retail',
      discount_amount: 20,
      created_by: forgedUserId
    })
    expect(sale.success).toBe(true)
    const invoiceId = sale.data.invoice.id as number

    const invoiceActor = db.prepare('SELECT created_by FROM invoices WHERE id = ?').get(invoiceId) as {
      created_by: number
    }
    expect(invoiceActor.created_by).toBe(sessionUser.id)
    expect(
      (
        db.prepare(
          "SELECT actor_user_id FROM stock_movements WHERE movement_type = 'sale' AND source_id = ?"
        ).get(invoiceId) as { actor_user_id: number }
      ).actor_user_id
    ).toBe(sessionUser.id)
    expect(
      db.prepare("SELECT * FROM transactions WHERE type = 'sale'").all()
    ).toEqual([
      expect.objectContaining({
        amount: 180,
        payment_method: 'cash',
        reference_id: invoiceId,
        daily_cash_count_id: cashSessionId
      })
    ])

    const returned = await invoke<any>(
      'sales:createReturn',
      trusted.event,
      invoiceId,
      [{ item_id: itemId, quantity: 1, created_by: forgedUserId }],
      forgedUserId
    )
    expect(returned.success).toBe(true)
    expect(
      (db.prepare('SELECT created_by FROM returns').get() as { created_by: number }).created_by
    ).toBe(sessionUser.id)
    expect(db.prepare("SELECT * FROM transactions WHERE type = 'return'").all()).toEqual([
      expect.objectContaining({
        amount: 90,
        payment_method: 'cash',
        reference_id: invoiceId,
        daily_cash_count_id: cashSessionId
      })
    ])

    const transactionCountBeforeIntake = (
      db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }
    ).count
    const request = await invoke<any>('maintenance:createRequest', trusted.event, {
      device_name: 'جهاز اختبار',
      min_price: 0,
      price_type: 'retail',
      created_by: forgedUserId
    })
    expect(request.success).toBe(true)
    const requestId = request.data.request.id as number
    expect(
      (
        db.prepare('SELECT created_by FROM maintenance_requests WHERE id = ?').get(requestId) as {
          created_by: number
        }
      ).created_by
    ).toBe(sessionUser.id)
    expect(
      (db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count
    ).toBe(transactionCountBeforeIntake)

    const operation = await invoke<any>('maintenance:addOperation', trusted.event, requestId, {
      description: 'فحص الجهاز',
      price: 25
    })
    expect(operation.success).toBe(true)
    expect(
      (db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count
    ).toBe(transactionCountBeforeIntake)

    expect(
      (await invoke<any>('maintenance:updateStatus', trusted.event, requestId, 'repaired')).success
    ).toBe(true)
    expect(
      (
        await invoke<any>('maintenance:markDelivered', trusted.event, requestId, {
          final_amount: 75,
          payment_method: 'cash'
        })
      ).success
    ).toBe(true)
    expect(
      db.prepare("SELECT * FROM transactions WHERE type = 'maintenance_delivery'").all()
    ).toEqual([
      expect.objectContaining({
        amount: 75,
        payment_method: 'cash',
        reference_id: requestId,
        daily_cash_count_id: cashSessionId
      })
    ])

    const counts = db
      .prepare('SELECT type, COUNT(*) AS count FROM transactions GROUP BY type ORDER BY type')
      .all() as { type: string; count: number }[]
    expect(Object.fromEntries(counts.map((row) => [row.type, row.count]))).toEqual({
      maintenance_delivery: 1,
      return: 1,
      sale: 1
    })
  })

  it('rolls back each source operation when its ledger insert fails', async () => {
    const sessionUser = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get() as { id: number }
    openCashSession(db, sessionUser.id)
    const itemId = addItem(db, 'صنف rollback')

    registerAuthIpc(db)
    registerSalesIpc(db)
    registerMaintenanceIpc(db)
    await invoke('auth:login', trusted.event, { password: 'admin123' })

    db.exec(
      `CREATE TRIGGER reject_sale_ledger BEFORE INSERT ON transactions
       WHEN NEW.type = 'sale' BEGIN SELECT RAISE(ABORT, 'forced sale ledger failure'); END;`
    )
    const failedSale = await invoke<any>('sales:createInvoice', trusted.event, {
      items: [{ item_id: itemId, quantity: 2, price_type: 'retail' }],
      payment_method: 'cash',
      default_price_type: 'retail'
    })
    expect(failedSale.success).toBe(false)
    expect((db.prepare('SELECT COUNT(*) AS count FROM invoices').get() as { count: number }).count).toBe(0)
    expect((db.prepare('SELECT quantity FROM items WHERE id = ?').get(itemId) as { quantity: number }).quantity).toBe(5)
    expect((db.prepare('SELECT COUNT(*) AS count FROM stock_movements').get() as { count: number }).count).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count).toBe(0)

    db.exec('DROP TRIGGER reject_sale_ledger')
    const sale = await invoke<any>('sales:createInvoice', trusted.event, {
      items: [{ item_id: itemId, quantity: 2, price_type: 'retail' }],
      payment_method: 'cash',
      default_price_type: 'retail'
    })
    const invoiceId = sale.data.invoice.id as number
    expect(sale.success).toBe(true)

    db.exec(
      `CREATE TRIGGER reject_return_ledger BEFORE INSERT ON transactions
       WHEN NEW.type = 'return' BEGIN SELECT RAISE(ABORT, 'forced return ledger failure'); END;`
    )
    const failedReturn = await invoke<any>(
      'sales:createReturn',
      trusted.event,
      invoiceId,
      [{ item_id: itemId, quantity: 1 }]
    )
    expect(failedReturn.success).toBe(false)
    expect((db.prepare('SELECT COUNT(*) AS count FROM returns').get() as { count: number }).count).toBe(0)
    expect((db.prepare('SELECT quantity FROM items WHERE id = ?').get(itemId) as { quantity: number }).quantity).toBe(3)
    expect((db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count).toBe(1)

    db.exec('DROP TRIGGER reject_return_ledger')
    const request = await invoke<any>('maintenance:createRequest', trusted.event, {
      device_name: 'جهاز rollback'
    })
    const requestId = request.data.request.id as number
    await invoke('maintenance:updateStatus', trusted.event, requestId, 'repaired')
    db.exec(
      `CREATE TRIGGER reject_delivery_ledger BEFORE INSERT ON transactions
       WHEN NEW.type = 'maintenance_delivery'
       BEGIN SELECT RAISE(ABORT, 'forced delivery ledger failure'); END;`
    )
    const failedDelivery = await invoke<any>(
      'maintenance:markDelivered',
      trusted.event,
      requestId,
      { final_amount: 50, payment_method: 'cash' }
    )
    expect(failedDelivery.success).toBe(false)
    expect(
      db.prepare('SELECT status, total_amount, delivered_at FROM maintenance_requests WHERE id = ?').get(
        requestId
      )
    ).toEqual({ status: 'repaired', total_amount: 0, delivered_at: null })
    expect((db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count).toBe(1)
  })

  it('does not register or expose the removed arbitrary ledger writer', async () => {
    registerTransactionsIpc(db)
    expect(electronHarness.handlers.has('transactions:getByDateRange')).toBe(true)
    expect(electronHarness.handlers.has('transactions:record')).toBe(false)

    await import('../electron/preload/index')
    const api = electronHarness.exposed.get('api') as {
      transactions: Record<string, unknown>
    }
    expect(api.transactions).toBeDefined()
    expect(api.transactions).not.toHaveProperty('record')
    expect(Object.keys(api.transactions)).toEqual(['getByDateRange'])
  })

  it('always clears local auth state when the main-process logout fails', async () => {
    const error = new Error('transport failed')
    const clearLocalState = vi.fn()

    await expect(
      logoutWithLocalCleanup(async () => Promise.reject(error), clearLocalState)
    ).rejects.toBe(error)
    expect(clearLocalState).toHaveBeenCalledOnce()
  })
})
