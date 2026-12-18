interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  currentCount: number;
  label?: string;
  onPageChange: (nextPage: number) => void;
}

export function PaginationBar({
  page,
  pageSize,
  total,
  currentCount,
  label = 'records',
  onPageChange,
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= 0) return null;

  const startIdx = (page - 1) * pageSize + 1;
  const endIdx = Math.min(total, (page - 1) * pageSize + currentCount);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 pt-2">
      <span className="tabular-nums">
        Showing <strong className="text-slate-900">{currentCount === 0 ? 0 : startIdx}–{endIdx}</strong> of{' '}
        <strong className="text-slate-900">{total}</strong> {label} (Page {page} of {totalPages})
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer min-h-[34px]"
        >
          Previous
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer min-h-[34px]"
        >
          Next
        </button>
      </div>
    </div>
  );
}
