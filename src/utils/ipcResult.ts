// نسخة الـ renderer من شكل استجابة IPC الموحّد (electron/main/ipc/types.ts)
// مكرّرة عن قصد: src و electron مشروعا TypeScript منفصلان (حدود العملية renderer/main)
// وما بيصير كود الـ renderer يستورد ملفات من عملية main مباشرة
export type IpcResult<T> = { success: true; data: T } | { success: false; error: string }

// يفكّ غلاف IpcResult: يرجّع data لو نجح، أو يرمي Error برسالة الـ error العربية لو فشل
// بيسمح لكود الـ renderer يستخدم try/catch عادي بدل ما يتحقق من success بكل مكان
export function unwrapOrThrow<T>(result: IpcResult<T>): T {
  if (!result.success) {
    throw new Error(result.error)
  }
  return result.data
}
