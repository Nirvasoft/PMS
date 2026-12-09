import { useState, useRef, useEffect, useMemo } from 'react';
import { Plus, X, ChevronRight, ChevronLeft, Check, Search } from 'lucide-react';
import './AddFilterBar.css';

export interface FilterOption {
  value: string;
  label: string;
}

export interface FilterFieldDef {
  key: string;
  label: string;
  type?: 'select' | 'date-range' | 'date';
  options?: FilterOption[];
  searchable?: boolean;
  /** For type === 'date-range': keys in `values` for From and To ISO dates (YYYY-MM-DD). */
  fromKey?: string;
  toKey?: string;
}

export interface AddFilterBarProps {
  fields: FilterFieldDef[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onClearAll: () => void;
  buttonLabel?: string;
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isFieldActive(field: FilterFieldDef, values: Record<string, string>): boolean {
  if (field.type === 'date-range') {
    const fk = field.fromKey || `${field.key}From`;
    const tk = field.toKey || `${field.key}To`;
    return !!(values[fk] || values[tk]);
  }
  return !!values[field.key];
}

function getFieldDisplayValue(field: FilterFieldDef, values: Record<string, string>): string {
  if (field.type === 'date-range') {
    const fk = field.fromKey || `${field.key}From`;
    const tk = field.toKey || `${field.key}To`;
    const from = values[fk] || '';
    const to = values[tk] || '';
    if (from && to) return `${from} – ${to}`;
    if (from) return `From ${from}`;
    if (to) return `Until ${to}`;
    return '';
  }
  const val = values[field.key] || '';
  if (!val) return '';
  if (field.type === 'date') return val;
  const opt = (field.options || []).find((o) => o.value === val);
  return opt?.label || val;
}

export function AddFilterBar({
  fields,
  values,
  onChange,
  onClearAll,
  buttonLabel = 'Add filter',
}: AddFilterBarProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeFieldKey, setActiveFieldKey] = useState<string | null>(null);
  const [optionQuery, setOptionQuery] = useState('');

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveFieldKey(null);
        setOptionQuery('');
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeFieldKey) {
          setActiveFieldKey(null);
          setOptionQuery('');
        } else {
          setOpen(false);
        }
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, activeFieldKey]);

  const activeChips = useMemo(() => {
    return fields
      .filter((field) => isFieldActive(field, values))
      .map((field) => ({
        field,
        key: field.key,
        fieldLabel: field.label,
        valueLabel: getFieldDisplayValue(field, values),
      }));
  }, [fields, values]);

  const activeField = useMemo(
    () => (activeFieldKey ? fields.find((f) => f.key === activeFieldKey) || null : null),
    [fields, activeFieldKey],
  );

  const filteredOptions = useMemo(() => {
    if (!activeField || (activeField.type && activeField.type !== 'select')) return [];
    const opts = activeField.options || [];
    const q = optionQuery.trim().toLowerCase();
    if (!q) return opts;
    return opts.filter((o) => o.label.toLowerCase().includes(q));
  }, [activeField, optionQuery]);

  const remainingFieldCount = fields.filter((f) => !isFieldActive(f, values)).length;

  const openFieldPicker = () => {
    if (open && !activeFieldKey) {
      setOpen(false);
      return;
    }
    setActiveFieldKey(null);
    setOptionQuery('');
    setOpen(true);
  };

  const openFieldOptions = (fieldKey: string) => {
    setActiveFieldKey(fieldKey);
    setOptionQuery('');
    setOpen(true);
  };

  const clearField = (field: FilterFieldDef) => {
    if (field.type === 'date-range') {
      const fk = field.fromKey || `${field.key}From`;
      const tk = field.toKey || `${field.key}To`;
      onChange(fk, '');
      onChange(tk, '');
    } else {
      onChange(field.key, '');
    }
  };

  const selectOption = (fieldKey: string, val: string) => {
    onChange(fieldKey, val);
    setOpen(false);
    setActiveFieldKey(null);
    setOptionQuery('');
  };

  const applyDatePreset = (field: FilterFieldDef, preset: 'today' | '7d' | 'month' | '30d') => {
    const fk = field.fromKey || `${field.key}From`;
    const tk = field.toKey || `${field.key}To`;
    const now = new Date();
    const to = isoDate(now);
    let from = to;
    if (preset === '7d') {
      const d = new Date(now);
      d.setDate(d.getDate() - 7);
      from = isoDate(d);
    } else if (preset === '30d') {
      const d = new Date(now);
      d.setDate(d.getDate() - 30);
      from = isoDate(d);
    } else if (preset === 'month') {
      from = isoDate(new Date(now.getFullYear(), now.getMonth(), 1));
    }
    onChange(fk, from);
    onChange(tk, to);
  };

  const showOptionSearch =
    !!activeField &&
    (!activeField.type || activeField.type === 'select') &&
    (activeField.searchable || (activeField.options?.length || 0) > 6);

  return (
    <div className="afb-root" ref={containerRef}>
      {/* Active Filter Chips */}
      {activeChips.map((chip) => (
        <div key={chip.key} className="afb-chip">
          <button
            type="button"
            className="afb-chip-body"
            onClick={() => openFieldOptions(chip.key)}
            title={`Change ${chip.fieldLabel}`}
          >
            <span className="afb-chip-field">{chip.fieldLabel}</span>
            <span className="afb-chip-sep">:</span>
            <span className="afb-chip-val">{chip.valueLabel}</span>
          </button>
          <button
            type="button"
            className="afb-chip-remove"
            onClick={() => clearField(chip.field)}
            aria-label={`Remove ${chip.fieldLabel} filter`}
            title={`Remove ${chip.fieldLabel}`}
          >
            <X size={12} />
          </button>
        </div>
      ))}

      {/* + Add filter trigger & popover anchor */}
      <div className="afb-trigger-wrap">
        {remainingFieldCount > 0 && (
          <button
            type="button"
            className={`afb-add-btn${open && !activeFieldKey ? ' is-open' : ''}`}
            onClick={openFieldPicker}
            aria-expanded={open}
            aria-haspopup="menu"
          >
            <Plus size={14} />
            <span>{buttonLabel}</span>
          </button>
        )}

        {open && (
          <div className={`afb-popover${activeField?.type === 'date-range' ? ' afb-popover--wide' : ''}`} role="menu">
            {!activeField ? (
              <>
                <div className="afb-popover-heading">Filter by</div>
                <div className="afb-popover-list">
                  {fields.map((field) => {
                    const currentLabel = getFieldDisplayValue(field, values);
                    return (
                      <button
                        key={field.key}
                        type="button"
                        className={`afb-menu-item${currentLabel ? ' has-value' : ''}`}
                        onClick={() => openFieldOptions(field.key)}
                      >
                        <span className="afb-menu-label">{field.label}</span>
                        <span className="afb-menu-right">
                          {currentLabel && <span className="afb-menu-current">{currentLabel}</span>}
                          <ChevronRight size={14} className="afb-menu-chevron" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : activeField.type === 'date-range' ? (
              (() => {
                const fk = activeField.fromKey || `${activeField.key}From`;
                const tk = activeField.toKey || `${activeField.key}To`;
                const fromVal = values[fk] || '';
                const toVal = values[tk] || '';
                return (
                  <>
                    <div className="afb-popover-subhead">
                      <button
                        type="button"
                        className="afb-back-btn"
                        onClick={() => setActiveFieldKey(null)}
                        aria-label="Back to filter list"
                      >
                        <ChevronLeft size={14} />
                        <span>{activeField.label}</span>
                      </button>
                      {(fromVal || toVal) && (
                        <button
                          type="button"
                          className="afb-clear-field-btn"
                          onClick={() => clearField(activeField)}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="afb-date-body">
                      <div className="afb-date-presets">
                        <button type="button" onClick={() => applyDatePreset(activeField, 'today')}>Today</button>
                        <button type="button" onClick={() => applyDatePreset(activeField, '7d')}>Last 7d</button>
                        <button type="button" onClick={() => applyDatePreset(activeField, 'month')}>This Month</button>
                        <button type="button" onClick={() => applyDatePreset(activeField, '30d')}>Last 30d</button>
                      </div>
                      <label className="afb-date-field">
                        <span>From</span>
                        <input
                          type="date"
                          value={fromVal}
                          onChange={(e) => onChange(fk, e.target.value)}
                        />
                      </label>
                      <label className="afb-date-field">
                        <span>To</span>
                        <input
                          type="date"
                          value={toVal}
                          onChange={(e) => onChange(tk, e.target.value)}
                        />
                      </label>
                      <div className="afb-date-footer">
                        <button
                          type="button"
                          className="afb-done-btn"
                          onClick={() => {
                            setOpen(false);
                            setActiveFieldKey(null);
                          }}
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  </>
                );
              })()
            ) : activeField.type === 'date' ? (
              <>
                <div className="afb-popover-subhead">
                  <button
                    type="button"
                    className="afb-back-btn"
                    onClick={() => setActiveFieldKey(null)}
                    aria-label="Back to filter list"
                  >
                    <ChevronLeft size={14} />
                    <span>{activeField.label}</span>
                  </button>
                  {values[activeField.key] && (
                    <button
                      type="button"
                      className="afb-clear-field-btn"
                      onClick={() => clearField(activeField)}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="afb-date-body">
                  <label className="afb-date-field">
                    <span>Date</span>
                    <input
                      type="date"
                      value={values[activeField.key] || ''}
                      onChange={(e) => {
                        onChange(activeField.key, e.target.value);
                        setOpen(false);
                        setActiveFieldKey(null);
                      }}
                    />
                  </label>
                </div>
              </>
            ) : (
              <>
                <div className="afb-popover-subhead">
                  <button
                    type="button"
                    className="afb-back-btn"
                    onClick={() => {
                      setActiveFieldKey(null);
                      setOptionQuery('');
                    }}
                    aria-label="Back to filter list"
                  >
                    <ChevronLeft size={14} />
                    <span>{activeField.label}</span>
                  </button>
                  {values[activeField.key] && (
                    <button
                      type="button"
                      className="afb-clear-field-btn"
                      onClick={() => selectOption(activeField.key, '')}
                    >
                      Clear
                    </button>
                  )}
                </div>

                {showOptionSearch && (
                  <div className="afb-option-search">
                    <Search size={13} className="afb-option-search-icon" />
                    <input
                      type="text"
                      value={optionQuery}
                      onChange={(e) => setOptionQuery(e.target.value)}
                      placeholder={`Search ${activeField.label.toLowerCase()}...`}
                      autoFocus
                    />
                  </div>
                )}

                <div className="afb-popover-list afb-popover-list--scroll">
                  {filteredOptions.length === 0 ? (
                    <div className="afb-empty">No matching options</div>
                  ) : (
                    filteredOptions.map((opt) => {
                      const isSelected = values[activeField.key] === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          className={`afb-menu-item${isSelected ? ' is-selected' : ''}`}
                          onClick={() => selectOption(activeField.key, isSelected ? '' : opt.value)}
                        >
                          <span className="afb-menu-label">{opt.label}</span>
                          {isSelected && <Check size={14} className="afb-check-icon" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Clear all link */}
      {activeChips.length > 0 && (
        <button
          type="button"
          className="afb-clear-all"
          onClick={() => {
            onClearAll();
            setOpen(false);
            setActiveFieldKey(null);
          }}
        >
          Clear all
        </button>
      )}
    </div>
  );
}
