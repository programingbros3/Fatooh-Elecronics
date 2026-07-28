import path from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { getDb } from './db/connection'
import { runMigrations } from './db/migrate'
import { registerIpcHandlers } from './ipc'
import { runAutoBackupIfNeeded } from './backup'

process.on('uncaughtException', (err) => {
  console.error('[main] uncaughtException:', err)
})

process.on('unhandledRejection', (reason) => {
  console.error('[main] unhandledRejection:', reason)
})

const isDev = !app.isPackaged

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
      sandbox: false
    }
  })

  win.once('ready-to-show', () => win.show())

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error('[main] did-fail-load:', errorCode, errorDescription)
  })

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

app
  .whenReady()
  .then(() => {
    const db = getDb()
    runMigrations(db)
    registerIpcHandlers(db)

    const win = createWindow()

    // النسخة الاحتياطية التلقائية اليومية: بتنطلق بعد ما تخلص النافذة تحميلها، وبلا
    // await - فما بتأخّر الإقلاع ولا بتأجّل ظهور الواجهة. runAutoBackupIfNeeded بتفحص
    // بنفسها إذا اليوم إله نسخة تلقائية ناجحة أصلاً وبتخرج فورًا، وبتبلع كل أخطائها
    // داخليًا (النسخ الاحتياطي ما بيصير يوقّف التطبيق). التسجيل هون على أول نافذة بس،
    // مش داخل createWindow، حتى ما تعيد 'activate' تشغيله بلا داعي.
    win.webContents.once('did-finish-load', () => {
      void runAutoBackupIfNeeded(db)
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  .catch((err) => {
    console.error('[main] startup failed:', err)
  })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
