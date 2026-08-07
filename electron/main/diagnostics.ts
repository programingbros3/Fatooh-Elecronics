import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'

const MAX_LOG_BYTES = 1_000_000
const MAX_ARCHIVES = 3
let initialized = false
let logFilePath: string | null = null

export function getDiagnosticsDirectory(): string {
  return path.join(app.getPath('userData'), 'diagnostics')
}

function rotateIfNeeded(filePath: string): void {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size < MAX_LOG_BYTES) return
  for (let index = MAX_ARCHIVES; index >= 1; index -= 1) {
    const source = index === 1 ? filePath : `${filePath}.${index - 1}`
    const destination = `${filePath}.${index}`
    if (!fs.existsSync(source)) continue
    fs.rmSync(destination, { force: true })
    fs.renameSync(source, destination)
  }
}

export function initializeDiagnostics(): void {
  const directory = getDiagnosticsDirectory()
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  logFilePath = path.join(directory, 'application.log')
  rotateIfNeeded(logFilePath)
  initialized = true
  logDiagnostic('info', 'startup', 'بدأ تشغيل التطبيق')
}

function redact(value: string): string {
  let result = value
    .replace(/(password(?:_hash)?|كلمة\s*السر)\s*[:=]\s*[^\s,;}]+/giu, '$1=[محجوب]')
    .replace(/\b(?:\+?\d[\d\s-]{6,}\d)\b/g, '[رقم محجوب]')

  for (const sensitivePath of [os.homedir(), app.getPath('userData')]) {
    if (sensitivePath) result = result.split(sensitivePath).join('[مسار خاص]')
  }
  return result.slice(0, 4_000)
}

function messageOf(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`
  if (typeof value === 'string') return value
  return 'خطأ غير معروف (لم تُسجّل الحمولة الخام لحماية البيانات)'
}

export function logDiagnostic(
  level: 'info' | 'warn' | 'error',
  context: string,
  detail: unknown
): void {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${redact(context)} ${redact(messageOf(detail))}\n`
  if (!initialized || !logFilePath) {
    if (level === 'error') console.error(line.trim())
    return
  }
  try {
    rotateIfNeeded(logFilePath)
    fs.appendFileSync(logFilePath, line, { encoding: 'utf8', mode: 0o600 })
  } catch {
    // فشل التشخيص لا يجوز أن يمنع تشغيل نقطة البيع.
  }
}
