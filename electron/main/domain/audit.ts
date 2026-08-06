import type Database from 'better-sqlite3'
import { BusinessError } from '../ipc/errors'
import { nowUtcIso } from './time'

const MAX_SNAPSHOT_BYTES = 64 * 1024

export interface AuditEventData {
  entityType: string
  entityId?: number | string | null
  action: string
  before?: unknown
  after?: unknown
  reason?: string | null
  actorUserId: number
  createdAt?: string
}

function serializeSnapshot(value: unknown): string | null {
  if (value === undefined || value === null) return null
  const serialized = JSON.stringify(value)
  if (Buffer.byteLength(serialized, 'utf8') > MAX_SNAPSHOT_BYTES) {
    throw new BusinessError('بيانات التدقيق أكبر من الحد المسموح')
  }
  return serialized
}

export function recordAuditEvent(db: Database.Database, event: AuditEventData): number {
  const result = db
    .prepare(
      `INSERT INTO audit_events
         (entity_type, entity_id, action, before_snapshot, after_snapshot, reason,
          actor_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      event.entityType,
      event.entityId == null ? null : String(event.entityId),
      event.action,
      serializeSnapshot(event.before),
      serializeSnapshot(event.after),
      event.reason ?? null,
      event.actorUserId,
      event.createdAt ?? nowUtcIso()
    )
  return Number(result.lastInsertRowid)
}
