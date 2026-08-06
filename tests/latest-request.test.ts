import { describe, expect, it } from 'vitest'
import {
  canExportLoadedResult,
  LatestRequestGuard
} from '../src/hooks/useLatestRequest'

describe('latest request state', () => {
  it('prevents a slower request A from replacing the later request B', async () => {
    const guard = new LatestRequestGuard()
    const applied: string[] = []
    const requestA = guard.begin()
    const requestB = guard.begin()

    await Promise.resolve().then(() => {
      if (guard.isCurrent(requestB)) applied.push('B')
    })
    await Promise.resolve().then(() => {
      if (guard.isCurrent(requestA)) applied.push('A')
    })

    expect(applied).toEqual(['B'])
  })

  it('disables export after reload failure and enables it after a successful retry', () => {
    const previousReport = { total: 10 }
    const previousQuery = { from: '2026-01-01', to: '2026-01-31' }
    expect(
      canExportLoadedResult(previousReport, previousQuery, false, 'تعذّر إعادة التحميل')
    ).toBe(false)
    expect(canExportLoadedResult(null, null, true, null)).toBe(false)
    expect(canExportLoadedResult({ total: 12 }, previousQuery, false, null)).toBe(true)
  })
})
