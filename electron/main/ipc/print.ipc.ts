import { BrowserWindow } from 'electron'
import { BusinessError, handleIpc, registerProtectedIpc } from './helpers'

// شريط أدوات عائم بزرّي "طباعة" (window.print() - نفس واجهة الويب القياسية، ما بتحتاج
// Node ولا preload) و"إغلاق"، مُحقَن بنهاية الـ body عبر سكربت بسيط، ومخفي وقت الطباعة
// الفعلية عبر media query. هيك المستخدم يشوف القسيمة/التقرير بشكله النهائي بالنافذة نفسها
// قبل ما يقرر يطبع أو يحفظ PDF - بدل ما يضطر يصدّر أول شي وبعدين يفتح الملف ليتأكد من شكله.
function withPreviewToolbar(htmlContent: string): string {
  const toolbar = `
    <script>
      (function () {
        var bar = document.createElement('div')
        bar.setAttribute(
          'style',
          'position:sticky;top:0;z-index:9999;display:flex;gap:8px;justify-content:flex-end;' +
          'align-items:center;padding:10px 16px;background:#f1f5f9;border-bottom:1px solid #cbd5e1;' +
          'font-family:sans-serif;'
        )
        bar.className = 'print-preview-toolbar'

        var printBtn = document.createElement('button')
        printBtn.textContent = 'طباعة'
        printBtn.setAttribute(
          'style',
          'padding:8px 22px;border:none;border-radius:6px;background:#2563eb;color:#fff;' +
          'font-size:14px;cursor:pointer;'
        )
        printBtn.onclick = function () { window.print() }

        var closeBtn = document.createElement('button')
        closeBtn.textContent = 'إغلاق'
        closeBtn.setAttribute(
          'style',
          'padding:8px 22px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;' +
          'color:#334155;font-size:14px;cursor:pointer;'
        )
        closeBtn.onclick = function () { window.close() }

        bar.appendChild(printBtn)
        bar.appendChild(closeBtn)
        document.body.insertBefore(bar, document.body.firstChild)

        var style = document.createElement('style')
        style.textContent = '@media print { .print-preview-toolbar { display: none !important; } }'
        document.head.appendChild(style)
      })()
    </script>
  `

  return htmlContent.includes('</body>')
    ? htmlContent.replace('</body>', `${toolbar}</body>`)
    : `${htmlContent}${toolbar}`
}

// نافذة معزولة (بلا preload وبلا وصول Node - نفس عزل reports:exportPdf)، لكن ظاهرة هالمرة
// (show: true) بدل ما تفتح حوار الطباعة النظامي فورًا وبشكل أعمى. المستخدم يشوف المحتوى
// بشكله الفعلي، وبقرر بنفسه إذا بدو يطبع (زر "طباعة" بالشريط العائم، وبيغطي "Save as PDF"
// كمان لأنه خيار داخل نفس حوار الطباعة النظامي) أو يسكّر المعاينة بس. القناة بترجع (resolve)
// لما تنسكر النافذة - مش مرتبطة بنجاح الطباعة تحديدًا، فما في داعي لتمييز "ألغى المستخدم" هون.
export function registerPrintIpc(): void {
  registerProtectedIpc('print:html', (_event, htmlContent: string) =>
    handleIpc(
      () => {
        if (typeof htmlContent !== 'string' || htmlContent.length === 0) {
          throw new BusinessError('محتوى الطباعة غير صالح')
        }
        if (htmlContent.length > 5_000_000) {
          throw new BusinessError('محتوى الطباعة أكبر من الحد المسموح')
        }
        return (
        new Promise<void>((resolve, reject) => {
          const printWindow = new BrowserWindow({
            width: 860,
            height: 780,
            autoHideMenuBar: true,
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false
            }
          })

          printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
          printWindow.webContents.on('will-navigate', (event) => event.preventDefault())
          printWindow.webContents.session.setPermissionRequestHandler(
            (_webContents, _permission, callback) => callback(false)
          )

          printWindow.on('closed', () => resolve())

          printWindow
            .loadURL(
              `data:text/html;charset=utf-8,${encodeURIComponent(withPreviewToolbar(htmlContent))}`
            )
            .catch((error) => {
              printWindow.destroy()
              reject(error)
            })
        })
        )
      }
    )
  )
}
