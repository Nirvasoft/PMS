import { ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react';

export type SortOrder = 'asc' | 'desc';

export interface SortState<T extends string = string> {
  field: T;
  order: SortOrder;
}

/**
 * Cycles column sort state:
 * - Switching to a new column starts at `'asc'`
 * - Clicking the active column cycles `'asc' -> 'desc' -> null`
 */
export function cycleSortState<T extends string>(
  prev: SortState<T> | null,
  field: T,
): SortState<T> | null {
  if (!prev || prev.field !== field) return { field, order: 'asc' };
  if (prev.order === 'asc') return { field, order: 'desc' };
  return null;
}

export function getAriaSort(order: SortOrder | null): 'ascending' | 'descending' | 'none' {
  if (order === 'asc') return 'ascending';
  if (order === 'desc') return 'descending';
  return 'none';
}

interface SortHeaderButtonProps {
  label: string;
  order: SortOrder | null;
  onClick: () => void;
  kind?: 'text' | 'number' | 'date';
  align?: 'left' | 'right' | 'center';
}

export function SortHeaderButton({
  label,
  order,
  onClick,
  kind = 'text',
  align = 'left',
}: SortHeaderButtonProps) {
  const title =
    kind === 'number'
      ? order === 'asc'
        ? `Sorted low–high (click for high–low)`
        : order === 'desc'
          ? `Sorted high–low (click to reset)`
          : `Sort by ${label} (low–high)`
      : kind === 'date'
        ? order === 'asc'
          ? `Sorted oldest–newest (click for newest–oldest)`
          : order === 'desc'
            ? `Sorted newest–oldest (click to reset)`
            : `Sort by ${label} (oldest–newest)`
        : order === 'asc'
          ? `Sorted A–Z (click for Z–A)`
          : order === 'desc'
            ? `Sorted Z–A (click to reset)`
            : `Sort by ${label} (A–Z)`;

  return (
    <button
      type="button"
      className={`th-sort-btn${order ? ' is-sorted' : ''}${align === 'right' ? ' th-sort-btn--right' : ''}`}
      onClick={onClick}
      title={title}
    >
      <span>{label}</span>
      {order === 'asc' ? (
        <ArrowUp size={13} className="th-sort-icon" aria-hidden="true" />
      ) : order === 'desc' ? (
        <ArrowDown size={13} className="th-sort-icon" aria-hidden="true" />
      ) : (
        <ArrowUpDown size={13} className="th-sort-icon is-idle" aria-hidden="true" />
      )}
    </button>
  );
}
