import type { DoctorPagination } from '../types/doctor';

interface PaginationProps {
  pagination: DoctorPagination;
  onPageChange: (page: number) => void;
  /** Accessible name of the navigation landmark. */
  ariaLabel?: string;
}

/** Page numbers with a small window and ellipses for very large result sets. */
function pageItems(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const items: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) items.push('ellipsis');
  for (let page = start; page <= end; page += 1) items.push(page);
  if (end < total - 1) items.push('ellipsis');
  items.push(total);
  return items;
}

/** Accessible pagination controls for the doctor listing. */
export default function Pagination({ pagination, onPageChange, ariaLabel = 'Doctor results pages' }: PaginationProps) {
  if (pagination.totalPages <= 1) return null;
  const { page, totalPages, hasPreviousPage, hasNextPage } = pagination;

  return (
    <nav className="pagination" aria-label={ariaLabel}>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={!hasPreviousPage}
        onClick={() => onPageChange(page - 1)}
      >
        Previous
      </button>

      <ul className="pagination-pages">
        {pageItems(page, totalPages).map((item, index) =>
          item === 'ellipsis' ? (
            <li key={`ellipsis-${index}`} className="pagination-ellipsis" aria-hidden="true">
              …
            </li>
          ) : (
            <li key={item}>
              <button
                type="button"
                className={`pagination-page${item === page ? ' is-current' : ''}`}
                aria-current={item === page ? 'page' : undefined}
                aria-label={`Page ${item}${item === page ? ', current page' : ''}`}
                onClick={() => onPageChange(item)}
              >
                {item}
              </button>
            </li>
          ),
        )}
      </ul>

      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={!hasNextPage}
        onClick={() => onPageChange(page + 1)}
      >
        Next
      </button>
    </nav>
  );
}
