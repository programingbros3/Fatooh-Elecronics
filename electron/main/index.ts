import path from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { getDb } from './db/connection'
import { runMigrations } from './db/migrate'
import { registerIpcHandlers } from './ipc'
import { cleanupOrphanBackupPartials, runAutoBackupIfNeeded } from './backup'
import { registerTrustedMainWindow } from './auth/session'
import { cleanupOrphanImportFiles } from './restore'
import {
  beginDatabaseOperationShutdown,
  getActiveDatabaseOperation
} from './operationCoordinator'
import { initializeDiagnostics, logDiagnostic } from './diagnostics'

process.on('uncaughtException', (err) => {
  logDiagnostic('error', 'main.uncaughtException', err)
})

process.on('unhandledRejection', (reason) => {
  logDiagnostic('error', 'main.unhandledRejection', reason)
})

const isDev = !app.isPackaged
const rendererHtmlPath = path.join(__dirname, '../renderer/index.html')
let mainWindow: BrowserWindow | null = null
let quitAfterBackup = false

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.once('ready-to-show', () => win.show())

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    logDiagnostic('error', `window.load_failed.${errorCode}`, errorDescription)
  })

  win.webContents.setWindowOpenHandler((details) => {
    const protocol = (() => {
      try {
        return new URL(details.url).protocol
      } catch {
        return ''
      }
    })()
    if (protocol === 'https:' || protocol === 'http:') void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })

  registerTrustedMainWindow(win, {
    developmentUrl: isDev ? process.env['ELECTRON_RENDERER_URL'] : undefined,
    productionHtmlPath: rendererHtmlPath
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(rendererHtmlPath)
  }

  return win
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })

  app
    .whenReady()
    .then(() => {
    initializeDiagnostics()
    cleanupOrphanImportFiles()
    const db = getDb()
    runMigrations(db)
    cleanupOrphanBackupPartials(db)
    registerIpcHandlers(db)

    const win = createWindow()
    mainWindow = win
    win.once('closed', () => {
      if (mainWindow === win) mainWindow = null
    })

    // النسخة الاحتياطية التلقائية اليومية: بتنطلق بعد ما تخلص النافذة تحميلها، وبلا
    // await - فما بتأخّر الإقلاع ولا بتأجّل ظهور الواجهة. runAutoBackupIfNeeded بتفحص
    // بنفسها إذا اليوم إله نسخة تلقائية ناجحة أصلاً وبتخرج فورًا، وبتبلع كل أخطائها
    // داخليًا (النسخ الاحتياطي ما بيصير يوقّف التطبيق). التسجيل هون على أول نافذة بس،
    // مش داخل createWindow، حتى ما تعيد 'activate' تشغيله بلا داعي.
    win.webContents.once('did-finish-load', () => {
      void runAutoBackupIfNeeded(db)
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
    })
  })
  .catch((err) => {
    logDiagnostic('error', 'main.startup', err)
    dialog.showErrorBox(
      'تعذر تشغيل التطبيق',
      'حدث خطأ أثناء تهيئة التطبيق. راجع سجل التشغيل أو تواصل مع الدعم.'
    )
  })
}

app.on('before-quit', (event) => {
  if (quitAfterBackup) return
  beginDatabaseOperationShutdown()
  const activeBackup = getActiveDatabaseOperation()
  if (!activeBackup) return
  event.preventDefault()
  void activeBackup.finally(() => {
    quitAfterBackup = true
    app.quit()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
