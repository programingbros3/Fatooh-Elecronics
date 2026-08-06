import { useEffect, useRef, useState } from 'react'
import NewSale from '../Sales/components/NewSale'
import NewMaintenanceRequest from '../Maintenance/components/NewMaintenanceRequest'
import InvoicesTable from './components/InvoicesTable'
import { usePersistedState } from '../../hooks/usePersistedState'
import { useAuth } from '../../context/AuthContext'
import './Invoices.css'

type InvoicesView = 'list' | 'new-sale' | 'new-maintenance'

// شاشة الفواتير الموحّدة: كل فواتير البيع + طلبات الصيانة المُسلَّمة (يلي عندها مبلغ
// ودفع فعلي) بجدول واحد. "+ إضافة فاتورة" بيفتح اختيار بين فاتورة بيع (نفس نموذج
// المبيعات) أو فاتورة صيانة (نفس نموذج استلام جهاز بالصيانة) - نفس المكوّنات المستخدمة
// بشاشتي المبيعات والصيانة، بدون تكرار منطق
export default function Invoices(): React.JSX.Element {
  const { user } = useAuth()
  const [view, setView] = usePersistedState<InvoicesView>('invoices:view', 'list', {
    namespace: `user:${user?.id ?? 'anonymous'}`,
    version: 1,
    validate: (value): value is InvoicesView =>
      value === 'list' || value === 'new-sale' || value === 'new-maintenance'
  })
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const addMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!addMenuOpen) return

    const handleClickOutside = (e: MouseEvent): void => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [addMenuOpen])

  function backToList(): void {
    setView('list')
    setAddMenuOpen(false)
  }

  function handleCreated(): void {
    setReloadToken((token) => token + 1)
    backToList()
  }

  if (view === 'new-sale') {
    return (
      <div className="invoices-page">
        <div className="invoices-page__header">
          <h1 className="invoices-page__title">فاتورة بيع جديدة</h1>
          <button type="button" className="invoices-page__back" onClick={backToList}>
            ← رجوع للفواتير
          </button>
        </div>
        <NewSale onInvoiceCreated={handleCreated} />
      </div>
    )
  }

  if (view === 'new-maintenance') {
    return (
      <div className="invoices-page">
        <div className="invoices-page__header">
          <h1 className="invoices-page__title">فاتورة صيانة جديدة</h1>
          <button type="button" className="invoices-page__back" onClick={backToList}>
            ← رجوع للفواتير
          </button>
        </div>
        <NewMaintenanceRequest onRequestCreated={handleCreated} />
      </div>
    )
  }

  return (
    <div className="invoices-page">
      <div className="invoices-page__header">
        <h1 className="invoices-page__title">الفواتير</h1>

        <div className="invoices-page__add" ref={addMenuRef}>
          <button
            type="button"
            className="invoices-page__add-btn"
            onClick={() => setAddMenuOpen((open) => !open)}
          >
            + إضافة فاتورة
          </button>

          {addMenuOpen && (
            <div className="invoices-page__add-menu">
              <button
                type="button"
                className="invoices-page__add-option"
                onClick={() => setView('new-sale')}
              >
                فاتورة بيع
              </button>
              <button
                type="button"
                className="invoices-page__add-option"
                onClick={() => setView('new-maintenance')}
              >
                فاتورة صيانة
              </button>
            </div>
          )}
        </div>
      </div>

      <InvoicesTable reloadToken={reloadToken} />
    </div>
  )
}
