import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearPersistedStateOnLogout,
  decodePersistedValue,
  persistedStorageKey
} from '../src/hooks/usePersistedState'

function envelope(value: unknown, version = 1, expiresAt: number | null = null): string {
  return JSON.stringify({ __fatoohPersisted: true, version, expiresAt, value })
}

describe('persisted state decoding', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('resets corrupt JSON and invalid runtime shapes safely', () => {
    expect(decodePersistedValue('{broken', 'sales', { version: 1 }).value).toBe('sales')
    expect(
      decodePersistedValue(envelope('not-a-tab'), 'sales', {
        version: 1,
        validate: (value): value is 'sales' | 'profit' =>
          value === 'sales' || value === 'profit'
      })
    ).toEqual({ value: 'sales', removeStoredValue: true })
    expect(
      decodePersistedValue(envelope(37), 50, {
        version: 1,
        validate: (value): value is number => [10, 50, 100, 250].includes(value as number)
      }).value
    ).toBe(50)
  })

  it('migrates an explicitly supported old version', () => {
    const decoded = decodePersistedValue(envelope({ selected: 'profit' }, 1), 'sales', {
      version: 2,
      validate: (value): value is string => value === 'sales' || value === 'profit',
      migrate: (value, previousVersion) =>
        previousVersion === 1 && typeof value === 'object' && value !== null
          ? String((value as { selected?: unknown }).selected)
          : null
    })
    expect(decoded).toEqual({ value: 'profit', removeStoredValue: false })
  })

  it('expires a sensitive customer draft', () => {
    const decoded = decodePersistedValue(envelope('اسم زبون', 1, 1_000), '', {
      version: 1,
      validate: (value): value is string => typeof value === 'string'
    }, 1_001)
    expect(decoded).toEqual({ value: '', removeStoredValue: true })
  })

  it('separates user namespaces and clears registered drafts on logout', () => {
    expect(persistedStorageKey('draft', 'user:1')).toBe('user:1:draft')
    expect(persistedStorageKey('draft', 'user:2')).toBe('user:2:draft')

    const values = new Map<string, string>([
      ['fatooh:persisted:clear-on-logout', JSON.stringify(['user:1:draft'])],
      ['user:1:draft', 'private'],
      ['global:pageSize', '50']
    ])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key)
    })

    clearPersistedStateOnLogout()
    expect(values.has('user:1:draft')).toBe(false)
    expect(values.has('fatooh:persisted:clear-on-logout')).toBe(false)
    expect(values.get('global:pageSize')).toBe('50')
  })
})
