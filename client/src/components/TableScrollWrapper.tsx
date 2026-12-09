import React, { useRef, useState, useEffect, useCallback } from 'react';

interface TableScrollWrapperProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  /** Disable the auto-hide sticky table header for this specific wrapper */
  disableStickyHeader?: boolean;
  /** Delay (ms) after vertical scrolling stops before showing the sticky header (default: 180) */
  stickyStopDelayMs?: number;
}

interface FloatingGeometry {
  isStuck: boolean;
  isScrolling: boolean;
  isInnerStuck: boolean;
  top: number;
  left: number;
  width: number;
}

const INITIAL_GEOMETRY: FloatingGeometry = {
  isStuck: false,
  isScrolling: false,
  isInnerStuck: false,
  top: 0,
  left: 0,
  width: 0,
};

const DIV_HEADER_SELECTOR =
  '.tenant-table-header, .lead-table-header, .campaign-table-header, .alloc-table-header, .req-table-header, .ul-header, [data-sticky-table-header]';

const OVERLAY_ANCESTOR_SELECTOR =
  '[role="dialog"], .modal-overlay, .modal-backdrop, .modal-card, .ctb-modal, .tb-modal, .drawer, .unit-drawer, .edit-drawer';

type DetectedHeader =
  | { kind: 'table'; tableEl: HTMLTableElement; headerEl: HTMLTableSectionElement }
  | { kind: 'div'; headerEl: HTMLElement };

function getNavStickyTopOffset(): number {
  const hnav = document.querySelector<HTMLElement>('.hnav-header');
  if (!hnav) return 0;
  const bottom = hnav.getBoundingClientRect().bottom;
  return bottom > 0 ? Math.round(bottom) : 0;
}

/**
 * Finds the always-sticky Search/Filter toolbar row (`.pms-sticky-search-bar`)
 * positioned above this table wrapper, walking up at most 5 levels and scanning
 * up to 8 preceding siblings (skipping expanded filter panels, bulk-action bars,
 * or status banners) while stopping if it crosses another table.
 */
function findPrecedingStickyToolbar(scrollEl: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = scrollEl;
  for (let depth = 0; depth < 5 && node; depth++) {
    if (
      node === document.body ||
      node.tagName === 'MAIN' ||
      node.classList.contains('main-content')
    ) {
      break;
    }

    let sib = node.previousElementSibling as HTMLElement | null;
    for (let steps = 0; steps < 8 && sib; steps++) {
      if (sib.querySelector('table, .table-scroll-container')) {
        break;
      }
      if (sib.classList.contains('pms-sticky-search-bar')) {
        return sib;
      }
      const nestedSticky = sib.querySelector<HTMLElement>('.pms-sticky-search-bar');
      if (nestedSticky) {
        return nestedSticky;
      }
      sib = sib.previousElementSibling as HTMLElement | null;
    }

    node = node.parentElement;
  }
  return null;
}

function detectHeader(scrollEl: HTMLElement): DetectedHeader | null {
  const tableEl = scrollEl.querySelector<HTMLTableElement>('table');
  if (tableEl) {
    const theadEl = tableEl.querySelector<HTMLTableSectionElement>(':scope > thead');
    if (theadEl && theadEl.offsetHeight > 0 && theadEl.querySelector('tr')) {
      return { kind: 'table', tableEl, headerEl: theadEl };
    }
  }
  const divEl = scrollEl.querySelector<HTMLElement>(DIV_HEADER_SELECTOR);
  if (divEl && divEl.offsetHeight > 0) {
    return { kind: 'div', headerEl: divEl };
  }
  return null;
}

