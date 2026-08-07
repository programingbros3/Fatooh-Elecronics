// نسخة الـ renderer من أشكال بيانات dailyCash.ipc.ts - مكرَّرة عن قصد لنفس سبب
// src/types/reports.ts و sales.ts و maintenance.ts (src و electron مشروعا TypeScript منفصلان،
// وكود الـ renderer ممنوع يستورد من الـ main process). الحقول snake_case لما تكون صفوف
// قاعدة بيانات، و camelCase للقيم المحسوبة اللي ما إلها عمود بالمخطط.

export interface CashWithdrawal {
  id: number
  daily_cash_count_id: number
  amount: number
  reason: string | null
  created_at: string
}

export interface DailyCashCount {
  id: number
  count_date: string
  opening_cash: number
  expected_cash: number | null
  actual_cash: number | null
  expected_visa: number | null
  actual_visa: number | null
  difference_cash: number | null
  difference_visa: number | null
  note: string | null
  opened_by: number | null
  opened_at: string | null
  closed_by: number | null
  closed_at: string | null
  edited_by: number | null
  edited_at: string | null
}

export type DailyCashStatus = 'not_opened' | 'open' | 'closed'

// تفصيل حركة اليوم كما هي بجدول transactions - المصدر الوحيد لأرقام "المتوقع"
export interface DailyCashMovement {
  salesCash: number
  returnsCash: number
  maintenanceCash: number
  salesVisa: number
  returnsVisa: number
  maintenanceVisa: number
}

export interface DailyCashSummary {
  date: string // YYYY-MM-DD
  openingCash: number
  movement: DailyCashMovement
  withdrawals: CashWithdrawal[]
  withdrawalsTotal: number
  expectedCash: number
  expectedVisa: number
  status: DailyCashStatus
  activeSessionDate: string | null
  isOpen: boolean
  isClosed: boolean
  count: DailyCashCount | null
}

export interface CreateWithdrawalData {
  amount: number
  reason?: string | null
}

export interface OpenDailyCashData {
  opening_cash: number
}

export interface CloseDailyCashData {
  opening_cash: number
  actual_cash: number
  actual_visa: number
  note?: string | null
}

export interface UpdateClosedDailyCashData {
  opening_cash: number
  actual_cash: number
  actual_visa: number
  note?: string | null
  revision_reason: string
}
