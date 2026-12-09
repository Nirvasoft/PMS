import type { CSSProperties } from 'react';
import { Search, X } from 'lucide-react';

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  id?: string;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onClear?: () => void;
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  id,
  className = '',
  style,
  ariaLabel,
  autoFocus,
  disabled,
  onClear,
}: SearchInputProps) {
  const handleClear = () => {
    if (onClear) {
      onClear();
    } else {
      onChange('');
    }
  };

  return (
    <div className={`pms-search-wrap ${className}`.trim()} style={style}>
      <Search size={16} className="pms-search-icon" aria-hidden="true" />
      <input
        type="text"
        id={id}
        className={`pms-search-input${value ? ' has-clear' : ''}`}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        value={value}
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && !disabled && (
        <button
          type="button"
          className="pms-search-clear"
          onClick={handleClear}
          title="Clear search"
          aria-label="Clear search"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
