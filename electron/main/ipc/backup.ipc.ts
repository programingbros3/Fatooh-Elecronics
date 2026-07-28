import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc } from './helpers'
import { getBackupHistory, runBackup, type BackupHistory, type BackupRunResult } from '../backup'

// غلاف IPC رفيع فوق electron/main/backup.ts - ما في منطق نسخ هون إطلاقًا، لأن نفس
// المنطق بينتادى كمان من الإقلاع التلقائي بـ index.ts (راجع التعليق أعلى backup.ts).

export function registerBackupIpc(db: Database.Database): void {
  // نسخة يدوية فورية. ⚠️ نجاح الغلاف (`success: true`) معناه إن التشغيل تم، **مش** إن
  // المقصدين نجحا: فشل OneDrive وحده حالة متوقعة ومسجَّلة بالنتيجة نفسها
  // (`onedrive.status === 'failed'`) لا استثناء يقلب الرد لفشل عام - وهذا بالضبط
  // معنى استقلالية المقصدين. الواجهة تقرأ حالة كل مقصد على حدة وتبني توستاتها منها.
  ipcMain.handle('backup:runNow', () =>
    handleIpc<BackupRunResult>(() => runBackup(db, 'manual'))
  )

  // قراءة صرفة للسجل: آخر limit محاولة + آخر نجاح لكل مقصد
  ipcMain.handle('backup:getHistory', (_event, limit?: number) =>
    handleIpc<BackupHistory>(() => getBackupHistory(db, limit))
  )
}
