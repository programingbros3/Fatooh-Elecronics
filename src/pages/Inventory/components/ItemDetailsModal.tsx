import { useState } from 'react'
import type { Item, ItemStatus } from '../../../types/inventory'
import Modal from '../../../components/shared/Modal'
import Badge, { type BadgeVariant } from '../../../components/shared/Badge'
import { useToast } from '../../../context/ToastContext'
import { getItemStatus } from '../../../utils/inventory'
import { formatCurrency, formatDate, formatQuantity } from '../../../utils/format'
import { printHtml } from '../../../utils/print'
import { useHoldToReveal } from '../../../hooks/useHoldToReveal'
import './ItemDetailsModal.css'

const STATUS_LABEL: Record<ItemStatus, string> = {
  available: 'متوفر',
  low: 'قارب على الانتهاء',
  out: 'منتهي'
}

const STATUS_VARIANT: Record<ItemStatus, BadgeVariant> = {
  available: 'success',
  low: 'warning',
  out: 'danger'
}

// خانة سعر مخفية خلف "••••" - نفس مكوّن PriceCell بـ Inventory.tsx بالضبط (نسخة محلية عمداً)
function PriceCell({ amount }: { amount: number }): React.JSX.Element {
  const { isRevealed, onMouseDown, onMouseUp, onMouseLeave, onToggle, onKeyDown } = useHoldToReveal()

  return (
    <span
      className="item-details__price"
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseLeave}
      role="button"
      tabIndex={0}
      aria-label={isRevealed ? 'إخفاء السعر' : 'إظهار السعر'}
      onClick={onToggle}
      onKeyDown={onKeyDown}
    >
      {isRevealed ? formatCurrency(amount) : '••••'}
    </span>
  )
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

interface ItemDetailsModalProps {
  // null = المودال مسكّر
  item: Item | null
  categoryName: string
  onClose: () => void
}

// تفاصيل صنف واحد للعرض فقط (بدون تعديل) - Inventory.tsx عندها كامل بيانات الصنف بالجدول
// أصلًا، فما في داعي لأي طلب IPC هون، بعكس مودالات الفاتورة/الصيانة اللي بتجيب تفاصيل
// إضافية (بنود، عمليات) مش موجودة بقائمة الجدول
export default function ItemDetailsModal({
  item,
  categoryName,
  onClose
}: ItemDetailsModalProps): React.JSX.Element {
  const { showError } = useToast()
  const [printing, setPrinting] = useState(false)

  async function handlePrint(): Promise<void> {
    if (!item) return
    setPrinting(true)
    try {
      const status = getItemStatus(item)
      const html = `
        <html dir="rtl" lang="ar">
        <head><meta charset="utf-8" /><title>صنف-${escapeHtml(item.name)}</title></head>
        <body style="font-family: sans-serif; padding: 24px; color: #1e293b;">
          <h1 style="font-size: 20px; margin-bottom: 4px;">تفاصيل الصنف</h1>
          <p style="color: #64748b; margin-bottom: 20px;">${escapeHtml(item.name)}</p>
          <table border="1" cellspacing="0" cellpadding="8" style="width: 100%; border-collapse: collapse; font-size: 14px;">
            <tbody>
              <tr><th style="text-align: right; background: #f1f5f9;">الباركود</th><td>${escapeHtml(item.barcode ?? '—')}</td></tr>
              <tr><th style="text-align: right; background: #f1f5f9;">الفئة</th><td>${escapeHtml(categoryName)}</td></tr>
              <tr><th style="text-align: right; background: #f1f5f9;">سعر الشراء</th><td>${formatCurrency(item.purchase_price)}</td></tr>
              <tr><th style="text-align: right; background: #f1f5f9;">سعر الجملة</th><td>${formatCurrency(item.wholesale_price)}</td></tr>
              <tr><th style="text-align: right; background: #f1f5f9;">سعر المفرد</th><td>${formatCurrency(item.retail_price)}</td></tr>
              <tr><th style="text-align: right; background: #f1f5f9;">الكمية الحالية</th><td>${formatQuantity(item.quantity)}</td></tr>
              <tr><th style="text-align: right; background: #f1f5f9;">الحد الأدنى</th><td>${formatQuantity(item.min_quantity)}</td></tr>
              <tr><th style="text-align: right; background: #f1f5f9;">الحالة</th><td>${STATUS_LABEL[status]}</td></tr>
              <tr><th style="text-align: right; background: #f1f5f9;">تاريخ آخر استلام</th><td>${item.last_received_at ? formatDate(item.last_received_at) : '—'}</td></tr>
              ${
                item.notes
                  ? `<tr><th style="text-align: right; background: #f1f5f9;">ملاحظات</th><td>${escapeHtml(item.notes)}</td></tr>`
                  : ''
              }
            </tbody>
          </table>
        </body>
        </html>
      `

      await printHtml(html)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'تعذّر فتح الطباعة')
    } finally {
      setPrinting(false)
    }
  }

  const status = item ? getItemStatus(item) : null

  return (
    <Modal isOpen={item !== null} onClose={onClose} title={item ? item.name : 'تفاصيل الصنف'}>
      {item && status && (
        <div className="item-details">
          <div className="item-details__meta">
            <div className="item-details__meta-row">
              <span>الباركود</span>
              <span>{item.barcode ?? '—'}</span>
            </div>
            <div className="item-details__meta-row">
              <span>الفئة</span>
              <span>{categoryName}</span>
            </div>
            <div className="item-details__meta-row">
              <span>سعر الشراء</span>
              <PriceCell amount={item.purchase_price} />
            </div>
            <div className="item-details__meta-row">
              <span>سعر الجملة</span>
              <PriceCell amount={item.wholesale_price} />
            </div>
            <div className="item-details__meta-row">
              <span>سعر المفرد</span>
              <PriceCell amount={item.retail_price} />
            </div>
            <div className="item-details__meta-row">
              <span>الكمية الحالية</span>
              <span>{formatQuantity(item.quantity)}</span>
            </div>
            <div className="item-details__meta-row">
              <span>الحد الأدنى</span>
              <span>{formatQuantity(item.min_quantity)}</span>
            </div>
            <div className="item-details__meta-row">
              <span>الحالة</span>
              <Badge label={STATUS_LABEL[status]} variant={STATUS_VARIANT[status]} />
            </div>
            <div className="item-details__meta-row">
              <span>تاريخ آخر استلام</span>
              <span>{item.last_received_at ? formatDate(item.last_received_at) : '—'}</span>
            </div>
          </div>

          {item.notes && (
            <>
              <div className="item-details__section-title">ملاحظات</div>
              <p className="item-details__notes">{item.notes}</p>
            </>
          )}

          <div className="item-details__actions">
            <button type="button" className="item-details__close" onClick={onClose}>
              إغلاق
            </button>
            <button
              type="button"
              className="item-details__print-btn"
              onClick={handlePrint}
              disabled={printing}
            >
              {printing ? 'جارٍ الطباعة...' : 'طباعة'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}
