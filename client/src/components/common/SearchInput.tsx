import { useEffect, useRef, type CSSProperties } from 'react';
import { Search, X } from 'lucide-react';

const OVERLAY_ANCESTOR_SELECTOR =
  '[role="dialog"], .modal-overlay, .modal-backdrop, .modal-card, .ctb-modal, .tb-modal, .drawer, .unit-drawer, .edit-drawer';

const INNER_SUBGROUP_CLASSES = [
  'billing-filters-left',
  'rrs-filters',
  'filter-group',
  'cru-toolbar',
];

const stickyRefCounts = new WeakMap<HTMLElement, number>();

function getNavStickyTopOffset(): number {
  const hnav = document.querySelector<HTMLElement>('.hnav-header');
  if (!hnav) return 0;
  const bottom = hnav.getBoundingClientRect().bottom;
  return bottom > 0 ? Math.round(bottom) : 0;
}

function hasBlockingOverflowAncestor(el: HTMLElement): boolean {
  let cur = el.parentElement;
  while (cur && cur !== document.body && !cur.classList.contains('main-content')) {
    const cs = window.getComputedStyle(cur);
    if (cs.overflowY === 'hidden' || cs.overflow === 'hidden') {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function findOwnStickyToolbar(wrapEl: HTMLElement): HTMLElement | null {
  if (wrapEl.closest(OVERLAY_ANCESTOR_SELECTOR)) return null;

  let candidate = wrapEl.parentElement;
  if (!candidate) return null;

  // Step up one level when SearchInput sits inside a left-side flex subgroup
  const isSubgroup =
    INNER_SUBGROUP_CLASSES.some((cls) => candidate!.classList.contains(cls)) ||
    (!candidate.className && candidate.parentElement?.classList.contains('properties-toolbar'));

  if (isSubgroup && candidate.parentElement) {
    candidate = candidate.parentElement;
  }

  if (
    candidate === document.body ||
    candidate.tagName === 'MAIN' ||
    candidate.classList.contains('main-content') ||
    candidate.classList.contains('page-content') ||
    candidate.querySelector('table, .table-scroll-container')
  ) {
    return null;
  }

  if (hasBlockingOverflowAncestor(candidate)) {
    return null;
  }

  return candidate;
}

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
  /** Opt out of making this SearchInput's toolbar row sticky while scrolling */
  disableSticky?: boolean;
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
  disableSticky = false,
}: SearchInputProps) {
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (disableSticky) return;
    const wrapEl = wrapRef.current;
    if (!wrapEl) return;

    const toolbarEl = findOwnStickyToolbar(wrapEl);
    if (!toolbarEl) return;

    const prevCount = stickyRefCounts.get(toolbarEl) ?? 0;
    stickyRefCounts.set(toolbarEl, prevCount + 1);

    let pad = Number(toolbarEl.dataset.stickyPad);
    if (prevCount === 0 || Number.isNaN(pad)) {
      const padTop = parseFloat(window.getComputedStyle(toolbarEl).paddingTop) || 0;
      pad = padTop >= 8 ? 0 : 8;
      toolbarEl.dataset.stickyPad = String(pad);
      toolbarEl.classList.add('pms-sticky-search-bar');
      toolbarEl.style.setProperty('--pms-sticky-pad', `${pad}px`);
    }

    let rafId: number | null = null;

    const updateStickyState = () => {
      rafId = null;
      const navTop = getNavStickyTopOffset();
      toolbarEl.style.setProperty('--pms-sticky-top', `${navTop}px`);
      const tbRect = toolbarEl.getBoundingClientRect();
      const isStuck =
        window.scrollY > 4 &&
        tbRect.top >= navTop - 4 &&
        tbRect.top <= navTop + pad + 1.5;
      toolbarEl.classList.toggle('is-stuck', isStuck);
    };

    const scheduleUpdate = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateStickyState);
      }
    };

    updateStickyState();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);

      const nextCount = (stickyRefCounts.get(toolbarEl) ?? 1) - 1;
      if (nextCount <= 0) {
        stickyRefCounts.delete(toolbarEl);
        toolbarEl.classList.remove('pms-sticky-search-bar', 'is-stuck');
        toolbarEl.style.removeProperty('--pms-sticky-top');
        toolbarEl.style.removeProperty('--pms-sticky-pad');
        delete toolbarEl.dataset.stickyPad;
      } else {
        stickyRefCounts.set(toolbarEl, nextCount);
      }
    };
  }, [disableSticky]);

  const handleClear = () => {
    if (onClear) {
      onClear();
    } else {
      onChange('');
    }
  };

  return (
    <div ref={wrapRef} className={`pms-search-wrap ${className}`.trim()} style={style}>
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
