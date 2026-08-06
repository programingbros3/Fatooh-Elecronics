import { Component, type ErrorInfo, type ReactNode } from 'react'

interface State {
  failed: boolean
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[renderer] uncaught render error', error.name, info.componentStack)
    void window.api.diagnostics.reportRendererError(error.name).catch(() => undefined)
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <main className="route-fallback" role="alert">
        <h1>تعذّر عرض هذه الشاشة</h1>
        <p>
          أعد المحاولة. إذا تكرر الخطأ، افتح مجلد التشخيص من الإعدادات ثم تواصل مع الدعم
          واذكر وقت حدوثه.
        </p>
        <div>
          <button type="button" onClick={() => this.setState({ failed: false })}>إعادة المحاولة</button>
          <button type="button" onClick={() => { window.location.hash = '#/dashboard'; this.setState({ failed: false }) }}>
            العودة للرئيسية
          </button>
        </div>
      </main>
    )
  }
}
