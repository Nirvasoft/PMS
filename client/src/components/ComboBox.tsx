import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';

export interface ComboBoxOption {
  id: string;
  label: string;
  sublabel?: string;
}

interface Props {
  value: string;
  onChange: (id: string) => void;
  options: ComboBoxOption[];
  selectedLabel?: string;
  /** Called as the user types, for server-side search. Omit for local filtering. */
  onSearch?: (term: string) => void;
  placeholder?: string;
  loading?: boolean;
  disabled?: boolean;
  emptyText?: string;
  id?: string;
  allowCustom?: boolean;
  onSelectOption?: (option: ComboBoxOption) => void;
  /** Show the clear (X) button when a value is selected. Defaults to true. */
  clearable?: boolean;
}

export default function ComboBox({
  value, onChange, options, onSearch,
  placeholder = 'Search…', loading = false, disabled = false,
  emptyText = 'No matches', id, selectedLabel,
  allowCustom = false, onSelectOption, clearable = true,
}: Props) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  /** Remembered so the label survives a search that no longer returns it. */
  const [picked, setPicked] = useState<ComboBoxOption | null>(null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [listStyle, setListStyle] = useState<React.CSSProperties | null>(null);
  const listId = `${id || 'combo'}-list`;

  const selected = useMemo(
    () => options.find((o) => o.id === value) || (picked?.id === value ? picked : null) || (value && (selectedLabel || allowCustom) ? { id: value, label: selectedLabel || value } : null),
    [options, value, picked, selectedLabel, allowCustom],
  );

  // With onSearch the server already filtered; otherwise filter locally.
  const visible = useMemo(() => {
    if (onSearch || !term) return options;
    const t = term.toLowerCase();
    return options.filter(
      (o) => o.label.toLowerCase().includes(t) || o.sublabel?.toLowerCase().includes(t),
    );
  }, [options, term, onSearch]);

  useEffect(() => { setActive(0); }, [visible.length]);

  const close = useCallback(() => {
    setOpen(false);
    setTerm('');
    onSearch?.('');
  }, [onSearch]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!wrapRef.current?.contains(target) && !listRef.current?.contains(target)) {
        close();
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open, close]);

  useLayoutEffect(() => {
    if (!open) {
      setListStyle(null);
      return;
    }

    const updatePosition = () => {
      const el = controlRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const gap = 4;
      const edgePad = 8;
      const maxDefaultHeight = 240;
      const spaceBelow = window.innerHeight - rect.bottom - edgePad;
      const spaceAbove = rect.top - edgePad;
      const openAbove = spaceBelow < 140 && spaceAbove > spaceBelow;

      const width = Math.min(rect.width, window.innerWidth - edgePad * 2);
      const left = Math.max(edgePad, Math.min(rect.left, window.innerWidth - width - edgePad));
      const availableHeight = openAbove ? spaceAbove - gap : spaceBelow - gap;
      const maxHeight = Math.min(maxDefaultHeight, Math.max(100, Math.floor(availableHeight)));

      setListStyle(
        openAbove
          ? { bottom: window.innerHeight - rect.top + gap, left, width, maxHeight }
          : { top: rect.bottom + gap, left, width, maxHeight },
      );
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, visible.length]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.children[active] as HTMLElement | undefined;
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const pick = (o: ComboBoxOption) => {
    setPicked(o);
    onChange(o.id);
    onSelectOption?.(o);
    close();
  };

  const clear = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setPicked(null);
    onChange('');
    setTerm('');
    onSearch?.('');
    inputRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      setActive((i) => {
        const next = e.key === 'ArrowDown' ? i + 1 : i - 1;
        return (next + visible.length) % Math.max(visible.length, 1);
      });
    } else if (e.key === 'Enter') {
      if (open && visible[active]) { e.preventDefault(); pick(visible[active]); }
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); close(); }
    } else if (e.key === 'Tab') {
      if (open) close();
    }
  };

  return (
    <div className={`combobox ${disabled ? 'is-disabled' : ''}`} ref={wrapRef}>
      <div ref={controlRef} className="combobox-control" onClick={() => !disabled && (setOpen(true), inputRef.current?.focus())}>
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && visible[active] ? `${listId}-${visible[active].id}` : undefined}
          autoComplete="off"
          disabled={disabled}
          className="combobox-input"
          placeholder={selected ? selected.label : placeholder}
          value={open ? term : selected?.label || (allowCustom ? value : '')}
          onFocus={() => {
            if (allowCustom) setTerm(value || '');
            setOpen(true);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setTerm(next);
            setOpen(true);
            if (allowCustom) onChange(next);
            onSearch?.(next);
          }}
          onKeyDown={onKeyDown}
        />
        {clearable && value && !disabled ? (
          <button type="button" className="combobox-clear" onClick={clear} aria-label="Clear selection">
            <X size={13} />
          </button>
        ) : (
          <ChevronDown
            size={14}
            className="combobox-caret"
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              if (disabled) return;
              if (open) {
                close();
              } else {
                setTerm('');
                setOpen(true);
                inputRef.current?.focus();
              }
            }}
          />
        )}
      </div>

      {open && listStyle && typeof document !== 'undefined' && createPortal(
        <ul
          ref={listRef}
          className="combobox-list combobox-list--portal"
          id={listId}
          role="listbox"
          style={listStyle}
        >
          {loading && <li className="combobox-empty">Loading…</li>}
          {!loading && visible.length === 0 && <li className="combobox-empty">{emptyText}</li>}
          {!loading && visible.map((o, i) => (
            <li
              key={o.id}
              id={`${listId}-${o.id}`}
              role="option"
              aria-selected={o.id === value}
              className={`combobox-option ${i === active ? 'active' : ''} ${o.id === value ? 'selected' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
            >
              <span className="combobox-option-label">{o.label}</span>
              {o.sublabel && <span className="combobox-option-sub">{o.sublabel}</span>}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}
