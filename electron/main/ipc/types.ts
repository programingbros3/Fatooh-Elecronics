// الشكل الموحّد لكل استجابة IPC بين main والـ renderer
// كل IPC handler جديد لازم يلتزم فيه (عبر handleIpc) بدل ما يرجّع القيمة الخام مباشرة
export type IpcResult<T> = { success: true; data: T } | { success: false; error: string }
