import { useEffect, useState } from 'react'
import type { Category } from '../../../types/inventory'
import Modal from '../../../components/shared/Modal'
import ConfirmDialog from '../../../components/shared/ConfirmDialog'
import { unwrapOrThrow } from '../../../utils/ipcResult'
import { sortCategories } from '../../../utils/inventory'
import { useToast } from '../../../context/ToastContext'
import './CategoriesModal.css'

interface CategoriesModalProps {
  isOpen: boolean
  categories: Category[]
  onClose: () => void
  onCategoriesChange: (categories: Category[]) => void
}

// مودال إدارة الفئات الكامل: إضافة، تعديل الاسم، وحذف - كلها من مكان واحد
// بدل ما تكون الإضافة بس متاحة والتعديل/الحذف غير موجودين أصلًا
export default function CategoriesModal({
  isOpen,
  categories,
  onClose,
  onCategoriesChange
}: CategoriesModalProps): React.JSX.Element {
  const { showSuccess, showError } = useToast()

  const [newName, setNewName] = useState('')
  const [newError, setNewError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingName, setEditingName] = useState('')
  const [editingError, setEditingError] = useState<string | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)

  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setNewName('')
    setNewError(null)
    setEditingId(null)
    setDeleteTarget(null)
  }, [isOpen])

  function startEditing(category: Category): void {
    setEditingId(category.id)
    setEditingName(category.name)
    setEditingError(null)
  }

  function cancelEditing(): void {
    setEditingId(null)
    setEditingName('')
    setEditingError(null)
  }

  async function handleCreate(e: React.FormEvent): Promise<void> {
    e.preventDefault()

    const trimmed = newName.trim()
    if (!trimmed) {
      setNewError('اسم الفئة إلزامي')
      return
    }

    setCreating(true)
    setNewError(null)

    try {
      const category = unwrapOrThrow(await window.api.inventory.createCategory(trimmed))
      onCategoriesChange(sortCategories([...categories, category]))
      setNewName('')
      showSuccess(`تمت إضافة الفئة "${category.name}" بنجاح`)
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'حدث خطأ أثناء إضافة الفئة')
    } finally {
      setCreating(false)
    }
  }

  async function handleSaveEdit(): Promise<void> {
    if (editingId == null) return

    const trimmed = editingName.trim()
    if (!trimmed) {
      setEditingError('اسم الفئة إلزامي')
      return
    }

    setSavingEdit(true)
    setEditingError(null)

    try {
      const updated = unwrapOrThrow(await window.api.inventory.updateCategory(editingId, trimmed))
      onCategoriesChange(
        sortCategories(categories.map((category) => (category.id === editingId ? updated : category)))
      )
      showSuccess(`تم تعديل الفئة إلى "${updated.name}" بنجاح`)
      cancelEditing()
    } catch (err) {
      setEditingError(err instanceof Error ? err.message : 'حدث خطأ أثناء تعديل الفئة')
    } finally {
      setSavingEdit(false)
    }
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!deleteTarget) return

    setDeleting(true)

    try {
      unwrapOrThrow(await window.api.inventory.deleteCategory(deleteTarget.id))
      onCategoriesChange(categories.filter((category) => category.id !== deleteTarget.id))
      showSuccess(`تم حذف الفئة "${deleteTarget.name}" بنجاح`)
      setDeleteTarget(null)
    } catch (err) {
      showError(err instanceof Error ? err.message : 'حدث خطأ أثناء حذف الفئة')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} title="الفئات">
        <div className="categories-modal">
          <form className="categories-modal__add" onSubmit={handleCreate} noValidate>
            <div className="categories-modal__add-field">
              <input
                type="text"
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value)
                  setNewError(null)
                }}
                placeholder="اسم فئة جديدة، مثال: كيبلات"
                disabled={creating}
              />
              <button type="submit" className="categories-modal__add-btn" disabled={creating}>
                {creating ? 'جارٍ الإضافة...' : '+ إضافة'}
              </button>
            </div>
            {newError && <span className="categories-modal__error">{newError}</span>}
          </form>

          {categories.length === 0 ? (
            <div className="categories-modal__empty">لا يوجد فئات بعد</div>
          ) : (
            <ul className="categories-modal__list">
              {categories.map((category) => (
                <li key={category.id} className="categories-modal__item">
                  {editingId === category.id ? (
                    <div className="categories-modal__edit-row">
                      <div className="categories-modal__edit-field">
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => {
                            setEditingName(e.target.value)
                            setEditingError(null)
                          }}
                          autoFocus
                          disabled={savingEdit}
                        />
                        {editingError && (
                          <span className="categories-modal__error">{editingError}</span>
                        )}
                      </div>
                      <div className="categories-modal__item-actions">
                        <button
                          type="button"
                          className="categories-modal__cancel"
                          onClick={cancelEditing}
                          disabled={savingEdit}
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          className="categories-modal__save"
                          onClick={handleSaveEdit}
                          disabled={savingEdit}
                        >
                          {savingEdit ? 'جارٍ الحفظ...' : 'حفظ'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <span className="categories-modal__item-name">{category.name}</span>
                      <div className="categories-modal__item-actions">
                        <button
                          type="button"
                          className="categories-modal__edit"
                          onClick={() => startEditing(category)}
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          className="categories-modal__delete"
                          onClick={() => setDeleteTarget(category)}
                        >
                          حذف
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        message={`متأكد من حذف الفئة "${deleteTarget?.name}"؟ هاد الإجراء ما يصير إلا إذا ما في أصناف مرتبطة فيها.`}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
    </>
  )
}
