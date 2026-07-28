import ExcelJS from 'exceljs'
import { unwrapOrThrow } from './ipcResult'

export interface ExportSheet {
  name: string
  headers: string[]
  rows: (string | number)[][]
}

// مرجع تصدير موحّد لكل شاشات التقارير - لا تفتح أي تقرير dialog حفظ ولا يكتب ملف بنفسه،
// كلاهما يمر من هون بدل تنفيذ محلي مكرَّر بكل تقرير

// يبني ملف Excel بورقة أو أكثر عبر exceljs (تشتغل بالـ renderer)، ثم يرسل البايتات الجاهزة
// لقناة reports:exportExcel لتفتح dialog الحفظ وتكتب الملف من الـ main process
export async function exportToExcel(filename: string, sheets: ExportSheet[]): Promise<void> {
  const workbook = new ExcelJS.Workbook()

  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(sheet.name)
    worksheet.addRow(sheet.headers)
    sheet.rows.forEach((row) => worksheet.addRow(row))
  }

  const buffer = await workbook.xlsx.writeBuffer()
  unwrapOrThrow(await window.api.reports.exportExcel(filename, buffer))
}

// يستدعي قناة reports:exportPdf اللي بترندر htmlContent بنافذة Electron مخفية
// وتصدرها PDF عبر webContents.printToPDF بعد حوار حفظ يختاره المستخدم
export async function exportToPdf(filename: string, htmlContent: string): Promise<void> {
  unwrapOrThrow(await window.api.reports.exportPdf(filename, htmlContent))
}
