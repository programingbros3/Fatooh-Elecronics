// نسخة الـ renderer من أشكال بيانات electron/main/backup.ts - مكرَّرة عن قصد لنفس سبب
// src/types/dailyCash.ts و reports.ts (src و electron مشروعا TypeScript منفصلان، وكود
// الـ renderer ممنوع يستورد من الـ main process). الحقول snake_case لما تكون صفوف
// قاعدة بيانات، و camelCase للقيم المحسوبة اللي ما إلها عمود بالمخطط.

export type BackupType = 'auto' | 'manual'
export type BackupDestination = 'local' | 'onedrive'
export type BackupStatus = 'success' | 'failed'

// صف backups_log - location هو المقصد ('local'/'onedrive') لا مسار الملف
export interface BackupLogEntry {
  id: number
  backup_type: BackupType
  location: BackupDestination
  status: BackupStatus
  file_path: string | null
  error_message: string | null
  created_at: string
}

export interface BackupAttemptResult {
  destination: BackupDestination
  status: BackupStatus
  filePath: string | null
  errorMessage: string | null
}

export interface BackupHistory {
  entries: BackupLogEntry[]
  lastLocalSuccessAt: string | null
  lastOneDriveSuccessAt: string | null
}

// نتيجة تشغيل واحد: مقصدان مستقلان + السجل المحدَّث (فما في نداء تاني بعد "نسخ الآن")
export interface BackupRunResult {
  type: BackupType
  local: BackupAttemptResult
  onedrive: BackupAttemptResult
  history: BackupHistory
}

// حالة مسار وجهة واحدة كما تُعرض بشاشة الإعدادات - راجع BackupDestinationPathInfo
// بـ electron/main/backup.ts لشرح كل حقل
export interface BackupDestinationPathInfo {
  customDir: string | null
  effectiveDir: string | null
  unavailableReason: string | null
}

export interface BackupPathsConfig {
  local: BackupDestinationPathInfo
  onedrive: BackupDestinationPathInfo
}

// نتيجة حوار اختيار ملف (تصدير/استيراد) - canceled: true لو المستخدم أغلق الحوار بلا اختيار
export interface FilePickerResult {
  canceled: boolean
  filePath: string | null
}
