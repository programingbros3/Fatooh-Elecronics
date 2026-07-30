import { contextBridge, ipcRenderer } from 'electron'
import type { IpcResult } from '../main/ipc/types'
import type { LoginResult } from '../main/ipc/auth.ipc'
import type { Transaction, TransactionType, TransactionPaymentMethod } from '../main/ipc/transactions.ipc'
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
  CloseDailyCashData
} from '../main/ipc/dailyCash.ipc'
import type {
  BackupType,
  BackupDestination,
  BackupStatus,
  BackupLogEntry,
  BackupAttemptResult,
  BackupHistory,
  BackupRunResult
} from '../main/backup'

// واجهة آمنة محدودة تُعرض للـ Renderer فقط - كل قناة IPC جديدة لازم تُضاف هون بشكل صريح
// كل استدعاء بيرجع IpcResult<T> موحّد - راجع electron/main/ipc/helpers.ts
const api = {
  auth: {
    login: (password: string): Promise<IpcResult<LoginResult>> =>
      ipcRenderer.invoke('auth:login', { password })
  },
  settings: {
    get: (key: string): Promise<IpcResult<string | null>> => ipcRenderer.invoke('settings:get', key),
    set: (key: string, value: string): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('settings:set', key, value)
  },
  transactions: {
    record: (
      type: TransactionType,
      amount: number,
      paymentMethod: TransactionPaymentMethod,
      referenceId: number | null
    ): Promise<IpcResult<void>> =>
      ipcRenderer.invoke('transactions:record', type, amount, paymentMethod, referenceId),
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
    getItemByBarcode: (barcode: string): Promise<IpcResult<Item | null>> =>
      ipcRenderer.invoke('inventory:getItemByBarcode', barcode),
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
    getInvoiceById: (id: number): Promise<IpcResult<InvoiceDetails>> =>
      ipcRenderer.invoke('sales:getInvoiceById', id),
    createReturn: (
      invoiceId: number,
      items: CreateReturnItemData[],
      createdBy?: number
    ): Promise<IpcResult<InvoiceDetails>> =>
      ipcRenderer.invoke('sales:createReturn', invoiceId, items, createdBy)
  },
  maintenance: {
    createRequest: (
      data: CreateMaintenanceRequestData
    ): Promise<IpcResult<MaintenanceRequestDetails>> =>
      ipcRenderer.invoke('maintenance:createRequest', data),
    getRequests: (filters?: MaintenanceFilters): Promise<IpcResult<MaintenanceRequest[]>> =>
      ipcRenderer.invoke('maintenance:getRequests', filters),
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
    setOpeningCash: (date: string, openingCash: number): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:setOpeningCash', date, openingCash),
    addWithdrawal: (
      date: string,
      data: CreateWithdrawalData
    ): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:addWithdrawal', date, data),
    closeDay: (date: string, data: CloseDailyCashData): Promise<IpcResult<DailyCashSummary>> =>
      ipcRenderer.invoke('dailyCash:closeDay', date, data)
  },
  backup: {
    runNow: (): Promise<IpcResult<BackupRunResult>> => ipcRenderer.invoke('backup:runNow'),
    getHistory: (limit?: number): Promise<IpcResult<BackupHistory>> =>
      ipcRenderer.invoke('backup:getHistory', limit)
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
  BackupRunResult
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)
