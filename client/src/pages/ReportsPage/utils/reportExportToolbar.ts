/**
 * Shared Export Dropdown + "Export As" Modal for all Report Print Preview windows.
 * Supports: Spreadsheet (CSV), Spreadsheet (Excel), PDF, Print, and Export As...
 */

const PMS_FAVICON_DATA_URI =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 12h4"/><path d="M10 8h4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2"/><path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/></svg>',
  );

export function getPmsFaviconLinkTag(): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
  const baseTag = origin ? `<base href="${origin}/" />` : '';
  return `${baseTag}<link rel="icon" type="image/svg+xml" href="${PMS_FAVICON_DATA_URI}" /><link rel="shortcut icon" type="image/svg+xml" href="${PMS_FAVICON_DATA_URI}" />`;
}

/**
 * Opens an HTML report preview in a Blob URL tab (instead of about:blank) so Chromium/Edge
 * renders the PMS favicon and report title cleanly in the browser tab bar.
 */
export function openHtmlPreviewWindow(
  html: string,
  options?: { targetWindow?: Window | null; onLoad?: (win: Window) => void },
): Window | null {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  let win: Window | null = null;
  if (options?.targetWindow && !options.targetWindow.closed) {
    win = options.targetWindow;
    win.location.replace(blobUrl);
  } else {
    win = window.open(blobUrl, '_blank');
  }
  if (!win) {
    URL.revokeObjectURL(blobUrl);
    return null;
  }
  if (options?.onLoad) {
    const target = win;
    const cb = options.onLoad;
    let invoked = false;
    const invokeOnce = () => {
      if (invoked) return;
      invoked = true;
      window.clearInterval(timer);
      cb(target);
    };
    const startedAt = Date.now();
    // Wait until the new blobUrl navigation has actually committed and DOM is ready.
    // Using addEventListener('load') right after location.replace() gets wiped by Chromium
    // when replacing about:blank or a previous blob document with a new blob document.
    const timer = window.setInterval(() => {
      if (target.closed || Date.now() - startedAt > 15_000) {
        window.clearInterval(timer);
        return;
      }
      try {
        if (
          target.location.href === blobUrl &&
          (target.document.readyState === 'interactive' ||
            target.document.readyState === 'complete')
        ) {
          invokeOnce();
        }
      } catch {
        // Transient cross-document state while navigation is committing — retry next tick
      }
    }, 40);
  }
  win.focus();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  return win;
}

export function renderReportPaginationHtml(
  page: number,
  totalPages: number,
  pageSize: number,
): string {
  const safeTotal = Math.max(1, totalPages);
  return `
      <div style="display:flex;align-items:center;gap:8px;margin-right:10px;background:rgba(255,255,255,0.08);padding:4px 10px;border-radius:6px;">
        <span style="font-size:12px;color:#cbd5e1;">Rows/Page:</span>
        <select id="rpt-page-size" style="background:#0f172a;color:#fff;border:1px solid #475569;border-radius:4px;padding:3px 6px;font-size:12px;cursor:pointer;">
          ${[100, 500, 1000].map((sz) => `<option value="${sz}" ${pageSize === sz ? 'selected' : ''}>${sz}</option>`).join('')}
        </select>
        <button id="rpt-prev-btn" class="preview-btn" style="padding:4px 10px;font-size:12px;background:#334155;color:#fff;${page <= 1 ? 'opacity:0.4;cursor:not-allowed;' : ''}" ${page <= 1 ? 'disabled' : ''}>
          ◀ Prev
        </button>
        <span style="font-size:12px;font-weight:600;color:#f8fafc;min-width:95px;text-align:center;">
          Page ${page.toLocaleString()} / ${safeTotal.toLocaleString()}
        </span>
        <button id="rpt-next-btn" class="preview-btn" style="padding:4px 10px;font-size:12px;background:#334155;color:#fff;${page >= safeTotal ? 'opacity:0.4;cursor:not-allowed;' : ''}" ${page >= safeTotal ? 'disabled' : ''}>
          Next ▶
        </button>
      </div>`;
}

