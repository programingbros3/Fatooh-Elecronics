import type { IpcResult } from '../utils/ipcResult'
import type { Transaction } from './models'
import type { Category, Item, ItemFilters, CreateItemData, UpdateItemData } from './inventory'
import type {
  Invoice,
  InvoiceDetails,
  InvoiceFilters,
  CreateInvoiceData,
  CreateReturnItemData
} from './sales'
import type {
  MaintenanceRequest,
  MaintenanceRequestDetails,
  MaintenanceStatus,
  MaintenanceFilters,
  CreateMaintenanceRequestData,
  CreateMaintenanceOperationData,
  DeliverMaintenanceData
} from './maintenance'
import type {
  InventoryStatusFilters,
  InventoryStatusResult,
  ProfitReportResult,
  SalesReportResult,
  MaintenanceReportResult,
  TopBottomProductsResult
} from './reports'
import type {
  DailyCashSummary,
  CreateWithdrawalData,
  OpenDailyCashData,
  CloseDailyCashData,
  UpdateClosedDailyCashData
} from './dailyCash'
import type {
  BackupDestination,
  BackupHistory,
  BackupPathsConfig,
  BackupRunResult,
  FilePickerResult
} from './backup'
import type { UnifiedInvoiceFilters, UnifiedInvoicesResult } from './invoices'

export interface AuthUser {
  id: number
  full_name: string
}

export interface LoginResult {
  success: boolean
  user?: AuthUser
  message?: string
}

declare global {
  interface Window {
    api: {
      auth: {
        login: (password: string) => Promise<IpcResult<LoginResult>>
        logout: () => Promise<IpcResult<void>>
        changePassword: (newPassword: string) => Promise<IpcResult<void>>
      }
      settings: {
        get: (key: string) => Promise<IpcResult<string | null>>
        set: (key: string, value: string) => Promise<IpcResult<void>>
      }
      transactions: {
        getByDateRange: (from: string, to: string) => Promise<IpcResult<Transaction[]>>
      }
      inventory: {
        getCategories: () => Promise<IpcResult<Category[]>>
        createCategory: (name: string) => Promise<IpcResult<Category>>
        updateCategory: (id: number, name: string) => Promise<IpcResult<Category>>
        deleteCategory: (id: number) => Promise<IpcResult<void>>
        getItems: (filters?: ItemFilters) => Promise<IpcResult<Item[]>>
        getItemsCount: (filters?: ItemFilters) => Promise<IpcResult<number>>
        getItemByBarcode: (barcode: string) => Promise<IpcResult<Item | null>>
        getItemsByIds: (ids: number[]) => Promise<IpcResult<Item[]>>
        createItem: (data: CreateItemData) => Promise<IpcResult<Item>>
        updateItem: (id: number, data: UpdateItemData) => Promise<IpcResult<Item>>
        receiveStock: (id: number, addedQuantity: number) => Promise<IpcResult<Item>>
        deleteItem: (id: number) => Promise<IpcResult<void>>
      }
      sales: {
        createInvoice: (data: CreateInvoiceData) => Promise<IpcResult<InvoiceDetails>>
        getInvoices: (filters?: InvoiceFilters) => Promise<IpcResult<Invoice[]>>
        getInvoicesCount: (filters?: InvoiceFilters) => Promise<IpcResult<number>>
        getInvoiceById: (id: number) => Promise<IpcResult<InvoiceDetails>>
        createReturn: (invoiceId: number, items: CreateReturnItemData[]) => Promise<IpcResult<InvoiceDetails>>
      }
      maintenance: {
        createRequest: (
          data: CreateMaintenanceRequestData
        ) => Promise<IpcResult<MaintenanceRequestDetails>>
        getRequests: (filters?: MaintenanceFilters) => Promise<IpcResult<MaintenanceRequest[]>>
        getRequestsCount: (filters?: MaintenanceFilters) => Promise<IpcResult<number>>
        getRequestById: (id: number) => Promise<IpcResult<MaintenanceRequestDetails>>
        addOperation: (
          requestId: number,
          data: CreateMaintenanceOperationData
        ) => Promise<IpcResult<MaintenanceRequestDetails>>
        updateStatus: (
          requestId: number,
          status: MaintenanceStatus
        ) => Promise<IpcResult<MaintenanceRequestDetails>>
        markDelivered: (
          requestId: number,
          data: DeliverMaintenanceData
        ) => Promise<IpcResult<MaintenanceRequestDetails>>
      }
      invoices: {
        getUnified: (
          filters: UnifiedInvoiceFilters
        ) => Promise<IpcResult<UnifiedInvoicesResult>>
      }
      reports: {
        getInventoryStatus: (
          filters?: InventoryStatusFilters
        ) => Promise<IpcResult<InventoryStatusResult>>
        getProfitReport: (from: string, to: string) => Promise<IpcResult<ProfitReportResult>>
        getSalesReport: (from: string, to: string) => Promise<IpcResult<SalesReportResult>>
        getMaintenanceReport: (
          from: string,
          to: string
        ) => Promise<IpcResult<MaintenanceReportResult>>
        getTopBottomProducts: (
          from: string,
          to: string,
          limit?: number
        ) => Promise<IpcResult<TopBottomProductsResult>>
        exportPdf: (filename: string, htmlContent: string) => Promise<IpcResult<void>>
        exportExcel: (filename: string, buffer: ArrayBuffer) => Promise<IpcResult<void>>
      }
      dailyCash: {
        getSummary: (date: string) => Promise<IpcResult<DailyCashSummary>>
        getActiveSummary: () => Promise<IpcResult<DailyCashSummary | null>>
        getLatestSummary: () => Promise<IpcResult<DailyCashSummary | null>>
        openDay: (
          date: string,
          data: OpenDailyCashData
        ) => Promise<IpcResult<DailyCashSummary>>
        setOpeningCash: (
          date: string,
          openingCash: number
        ) => Promise<IpcResult<DailyCashSummary>>
        addWithdrawal: (
          date: string,
          data: CreateWithdrawalData
        ) => Promise<IpcResult<DailyCashSummary>>
        voidWithdrawal: (
          date: string,
          withdrawalId: number,
          reason: string
        ) => Promise<IpcResult<DailyCashSummary>>
        closeDay: (date: string, data: CloseDailyCashData) => Promise<IpcResult<DailyCashSummary>>
        updateClosedDay: (
          date: string,
          data: UpdateClosedDailyCashData
        ) => Promise<IpcResult<DailyCashSummary>>
      }
      backup: {
        runNow: () => Promise<IpcResult<BackupRunResult>>
        getHistory: (limit?: number) => Promise<IpcResult<BackupHistory>>
        getPathsConfig: () => Promise<IpcResult<BackupPathsConfig>>
        chooseDestinationDir: (destination: BackupDestination) => Promise<IpcResult<BackupPathsConfig>>
        resetDestinationDir: (destination: BackupDestination) => Promise<IpcResult<BackupPathsConfig>>
        exportToFile: () => Promise<IpcResult<FilePickerResult>>
        importFromFile: () => Promise<IpcResult<FilePickerResult>>
      }
      print: {
        html: (htmlContent: string) => Promise<IpcResult<void>>
      }
      diagnostics: {
        openFolder: () => Promise<IpcResult<void>>
        reportRendererError: (summary: string) => Promise<IpcResult<void>>
      }
    }
  }
}
