import { ipcMain } from 'electron'
import bcrypt from 'bcrypt'
import type Database from 'better-sqlite3'

interface UserRow {
  id: number
  username: string
  password_hash: string
  full_name: string
  is_active: number
}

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

export function registerAuthIpc(db: Database.Database): void {
  ipcMain.handle(
    'auth:login',
    (_event, { username, password }: { username: string; password: string }): LoginResult => {
      const row = db
        .prepare('SELECT * FROM users WHERE username = ?')
        .get(username) as UserRow | undefined

      if (!row || !row.is_active) {
        return { success: false, message: 'اسم المستخدم أو كلمة السر غير صحيحة' }
      }

      const isValid = bcrypt.compareSync(password, row.password_hash)
      if (!isValid) {
        return { success: false, message: 'اسم المستخدم أو كلمة السر غير صحيحة' }
      }

      const user: AuthUser = {
        id: row.id,
        username: row.username,
        full_name: row.full_name
      }

      return { success: true, user }
    }
  )
}
