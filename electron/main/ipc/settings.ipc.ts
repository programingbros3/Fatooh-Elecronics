import type Database from 'better-sqlite3'
import { BusinessError, handleIpc, registerProtectedIpc } from './helpers'
import { assertValidTimezone } from '../domain/time'
import { requireAuthenticatedSession } from '../auth/session'
import { recordAuditEvent } from '../domain/audit'

const ALLOWED_SETTINGS = new Set(['shop_name', 'currency_symbol', 'shop_timezone'])

function assertAllowedSetting(key: string): void {
  if (!ALLOWED_SETTINGS.has(key)) throw new BusinessError('مفتاح الإعداد غير مسموح')
}

export function registerSettingsIpc(db: Database.Database): void {
  registerProtectedIpc('settings:get', (_event, key: string) =>
    handleIpc<string | null>(() => {
      assertAllowedSetting(key)
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
        | { value: string }
        | undefined
      return row?.value ?? null
    })
  )

  registerProtectedIpc('settings:set', (event, key: string, value: string) =>
    handleIpc<void>(() => {
      assertAllowedSetting(key)
      if (typeof value !== 'string' || value.length > 100) throw new BusinessError('قيمة الإعداد طويلة أو غير صالحة')
      const normalized = value.trim()
      if (key === 'shop_name' && normalized.length < 1) {
        throw new BusinessError('اسم المتجر مطلوب')
      }
      if (key === 'shop_timezone') assertValidTimezone(normalized)
      if (key === 'currency_symbol' && (normalized.length < 1 || normalized.length > 5)) {
        throw new BusinessError('رمز العملة يجب أن يكون بين حرف وخمسة أحرف')
      }
      const actor = requireAuthenticatedSession(event)
      const before = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
        | { value: string }
        | undefined
      db.transaction(() => {
        db.prepare(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
        ).run(key, normalized)
        recordAuditEvent(db, {
          entityType: 'setting',
          entityId: key,
          action: 'updated',
          before: { value: before?.value ?? null },
          after: { value: normalized },
          actorUserId: actor.userId
        })
      })()
    })
  )
}
