import { useEffect, useMemo, useState } from 'react'
import type { Category, Item, ItemFilters, ItemStatus } from '../../types/inventory'
import Badge, { type BadgeVariant } from '../../components/shared/Badge'
import SearchInput from '../../components/shared/SearchInput'
import StatusFilterSelect from '../../components/shared/StatusFilterSelect'
import PageSizeSelect, { PAGE_SIZE_OPTIONS } from '../../components/shared/PageSizeSelect'
import Pagination from '../../components/shared/Pagination'
import ItemFormModal from './components/ItemFormModal'
import ItemDetailsModal from './components/ItemDetailsModal'
import CategoriesModal from './components/CategoriesModal'
import ReceiveStockModal from './components/ReceiveStockModal'
import ConfirmDialog from '../../components/shared/ConfirmDialog'
import { useToast } from '../../context/ToastContext'
import { unwrapOrThrow } from '../../utils/ipcResult'
import { getItemStatus, sortCategories } from '../../utils/inventory'
import { formatCurrency, formatDate, formatQuantity } from '../../utils/format'
import { useHoldToReveal } from '../../hooks/useHoldToReveal'
import { useBarcodeAutoScan } from '../../hooks/useBarcodeAutoScan'
import { usePersistedState } from '../../hooks/usePersistedState'
import { useLatestRequest } from '../../hooks/useLatestRequest'
import { useAuth } from '../../context/AuthContext'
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
function PriceCell({ amount }: { amount: number }): React.JSX.Element {
  const { isRevealed, onMouseDown, onMouseUp, onMouseLeave, onToggle, onKeyDown } = useHoldToReveal()

  return (
    <span
      className="inventory-table__price"
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseLeave}
      role="button"
      tabIndex={0}
      aria-label={isRevealed ? 'إخفاء السعر' : 'إظهار السعر'}
      onKeyDown={onKeyDown}
      onClick={(e) => { e.stopPropagation(); onToggle() }}
    >
      {isRevealed ? formatCurrency(amount) : '••••'}
    </span>
  )
}

