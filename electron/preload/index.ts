import { contextBridge, ipcRenderer } from 'electron'
import type { IpcResult } from '../main/ipc/types'
import type { LoginResult } from '../main/ipc/auth.ipc'
import type { Transaction } from '../main/ipc/transactions.ipc'
import type { Category, Item, ItemFilters, CreateItemData, UpdateItemData } from '../main/ipc/inventory.ipc'
import type {
  Invoice,
  InvoiceItem,
  InvoiceItemDetails,
  InvoiceDetails,
  InvoiceFilters,
  ReturnRecord,
  ReturnRecordDetails,
  CreateInvoiceData,
  CreateInvoiceItemData,
  CreateReturnItemData
} from '../main/ipc/sales.ipc'
import type {
  MaintenanceRequest,
  MaintenanceOperation,
  MaintenanceOperationDetails,
  MaintenanceRequestDetails,
  MaintenanceStatus,
  MaintenanceFilters,
  WarrantyRecord,
  CreateMaintenanceRequestData,
  CreateMaintenanceOperationData,
  CreateWarrantyData,
  DeliverMaintenanceData
} from '../main/ipc/maintenance.ipc'
import type {
  InventoryStatusFilters,
  InventoryStatusResult,
  ProfitReportResult,
  SalesReportResult,
  MaintenanceReportResult,
  TopBottomProductsResult
} from '../main/ipc/reports.ipc'
import type {
  CashWithdrawal,
  DailyCashCount,
  DailyCashMovement,
  DailyCashSummary,
  CreateWithdrawalData,
  OpenDailyCashData,
  CloseDailyCashData,
  UpdateClosedDailyCashData
} from '../main/ipc/dailyCash.ipc'
import type {
  BackupType,
  BackupDestination,
  BackupStatus,
  BackupLogEntry,
  BackupAttemptResult,
  BackupHistory,
  BackupRunResult,
  BackupPathsConfig
} from '../main/backup'
import type { FilePickerResult } from '../main/ipc/backup.ipc'
import type { UnifiedInvoiceFilters, UnifiedInvoicesResult } from '../main/ipc/invoices.ipc'

