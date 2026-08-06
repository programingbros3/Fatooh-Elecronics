import { dialog } from 'electron'
import type Database from 'better-sqlite3'
import { handleIpc, registerProtectedIpc } from './helpers'
import {
  getBackupHistory,
  runBackup,
  getBackupPathsConfig,
  setBackupDestinationDir,
  clearBackupDestinationDir,
  type BackupDestination,
  type BackupHistory,
  type BackupRunResult,
  type BackupPathsConfig
} from '../backup'
import { exportDatabaseTo, importDatabaseFrom } from '../restore'
import { businessDateForInstant, getShopTimezone } from '../domain/time'
import { BusinessError } from './errors'
import { requireAuthenticatedSession } from '../auth/session'
import { recordAuditEvent } from '../domain/audit'

export interface FilePickerResult {
  canceled: boolean
  filePath: string | null
}

// اسم افتراضي لملف التصدير: fatooh-electronics-2026-07-31.db - نفس صيغة تاريخ
// backupFileName بـ backup.ts لكن بدقة اليوم فقط (المستخدم بيختار الاسم/المسار بنفسه
// من حوار الحفظ، هاد بس اقتراح أولي)
function defaultExportFileName(db: Database.Database): string {
  const stamp = businessDateForInstant(new Date(), getShopTimezone(db))
  return `fatooh-electronics-${stamp}.db`
}

function assertBackupDestination(value: unknown): asserts value is BackupDestination {
  if (value !== 'local' && value !== 'onedrive') {
    throw new BusinessError('وجهة النسخ الاحتياطي غير صالحة')
  }
}

// غلاف IPC رفيع فوق electron/main/backup.ts - ما في منطق نسخ هون إطلاقًا، لأن نفس
// المنطق بينتادى كمان من الإقلاع التلقائي بـ index.ts (راجع التعليق أعلى backup.ts).

export function registerBackupIpc(db: Database.Database): void {
  // نسخة يدوية فورية. ⚠️ نجاح الغلاف (`success: true`) معناه إن التشغيل تم، **مش** إن
  // المقصدين نجحا: فشل OneDrive وحده حالة متوقعة ومسجَّلة بالنتيجة نفسها
  // (`onedrive.status === 'failed'`) لا استثناء يقلب الرد لفشل عام - وهذا بالضبط
  // معنى استقلالية المقصدين. الواجهة تقرأ حالة كل مقصد على حدة وتبني توستاتها منها.
  registerProtectedIpc('backup:runNow', () =>
    handleIpc<BackupRunResult>(() => runBackup(db, 'manual'))
  )

  // قراءة صرفة للسجل: آخر limit محاولة + آخر نجاح لكل مقصد
  registerProtectedIpc('backup:getHistory', (_event, limit?: number) =>
    handleIpc<BackupHistory>(() => getBackupHistory(db, limit))
  )

  // حالة مساري الوجهتين الحاليين - لشاشة الإعدادات، بلا تنفيذ أي نسخة
  registerProtectedIpc('backup:getPathsConfig', () =>
    handleIpc<BackupPathsConfig>(() => getBackupPathsConfig(db))
  )

  // اختيار مجلد جديد لمقصد معيّن عبر حوار نظام تشغيل حقيقي (dialog.showOpenDialog) -
  // نفس نمط reports:exportPdf/exportExcel: القناة وحدها تلمس dialog، والمسار المختار
  // يُحفَظ بجدول settings عبر backup.ts. إلغاء المستخدم للحوار يرجّع الحالة كما هي بلا تغيير.
  registerProtectedIpc('backup:chooseDestinationDir', (event, destination: BackupDestination) =>
    handleIpc<BackupPathsConfig>(async () => {
      assertBackupDestination(destination)
      const actor = requireAuthenticatedSession(event)
      const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openDirectory', 'createDirectory']
      })
      if (!canceled && filePaths.length > 0) {
        db.transaction(() => {
          setBackupDestinationDir(db, destination, filePaths[0])
          recordAuditEvent(db, {
            entityType: 'backup_destination',
            entityId: destination,
            action: 'changed',
            after: { customDirectoryConfigured: true },
            actorUserId: actor.userId
          })
        })()
      }
      return getBackupPathsConfig(db)
    })
  )

  // إرجاع مقصد لسلوكه الافتراضي (بلا مجلد مخصَّص محفوظ)
  registerProtectedIpc('backup:resetDestinationDir', (event, destination: BackupDestination) =>
    handleIpc<BackupPathsConfig>(() => {
      assertBackupDestination(destination)
      const actor = requireAuthenticatedSession(event)
      db.transaction(() => {
        clearBackupDestinationDir(db, destination)
        recordAuditEvent(db, {
          entityType: 'backup_destination',
          entityId: destination,
          action: 'reset_to_default',
          before: { customDirectoryConfigured: true },
          after: { customDirectoryConfigured: false },
          actorUserId: actor.userId
        })
      })()
      return getBackupPathsConfig(db)
    })
  )

  // تصدير يدوي لملف قاعدة بيانات كامل لمسار يختاره المستخدم مباشرة (بعكس النسخ
  // الاحتياطي التلقائي اللي بيكتب لمجلد وجهة مُعدَّ سلفًا) - راجع restore.ts
  registerProtectedIpc('backup:exportToFile', (event) =>
    handleIpc<FilePickerResult>(async () => {
      const actor = requireAuthenticatedSession(event)
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'تصدير قاعدة البيانات',
        defaultPath: defaultExportFileName(db),
        filters: [{ name: 'قاعدة بيانات SQLite', extensions: ['db'] }]
      })
      if (canceled || !filePath) return { canceled: true, filePath: null }

      await exportDatabaseTo(db, filePath)
      recordAuditEvent(db, {
        entityType: 'database',
        action: 'exported',
        after: { completed: true },
        actorUserId: actor.userId
      })
      return { canceled: false, filePath }
    })
  )

  // استيراد كامل يستبدل قاعدة البيانات الحية بملف يختاره المستخدم، ثم يعيد تشغيل
  // التطبيق من نفسه (راجع importDatabaseFrom بـ restore.ts) - لهيك الرد بالنجاح ما
  // بيوصل عمليًا للواجهة أبدًا إلا لو المستخدم ألغى الاختيار من الحوار
  registerProtectedIpc('backup:importFromFile', (event) =>
    handleIpc<FilePickerResult>(async () => {
      const actor = requireAuthenticatedSession(event)
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'استيراد قاعدة البيانات',
        properties: ['openFile'],
        filters: [{ name: 'قاعدة بيانات SQLite', extensions: ['db'] }]
      })
      if (canceled || filePaths.length === 0) return { canceled: true, filePath: null }

      recordAuditEvent(db, {
        entityType: 'database',
        action: 'import_requested',
        after: { safetyBackupRequired: true },
        actorUserId: actor.userId
      })
      try {
        await importDatabaseFrom(db, filePaths[0])
      } catch (error) {
        recordAuditEvent(db, {
          entityType: 'database',
          action: 'import_failed',
          after: { databaseReplaced: false },
          actorUserId: actor.userId
        })
        throw error
      }
      return { canceled: false, filePath: filePaths[0] }
    })
  )
}
