import { useCallback, useEffect, useRef, useState } from 'react'

const CLEAR_ON_LOGOUT_REGISTRY = 'fatooh:persisted:clear-on-logout'

interface StoredEnvelope<T> {
  __fatoohPersisted: true
  version: number
  expiresAt: number | null
  value: T
}

export interface PersistedStateOptions<T> {
  version?: number
  validate?: (value: unknown) => value is T
  migrate?: (value: unknown, previousVersion: number) => T | null
  expiresInMs?: number
  namespace?: string
  clearOnLogout?: boolean
}

interface StoredReadResult<T> {
  value: T
  removeStoredValue: boolean
}

function matchesDefaultShape(value: unknown, fallback: unknown): boolean {
  if (fallback === null) return value === null
  if (Array.isArray(fallback)) {
    if (!Array.isArray(value)) return false
    // An empty fallback cannot describe an element schema. Callers persisting arrays must
    // provide an explicit validator; otherwise only the empty value is accepted safely.
    if (fallback.length === 0) return value.length === 0
    return value.every((entry) => matchesDefaultShape(entry, fallback[0]))
  }
  if (typeof fallback === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (typeof fallback !== 'object') return typeof value === typeof fallback
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return Object.keys(fallback as object).every((key) =>
    matchesDefaultShape(
      (value as Record<string, unknown>)[key],
      (fallback as Record<string, unknown>)[key]
    )
  )
}

function isStoredEnvelope(value: unknown): value is StoredEnvelope<unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  return (
    candidate.__fatoohPersisted === true &&
    Number.isInteger(candidate.version) &&
    typeof candidate.version === 'number' &&
    candidate.version >= 0 &&
    (candidate.expiresAt === null ||
      (typeof candidate.expiresAt === 'number' && Number.isFinite(candidate.expiresAt))) &&
    Object.prototype.hasOwnProperty.call(candidate, 'value')
  )
}

export function decodePersistedValue<T>(
  raw: string | null,
  fallback: T,
  options: PersistedStateOptions<T>,
  now: number = Date.now()
): StoredReadResult<T> {
  if (raw === null) return { value: fallback, removeStoredValue: false }

  try {
    const parsed: unknown = JSON.parse(raw)
    const targetVersion = options.version ?? 1
    if (!Number.isInteger(targetVersion) || targetVersion < 1) {
      return { value: fallback, removeStoredValue: true }
    }

    const envelope = isStoredEnvelope(parsed) ? parsed : null
    const previousVersion = envelope?.version ?? 0
    const storedValue = envelope?.value ?? parsed

    if (envelope?.expiresAt !== null && envelope?.expiresAt !== undefined && now >= envelope.expiresAt) {
      return { value: fallback, removeStoredValue: true }
    }

    const validate = options.validate ?? ((value: unknown): value is T => matchesDefaultShape(value, fallback))
    let candidate: unknown = storedValue

    if (previousVersion !== targetVersion) {
      // Version zero is the legacy, unwrapped format. It has a safe implicit migration when
      // the current runtime validator accepts it; all other version changes are explicit.
      if (previousVersion === 0 && validate(storedValue)) candidate = storedValue
      else candidate = options.migrate?.(storedValue, previousVersion) ?? null
    }

    if (!validate(candidate)) return { value: fallback, removeStoredValue: true }
    return { value: candidate, removeStoredValue: false }
  } catch {
    return { value: fallback, removeStoredValue: true }
  }
}

function registerClearOnLogoutKey(key: string): void {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CLEAR_ON_LOGOUT_REGISTRY) ?? '[]')
    const keys = Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string')
      : []
    if (!keys.includes(key)) {
      localStorage.setItem(CLEAR_ON_LOGOUT_REGISTRY, JSON.stringify([...keys, key]))
    }
  } catch {
    localStorage.setItem(CLEAR_ON_LOGOUT_REGISTRY, JSON.stringify([key]))
  }
}

export function clearPersistedStateOnLogout(): void {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CLEAR_ON_LOGOUT_REGISTRY) ?? '[]')
    if (Array.isArray(parsed)) {
      parsed.forEach((key) => {
        if (typeof key === 'string') localStorage.removeItem(key)
      })
    }
  } catch {
    // A corrupt registry must never block logout; removing the registry below resets it.
  } finally {
    localStorage.removeItem(CLEAR_ON_LOGOUT_REGISTRY)
  }
}

function readStoredValue<T>(key: string, fallback: T, options: PersistedStateOptions<T>): T {
  const result = decodePersistedValue(localStorage.getItem(key), fallback, options)
  if (result.removeStoredValue) localStorage.removeItem(key)
  return result.value
}

interface KeyedValue<T> {
  key: string
  value: T
}

export function persistedStorageKey(key: string, namespace?: string): string {
  return namespace ? `${namespace}:${key}` : key
}

export function usePersistedState<T>(
  key: string,
  defaultValue: T,
  options: PersistedStateOptions<T> = {}
) {
  const storageKey = persistedStorageKey(key, options.namespace)
  const [entry, setEntry] = useState<KeyedValue<T>>(() => ({
    key: storageKey,
    value: readStoredValue(storageKey, defaultValue, options)
  }))
  const valueRef = useRef(entry.value)

  // A user namespace can change without unmounting the consuming component. Derive the new
  // value before this render is committed so the previous user's draft is never painted or
  // written under the next user's key.
  let activeEntry = entry
  if (entry.key !== storageKey) {
    activeEntry = {
      key: storageKey,
      value: readStoredValue(storageKey, defaultValue, options)
    }
    valueRef.current = activeEntry.value
    setEntry(activeEntry)
  }

  useEffect(() => {
    if (options.clearOnLogout) registerClearOnLogoutKey(storageKey)
  }, [options.clearOnLogout, storageKey])

  const write = useCallback(
    (nextValue: T) => {
      const expiresInMs = options.expiresInMs
      const envelope: StoredEnvelope<T> = {
        __fatoohPersisted: true,
        version: options.version ?? 1,
        expiresAt:
          typeof expiresInMs === 'number' && Number.isFinite(expiresInMs) && expiresInMs > 0
            ? Date.now() + expiresInMs
            : null,
        value: nextValue
      }
      try {
        localStorage.setItem(storageKey, JSON.stringify(envelope))
        if (options.clearOnLogout) registerClearOnLogoutKey(storageKey)
      } catch {
        // React state remains authoritative if storage is unavailable or full.
      }
    },
    [options.clearOnLogout, options.expiresInMs, options.version, storageKey]
  )

  const setPersistedValue = useCallback<React.Dispatch<React.SetStateAction<T>>>(
    (nextValue) => {
      const resolved =
        typeof nextValue === 'function'
          ? (nextValue as (previousValue: T) => T)(valueRef.current)
          : nextValue
      valueRef.current = resolved
      write(resolved)
      setEntry({ key: storageKey, value: resolved })
    },
    [storageKey, write]
  )

  return [activeEntry.value, setPersistedValue] as const
}
