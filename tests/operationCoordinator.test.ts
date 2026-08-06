import { afterEach, describe, expect, it } from 'vitest'
import {
  beginDatabaseOperationShutdown,
  getActiveDatabaseOperation,
  getDatabaseOperationState,
  resetDatabaseOperationCoordinatorForTests,
  runDatabaseOperation
} from '../electron/main/operationCoordinator'

afterEach(() => resetDatabaseOperationCoordinatorForTests())

describe('database operation coordinator', () => {
  it('reuses one active backup promise', async () => {
    let finish!: (value: number) => void
    const task = new Promise<number>((resolve) => {
      finish = resolve
    })

    const first = runDatabaseOperation('backing_up', () => task, { reuseIfSame: true })
    const second = runDatabaseOperation('backing_up', async () => 99, { reuseIfSame: true })

    expect(second).toBe(first)
    expect(getDatabaseOperationState()).toBe('backing_up')
    finish(7)
    await expect(second).resolves.toBe(7)
    await Promise.resolve()
    expect(getDatabaseOperationState()).toBe('idle')
  })

  it('rejects an import while a backup is active', async () => {
    let finish!: () => void
    const task = new Promise<void>((resolve) => {
      finish = resolve
    })
    const backup = runDatabaseOperation('backing_up', () => task)

    await expect(runDatabaseOperation('importing', async () => undefined)).rejects.toThrow(
      'أثناء تنفيذ نسخ احتياطي'
    )
    finish()
    await backup
  })

  it('blocks new work during shutdown while exposing the active job', async () => {
    let finish!: () => void
    const task = new Promise<void>((resolve) => {
      finish = resolve
    })
    const exportJob = runDatabaseOperation('exporting', () => task)
    expect(getActiveDatabaseOperation()).toBe(exportJob)

    beginDatabaseOperationShutdown()
    await expect(runDatabaseOperation('backing_up', async () => undefined)).rejects.toThrow(
      'التطبيق قيد الإغلاق'
    )
    finish()
    await exportJob
  })
})
