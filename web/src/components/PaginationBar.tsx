type PaginationBarProps = {
  total: number
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  className?: string
  buttonClassName?: string
}

export function paginateItems<T>(items: T[], page: number, pageSize: number) {
  const safePage = Math.max(1, page)
  return items.slice((safePage - 1) * pageSize, safePage * pageSize)
}

export function clampPage(page: number, total: number, pageSize: number) {
  return Math.min(Math.max(1, page), Math.max(1, Math.ceil(total / pageSize)))
}

export function PaginationBar({
  total,
  page,
  pageSize,
  onPageChange,
  className = '',
  buttonClassName = 'admin-action-button',
}: PaginationBarProps) {
  if (total <= pageSize) return null

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = clampPage(page, total, pageSize)
  const start = total === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const end = Math.min(total, currentPage * pageSize)

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--card)] px-4 py-3 text-sm text-[var(--muted-foreground)] ${className}`}
    >
      <span>
        {start}-{end} / {total}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage <= 1}
          className={`${buttonClassName} disabled:opacity-50`}
        >
          上一页
        </button>
        <span className="min-w-16 text-center font-medium text-[var(--foreground)]">
          {currentPage} / {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage >= totalPages}
          className={`${buttonClassName} disabled:opacity-50`}
        >
          下一页
        </button>
      </div>
    </div>
  )
}
