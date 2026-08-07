import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron'
import { BusinessError } from '../ipc/errors'

export interface AuthenticatedSession {
  userId: number
  fullName: string
  webContentsId: number
  loggedInAt: string
}

let trustedWebContents: WebContents | null = null
let expectedDevelopmentOrigin: string | null = null
let expectedProductionUrl: string | null = null
const sessions = new Map<number, AuthenticatedSession>()

function normalizeOrigin(rawUrl: string): string {
  const parsed = new URL(rawUrl)
  return parsed.origin
}

export function registerTrustedMainWindow(
  window: BrowserWindow,
  options: { developmentUrl?: string; productionHtmlPath: string }
): void {
  trustedWebContents = window.webContents
  expectedDevelopmentOrigin = options.developmentUrl
    ? normalizeOrigin(options.developmentUrl)
    : null
  expectedProductionUrl = pathToFileURL(path.resolve(options.productionHtmlPath)).href

  const webContentsId = window.webContents.id
  window.webContents.once('destroyed', () => {
    sessions.delete(webContentsId)
    if (trustedWebContents?.id === webContentsId) trustedWebContents = null
  })
}

function isExpectedFrameUrl(rawUrl: string): boolean {
  try {
    const actual = new URL(rawUrl)
    if (expectedDevelopmentOrigin !== null) {
      return actual.origin === expectedDevelopmentOrigin
    }

    if (expectedProductionUrl === null) return false
    const expected = new URL(expectedProductionUrl)
    return (
      actual.protocol === 'file:' &&
      actual.host === expected.host &&
      decodeURIComponent(actual.pathname) === decodeURIComponent(expected.pathname)
    )
  } catch {
    return false
  }
}

export function requireTrustedMainFrame(event: IpcMainInvokeEvent): void {
  if (
    trustedWebContents === null ||
    trustedWebContents.isDestroyed() ||
    event.sender.id !== trustedWebContents.id
  ) {
    throw new BusinessError('تم رفض الطلب لأنه صادر من نافذة غير موثوقة')
  }

  const frame = event.senderFrame
  const mainFrame = event.sender.mainFrame
  if (
    frame === null ||
    frame.processId !== mainFrame.processId ||
    frame.routingId !== mainFrame.routingId
  ) {
    throw new BusinessError('تم رفض الطلب لأنه صادر من إطار غير موثوق')
  }

  if (!isExpectedFrameUrl(frame.url)) {
    throw new BusinessError('تم رفض الطلب لأن مصدر الصفحة غير موثوق')
  }
}

export function createAuthenticatedSession(
  event: IpcMainInvokeEvent,
  user: { id: number; full_name: string }
): AuthenticatedSession {
  requireTrustedMainFrame(event)
  const session: AuthenticatedSession = {
    userId: user.id,
    fullName: user.full_name,
    webContentsId: event.sender.id,
    loggedInAt: new Date().toISOString()
  }
  sessions.set(event.sender.id, session)
  return session
}

export function clearAuthenticatedSession(event: IpcMainInvokeEvent): void {
  requireTrustedMainFrame(event)
  sessions.delete(event.sender.id)
}

export function clearSessionForWebContents(webContentsId: number): void {
  sessions.delete(webContentsId)
}

export function requireAuthenticatedSession(event: IpcMainInvokeEvent): AuthenticatedSession {
  requireTrustedMainFrame(event)
  const session = sessions.get(event.sender.id)
  if (!session) throw new BusinessError('انتهت جلسة الدخول، سجّل الدخول من جديد')
  return session
}

export function hasSessionForWebContents(webContentsId: number): boolean {
  return sessions.has(webContentsId)
}
