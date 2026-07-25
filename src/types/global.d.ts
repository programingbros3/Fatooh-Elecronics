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
        login: (username: string, password: string) => Promise<LoginResult>
      }
      settings: {
        get: (key: string) => Promise<string | null>
        set: (key: string, value: string) => Promise<void>
      }
    }
  }
}
