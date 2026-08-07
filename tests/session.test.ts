import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  clearAuthenticatedSession,
  createAuthenticatedSession,
  hasSessionForWebContents,
  registerTrustedMainWindow,
  requireAuthenticatedSession,
  requireTrustedMainFrame
} from '../electron/main/auth/session'

function fixture(id = 10): {
  window: any
  event: any
  destroy: () => void
  htmlPath: string
} {
  const htmlPath = path.resolve('/tmp/fatooh-test/index.html')
  const mainFrame = {
    processId: 2,
    routingId: 3,
    url: pathToFileURL(htmlPath).href
  }
  let destroyed = false
  let onDestroyed = (): void => undefined
  const webContents = {
    id,
    mainFrame,
    isDestroyed: () => destroyed,
    once: (_name: string, callback: () => void) => {
      onDestroyed = callback
    }
  }
  return {
    window: { webContents },
    event: { sender: webContents, senderFrame: mainFrame },
    htmlPath,
    destroy: () => {
      destroyed = true
      onDestroyed()
    }
  }
}

describe('main-process authentication session', () => {
  it('rejects a protected request before login and after logout', () => {
    const current = fixture(101)
    registerTrustedMainWindow(current.window, { productionHtmlPath: current.htmlPath })
    expect(() => requireAuthenticatedSession(current.event)).toThrow('انتهت جلسة الدخول')
    createAuthenticatedSession(current.event, { id: 7, full_name: 'موظف' })
    expect(requireAuthenticatedSession(current.event).userId).toBe(7)
    clearAuthenticatedSession(current.event)
    expect(() => requireAuthenticatedSession(current.event)).toThrow('انتهت جلسة الدخول')
  })

  it('rejects subframes and another sender', () => {
    const current = fixture(102)
    registerTrustedMainWindow(current.window, { productionHtmlPath: current.htmlPath })
    expect(() =>
      requireTrustedMainFrame({
        ...current.event,
        senderFrame: { ...current.event.senderFrame, routingId: 99 }
      })
    ).toThrow('إطار غير موثوق')
    const other = fixture(103)
    expect(() => requireTrustedMainFrame(other.event)).toThrow('نافذة غير موثوقة')
  })

  it('clears the session when webContents is destroyed', () => {
    const current = fixture(104)
    registerTrustedMainWindow(current.window, { productionHtmlPath: current.htmlPath })
    createAuthenticatedSession(current.event, { id: 4, full_name: 'موظف' })
    expect(hasSessionForWebContents(104)).toBe(true)
    current.destroy()
    expect(hasSessionForWebContents(104)).toBe(false)
  })
})
