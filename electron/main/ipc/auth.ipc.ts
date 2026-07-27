import { ipcMain } from 'electron'
import { handleIpc } from './helpers'

const LOGIN_PASSWORD = '123'

export interface AuthUser {
  full_name: string
}

export interface LoginResult {
  success: boolean
  user?: AuthUser
  message?: string
}

export function registerAuthIpc(): void {
  ipcMain.handle('auth:login', (_event, { password }: { password: string }) =>
    handleIpc<LoginResult>(() => {
      if (password !== LOGIN_PASSWORD) {
        return { success: false, message: 'كلمة السر غير صحيحة' }
      }

      return { success: true, user: { full_name: 'الإدارة' } }
    })
  )
}
