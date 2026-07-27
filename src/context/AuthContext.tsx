import { createContext, useContext, useState, useCallback, type ReactNode } from 'react'
import type { AuthUser } from '../types/global'
import { unwrapOrThrow } from '../utils/ipcResult'

interface AuthContextValue {
  user: AuthUser | null
  login: (username: string, password: string) => Promise<{ success: boolean; message?: string }>
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const [user, setUser] = useState<AuthUser | null>(null)

  const login = useCallback(async (username: string, password: string) => {
    try {
      const result = unwrapOrThrow(await window.api.auth.login(username, password))
      if (result.success && result.user) {
        setUser(result.user)
        return { success: true }
      }
      return { success: false, message: result.message }
    } catch (err) {
      return { success: false, message: err instanceof Error ? err.message : undefined }
    }
  }, [])

  const logout = useCallback(() => setUser(null), [])

  return <AuthContext.Provider value={{ user, login, logout }}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
