import NewSale from './components/NewSale'
import './Sales.css'

// شاشة المبيعات: إنشاء فاتورة بيع فقط - تصفّح الفواتير (بيع وصيانة) صار من شاشة
// "الفواتير" الموحّدة (src/pages/Invoices) بدل تبويب "الفواتير" هون
export default function Sales(): React.JSX.Element {
  return (
    <div className="sales-page">
      <h1 className="sales-page__title">المبيعات</h1>
      <NewSale />
    </div>
  )
}
