import { createContext, useContext, useState, useCallback, type ReactNode } from 'react'
import type { AuthUser } from '../types/global'
import { unwrapOrThrow } from '../utils/ipcResult'
import { clearPersistedStateOnLogout } from '../hooks/usePersistedState'

interface AuthContextValue {
  user: AuthUser | null
  login: (password: string) => Promise<{ success: boolean; message?: string }>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export async function logoutWithLocalCleanup(
  logoutFromMain: () => Promise<void>,
  clearLocalState: () => void
): Promise<void> {
  try {
    await logoutFromMain()
  } finally {
    clearLocalState()
  }
}

export function AuthProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [user, setUser] = useState<AuthUser | null>(null)

  const login = useCallback(async (password: string) => {
    try {
      const result = unwrapOrThrow(await window.api.auth.login(password))
      if (result.success && result.user) {
        setUser(result.user)
        return { success: true }
      }
      return { success: false, message: result.message }
    } catch (err) {
      return { success: false, message: err instanceof Error ? err.message : undefined }
    }
  }, [])

  const logout = useCallback(async () => {
    await logoutWithLocalCleanup(
      async () => unwrapOrThrow(await window.api.auth.logout()),
      () => {
        clearPersistedStateOnLogout()
        setUser(null)
      }
    )
  }, [])

  return <AuthContext.Provider value={{ user, login, logout }}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
