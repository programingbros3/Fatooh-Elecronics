import { useCallback, useRef, useState } from 'react'

const DEFAULT_REVEAL_DELAY_MS = 500

export interface HoldToRevealHandlers {
  isRevealed: boolean
  onMouseDown: () => void
  onMouseUp: () => void
  onMouseLeave: () => void
  onToggle: () => void
  onKeyDown: (event: React.KeyboardEvent) => void
}

// هوك عام لإخفاء أي قيمة حساسة (سعر شراء، سعر جملة...) خلف عنصر بديل (مثل "••••")
// وإظهارها بس طول ما المستخدم ضاغط بالماوس فوقها لمدة delayMs متواصلة.
// إفلات الماوس أو خروجه قبل انتهاء المدة بيلغي المؤقت ويرجّع الإخفاء فورًا.
export function useHoldToReveal(delayMs: number = DEFAULT_REVEAL_DELAY_MS): HoldToRevealHandlers {
  const [isRevealed, setIsRevealed] = useState(false)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearPendingTimeout = useCallback(() => {
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
  }, [])

  const onMouseDown = useCallback(() => {
    clearPendingTimeout()
    timeoutRef.current = setTimeout(() => {
      setIsRevealed(true)
      timeoutRef.current = null
    }, delayMs)
  }, [clearPendingTimeout, delayMs])

  const onMouseUp = useCallback(() => {
    clearPendingTimeout()
    setIsRevealed(false)
  }, [clearPendingTimeout])

  const onMouseLeave = useCallback(() => {
    clearPendingTimeout()
    setIsRevealed(false)
  }, [clearPendingTimeout])

  const onToggle = useCallback(() => {
    clearPendingTimeout()
    setIsRevealed((current) => !current)
  }, [clearPendingTimeout])

  const onKeyDown = useCallback((event: React.KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onToggle()
    }
  }, [onToggle])

  return { isRevealed, onMouseDown, onMouseUp, onMouseLeave, onToggle, onKeyDown }
}
