import { Filter } from 'lucide-react';

export interface FilterButtonProps {
  active: boolean;
  count: number;
  onClick: () => void;
  className?: string;
  label?: string;
  title?: string;
}

export function FilterButton({
  active,
  count,
  onClick,
  className = '',
  label = 'Filters',
  title,
}: FilterButtonProps) {
  const isActive = active || count > 0;

  return (
    <button
      type="button"
      className={`pms-filter-btn${isActive ? ' active' : ''}${className ? ` ${className}` : ''}`}
      onClick={onClick}
      title={title}
      aria-expanded={active}
    >
      <Filter size={14} aria-hidden="true" />
      <span>{label}</span>
      {count > 0 && <span className="pms-filter-count">{count}</span>}
    </button>
  );
}