export function bindReportPaginationEvents(
  win: Window,
  page: number,
  totalPages: number,
  pageSize: number,
  onNavigate: (nextPage: number, nextPageSize: number, targetWin: Window) => void,
): void {
  const doc = win.document;
  const prevBtn = doc.getElementById('rpt-prev-btn') as HTMLButtonElement | null;
  const nextBtn = doc.getElementById('rpt-next-btn') as HTMLButtonElement | null;
  const sizeSelect = doc.getElementById('rpt-page-size') as HTMLSelectElement | null;
  if (prevBtn && page > 1) {
    prevBtn.onclick = () => onNavigate(page - 1, pageSize, win);
  }
  if (nextBtn && page < totalPages) {
    nextBtn.onclick = () => onNavigate(page + 1, pageSize, win);
  }
  if (sizeSelect) {
    sizeSelect.onchange = () => {
      const nextSize = Number(sizeSelect.value) || 100;
      onNavigate(1, nextSize, win);
    };
  }
}

export const REPORT_EXPORT_STYLES = `
    .export-wrap {
      position: relative;
      display: inline-flex;
      align-items: center;
    }
    .preview-btn-export {
      background: #10b981;
      color: #fff;
      padding: 6px 13px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid transparent;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: inherit;
      transition: background 0.15s ease;
    }
    .preview-btn-export:hover { background: #059669; }
    .export-menu {
      position: absolute;
      top: calc(100% + 6px);
      right: 0;
      min-width: 224px;
      background: #182230;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 10px;
      padding: 6px 0;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.25);
      z-index: 200;
      display: none;
    }
    .export-menu.open { display: block; }
    .export-menu-item {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 11px;
      padding: 9px 16px;
      background: transparent;
      border: none;
      color: #e2e8f0;
      font-size: 13px;
      font-weight: 500;
      font-family: inherit;
      text-align: left;
      cursor: pointer;
      transition: background 0.12s ease;
    }
    .export-menu-item:hover { background: rgba(255, 255, 255, 0.08); color: #ffffff; }
    .export-menu-item svg {
      width: 16px;
      height: 16px;
      color: #34d399;
      flex-shrink: 0;
    }
    .export-menu-item--plain {
      padding-left: 43px;
    }
    .export-menu-divider {
      height: 1px;
      background: rgba(255, 255, 255, 0.1);
      margin: 5px 0;
    }
    .export-modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(8, 13, 20, 0.72);
      backdrop-filter: blur(4px);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 300;
      padding: 20px;
    }
    .export-modal-overlay.open { display: flex; }
    .export-modal {
      width: 100%;
      max-width: 460px;
      background: #182230;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 12px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      color: #f1f5f9;
      overflow: hidden;
      font-family: inherit;
    }
    .export-modal-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 16px 20px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    }
    .export-modal-head h3 {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
    }
    .export-modal-close {
      background: transparent;
      border: none;
      color: #94a3b8;
      cursor: pointer;
      width: 28px;
      height: 28px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      line-height: 1;
    }
    .export-modal-close:hover { background: rgba(255, 255, 255, 0.08); color: #ffffff; }
    .export-modal-body {
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .export-field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .export-field label {
      font-size: 12px;
      font-weight: 600;
      color: #94a3b8;
    }
    .export-field input,
    .export-field select {
      height: 40px;
      padding: 0 12px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: #111824;
      color: #f8fafc;
      font-size: 13.5px;
      font-family: inherit;
      outline: none;
      box-sizing: border-box;
      width: 100%;
    }
    .export-field input:focus,
    .export-field select:focus {
      border-color: #10b981;
      box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.25);
    }
    .export-field select option {
      background: #182230;
      color: #f8fafc;
    }
    .export-modal-foot {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 10px;
      padding: 14px 20px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(0, 0, 0, 0.16);
    }
    .export-modal-btn-primary {
      padding: 8px 18px;
      border-radius: 7px;
      border: none;
      background: #10b981;
      color: #ffffff;
      font-size: 13px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
    }
    .export-modal-btn-primary:hover { background: #059669; }
    .export-modal-btn-cancel {
      padding: 8px 14px;
      border-radius: 7px;
      border: none;
      background: transparent;
      color: #34d399;
      font-size: 13px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
    }
    .export-modal-btn-cancel:hover { background: rgba(255, 255, 255, 0.06); }
`;

