import { shell } from 'electron'
import { getDiagnosticsDirectory, logDiagnostic } from '../diagnostics'
import { BusinessError, handleIpc, registerProtectedIpc } from './helpers'
import { assertStringLength } from '../domain/validation'

export function registerDiagnosticsIpc(): void {
  registerProtectedIpc('diagnostics:openFolder', () =>
    handleIpc<void>(async () => {
      const error = await shell.openPath(getDiagnosticsDirectory())
      if (error) throw new BusinessError('تعذّر فتح مجلد التشخيص')
    })
  )

  registerProtectedIpc('diagnostics:reportRendererError', (_event, summary: unknown) =>
    handleIpc<void>(() => {
      const safeSummary = assertStringLength(summary, 'ملخص الخطأ', { min: 1, max: 200 })
      logDiagnostic('error', 'renderer.error_boundary', safeSummary)
    })
  )
}
