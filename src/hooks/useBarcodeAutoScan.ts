import { useEffect, useRef } from 'react'

const DEFAULT_SETTLE_DELAY_MS = 200

// هوك عام لأي خانة باركود: بيراقب قيمتها، ولما الكتابة تهدأ لفترة قصيرة (تناسب سرعة
// قارئ الباركود اللي بيكتب كل الرمز خلال أجزاء من الثانية، أسرع بكثير من الكتابة اليدوية)
// بينفّذ onScan تلقائيًا بالقيمة - بدون ما يعتمد على إن قارئ الباركود مهيّأ يبعت Enter
// بعد المسح. مطابقة الباركود نفسها (LIKE فعلي أو مطابقة تامة) مسؤولية onScan، فمحاولة
// مطابقة قيمة غير كاملة أثناء الكتابة اليدوية ببساطة ما بتلاقي شي وما بتأثر عالمستخدم
export function useBarcodeAutoScan(
  value: string,
  onScan: (value: string) => void,
  delayMs: number = DEFAULT_SETTLE_DELAY_MS
): void {
  const onScanRef = useRef(onScan)
  onScanRef.current = onScan

  useEffect(() => {
    const trimmed = value.trim()
    if (!trimmed) return

    const timer = setTimeout(() => onScanRef.current(trimmed), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
}