// واجهة آمنة محدودة تُعرض للـ Renderer فقط - كل قناة IPC جديدة لازم تُضاف هون بشكل صريح
// كل استدعاء بيرجع IpcResult<T> موحّد - راجع electron/main/ipc/helpers.ts
const api = {
  auth: {
    login: (password: string): Promise<IpcResult<LoginResult>> =>
      ipcRenderer.invoke('auth:login', { password }),
    logout: (): Promise<IpcResult<void>> => ipcRenderer.invoke('auth:logout'),
    changePassword: (newPassword: string): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('auth:changePassword', newPassword)
  },
  settings: {
    get: (key: string): Promise<IpcResult<string | null>> => ipcRenderer.invoke('settings:get', key),
    set: (key: string, value: string): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('settings:set', key, value)
  },
  transactions: {
    getByDateRange: (from: string, to: string): Promise<IpcResult<Transaction[]>> =>
      ipcRenderer.invoke('transactions:getByDateRange', from, to)
  },
  inventory: {
    getCategories: (): Promise<IpcResult<Category[]>> =>
      ipcRenderer.invoke('inventory:getCategories'),
    createCategory: (name: string): Promise<IpcResult<Category>> =>
      ipcRenderer.invoke('inventory:createCategory', name),
    updateCategory: (id: number, name: string): Promise<IpcResult<Category>> =>
      ipcRenderer.invoke('inventory:updateCategory', id, name),
    deleteCategory: (id: number): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('inventory:deleteCategory', id),
    getItems: (filters?: ItemFilters): Promise<IpcResult<Item[]>> =>
      ipcRenderer.invoke('inventory:getItems', filters),
    getItemsCount: (filters?: ItemFilters): Promise<IpcResult<number>> =>
      ipcRenderer.invoke('inventory:getItemsCount', filters),
    getItemByBarcode: (barcode: string): Promise<IpcResult<Item | null>> =>
      ipcRenderer.invoke('inventory:getItemByBarcode', barcode),
    getItemsByIds: (ids: number[]): Promise<IpcResult<Item[]>> =>
      ipcRenderer.invoke('inventory:getItemsByIds', ids),
    createItem: (data: CreateItemData): Promise<IpcResult<Item>> =>
      ipcRenderer.invoke('inventory:createItem', data),
    updateItem: (id: number, data: UpdateItemData): Promise<IpcResult<Item>> =>
      ipcRenderer.invoke('inventory:updateItem', id, data),
    receiveStock: (id: number, addedQuantity: number): Promise<IpcResult<Item>> =>
      ipcRenderer.invoke('inventory:receiveStock', id, addedQuantity),
    deleteItem: (id: number): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('inventory:deleteItem', id)
  },
  sales: {
    createInvoice: (data: CreateInvoiceData): Promise<IpcResult<InvoiceDetails>> =>
      ipcRenderer.invoke('sales:createInvoice', data),
    getInvoices: (filters?: InvoiceFilters): Promise<IpcResult<Invoice[]>> =>
      ipcRenderer.invoke('sales:getInvoices', filters),
    getInvoicesCount: (filters?: InvoiceFilters): Promise<IpcResult<number>> =>
      ipcRenderer.invoke('sales:getInvoicesCount', filters),
    getInvoiceById: (id: number): Promise<IpcResult<InvoiceDetails>> =>
      ipcRenderer.invoke('sales:getInvoiceById', id),
    createReturn: (invoiceId: number, items: CreateReturnItemData[]): Promise<IpcResult<InvoiceDetails>> =>
      ipcRenderer.invoke('sales:createReturn', invoiceId, items)
  },
  maintenance: {
    createRequest: (
      data: CreateMaintenanceRequestData
    ): Promise<IpcResult<MaintenanceRequestDetails>> =>
      ipcRenderer.invoke('maintenance:createRequest', data),
    getRequests: (filters?: MaintenanceFilters): Promise<IpcResult<MaintenanceRequest[]>> =>
      ipcRenderer.invoke('maintenance:getRequests', filters),
    getRequestsCount: (filters?: MaintenanceFilters): Promise<IpcResult<number>> =>
      ipcRenderer.invoke('maintenance:getRequestsCount', filters),
    getRequestById: (id: number): Promise<IpcResult<MaintenanceRequestDetails>> =>
      ipcRenderer.invoke('maintenance:getRequestById', id),
    addOperation: (
      requestId: number,
      data: CreateMaintenanceOperationData
    ): Promise<IpcResult<MaintenanceRequestDetails>> =>
      ipcRenderer.invoke('maintenance:addOperation', requestId, data),
    updateStatus: (
      requestId: number,
      status: MaintenanceStatus
    ): Promise<IpcResult<MaintenanceRequestDetails>> =>
      ipcRenderer.invoke('maintenance:updateStatus', requestId, status),
    markDelivered: (
      requestId: number,
      data: DeliverMaintenanceData
    ): Promise<IpcResult<MaintenanceRequestDetails>> =>
      ipcRenderer.invoke('maintenance:markDelivered', requestId, data)
  },
  invoices: {
    getUnified: (filters: UnifiedInvoiceFilters): Promise<IpcResult<UnifiedInvoicesResult>> =>
      ipcRenderer.invoke('invoices:getUnified', filters)
  },
  reports: {
    getInventoryStatus: (
      filters?: InventoryStatusFilters
    ): Promise<IpcResult<InventoryStatusResult>> =>
      ipcRenderer.invoke('reports:getInventoryStatus', filters),
    getProfitReport: (from: string, to: string): Promise<IpcResult<ProfitReportResult>> =>
      ipcRenderer.invoke('reports:getProfitReport', from, to),
    getSalesReport: (from: string, to: string): Promise<IpcResult<SalesReportResult>> =>
      ipcRenderer.invoke('reports:getSalesReport', from, to),
    getMaintenanceReport: (from: string, to: string): Promise<IpcResult<MaintenanceReportResult>> =>
      ipcRenderer.invoke('reports:getMaintenanceReport', from, to),
    getTopBottomProducts: (
      from: string,
      to: string,
      limit?: number
    ): Promise<IpcResult<TopBottomProductsResult>> =>
      ipcRenderer.invoke('reports:getTopBottomProducts', from, to, limit),
    exportPdf: (filename: string, htmlContent: string): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('reports:exportPdf', filename, htmlContent),
    exportExcel: (filename: string, buffer: ArrayBuffer): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('reports:exportExcel', filename, buffer)
  },
  dailyCash: {
    getSummary: (date: string): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:getSummary', date),
    getActiveSummary: (): Promise<IpcResult<DailyCashSummary | null>> =>
      ipcRenderer.invoke('dailyCash:getActiveSummary'),
    getLatestSummary: (): Promise<IpcResult<DailyCashSummary | null>> =>
      ipcRenderer.invoke('dailyCash:getLatestSummary'),
    openDay: (date: string, data: OpenDailyCashData): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:openDay', date, data),
    setOpeningCash: (date: string, openingCash: number): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:setOpeningCash', date, openingCash),
    addWithdrawal: (
      date: string,
      data: CreateWithdrawalData
    ): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:addWithdrawal', date, data),
    voidWithdrawal: (
      date: string,
      withdrawalId: number,
      reason: string
    ): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:voidWithdrawal', date, withdrawalId, reason),
    closeDay: (date: string, data: CloseDailyCashData): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:closeDay', date, data),
    updateClosedDay: (
      date: string,
      data: UpdateClosedDailyCashData
    ): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:updateClosedDay', date, data)
  },
  backup: {
    runNow: (): Promise<IpcResult<BackupRunResult>> => ipcRenderer.invoke('backup:runNow'),
    getHistory: (limit?: number): Promise<IpcResult<BackupHistory>> =>
      ipcRenderer.invoke('backup:getHistory', limit),
    getPathsConfig: (): Promise<IpcResult<BackupPathsConfig>> =>
      ipcRenderer.invoke('backup:getPathsConfig'),
    chooseDestinationDir: (destination: BackupDestination): Promise<IpcResult<BackupPathsConfig>> =>
      ipcRenderer.invoke('backup:chooseDestinationDir', destination),
    resetDestinationDir: (destination: BackupDestination): Promise<IpcResult<BackupPathsConfig>> =>
      ipcRenderer.invoke('backup:resetDestinationDir', destination),
    exportToFile: (): Promise<IpcResult<FilePickerResult>> =>
      ipcRenderer.invoke('backup:exportToFile'),
    importFromFile: (): Promise<IpcResult<FilePickerResult>> =>
      ipcRenderer.invoke('backup:importFromFile')
  },
  print: {
    html: (htmlContent: string): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('print:html', htmlContent)
  },
  diagnostics: {
    openFolder: (): Promise<IpcResult<void>> => ipcRenderer.invoke('diagnostics:openFolder'),
    reportRendererError: (summary: string): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('diagnostics:reportRendererError', summary)
  }
}

