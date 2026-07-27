import { useEffect, useMemo, useState } from 'react'
import type { Category, Item, ItemFilters, ItemStatus } from '../../types/inventory'
import Badge, { type BadgeVariant } from '../../components/shared/Badge'
import SearchInput from '../../components/shared/SearchInput'
import StatusFilterSelect from '../../components/shared/StatusFilterSelect'
import ItemFormModal from './components/ItemFormModal'
import ReceiveStockModal from './components/ReceiveStockModal'
import { useToast } from '../../context/ToastContext'
import { unwrapOrThrow } from '../../utils/ipcResult'
import { getItemStatus } from '../../utils/inventory'
import { formatCurrency, formatDate, formatQuantity } from '../../utils/format'
import { useHoldToReveal } from '../../hooks/useHoldToReveal'
import './Inventory.css'

const STATUS_VARIANT: Record<ItemStatus, BadgeVariant> = {
  available: 'success',
  low: 'warning',
  out: 'danger'
}

const STATUS_LABEL: Record<ItemStatus, string> = {
  available: 'متوفر',
  low: 'قارب على الانتهاء',
  out: 'منتهي'
}

const STATUS_OPTIONS = (
  Object.keys(STATUS_LABEL) as ItemStatus[]
).map((status) => ({ value: status, label: STATUS_LABEL[status] }))

type FormModalState = { mode: 'create' } | { mode: 'edit'; item: Item }

// خانة سعر مخفية خلف "••••" - تنكشف بس طول ما المستخدم ضاغط بالماوس فوقها لأكثر من نص ثانية
function PriceCell({ amount }: { amount: number }): JSX.Element {
  const { isRevealed, onMouseDown, onMouseUp, onMouseLeave } = useHoldToReveal()

  return (
    <span
      className="inventory-table__price"
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseLeave}
    >
      {isRevealed ? formatCurrency(amount) : '••••'}
    </span>
  )
}

export default function Inventory(): JSX.Element {
  const { showError, showSuccess } = useToast()
  const [items, setItems] = useState<Item[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<number | 'all'>('all')
  const [statusFilter, setStatusFilter] = useState<ItemStatus | 'all'>('all')
  const [formModal, setFormModal] = useState<FormModalState | null>(null)
  const [receiveModalOpen, setReceiveModalOpen] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    window.api.inventory
      .getCategories()
      .then((result) => setCategories(unwrapOrThrow(result)))
      .catch((err) => showError(err instanceof Error ? err.message : 'تعذّر تحميل الفئات'))
  }, [showError])

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    const filters: ItemFilters = {}
    if (search.trim()) filters.search = search.trim()
    if (categoryFilter !== 'all') filters.categoryId = categoryFilter
    if (statusFilter !== 'all') filters.status = statusFilter

    window.api.inventory
      .getItems(filters)
      .then((result) => {
        if (cancelled) return
        setItems(unwrapOrThrow(result))
      })
      .catch((err) => {
        if (cancelled) return
        showError(err instanceof Error ? err.message : 'تعذّر تحميل الأصناف')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [search, categoryFilter, statusFilter, reloadToken, showError])

  const handleSaved = (): void => {
    setReloadToken((token) => token + 1)
    showSuccess('تم حفظ الصنف بنجاح')
  }

  // يحدّث فلتر الفئة بالتوليبار فورًا بأي فئة تُضاف من داخل ItemFormModal - بدون انتظار إعادة تحميل الصفحة
  const handleCategoryCreated = (category: Category): void => {
    setCategories((prev) => [...prev, category].sort((a, b) => a.name.localeCompare(b.name)))
  }

  const handleReceived = (): void => {
    setReloadToken((token) => token + 1)
    showSuccess('تم استلام البضاعة بنجاح')
  }

  const categoryNameById = useMemo(
    () => new Map(categories.map((category) => [category.id, category.name])),
    [categories]
  )

  return (
    <div className="inventory-page">
      <h1 className="inventory-page__title">المخزون</h1>

      <div className="inventory-page__toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="بحث بالاسم..." />

        <select
          className="inventory-page__select"
          value={categoryFilter === 'all' ? 'all' : String(categoryFilter)}
          onChange={(e) =>
            setCategoryFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
          }
        >
          <option value="all">كل الفئات</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>

        <StatusFilterSelect
          value={statusFilter}
          onChange={setStatusFilter}
          options={STATUS_OPTIONS}
          allLabel="كل الحالات"
        />

        <button className="inventory-page__receive-btn" onClick={() => setReceiveModalOpen(true)}>
          استلام بضاعة
        </button>

        <button className="inventory-page__add-btn" onClick={() => setFormModal({ mode: 'create' })}>
          + إضافة صنف جديد
        </button>
      </div>

      {loading ? (
        <div className="inventory-page__state">جارٍ التحميل...</div>
      ) : items.length === 0 ? (
        <div className="inventory-page__state">لا يوجد نتائج</div>
      ) : (
        <table className="inventory-table">
          <thead>
            <tr>
              <th>الباركود</th>
              <th>اسم الصنف</th>
              <th>الفئة</th>
              <th>سعر الشراء</th>
              <th>سعر الجملة</th>
              <th>سعر المفرد</th>
              <th>الكمية</th>
              <th>الحالة</th>
              <th>تاريخ آخر استلام</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const status = getItemStatus(item)
              return (
                <tr key={item.id} className="inventory-table__row">
                  <td>{item.barcode ?? '—'}</td>
                  <td>{item.name}</td>
                  <td>{categoryNameById.get(item.category_id) ?? '—'}</td>
                  <td>
                    <PriceCell amount={item.purchase_price} />
                  </td>
                  <td>
                    <PriceCell amount={item.wholesale_price} />
                  </td>
                  <td>
                    <PriceCell amount={item.retail_price} />
                  </td>
                  <td>{formatQuantity(item.quantity)}</td>
                  <td>
                    <Badge label={STATUS_LABEL[status]} variant={STATUS_VARIANT[status]} />
                  </td>
                  <td>{item.last_received_at ? formatDate(item.last_received_at) : '—'}</td>
                  <td>
                    <button
                      className="inventory-table__edit"
                      onClick={() => setFormModal({ mode: 'edit', item })}
                    >
                      تعديل
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <ItemFormModal
        isOpen={formModal !== null}
        mode={formModal?.mode ?? 'create'}
        item={formModal?.mode === 'edit' ? formModal.item : undefined}
        categories={categories}
        onClose={() => setFormModal(null)}
        onSaved={handleSaved}
        onCategoryCreated={handleCategoryCreated}
      />

      <ReceiveStockModal
        isOpen={receiveModalOpen}
        onClose={() => setReceiveModalOpen(false)}
        onReceived={handleReceived}
      />
    </div>
  )
}
