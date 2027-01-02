import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SlidersHorizontal, GripVertical, ChevronUp, ChevronDown, RotateCcw, X } from 'lucide-react';
import { useAppSelector } from '../../store';

export interface TableColumnDef {
  key: string;
  label: string;
  /** Required columns are always visible and cannot be hidden. */
  required?: boolean;
  /** Hidden by default until the user enables it in Table Settings. */
  defaultHidden?: boolean;
}

interface StoredSettings {
  order: string[];
  hidden: string[];
}

function getDefaultHidden(columns: TableColumnDef[]): string[] {
  return columns.filter((c) => c.defaultHidden && !c.required).map((c) => c.key);
}

function sanitize(stored: StoredSettings | null, columns: TableColumnDef[]): StoredSettings {
  const known = columns.map((c) => c.key);
  const requiredKeys = new Set(columns.filter((c) => c.required).map((c) => c.key));
  if (!stored) return { order: known, hidden: getDefaultHidden(columns) };
  const order = stored.order.filter((k) => known.includes(k));
  const hidden = stored.hidden.filter((k) => known.includes(k) && !requiredKeys.has(k));
  for (const c of columns) {
    if (!order.includes(c.key)) {
      order.push(c.key);
      if (c.defaultHidden && !c.required && !hidden.includes(c.key)) hidden.push(c.key);
    }
  }
  return { order, hidden };
}

export type UseTableSettingsResult = ReturnType<typeof useTableSettings>;

/**
 * Per-user, per-table column visibility & order (persisted in localStorage).
 */
export function useTableSettings(tableId: string, columns: TableColumnDef[]) {
  const userId = useAppSelector((s) => s.auth.user?.id) ?? 'anonymous';
  const storageKey = `pms.tableSettings.${userId}.${tableId}`;
  const columnsSig = columns.map((c) => `${c.key}${c.required ? '!' : ''}${c.defaultHidden ? '?' : ''}`).join('|');

  const read = useCallback((): StoredSettings => {
    try {
      const raw = localStorage.getItem(storageKey);
      return sanitize(raw ? (JSON.parse(raw) as StoredSettings) : null, columns);
    } catch {
      return sanitize(null, columns);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, columnsSig]);

  const [settings, setSettings] = useState<StoredSettings>(read);
  useEffect(() => { setSettings(read()); }, [read]);

  const persist = useCallback((next: StoredSettings) => {
    setSettings(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* storage full / disabled */ }
  }, [storageKey]);

  const defaultOrder = useMemo(() => columns.map((c) => c.key), [columnsSig]); // eslint-disable-line react-hooks/exhaustive-deps
  const defaultHidden = useMemo(() => getDefaultHidden(columns), [columnsSig]); // eslint-disable-line react-hooks/exhaustive-deps

  const isCustomized =
    settings.hidden.length !== defaultHidden.length ||
    settings.hidden.some((k) => !defaultHidden.includes(k)) ||
    settings.order.some((k, i) => k !== defaultOrder[i]);

  const visibleKeys = useMemo(
    () => settings.order.filter((k) => !settings.hidden.includes(k)),
    [settings],
  );

  const toggle = (key: string) => {
    const col = columns.find((c) => c.key === key);
    if (!col || col.required) return;
    const isHidden = settings.hidden.includes(key);
    // Never allow hiding the last visible column
    if (!isHidden && visibleKeys.length <= 1) return;
    persist({
      ...settings,
      hidden: isHidden ? settings.hidden.filter((k) => k !== key) : [...settings.hidden, key],
    });
  };

  const reorder = (fromKey: string, toKey: string) => {
    if (fromKey === toKey) return;
    const order = [...settings.order];
    const from = order.indexOf(fromKey);
    const to = order.indexOf(toKey);
    if (from < 0 || to < 0) return;
    order.splice(from, 1);
    order.splice(to, 0, fromKey);
    persist({ ...settings, order });
  };

  const move = (key: string, dir: -1 | 1) => {
    const idx = settings.order.indexOf(key);
    const target = settings.order[idx + dir];
    if (target) reorder(key, target);
  };

  const reset = () => {
    persist({ order: defaultOrder, hidden: defaultHidden });
  };

  return { order: settings.order, hidden: settings.hidden, visibleKeys, isCustomized, toggle, move, reorder, reset, columns };
}

export type TableSettingsApi = ReturnType<typeof useTableSettings>;

/**
 * V7-style "Table Settings" icon button (sliders icon with a dot when customised)
 * opening a popover to show/hide and reorder columns.
 */
export function TableSettingsButton({ settings }: { settings: TableSettingsApi }) {
  const [open, setOpen] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const labelOf = (key: string) => settings.columns.find((c) => c.key === key)?.label ?? key;
  const isRequired = (key: string) => Boolean(settings.columns.find((c) => c.key === key)?.required);

  return (
    <div className="pms-table-settings" ref={wrapRef}>
      <button
        type="button"
        className={`pms-act-btn pms-act-btn--icon${open ? ' is-open' : ''}`}
        title="Table Settings"
        aria-label="Table Settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal size={16} />
        {settings.isCustomized && <span className="pms-table-settings-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div className="pms-table-settings-panel" role="dialog" aria-label="Table Settings">
          <div className="pms-ts-head">
            <span>Table Settings</span>
            <button type="button" className="pms-ts-close" onClick={() => setOpen(false)} aria-label="Close">
              <X size={14} />
            </button>
          </div>
          <div className="pms-ts-sub">Columns</div>
          <ul className="pms-ts-list">
            {settings.order.map((key, idx) => {
              const hidden = settings.hidden.includes(key);
              const required = isRequired(key);
              return (
                <li
                  key={key}
                  className={`pms-ts-item${dragKey === key ? ' is-dragging' : ''}`}
                  draggable
                  onDragStart={(e) => { setDragKey(key); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
                  onDrop={(e) => { e.preventDefault(); if (dragKey) settings.reorder(dragKey, key); setDragKey(null); }}
                  onDragEnd={() => setDragKey(null)}
                >
                  <GripVertical size={14} className="pms-ts-grip" aria-hidden="true" />
                  <label className={`pms-ts-label${required ? ' is-required' : ''}`}>
                    <input
                      type="checkbox"
                      checked={!hidden}
                      disabled={required || (!hidden && settings.visibleKeys.length <= 1)}
                      onChange={() => settings.toggle(key)}
                    />
                    <span>{labelOf(key)}</span>
                  </label>
                  <div className="pms-ts-moves">
                    <button type="button" disabled={idx === 0} onClick={() => settings.move(key, -1)} aria-label={`Move ${labelOf(key)} up`}>
                      <ChevronUp size={13} />
                    </button>
                    <button type="button" disabled={idx === settings.order.length - 1} onClick={() => settings.move(key, 1)} aria-label={`Move ${labelOf(key)} down`}>
                      <ChevronDown size={13} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="pms-ts-foot">
            <button type="button" className="pms-act-btn pms-act-btn--text" onClick={settings.reset} disabled={!settings.isCustomized}>
              <RotateCcw size={13} /> Reset
            </button>
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
