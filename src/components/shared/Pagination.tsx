import './Pagination.css'

interface PaginationProps {
  page: number // 1-based
  pageSize: number
  total: number
  onPageChange: (page: number) => void
}

// شريط ترقيم صفحات عام: "عرض X-Y من Z" + السابق/التالي. ما بيظهر أصلًا لو مافي نتائج،
// وما بيسمح بتجاوز أول/آخر صفحة (الأزرار تنعطّل بدل ما تلف)
export default function Pagination({
  page,
  pageSize,
  total,
  onPageChange
}: PaginationProps): React.JSX.Element | null {
  if (total === 0) return null

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const start = (page - 1) * pageSize + 1
  const end = Math.min(page * pageSize, total)

  return (
    <div className="pagination">
      <span className="pagination__info">
        عرض {start}-{end} من {total}
      </span>
      <div className="pagination__controls">
        <button
          type="button"
          className="pagination__btn"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
        >
          السابق
        </button>
        <span className="pagination__page">
          صفحة {page} من {totalPages}
        </span>
        <button
          type="button"
          className="pagination__btn"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
        >
          التالي
        </button>
      </div>
    </div>
  )
}