export const REPORT_EXPORT_BUTTON_HTML = `
      <div class="export-wrap" id="pms-export-wrap">
        <button type="button" class="preview-btn-export" id="pms-export-trigger" aria-haspopup="true" aria-expanded="false">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
          <span>Export</span>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
        <div class="export-menu" id="pms-export-menu" role="menu">
          <button type="button" class="export-menu-item" data-export-action="csv" role="menuitem">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2"></rect>
              <line x1="3" y1="9" x2="21" y2="9"></line>
              <line x1="3" y1="15" x2="21" y2="15"></line>
              <line x1="9" y1="3" x2="9" y2="21"></line>
              <line x1="15" y1="3" x2="15" y2="21"></line>
            </svg>
            <span>Spreadsheet (CSV)</span>
          </button>
          <button type="button" class="export-menu-item" data-export-action="excel" role="menuitem">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2"></rect>
              <line x1="3" y1="9" x2="21" y2="9"></line>
              <line x1="3" y1="15" x2="21" y2="15"></line>
              <line x1="9" y1="3" x2="9" y2="21"></line>
              <line x1="15" y1="3" x2="15" y2="21"></line>
            </svg>
            <span>Spreadsheet (Excel)</span>
          </button>
          <button type="button" class="export-menu-item" data-export-action="pdf" role="menuitem">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
              <polyline points="14 2 14 8 20 8"></polyline>
              <line x1="8" y1="13" x2="16" y2="13"></line>
              <line x1="8" y1="17" x2="13" y2="17"></line>
            </svg>
            <span>PDF</span>
          </button>
          <button type="button" class="export-menu-item" data-export-action="print" role="menuitem">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="6 9 6 2 18 2 18 9"></polyline>
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
              <rect x="6" y="14" width="12" height="8"></rect>
            </svg>
            <span>Print</span>
          </button>
          <div class="export-menu-divider"></div>
          <button type="button" class="export-menu-item export-menu-item--plain" data-export-action="export-as" role="menuitem">
            <span>Export As...</span>
          </button>
        </div>
      </div>
`;

