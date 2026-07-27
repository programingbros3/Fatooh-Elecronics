import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Category, CreateItemData, Item, UpdateItemData } from '../../../types/inventory'
import Modal from '../../../components/shared/Modal'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { formatDate } from '../../../utils/format'
import { useToast } from '../../../context/ToastContext'
import './ItemFormModal.css'

const NEW_CATEGORY_OPTION = '__new_category__'

function sortCategories(categories: Category[]): Category[] {
  return [...categories].sort((a, b) => a.name.localeCompare(b.name))
}

interface ItemFormModalProps {
  isOpen: boolean
  mode: 'create' | 'edit'
  item?: Item
  categories: Category[]
  onClose: () => void
  onSaved: () => void
  onCategoryCreated: (category: Category) => void
}

interface FormFields {
  barcode: string
  name: string
  categoryId: string
  purchasePrice: string
  wholesalePrice: string
  retailPrice: string
  quantity: string
  minQuantity: string
  notes: string
}

const EMPTY_FORM: FormFields = {
  barcode: '',
  name: '',
  categoryId: '',
  purchasePrice: '',
  wholesalePrice: '',
  retailPrice: '',
  quantity: '0',
  minQuantity: '0',
  notes: ''
}

function toFormFields(item: Item): FormFields {
  return {
    barcode: item.barcode ?? '',
    name: item.name,
    categoryId: String(item.category_id),
    purchasePrice: String(item.purchase_price),
    wholesalePrice: String(item.wholesale_price),
    retailPrice: String(item.retail_price),
    quantity: String(item.quantity),
    minQuantity: String(item.min_quantity),
    notes: item.notes ?? ''
  }
}