// أنواع وحدتي المبيعات والصيانة معاد تصديرها من هون كمان، متل ما بقية الوحدات بتعمل بأنواعها
export type {
  Invoice,
  InvoiceItem,
  InvoiceItemDetails,
  InvoiceDetails,
  InvoiceFilters,
  ReturnRecord,
  ReturnRecordDetails,
  CreateInvoiceData,
  CreateInvoiceItemData,
  CreateReturnItemData,
  MaintenanceRequest,
  MaintenanceOperation,
  MaintenanceOperationDetails,
  MaintenanceRequestDetails,
  MaintenanceStatus,
  MaintenanceFilters,
  WarrantyRecord,
  CreateMaintenanceRequestData,
  CreateMaintenanceOperationData,
  CreateWarrantyData,
  DeliverMaintenanceData,
  InventoryStatusFilters,
  InventoryStatusResult,
  ProfitReportResult,
  SalesReportResult,
  MaintenanceReportResult,
  CashWithdrawal,
  DailyCashCount,
  DailyCashMovement,
  DailyCashSummary,
  CreateWithdrawalData,
  CloseDailyCashData,
  BackupType,
  BackupDestination,
  BackupStatus,
  BackupLogEntry,
  BackupAttemptResult,
  BackupHistory,
  BackupRunResult,
  BackupPathsConfig,
  FilePickerResult,
  UnifiedInvoiceFilters,
  UnifiedInvoicesResult
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)
