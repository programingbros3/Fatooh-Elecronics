import { contextBridge, ipcRenderer } from 'electron'
import type { IpcResult } from '../main/ipc/types'
import type { LoginResult } from '../main/ipc/auth.ipc'
import type { Transaction, TransactionType, TransactionPaymentMethod } from '../main/ipc/transactions.ipc'
import type { Category, Item, ItemFilters, CreateItemData, UpdateItemData } from '../main/ipc/inventory.ipc'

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
  }
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)
