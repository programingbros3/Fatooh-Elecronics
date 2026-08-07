import { unwrapOrThrow } from './ipcResult'

// يفتح حوار الطباعة النظامي (Electron webContents.print عبر نافذة مخفية) على htmlContent -
// نفس نمط exportToPdf بـ export.ts، غير أنه بينادي print:html بدل reports:exportPdf: ما في
// حوار حفظ هون، حوار الطباعة نفسه بيغطي "Save as PDF" لو المستخدم اختارها
export async function printHtml(htmlContent: string): Promise<void> {
  unwrapOrThrow(await window.api.print.html(htmlContent))
}