function syncClonedInputs(sourceRoot: HTMLElement, clonedRoot: HTMLElement) {
  const realInputs = sourceRoot.querySelectorAll<HTMLInputElement>('input');
  const clonedInputs = clonedRoot.querySelectorAll<HTMLInputElement>('input');
  realInputs.forEach((ri, idx) => {
    const ci = clonedInputs[idx];
    if (!ci) return;
    ci.checked = ri.checked;
    ci.indeterminate = ri.indeterminate;
    ci.disabled = ri.disabled;
    ci.value = ri.value;
    ci.removeAttribute('id');
  });
  clonedRoot.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
}

/**
 * TableScrollWrapper
 * - Dynamically detects whether the enclosed table requires a horizontal scrollbar.
 *   When horizontal overflow exists, constrains vertical height inside the viewport
 *   so the horizontal scrollbar remains reachable.
 * - Provides a system-wide Auto-Hide Sticky Table Header (rounded bottom 0 0 10px 10px):
 *   hides smoothly while vertically scrolling and reveals once scrolling stops.
 *   Works for both HTML `<table><thead>` and custom CSS-grid div headers,
 *   forwards clicks/checkboxes to the real header, and adapts to both Sidebar and
 *   Horizontal Navigation layouts.
 */
export const TableScrollWrapper: React.FC<TableScrollWrapperProps> = ({
  children,
  className = '',
  style,
  disableStickyHeader = false,
  stickyStopDelayMs = 180,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const cloneMountRef = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [geo, setGeo] = useState<FloatingGeometry>(INITIAL_GEOMETRY);

  const stopTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const isScrollingRef = useRef(false);
  const lastWindowYRef = useRef(typeof window !== 'undefined' ? window.scrollY : 0);
  const lastInnerYRef = useRef(0);
  const isStuckRef = useRef(false);
  const roRef = useRef<ResizeObserver | null>(null);
  const moRef = useRef<MutationObserver | null>(null);
  const observedChildRef = useRef<Element | null>(null);
  const observedHeaderRef = useRef<HTMLElement | null>(null);
  const observedToolbarRef = useRef<HTMLElement | null>(null);

  const syncClone = useCallback(() => {
    const scrollEl = containerRef.current;
    const mountEl = cloneMountRef.current;
    if (!scrollEl || !mountEl || !isStuckRef.current) return;

    const detected = detectHeader(scrollEl);
    if (!detected) {
      mountEl.replaceChildren();
      return;
    }

    if (detected.kind === 'table') {
      const { tableEl, headerEl } = detected;
      const tableWidth = Math.round(tableEl.getBoundingClientRect().width);
      const realCells = Array.from(headerEl.querySelectorAll<HTMLTableCellElement>('th, td'));
      const cellWidths = realCells.map((cell) => cell.getBoundingClientRect().width);

      const clonedThead = headerEl.cloneNode(true) as HTMLTableSectionElement;
      syncClonedInputs(headerEl, clonedThead);

      const clonedCells = Array.from(clonedThead.querySelectorAll<HTMLTableCellElement>('th, td'));
      clonedCells.forEach((cell, idx) => {
        const w = cellWidths[idx];
        if (w && w > 0) {
          cell.style.width = `${w}px`;
          cell.style.minWidth = `${w}px`;
          cell.style.maxWidth = `${w}px`;
          cell.style.boxSizing = 'border-box';
        }
      });

      const cloneTable = document.createElement('table');
      cloneTable.className = `${tableEl.className} pms-sticky-clone-table`.trim();
      cloneTable.style.width = `${tableWidth}px`;
      cloneTable.style.minWidth = `${tableWidth}px`;
      cloneTable.style.tableLayout = 'fixed';
      cloneTable.style.margin = '0';
      cloneTable.style.borderCollapse = window.getComputedStyle(tableEl).borderCollapse || 'collapse';
      cloneTable.appendChild(clonedThead);

      mountEl.replaceChildren(cloneTable);
    } else {
      const { headerEl } = detected;
      const headerWidth = Math.round(headerEl.getBoundingClientRect().width);
      const clonedDiv = headerEl.cloneNode(true) as HTMLElement;
      syncClonedInputs(headerEl, clonedDiv);
      clonedDiv.classList.remove('is-scroll-hidden');
      clonedDiv.style.width = `${headerWidth}px`;
      clonedDiv.style.margin = '0';
      mountEl.replaceChildren(clonedDiv);
    }

    const sx = Math.round(scrollEl.scrollLeft);
    mountEl.style.transform = sx ? `translateX(-${sx}px)` : '';
  }, []);

  // Forward interactive clicks (select-all checkboxes, sort headers, buttons) to the real header
  const handleCloneClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const scrollEl = containerRef.current;
      const mountEl = cloneMountRef.current;
      if (!scrollEl || !mountEl) return;

      const detected = detectHeader(scrollEl);
      if (!detected) return;
      const realHeader = detected.headerEl;
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const clickedInput = target.closest<HTMLInputElement>('input');
      if (clickedInput) {
        const clonedInputs = Array.from(mountEl.querySelectorAll<HTMLInputElement>('input'));
        const idx = clonedInputs.indexOf(clickedInput);
        const realInput = realHeader.querySelectorAll<HTMLInputElement>('input')[idx];
        if (realInput && !realInput.disabled) {
          e.preventDefault();
          e.stopPropagation();
          realInput.click();
          requestAnimationFrame(syncClone);
          window.setTimeout(syncClone, 40);
        }
        return;
      }

      const clickedControl = target.closest<HTMLElement>('button, a');
      if (clickedControl) {
        const clonedControls = Array.from(mountEl.querySelectorAll<HTMLElement>('button, a'));
        const idx = clonedControls.indexOf(clickedControl);
        const realControl = realHeader.querySelectorAll<HTMLElement>('button, a')[idx];
        if (realControl) {
          e.preventDefault();
          e.stopPropagation();
          realControl.click();
          requestAnimationFrame(syncClone);
          window.setTimeout(syncClone, 40);
        }
        return;
      }

      if (detected.kind === 'table') {
        const clickedCell = target.closest<HTMLTableCellElement>('th, td');
        if (clickedCell) {
          const clonedCells = Array.from(mountEl.querySelectorAll<HTMLTableCellElement>('th, td'));
          const idx = clonedCells.indexOf(clickedCell);
          const realCell = realHeader.querySelectorAll<HTMLTableCellElement>('th, td')[idx];
          if (realCell) {
            realCell.click();
            requestAnimationFrame(syncClone);
            window.setTimeout(syncClone, 40);
          }
        }
      } else {
        const clonedChildren = Array.from(mountEl.firstElementChild?.children ?? []);
        const clickedChild = clonedChildren.find((c) => c === target || c.contains(target));
        if (clickedChild) {
          const idx = clonedChildren.indexOf(clickedChild);
          const realChild = realHeader.children[idx] as HTMLElement | undefined;
          if (realChild) {
            realChild.click();
            requestAnimationFrame(syncClone);
            window.setTimeout(syncClone, 40);
          }
        }
      }
    },
    [syncClone],
  );

  // Overflow detection + Auto-hide sticky scroll tracking
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const inOverlay = Boolean(el.closest(OVERLAY_ANCESTOR_SELECTOR));
    lastWindowYRef.current = window.scrollY;
    lastInnerYRef.current = el.scrollTop;

    const checkOverflow = () => {
      const isOverflowing = el.scrollWidth - el.clientWidth > 2;
      setHasOverflow(isOverflowing);
    };

    const measure = () => {
      rafRef.current = null;
      checkOverflow();

      if (disableStickyHeader) {
        isStuckRef.current = false;
        setGeo(INITIAL_GEOMETRY);
        return;
      }

      const navTop = getNavStickyTopOffset();
      let stickyTop = navTop;

      if (!inOverlay) {
        let toolbarEl = observedToolbarRef.current;
        if (!toolbarEl || !document.contains(toolbarEl) || !toolbarEl.classList.contains('pms-sticky-search-bar')) {
          if (toolbarEl && roRef.current) {
            roRef.current.unobserve(toolbarEl);
          }
          toolbarEl = findPrecedingStickyToolbar(el);
          observedToolbarRef.current = toolbarEl;
          if (toolbarEl && roRef.current) {
            roRef.current.observe(toolbarEl);
          }
        }

        if (toolbarEl) {
          const pad = Number(toolbarEl.dataset.stickyPad);
          const safePad = Number.isNaN(pad) ? 8 : pad;
          const tbRect = toolbarEl.getBoundingClientRect();
          const isToolbarStuck =
            window.scrollY > 4 &&
            tbRect.top >= navTop - 4 &&
            tbRect.top <= navTop + safePad + 1.5;
          if (isToolbarStuck) {
            stickyTop = Math.round(tbRect.bottom) + safePad;
          }
        }
      }

      const detected = detectHeader(el);
      if (!detected) {
        isStuckRef.current = false;
        setGeo((prev) => (prev.isStuck || prev.isInnerStuck ? INITIAL_GEOMETRY : prev));
        return;
      }

      const headerRect = detected.headerEl.getBoundingClientRect();
      const scrollRect = el.getBoundingClientRect();
      const isInnerStuck = el.classList.contains('has-overflow') && el.scrollTop > 1;
      const headerTopEdge = isInnerStuck ? scrollRect.top : headerRect.top;

      const isStuck =
        !inOverlay &&
        headerTopEdge < stickyTop - 1 &&
        scrollRect.bottom > stickyTop + headerRect.height + 24 &&
        scrollRect.width > 0;

      const wasStuck = isStuckRef.current;
      isStuckRef.current = isStuck;

      const next: FloatingGeometry = {
        isStuck,
        isScrolling: isScrollingRef.current,
        isInnerStuck,
        top: stickyTop,
        left: Math.round(scrollRect.left),
        width: Math.round(scrollRect.width),
      };

      setGeo((prev) => {
        if (
          prev.isStuck === next.isStuck &&
          prev.isScrolling === next.isScrolling &&
          prev.isInnerStuck === next.isInnerStuck &&
          prev.top === next.top &&
          prev.left === next.left &&
          prev.width === next.width
        ) {
          return prev;
        }
        return next;
      });

      if (isStuck && (!wasStuck || !isScrollingRef.current)) {
        // Sync cloned DOM right after mount / when settling into view
        requestAnimationFrame(syncClone);
      } else if (isStuck && cloneMountRef.current) {
        const sx = Math.round(el.scrollLeft);
        cloneMountRef.current.style.transform = sx ? `translateX(-${sx}px)` : '';
      }
    };

    const scheduleMeasure = () => {
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(measure);
      }
    };

    const markVerticalScrolling = () => {
      isScrollingRef.current = true;
      if (stopTimerRef.current !== null) {
        window.clearTimeout(stopTimerRef.current);
      }
      stopTimerRef.current = window.setTimeout(() => {
        stopTimerRef.current = null;
        isScrollingRef.current = false;
        scheduleMeasure();
      }, stickyStopDelayMs);
      scheduleMeasure();
    };

    const onWindowScroll = () => {
      const y = window.scrollY;
      if (y !== lastWindowYRef.current) {
        lastWindowYRef.current = y;
        markVerticalScrolling();
      } else {
        scheduleMeasure();
      }
    };

    const onInnerScroll = () => {
      const y = el.scrollTop;
      if (y !== lastInnerYRef.current) {
        lastInnerYRef.current = y;
        markVerticalScrolling();
      } else if (cloneMountRef.current && isStuckRef.current) {
        // Horizontal scroll: 60fps direct transform sync without hiding header
        const sx = Math.round(el.scrollLeft);
        cloneMountRef.current.style.transform = sx ? `translateX(-${sx}px)` : '';
      }
    };

    const ro = new ResizeObserver(() => {
      scheduleMeasure();
      if (isStuckRef.current) {
        requestAnimationFrame(syncClone);
      }
    });
    roRef.current = ro;
    ro.observe(el);
    const innerEl = el.querySelector('table') || el.firstElementChild;
    if (innerEl) {
      ro.observe(innerEl);
      observedChildRef.current = innerEl;
    }

    // Watch DOM changes inside the table header (sort arrows, column changes, counts)
    const mo = new MutationObserver(() => {
      if (isStuckRef.current) {
        requestAnimationFrame(syncClone);
      }
    });
    moRef.current = mo;
    const detectedForMo = detectHeader(el);
    if (detectedForMo) {
      mo.observe(detectedForMo.headerEl, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
      observedHeaderRef.current = detectedForMo.headerEl;
    }

    window.addEventListener('scroll', onWindowScroll, { passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    el.addEventListener('scroll', onInnerScroll, { passive: true });

    measure();
    const initialRaf = window.requestAnimationFrame(measure);

    return () => {
      window.cancelAnimationFrame(initialRaf);
      if (stopTimerRef.current !== null) {
        window.clearTimeout(stopTimerRef.current);
        stopTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      isScrollingRef.current = false;
      observedToolbarRef.current = null;
      ro.disconnect();
      mo.disconnect();
      roRef.current = null;
      moRef.current = null;
      observedChildRef.current = null;
      observedHeaderRef.current = null;
      window.removeEventListener('scroll', onWindowScroll);
      window.removeEventListener('resize', scheduleMeasure);
      el.removeEventListener('scroll', onInnerScroll);
    };
  }, [disableStickyHeader, stickyStopDelayMs, syncClone]);

  // Keep observers & cloned header in sync when children swap (e.g. skeleton -> real table, checkbox toggle)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const isOverflowing = el.scrollWidth - el.clientWidth > 2;
    setHasOverflow(isOverflowing);

    const innerEl = el.querySelector('table') || el.firstElementChild;
    if (roRef.current && innerEl && innerEl !== observedChildRef.current) {
      if (observedChildRef.current) {
        roRef.current.unobserve(observedChildRef.current);
      }
      roRef.current.observe(innerEl);
      observedChildRef.current = innerEl;
    }

    const detected = detectHeader(el);
    if (moRef.current && detected && detected.headerEl !== observedHeaderRef.current) {
      moRef.current.disconnect();
      moRef.current.observe(detected.headerEl, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
      observedHeaderRef.current = detected.headerEl;
    }

    if (isStuckRef.current) {
      const id = window.requestAnimationFrame(syncClone);
      return () => window.cancelAnimationFrame(id);
    }
  }, [children, syncClone]);

  // Sync clone right after floating header mounts into DOM
  useEffect(() => {
    if (geo.isStuck) {
      syncClone();
    }
  }, [geo.isStuck, geo.width, syncClone]);

  const innerScrollClasses = [
    geo.isInnerStuck ? 'pms-inner-stuck' : '',
    geo.isInnerStuck && geo.isScrolling ? 'pms-inner-scrolling' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <div
        ref={containerRef}
        className={`table-scroll-container billing-table-scroll ${hasOverflow ? 'has-overflow' : 'no-overflow'} ${innerScrollClasses} ${className}`.trim()}
        style={style}
      >
        {children}
      </div>

      {!disableStickyHeader && geo.isStuck && (
        <div
          className={`pms-sticky-table-header ${geo.isScrolling ? 'is-hidden' : 'is-visible'}`}
          style={{
            top: geo.top,
            left: geo.left,
            width: geo.width,
          }}
          aria-hidden="true"
        >
          <div
            ref={cloneMountRef}
            className="pms-sticky-table-header-inner"
            onClick={handleCloneClick}
          />
        </div>
      )}
    </>
  );
};

export default TableScrollWrapper;
