import { contextBridge, ipcRenderer } from 'electron'

// واجهة آمنة محدودة تُعرض للـ Renderer فقط - كل قناة IPC جديدة لازم تُضاف هون بشكل صريح
const api = {
  auth: {
    login: (username: string, password: string) =>
      ipcRenderer.invoke('auth:login', { username, password })
  },
  settings: {
    get: (key: string): Promise<string | null> => ipcRenderer.invoke('settings:get', key),
    set: (key: string, value: string): Promise<void> => ipcRenderer.invoke('settings:set', key, value)
  }
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)
