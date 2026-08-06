import { BusinessError } from './ipc/errors'

export type DatabaseOperationState = 'idle' | 'backing_up' | 'importing' | 'exporting'

interface ActiveOperation {
  state: Exclude<DatabaseOperationState, 'idle'>
  promise: Promise<unknown>
}

let activeOperation: ActiveOperation | null = null
let shutdownStarted = false

const OPERATION_LABELS: Record<Exclude<DatabaseOperationState, 'idle'>, string> = {
  backing_up: 'نسخ احتياطي',
  importing: 'استيراد قاعدة البيانات',
  exporting: 'تصدير قاعدة البيانات'
}

export function getDatabaseOperationState(): DatabaseOperationState {
  return activeOperation?.state ?? 'idle'
}

export function getActiveDatabaseOperation(): Promise<unknown> | null {
  return activeOperation?.promise ?? null
}

export function beginDatabaseOperationShutdown(): void {
  shutdownStarted = true
}

export function resetDatabaseOperationCoordinatorForTests(): void {
  activeOperation = null
  shutdownStarted = false
}

export function runDatabaseOperation<T>(
  state: Exclude<DatabaseOperationState, 'idle'>,
  task: () => Promise<T>,
  options: { reuseIfSame?: boolean } = {}
): Promise<T> {
  if (shutdownStarted) {
    return Promise.reject(new BusinessError('التطبيق قيد الإغلاق ولا يمكن بدء عملية جديدة'))
  }

  if (activeOperation) {
    if (options.reuseIfSame && activeOperation.state === state) {
      return activeOperation.promise as Promise<T>
    }
    return Promise.reject(
      new BusinessError(
        `لا يمكن بدء ${OPERATION_LABELS[state]} أثناء تنفيذ ${OPERATION_LABELS[activeOperation.state]}`
      )
    )
  }

  const promise = Promise.resolve().then(task)
  activeOperation = { state, promise }
  void promise.finally(() => {
    if (activeOperation?.promise === promise) activeOperation = null
  }).catch(() => undefined)
  return promise
}