export function renderReportExportModalAndScript(defaultFileName: string): string {
  const safeDefaultName = JSON.stringify(
    (defaultFileName || 'Report')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Report',
  );

  return `
  <div class="export-modal-overlay no-print" id="pms-export-modal" role="dialog" aria-modal="true" aria-labelledby="pms-export-modal-title">
    <div class="export-modal" id="pms-export-modal-box">
      <div class="export-modal-head">
        <h3 id="pms-export-modal-title">Export As</h3>
        <button type="button" class="export-modal-close" id="pms-export-modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="export-modal-body">
        <div class="export-field">
          <label for="pms-export-filename">File Name</label>
          <input type="text" id="pms-export-filename" placeholder="Default name" autocomplete="off" />
        </div>
        <div class="export-field">
          <label for="pms-export-format">Format</label>
          <select id="pms-export-format">
            <option value="csv">Spreadsheet (CSV, opens in Excel)</option>
            <option value="excel">Spreadsheet (Excel)</option>
            <option value="pdf">PDF</option>
          </select>
        </div>
      </div>
      <div class="export-modal-foot">
        <button type="button" class="export-modal-btn-primary" id="pms-export-confirm">Export</button>
        <button type="button" class="export-modal-btn-cancel" id="pms-export-cancel">Cancel</button>
      </div>
    </div>
  </div>
  <script>
    (function () {
      var DEFAULT_NAME = ${safeDefaultName};
      var trigger = document.getElementById('pms-export-trigger');
      var menu = document.getElementById('pms-export-menu');
      var modal = document.getElementById('pms-export-modal');
      var modalBox = document.getElementById('pms-export-modal-box');
      var modalClose = document.getElementById('pms-export-modal-close');
      var modalCancel = document.getElementById('pms-export-cancel');
      var modalConfirm = document.getElementById('pms-export-confirm');
      var nameInput = document.getElementById('pms-export-filename');
      var formatSelect = document.getElementById('pms-export-format');

      if (!trigger || !menu) return;

      function closeMenu() {
        menu.classList.remove('open');
        trigger.setAttribute('aria-expanded', 'false');
      }
      function openModal() {
        closeMenu();
        if (!modal) return;
        nameInput.value = '';
        formatSelect.value = 'csv';
        modal.classList.add('open');
        setTimeout(function () { nameInput.focus(); }, 20);
      }
      function closeModal() {
        if (modal) modal.classList.remove('open');
      }
      function sanitizeName(raw) {
        var cleaned = String(raw || '').replace(/[\\\\/:*?"<>|]+/g, ' ').replace(/\\s+/g, ' ').trim();
        return cleaned || DEFAULT_NAME;
      }
      function getTables() {
        var tables = Array.prototype.slice.call(document.querySelectorAll('.report-sheet table.report-table, .report-sheet table, .page table, table.report-table'));
        if (tables.length === 0) {
          tables = Array.prototype.slice.call(document.querySelectorAll('table'));
        }
        return tables.filter(function (t) { return !t.closest('.no-print'); });
      }
      function csvEscape(val) {
        var s = String(val == null ? '' : val).replace(/\\r?\\n+/g, ' ').replace(/\\s+/g, ' ').trim();
        if (/[",]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
        return s;
      }
      function downloadBlob(blob, fileName) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }, 120);
      }
      function exportCsv(customName) {
        var fileName = sanitizeName(customName) + '.csv';
        var tables = getTables();
        var lines = [];
        tables.forEach(function (tbl, tIdx) {
          if (tIdx > 0) lines.push('');
          var prev = tbl.previousElementSibling;
          if (prev && prev.classList && prev.classList.contains('section-heading')) {
            lines.push(csvEscape(prev.textContent));
          }
          var rows = tbl.querySelectorAll('tr');
          rows.forEach(function (tr) {
            var cells = tr.querySelectorAll('th, td');
            var rowVals = [];
            cells.forEach(function (cell) {
              var text = csvEscape(cell.textContent);
              var span = parseInt(cell.getAttribute('colspan') || '1', 10) || 1;
              rowVals.push(text);
              for (var i = 1; i < span; i++) rowVals.push('');
            });
            lines.push(rowVals.join(','));
          });
        });
        var csvContent = '\\uFEFF' + lines.join('\\r\\n');
        downloadBlob(new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }), fileName);
      }
      function exportExcel(customName) {
        var fileName = sanitizeName(customName) + '.xls';
        var tables = getTables();
        var bodyParts = [];
        var titleEl = document.querySelector('.report-title');
        var subEl = document.querySelector('.report-subtitle');
        if (titleEl) bodyParts.push('<h2>' + titleEl.textContent + '</h2>');
        if (subEl) bodyParts.push('<p>' + subEl.textContent + '</p>');
        tables.forEach(function (tbl) {
          var prev = tbl.previousElementSibling;
          if (prev && prev.classList && prev.classList.contains('section-heading')) {
            bodyParts.push('<h3>' + prev.textContent + '</h3>');
          }
          bodyParts.push(tbl.outerHTML);
        });
        var excelHtml =
          '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">' +
          '<head><meta charset="UTF-8" /><style>' +
          'table{border-collapse:collapse;font-family:Inter,Arial,sans-serif;font-size:11px;}' +
          'th,td{border:1px solid #cbd5e1;padding:5px 8px;}' +
          'thead th{background:#059669;color:#ffffff;font-weight:bold;}' +
          '.subtotal-row td{background:#ecfdf5;font-weight:bold;}' +
          '.summary-row td{background:#f1f5f9;font-weight:bold;}' +
          '</style></head><body>' + bodyParts.join('<br/>') + '</body></html>';
        downloadBlob(new Blob(['\\uFEFF', excelHtml], { type: 'application/vnd.ms-excel;charset=utf-8;' }), fileName);
      }
      function exportPdfOrPrint(customName) {
        var prevTitle = document.title;
        if (customName && String(customName).trim()) {
          document.title = sanitizeName(customName);
        }
        window.print();
        setTimeout(function () { document.title = prevTitle; }, 400);
      }
      function runAction(action, customName) {
        closeMenu();
        if (action === 'csv') exportCsv(customName);
        else if (action === 'excel') exportExcel(customName);
        else if (action === 'pdf') exportPdfOrPrint(customName);
        else if (action === 'print') window.print();
        else if (action === 'export-as') openModal();
      }

      trigger.addEventListener('click', function (e) {
        e.stopPropagation();
        var isOpen = menu.classList.toggle('open');
        trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
      menu.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-export-action]');
        if (!btn) return;
        runAction(btn.getAttribute('data-export-action'));
      });
      document.addEventListener('click', function (e) {
        if (!e.target.closest('#pms-export-wrap')) closeMenu();
      });
      if (modal) {
        modal.addEventListener('click', function (e) {
          if (e.target === modal) closeModal();
        });
      }
      if (modalBox) {
        modalBox.addEventListener('click', function (e) { e.stopPropagation(); });
      }
      if (modalClose) modalClose.addEventListener('click', closeModal);
      if (modalCancel) modalCancel.addEventListener('click', closeModal);
      if (modalConfirm) {
        modalConfirm.addEventListener('click', function () {
          var fmt = formatSelect.value;
          var customName = nameInput.value;
          closeModal();
          runAction(fmt, customName);
        });
      }
      if (nameInput) {
        nameInput.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            modalConfirm.click();
          }
        });
      }
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          closeMenu();
          closeModal();
        }
      });
    })();
  </script>
`;
}
