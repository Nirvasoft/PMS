import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface PaginationMeta {
  total: number;
  page?: number;
  limit?: number;
  totalPages?: number;
}

export interface PaginationProps {
  meta?: PaginationMeta;
  page: number;
  onPageChange: (nextPage: number) => void;
  defaultPageSize?: number;
  minTotalToShow?: number;
  className?: string;
}

/**
 * Shared table pagination bar displaying item range and previous/next controls.
 */
export function Pagination({
  meta,
  page,
  onPageChange,
  defaultPageSize = 25,
  minTotalToShow = 25,
  className = 'lease-pagination billing-pagination',
}: PaginationProps) {
  if (!meta || meta.total <= minTotalToShow) return null;
  const pageSize = meta.limit || defaultPageSize;
  const totalPages = Math.max(1, meta.totalPages ?? Math.ceil(meta.total / pageSize));
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, meta.total);

  return (
    <div className={className}>
      <div className="pagination-left">
        <span className="page-info">
          {start}–{end} of {meta.total}
        </span>
      </div>
      <div className="page-btns">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          title="Previous page"
          aria-label="Previous page"
        >
          <ChevronLeft size={15} />
        </button>
        <span className="page-num-display">
          Page {page} of {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          title="Next page"
          aria-label="Next page"
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
