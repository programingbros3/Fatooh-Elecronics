import type { IpcResult } from '../utils/ipcResult'
import type { Transaction, TransactionType, PaymentMethod } from './models'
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

export interface AuthUser {
  id: number
  username: string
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
        login: (username: string, password: string) => Promise<IpcResult<LoginResult>>
      }
      settings: {
        get: (key: string) => Promise<IpcResult<string | null>>
        set: (key: string, value: string) => Promise<IpcResult<void>>
      }
      transactions: {
        record: (
          type: TransactionType,
          amount: number,
          paymentMethod: PaymentMethod,
          referenceId: number | null
        ) => Promise<IpcResult<void>>
        getByDateRange: (from: string, to: string) => Promise<IpcResult<Transaction[]>>
      }
      inventory: {
        getCategories: () => Promise<IpcResult<Category[]>>
        createCategory: (name: string) => Promise<IpcResult<Category>>
        getItems: (filters?: ItemFilters) => Promise<IpcResult<Item[]>>
        getItemByBarcode: (barcode: string) => Promise<IpcResult<Item | null>>
        createItem: (data: CreateItemData) => Promise<IpcResult<Item>>
        updateItem: (id: number, data: UpdateItemData) => Promise<IpcResult<Item>>
        receiveStock: (id: number, addedQuantity: number) => Promise<IpcResult<Item>>
        deleteItem: (id: number) => Promise<IpcResult<void>>
      }
      sales: {
        createInvoice: (data: CreateInvoiceData) => Promise<IpcResult<InvoiceDetails>>
        getInvoices: (filters?: InvoiceFilters) => Promise<IpcResult<Invoice[]>>
        getInvoiceById: (id: number) => Promise<IpcResult<InvoiceDetails>>
        createReturn: (
          invoiceId: number,
          items: CreateReturnItemData[]
        ) => Promise<IpcResult<InvoiceDetails>>
      }
      maintenance: {
        createRequest: (
          data: CreateMaintenanceRequestData
        ) => Promise<IpcResult<MaintenanceRequestDetails>>
        getRequests: (filters?: MaintenanceFilters) => Promise<IpcResult<MaintenanceRequest[]>>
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
    }
  }
}
