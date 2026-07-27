import type { IpcResult } from '../utils/ipcResult'
import type { Transaction, TransactionType, PaymentMethod } from './models'
import type { Category, Item, ItemFilters, CreateItemData, UpdateItemData } from './inventory'

export interface AuthUser {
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
    }
  }
}
