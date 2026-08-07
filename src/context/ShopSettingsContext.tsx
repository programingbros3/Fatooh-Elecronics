import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import {
  configureDisplaySettings,
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_SHOP_TIMEZONE
} from '../utils/format'
import { unwrapOrThrow } from '../utils/ipcResult'

const DEFAULT_SHOP_NAME = 'فتوح للإلكترونيات'

export interface ShopSettings {
  shopName: string
  currencySymbol: string
  timezone: string
}

interface ShopSettingsContextValue extends ShopSettings {
  loading: boolean
  save: (settings: ShopSettings) => Promise<void>
}

const DEFAULTS: ShopSettings = {
  shopName: DEFAULT_SHOP_NAME,
  currencySymbol: DEFAULT_CURRENCY_SYMBOL,
  timezone: DEFAULT_SHOP_TIMEZONE
}

const ShopSettingsContext = createContext<ShopSettingsContextValue | null>(null)

export function ShopSettingsProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [settings, setSettings] = useState<ShopSettings>(DEFAULTS)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    Promise.all([
      window.api.settings.get('shop_name'),
      window.api.settings.get('currency_symbol'),
      window.api.settings.get('shop_timezone')
    ])
      .then(([shopNameResult, currencyResult, timezoneResult]) => {
        if (!active) return
        const next: ShopSettings = {
          shopName: unwrapOrThrow(shopNameResult)?.trim() || DEFAULTS.shopName,
          currencySymbol: unwrapOrThrow(currencyResult)?.trim() || DEFAULTS.currencySymbol,
          timezone: unwrapOrThrow(timezoneResult)?.trim() || DEFAULTS.timezone
        }
        configureDisplaySettings(next)
        setSettings(next)
      })
      .catch(() => {
        configureDisplaySettings(DEFAULTS)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const save = useCallback(async (next: ShopSettings): Promise<void> => {
    const normalized: ShopSettings = {
      shopName: next.shopName.trim(),
      currencySymbol: next.currencySymbol.trim(),
      timezone: next.timezone.trim()
    }
    if (!normalized.shopName || normalized.shopName.length > 100) {
      throw new Error('اسم المتجر مطلوب وحدّه الأقصى 100 حرف')
    }
    if (!normalized.currencySymbol || normalized.currencySymbol.length > 5) {
      throw new Error('رمز العملة يجب أن يكون بين حرف وخمسة أحرف')
    }
    try {
      new Intl.DateTimeFormat('en', { timeZone: normalized.timezone }).format(0)
    } catch {
      throw new Error('المنطقة الزمنية غير صالحة')
    }

    for (const [key, value] of [
      ['shop_name', normalized.shopName],
      ['currency_symbol', normalized.currencySymbol],
      ['shop_timezone', normalized.timezone]
    ] as const) {
      unwrapOrThrow(await window.api.settings.set(key, value))
    }
    configureDisplaySettings(normalized)
    setSettings(normalized)
  }, [])

  const value = useMemo(
    () => ({ ...settings, loading, save }),
    [loading, save, settings]
  )
  return <ShopSettingsContext.Provider value={value}>{children}</ShopSettingsContext.Provider>
}

export function useShopSettings(): ShopSettingsContextValue {
  const context = useContext(ShopSettingsContext)
  if (!context) throw new Error('useShopSettings must be used within ShopSettingsProvider')
  return context
}