// مودال واحد للإضافة والتعديل معًا - الفرق بينهم بس بـ mode: قيمة الحقول الابتدائية، وأي IPC ينستدعى عند الحفظ
export default function ItemFormModal({
  isOpen,
  mode,
  item,
  categories,
  onClose,
  onSaved,
  onCategoryCreated
}: ItemFormModalProps): JSX.Element {
  const { showSuccess } = useToast()
  const [fields, setFields] = useState<FormFields>(EMPTY_FORM)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof FormFields, string>>>({})
  const [barcodeWarning, setBarcodeWarning] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [categoryOptions, setCategoryOptions] = useState<Category[]>(categories)
  const [addingCategory, setAddingCategory] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [categoryError, setCategoryError] = useState<string | null>(null)
  const [savingCategory, setSavingCategory] = useState(false)

  const barcodeInputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)

  // إعادة تعبئة الفورم من جديد كل ما ينفتح المودال (أو يتغير الصنف المطلوب تعديله)
  useEffect(() => {
    if (!isOpen) return
    setFields(mode === 'edit' && item ? toFormFields(item) : EMPTY_FORM)
    setFieldErrors({})
    setBarcodeWarning(null)
    setSubmitError(null)
  }, [isOpen, mode, item])

  // إعادة ضبط قائمة الفئات المحلية من الـ prop كل ما ينفتح المودال من جديد فقط -
  // بدون الاعتماد على تغيّر categories بحد ذاته، حتى ما ننسحب فوق فئة أُضيفت للتو أثناء نفس الجلسة
  useEffect(() => {
    if (!isOpen) return
    setCategoryOptions(categories)
    setAddingCategory(false)
    setNewCategoryName('')
    setCategoryError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  // فوكس تلقائي على خانة الباركود بوضع الإضافة فقط - عشان قارئ الباركود USB يقدر يكتب فيها مباشرة
  useEffect(() => {
    if (!isOpen || mode !== 'create') return
    const timer = setTimeout(() => barcodeInputRef.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [isOpen, mode])

  const setField = <K extends keyof FormFields>(key: K, value: FormFields[K]): void => {
    setFields((prev) => ({ ...prev, [key]: value }))
  }

  function handleCancelNewCategory(): void {
    setAddingCategory(false)
    setNewCategoryName('')
    setCategoryError(null)
  }

  // تأكيد إضافة فئة جديدة: يستدعي inventory:createCategory، ثم يضيفها لقائمة الفئات المحلية
  // ويختارها مباشرة كفئة الصنف الحالي، ويبلّغ الشاشة الأم عبر onCategoryCreated كي يتحدّث فلتر الفئة أيضًا
  async function handleConfirmNewCategory(): Promise<void> {
    const trimmed = newCategoryName.trim()
    if (!trimmed) {
      setCategoryError('اسم الفئة إلزامي')
      return
    }

    setSavingCategory(true)
    setCategoryError(null)

    try {
      const category = unwrapOrThrow(await window.api.inventory.createCategory(trimmed))
      setCategoryOptions((prev) => sortCategories([...prev, category]))
      setField('categoryId', String(category.id))
      setAddingCategory(false)
      setNewCategoryName('')
      onCategoryCreated(category)
      showSuccess(`تمت إضافة الفئة "${category.name}" بنجاح`)
    } catch (err) {
      setCategoryError(err instanceof Error ? err.message : 'حدث خطأ أثناء إضافة الفئة')
    } finally {
      setSavingCategory(false)
    }
  }

  // Enter بعد مسح الباركود: تحقق فوري لو مستخدم بصنف ثاني، وإلا انتقل لخانة الاسم
  const handleBarcodeKeyDown = async (e: KeyboardEvent<HTMLInputElement>): Promise<void> => {
    if (e.key !== 'Enter') return
    e.preventDefault()

    const value = fields.barcode.trim()
    setBarcodeWarning(null)
    if (!value) {
      nameInputRef.current?.focus()
      return
    }

    try {
      const existing = unwrapOrThrow(await window.api.inventory.getItemByBarcode(value))
      if (existing && existing.id !== item?.id) {
        setBarcodeWarning(`هذا الباركود مستخدم مسبقًا للصنف "${existing.name}"`)
        return
      }
      nameInputRef.current?.focus()
    } catch {
      // فشل التحقق المسبق مش حرج - قيد UNIQUE بقاعدة البيانات رح يمنع التعارض الفعلي عند الحفظ
      nameInputRef.current?.focus()
    }
  }

  function validate(): Partial<Record<keyof FormFields, string>> {
    const errors: Partial<Record<keyof FormFields, string>> = {}

    if (!fields.name.trim()) errors.name = 'اسم الصنف إلزامي'
    if (!fields.categoryId) errors.categoryId = 'الفئة إلزامية'

    const purchase = Number(fields.purchasePrice)
    if (fields.purchasePrice.trim() === '' || Number.isNaN(purchase) || purchase < 0) {
      errors.purchasePrice = 'سعر الشراء إلزامي، ولازم يكون 0 أو أكبر'
    }

    const wholesale = Number(fields.wholesalePrice)
    if (fields.wholesalePrice.trim() === '' || Number.isNaN(wholesale) || wholesale < 0) {
      errors.wholesalePrice = 'سعر الجملة إلزامي، ولازم يكون 0 أو أكبر'
    }

    const retail = Number(fields.retailPrice)
    if (fields.retailPrice.trim() === '' || Number.isNaN(retail) || retail < 0) {
      errors.retailPrice = 'سعر المفرد إلزامي، ولازم يكون 0 أو أكبر'
    }

    if (mode === 'create') {
      const quantity = Number(fields.quantity)
      if (fields.quantity.trim() === '' || !Number.isInteger(quantity) || quantity < 0) {
        errors.quantity = 'الكمية لازم تكون رقم صحيح 0 أو أكبر'
      }
    }

    const minQuantity = Number(fields.minQuantity)
    if (fields.minQuantity.trim() === '' || !Number.isInteger(minQuantity) || minQuantity < 0) {
      errors.minQuantity = 'الحد الأدنى لازم يكون رقم صحيح 0 أو أكبر'
    }

    return errors
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()

    const errors = validate()
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return

    setSaving(true)
    setSubmitError(null)

    try {
      if (mode === 'create') {
        const data: CreateItemData = {
          barcode: fields.barcode.trim() ? fields.barcode.trim() : null,
          name: fields.name.trim(),
          category_id: Number(fields.categoryId),
          purchase_price: Number(fields.purchasePrice),
          wholesale_price: Number(fields.wholesalePrice),
          retail_price: Number(fields.retailPrice),
          quantity: Number(fields.quantity),
          min_quantity: Number(fields.minQuantity),
          notes: fields.notes.trim() ? fields.notes.trim() : null
        }
        unwrapOrThrow(await window.api.inventory.createItem(data))
      } else if (item) {
        const data: UpdateItemData = {
          barcode: fields.barcode.trim() ? fields.barcode.trim() : null,
          name: fields.name.trim(),
          category_id: Number(fields.categoryId),
          purchase_price: Number(fields.purchasePrice),
          wholesale_price: Number(fields.wholesalePrice),
          retail_price: Number(fields.retailPrice),
          min_quantity: Number(fields.minQuantity),
          notes: fields.notes.trim() ? fields.notes.trim() : null
        }
        unwrapOrThrow(await window.api.inventory.updateItem(item.id, data))
      }
      onSaved()
      onClose()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ الصنف')
    } finally {
      setSaving(false)
    }
  }

  const showRetailWarning =
    fields.retailPrice.trim() !== '' &&
    fields.purchasePrice.trim() !== '' &&
    !Number.isNaN(Number(fields.retailPrice)) &&
    !Number.isNaN(Number(fields.purchasePrice)) &&
    Number(fields.retailPrice) <= Number(fields.purchasePrice)

  const title =
    mode === 'edit' && item ? `تعديل الصنف: ${item.name}` : 'إضافة صنف جديد'

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title}>
      <form className="item-form-modal" onSubmit={handleSubmit} noValidate>
        <div className="item-form-modal__field">
          <label htmlFor="item-barcode">الباركود</label>
          <input
            id="item-barcode"
            ref={barcodeInputRef}
            type="text"
            value={fields.barcode}
            onChange={(e) => {
              setField('barcode', e.target.value)
              setBarcodeWarning(null)
            }}
            onKeyDown={handleBarcodeKeyDown}
            placeholder="امسح الباركود أو اكتبه يدويًا"
          />
          {barcodeWarning && <span className="item-form-modal__warning">{barcodeWarning}</span>}
        </div>

        <div className="item-form-modal__field">
          <label htmlFor="item-name">اسم الصنف</label>
          <input
            id="item-name"
            ref={nameInputRef}
            type="text"
            value={fields.name}
            onChange={(e) => setField('name', e.target.value)}
          />
          {fieldErrors.name && <span className="item-form-modal__error">{fieldErrors.name}</span>}
        </div>

        <div className="item-form-modal__field">
          <label htmlFor="item-category">الفئة</label>
          <select
            id="item-category"
            value={fields.categoryId}
            onChange={(e) => {
              if (e.target.value === NEW_CATEGORY_OPTION) {
                setAddingCategory(true)
                setCategoryError(null)
                return
              }
              setField('categoryId', e.target.value)
            }}
          >
            <option value="" disabled>
              اختر الفئة
            </option>
            {categoryOptions.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
            <option value={NEW_CATEGORY_OPTION}>+ إضافة تصنيف جديد</option>
          </select>
          {fieldErrors.categoryId && (
            <span className="item-form-modal__error">{fieldErrors.categoryId}</span>
          )}

          {addingCategory && (
            <div className="item-form-modal__new-category">
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  handleConfirmNewCategory()
                }}
                placeholder="اسم التصنيف الجديد"
                autoFocus
                disabled={savingCategory}
              />
              <div className="item-form-modal__new-category-actions">
                <button
                  type="button"
                  className="item-form-modal__new-category-cancel"
                  onClick={handleCancelNewCategory}
                  disabled={savingCategory}
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  className="item-form-modal__new-category-confirm"
                  onClick={handleConfirmNewCategory}
                  disabled={savingCategory}
                >
                  {savingCategory ? 'جارٍ الإضافة...' : 'تأكيد'}
                </button>
              </div>
              {categoryError && <span className="item-form-modal__error">{categoryError}</span>}
            </div>
          )}
        </div>

        <div className="item-form-modal__row item-form-modal__row--3">
          <div className="item-form-modal__field">
            <label htmlFor="item-purchase-price">سعر الشراء</label>
            <input
              id="item-purchase-price"
              type="number"
              min="0"
              step="0.01"
              value={fields.purchasePrice}
              onChange={(e) => setField('purchasePrice', e.target.value)}
            />
            {fieldErrors.purchasePrice && (
              <span className="item-form-modal__error">{fieldErrors.purchasePrice}</span>
            )}
          </div>

          <div className="item-form-modal__field">
            <label htmlFor="item-wholesale-price">سعر الجملة</label>
            <input
              id="item-wholesale-price"
              type="number"
              min="0"
              step="0.01"
              value={fields.wholesalePrice}
              onChange={(e) => setField('wholesalePrice', e.target.value)}
            />
            {fieldErrors.wholesalePrice && (
              <span className="item-form-modal__error">{fieldErrors.wholesalePrice}</span>
            )}
          </div>

          <div className="item-form-modal__field">
            <label htmlFor="item-retail-price">سعر المفرد</label>
            <input
              id="item-retail-price"
              type="number"
              min="0"
              step="0.01"
              value={fields.retailPrice}
              onChange={(e) => setField('retailPrice', e.target.value)}
            />
            {fieldErrors.retailPrice && (
              <span className="item-form-modal__error">{fieldErrors.retailPrice}</span>
            )}
            {!fieldErrors.retailPrice && showRetailWarning && (
              <span className="item-form-modal__warning">سعر المفرد أقل من أو يساوي سعر الشراء</span>
            )}
          </div>
        </div>

        <div className="item-form-modal__row item-form-modal__row--2">
          <div className="item-form-modal__field">
            <label htmlFor="item-quantity">الكمية المتوفرة</label>
            {mode === 'edit' ? (
              <>
                <input id="item-quantity" type="text" value={fields.quantity} disabled />
                <span className="item-form-modal__hint">تعديل الكمية يصير فقط من خلال استلام بضاعة</span>
              </>
            ) : (
              <>
                <input
                  id="item-quantity"
                  type="number"
                  min="0"
                  step="1"
                  value={fields.quantity}
                  onChange={(e) => setField('quantity', e.target.value)}
                />
                {fieldErrors.quantity && (
                  <span className="item-form-modal__error">{fieldErrors.quantity}</span>
                )}
              </>
            )}
          </div>

          <div className="item-form-modal__field">
            <label htmlFor="item-min-quantity">الحد الأدنى للكمية</label>
            <input
              id="item-min-quantity"
              type="number"
              min="0"
              step="1"
              value={fields.minQuantity}
              onChange={(e) => setField('minQuantity', e.target.value)}
            />
            {fieldErrors.minQuantity && (
              <span className="item-form-modal__error">{fieldErrors.minQuantity}</span>
            )}
          </div>
        </div>

        <div className="item-form-modal__field">
          <label htmlFor="item-notes">ملاحظات</label>
          <textarea
            id="item-notes"
            rows={3}
            value={fields.notes}
            onChange={(e) => setField('notes', e.target.value)}
          />
        </div>

        <div className="item-form-modal__field">
          <span className="item-form-modal__label-static">تاريخ آخر استلام</span>
          <span className="item-form-modal__hint">
            {mode === 'edit' && item
              ? item.last_received_at
                ? `آخر استلام: ${formatDate(item.last_received_at)} — يُعدَّل فقط من خلال استلام بضاعة`
                : 'ما في استلام مسجّل بعد — يُعدَّل فقط من خلال استلام بضاعة'
              : 'رح يُسجَّل تلقائيًا بتاريخ اليوم عند الحفظ'}
          </span>
        </div>

        {submitError && <div className="item-form-modal__submit-error">{submitError}</div>}

        <div className="item-form-modal__actions">
          <button type="button" className="item-form-modal__cancel" onClick={onClose}>
            إلغاء
          </button>
          <button type="submit" className="item-form-modal__save" disabled={saving}>
            {saving ? 'جارٍ الحفظ...' : 'حفظ'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