export default function Inventory(): React.JSX.Element {
  const { showError, showSuccess } = useToast()
  const { user } = useAuth()
  const namespace = `user:${user?.id ?? 'anonymous'}`
  const [categories, setCategories] = useState<Category[]>([])
  const [search, setSearch] = usePersistedState('inventory:search', '', {
    namespace,
    version: 1,
    validate: (value): value is string => typeof value === 'string' && value.length <= 200
  })
  const [categoryFilter, setCategoryFilter] = usePersistedState<number | 'all'>(
    'inventory:categoryFilter',
    'all',
    {
      namespace,
      version: 1,
      validate: (value): value is number | 'all' =>
        value === 'all' || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
    }
  )
  const [statusFilter, setStatusFilter] = usePersistedState<ItemStatus | 'all'>(
    'inventory:statusFilter',
    'all',
    {
      namespace,
      version: 1,
      validate: (value): value is ItemStatus | 'all' =>
        value === 'all' ||
        (typeof value === 'string' && Object.prototype.hasOwnProperty.call(STATUS_LABEL, value))
    }
  )
  const [formModal, setFormModal] = useState<FormModalState | null>(null)
  const [categoriesModalOpen, setCategoriesModalOpen] = useState(false)
  const [receiveStockItem, setReceiveStockItem] = useState<Item | null>(null)
  const [detailsItem, setDetailsItem] = useState<Item | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Item | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = usePersistedState('inventory:pageSize', 50, {
    version: 1,
    validate: (value): value is number =>
      PAGE_SIZE_OPTIONS.includes(value as (typeof PAGE_SIZE_OPTIONS)[number])
  })

  useEffect(() => {
    window.api.inventory
      .getCategories()
      .then((result) => setCategories(unwrapOrThrow(result)))
      .catch((err) => showError(err instanceof Error ? err.message : 'تعذّر تحميل الفئات'))
  }, [showError])

  // أي تغيير بالفلاتر أو حجم الصفحة لازم يرجّع لأول صفحة - وإلا ممكن يضل المستخدم
  // واقف بصفحة رقمها أكبر من عدد صفحات النتيجة الجديدة (تجدول فاضي بدون سبب واضح)
  useEffect(() => {
    setPage(1)
  }, [search, categoryFilter, statusFilter, pageSize])

  const listQuery = { search, categoryFilter, statusFilter, page, pageSize }
  const listQueryKey = `${search}|${categoryFilter}|${statusFilter}|${page}|${pageSize}|${reloadToken}`
  const {
    data: listData,
    error: loadError,
    loading,
    retry
  } = useLatestRequest(
    listQueryKey,
    listQuery,
    async (query) => {
      const filters: ItemFilters = {}
      if (query.search.trim()) filters.search = query.search.trim()
      if (query.categoryFilter !== 'all') filters.categoryId = query.categoryFilter
      if (query.statusFilter !== 'all') filters.status = query.statusFilter
      const pagedFilters: ItemFilters = {
        ...filters,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize
      }
      const [itemsResult, countResult] = await Promise.all([
        window.api.inventory.getItems(pagedFilters),
        window.api.inventory.getItemsCount(filters)
      ])
      return { items: unwrapOrThrow(itemsResult), total: unwrapOrThrow(countResult) }
    },
    'تعذّر تحميل الأصناف'
  )
  const items = listData?.items ?? []
  const total = listData?.total ?? 0

  const handleSaved = (): void => {
    setReloadToken((token) => token + 1)
    showSuccess('تم حفظ الصنف بنجاح')
  }

  // يحدّث فلتر الفئة بالتوليبار فورًا بأي فئة تُضاف - سواء من داخل ItemFormModal
  // أو من مودال "الفئات" - بدون انتظار إعادة تحميل الصفحة
  const handleCategoryCreated = (category: Category): void => {
    setCategories((prev) => sortCategories([...prev, category]))
  }

  // مودال الفئات بيدير الإضافة والتعديل والحذف بحاله ويرجّع القائمة الجاهزة -
  // هون بس بنحدّث الحالة، وبنصفّر فلتر الفئة لو الفئة المختارة انحذفت
  const handleCategoriesChange = (next: Category[]): void => {
    setCategories(next)
    setCategoryFilter((prev) => (prev !== 'all' && !next.some((c) => c.id === prev) ? 'all' : prev))
  }

  const handleReceived = (): void => {
    setReloadToken((token) => token + 1)
    showSuccess('تم استلام البضاعة بنجاح')
  }

  // لو قيمة خانة البحث مطابقة لباركود صنف بالضبط (مسح مباشر بقارئ باركود USB، أو Enter
  // يدوي) بيفتح تعديل الصنف مباشرة بدل ما المستخدم يدوّر عليه بالجدول
  const handleSearchAsBarcode = async (value: string): Promise<void> => {
    try {
      const item = unwrapOrThrow(await window.api.inventory.getItemByBarcode(value))
      if (item) setFormModal({ mode: 'edit', item })
    } catch {
      // فشل البحث بالباركود مش حرج - نتيجة البحث النصي العادي بالجدول أصلًا كافية
    }
  }

  useBarcodeAutoScan(search, handleSearchAsBarcode, 0)

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return

    setDeleting(true)
    try {
      unwrapOrThrow(await window.api.inventory.deleteItem(deleteTarget.id))
      setReloadToken((token) => token + 1)
      showSuccess(`تم حذف الصنف "${deleteTarget.name}" بنجاح`)
      setDeleteTarget(null)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'حدث خطأ أثناء حذف الصنف')
    } finally {
      setDeleting(false)
    }
  }

  const categoryNameById = useMemo(
    () => new Map(categories.map((category) => [category.id, category.name])),
    [categories]
  )

  return (
    <div className="inventory-page">
      <h1 className="inventory-page__title">المخزون</h1>

      <div className="inventory-page__toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="بحث بالاسم أو الباركود..." />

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

        <button
          className="inventory-page__categories-btn"
          onClick={() => setCategoriesModalOpen(true)}
        >
          الفئات
        </button>

        <button className="inventory-page__add-btn" onClick={() => setFormModal({ mode: 'create' })}>
          + إضافة صنف جديد
        </button>

        <PageSizeSelect value={pageSize} onChange={setPageSize} />
      </div>

      {loading ? (
        <div className="inventory-page__state">جارٍ التحميل...</div>
      ) : loadError ? (
        <div className="inventory-page__state inventory-page__state--error" role="alert">
          <span>{loadError}</span>
          <button type="button" onClick={retry}>إعادة المحاولة</button>
        </div>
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
                <tr
                  key={item.id}
                  className="inventory-table__row"
                  role="button"
                  tabIndex={0}
                  aria-label={`فتح تفاصيل الصنف ${item.name}`}
                  onClick={() => setDetailsItem(item)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setDetailsItem(item)
                    }
                  }}
                >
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
                    <div className="inventory-table__actions">
                      <button
                        className="inventory-table__edit"
                        onClick={(e) => {
                          e.stopPropagation()
                          setFormModal({ mode: 'edit', item })
                        }}
                      >
                        تعديل
                      </button>
                      <button
                        className="inventory-table__receive"
                        onClick={(e) => {
                          e.stopPropagation()
                          setReceiveStockItem(item)
                        }}
                      >
                        استلام
                      </button>
                      <button
                        className="inventory-table__delete"
                        onClick={(e) => {
                          e.stopPropagation()
                          setDeleteTarget(item)
                        }}
                      >
                        حذف
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />

      <ItemFormModal
        isOpen={formModal !== null}
        mode={formModal?.mode ?? 'create'}
        item={formModal?.mode === 'edit' ? formModal.item : undefined}
        categories={categories}
        onClose={() => setFormModal(null)}
        onSaved={handleSaved}
        onCategoryCreated={handleCategoryCreated}
      />

      <CategoriesModal
        isOpen={categoriesModalOpen}
        categories={categories}
        onClose={() => setCategoriesModalOpen(false)}
        onCategoriesChange={handleCategoriesChange}
      />

      <ReceiveStockModal
        isOpen={receiveStockItem !== null}
        item={receiveStockItem}
        onClose={() => setReceiveStockItem(null)}
        onReceived={handleReceived}
      />

      <ItemDetailsModal
        item={detailsItem}
        categoryName={
          detailsItem ? categoryNameById.get(detailsItem.category_id) ?? '—' : ''
        }
        onClose={() => setDetailsItem(null)}
      />

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        message={`متأكد من حذف الصنف "${deleteTarget?.name}"؟ هاد الإجراء ما يصير إلا إذا ما في فواتير أو عمليات صيانة مرتبطة فيه.`}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
    </div>
  )
}
