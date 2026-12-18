import type { ChargeTypeReportRow } from '../../../store/api/billingApi';
import {
  getPmsFaviconLinkTag,
  openHtmlPreviewWindow,
  renderReportPaginationHtml,
  bindReportPaginationEvents,
  REPORT_EXPORT_STYLES,
  REPORT_EXPORT_BUTTON_HTML,
  renderReportExportModalAndScript,
} from './reportExportToolbar';

export interface ChargeTypeReportFiltersMeta {
  propertyName?: string;
  showPropertyColumn?: boolean;
  floorLabel?: string;
  categoryLabel?: string;
  chargeTypeLabel?: string;
  taxStatus?: string;
  status?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

function escapeHtml(str: string | number | null | undefined): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function fmtInt(n: number): string {
  return n.toLocaleString('en-US');
}

export function openChargeTypeReportPreview(
  rows: ChargeTypeReportRow[],
  meta: ChargeTypeReportFiltersMeta,
): boolean {
  const uniqueProps = Array.from(
    new Set(rows.map((r) => r.propertyName).filter((p) => p && p !== 'All Properties')),
  );
  const showPropCol = Boolean(meta.showPropertyColumn || uniqueProps.length > 1);
  const subtitleProp =
    meta.propertyName ||
    (uniqueProps.length === 1 ? uniqueProps[0] : 'All Properties');

  const uniqueChargeTypeIds = new Set(rows.map((r) => r.chargeTypeId));
  const uniqueFloors = new Set(rows.map((r) => `${r.floorNumber ?? 'UNASSIGNED'}::${r.floorLabel}`));

  const grandUnits = rows.reduce((s, r) => s + r.unitCount, 0);
  const grandSchedules = rows.reduce((s, r) => s + r.scheduleCount, 0);
  const grandMeters = rows.reduce((s, r) => s + r.meterCount, 0);
  const grandTotal = rows.reduce((s, r) => s + r.totalCount, 0);

  const reportTitle = 'Charge Type Report';

  const now = new Date();
  const generatedAt = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const filterBadges: string[] = [];
  if (meta.floorLabel) filterBadges.push(`Floor: ${meta.floorLabel}`);
  if (meta.categoryLabel) filterBadges.push(`Category: ${meta.categoryLabel}`);
  if (meta.chargeTypeLabel) filterBadges.push(`Charge Type: ${meta.chargeTypeLabel}`);
  if (meta.taxStatus) {
    filterBadges.push(`Tax: ${meta.taxStatus === 'taxable' ? 'Taxable' : 'Non-Taxable'}`);
  }
  if (meta.status && meta.status !== 'active') {
    filterBadges.push(`Status: ${meta.status === 'all' ? 'All' : 'Inactive'}`);
  }

  // Group rows by Floor (preserving incoming sort order)
  interface FloorGroup {
    key: string;
    floorNumber: number | null;
    floorLabel: string;
    items: ChargeTypeReportRow[];
    unitCount: number;
    scheduleCount: number;
    meterCount: number;
    totalCount: number;
  }

  const buildFloorGroups = (sourceRows: ChargeTypeReportRow[]): FloorGroup[] => {
    const map = new Map<string, FloorGroup>();
    for (const r of sourceRows) {
      const key = `${r.floorNumber ?? 'UNASSIGNED'}::${r.floorLabel}`;
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          floorNumber: r.floorNumber,
          floorLabel: r.floorLabel,
          items: [],
          unitCount: 0,
          scheduleCount: 0,
          meterCount: 0,
          totalCount: 0,
        };
        map.set(key, g);
      }
      g.items.push(r);
      g.unitCount += r.unitCount;
      g.scheduleCount += r.scheduleCount;
      g.meterCount += r.meterCount;
      g.totalCount += r.totalCount;
    }
    return Array.from(map.values());
  };

  const floorGroups = buildFloorGroups(rows);

  // Secondary summary table: Summary by Floor Level
  const floorOverviewHtml = floorGroups
    .map(
      (g, idx) => `
        <tr>
          <td class="num center">${idx + 1}</td>
          <td><strong>${escapeHtml(g.floorLabel)}</strong></td>
          <td class="num center"><strong>${fmtInt(g.items.length)}</strong></td>
          <td class="num">${fmtInt(g.unitCount)}</td>
          <td class="num">${fmtInt(g.scheduleCount)}</td>
          <td class="num">${fmtInt(g.meterCount)}</td>
          <td class="num"><strong>${fmtInt(g.totalCount)}</strong></td>
        </tr>
      `,
    )
    .join('');

  const renderPage = (page: number, pageSize: number, targetWindow?: Window | null): boolean => {
    const totalRows = rows.length;
    const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (safePage - 1) * pageSize;
    const pagedRows = rows.slice(startIdx, startIdx + pageSize);
    const startRow = totalRows === 0 ? 0 : startIdx + 1;
    const endRow = Math.min(startIdx + pagedRows.length, totalRows);
    const pagedFloorGroups = buildFloorGroups(pagedRows);

    const colCountBeforeTotals = showPropCol ? 6 : 5;
    let rowNo = startIdx;
    const bodyHtml = pagedFloorGroups
      .map((grp) => {
      const itemRows = grp.items
        .map((r) => {
          rowNo += 1;
          return `
            <tr>
              <td class="num center">${rowNo}</td>
              ${showPropCol ? `<td>${escapeHtml(r.propertyName || '—')}</td>` : ''}
              <td class="nowrap"><strong>${escapeHtml(r.floorLabel)}</strong></td>
              <td class="nowrap">${escapeHtml(r.code)}</td>
              <td><strong>${escapeHtml(r.name)}</strong></td>
              <td class="nowrap">${escapeHtml(r.category)}</td>
              <td class="num">${fmtInt(r.unitCount)}</td>
              <td class="num">${fmtInt(r.scheduleCount)}</td>
              <td class="num">${fmtInt(r.meterCount)}</td>
              <td class="num"><strong>${fmtInt(r.totalCount)}</strong></td>
            </tr>
          `;
        })
        .join('');
      const subtotalRow = `
        <tr class="subtotal-row">
          <td colspan="${colCountBeforeTotals}" class="num">
            <strong>Subtotal — ${escapeHtml(grp.floorLabel)} (${fmtInt(grp.items.length)} Charge Type${grp.items.length !== 1 ? 's' : ''})</strong>
          </td>
          <td class="num"><strong>${fmtInt(grp.unitCount)}</strong></td>
          <td class="num"><strong>${fmtInt(grp.scheduleCount)}</strong></td>
          <td class="num"><strong>${fmtInt(grp.meterCount)}</strong></td>
          <td class="num"><strong>${fmtInt(grp.totalCount)}</strong></td>
        </tr>
      `;
      return itemRows + subtotalRow;
    })
    .join('');

  const tableHtml = `
    <div class="section-heading">Charge Types by Floor Level</div>
    <table class="report-table">
      <thead>
        <tr>
          <th class="center" style="width:36px;">No.</th>
          ${showPropCol ? '<th>Property</th>' : ''}
          <th>Floor</th>
          <th>Code</th>
          <th>Charge Type</th>
          <th>Category</th>
          <th class="num">Units</th>
          <th class="num">Schedules</th>
          <th class="num">Meters</th>
          <th class="num">Total</th>
        </tr>
      </thead>
      <tbody>
        ${bodyHtml}
        <tr class="summary-row">
          <td colspan="${colCountBeforeTotals}" class="num">
            <strong>Grand Total (${fmtInt(floorGroups.length)} Floor${floorGroups.length !== 1 ? 's' : ''} • ${fmtInt(uniqueChargeTypeIds.size)} Charge Type${uniqueChargeTypeIds.size !== 1 ? 's' : ''})</strong>
          </td>
          <td class="num"><strong>${fmtInt(grandUnits)}</strong></td>
          <td class="num"><strong>${fmtInt(grandSchedules)}</strong></td>
          <td class="num"><strong>${fmtInt(grandMeters)}</strong></td>
          <td class="num"><strong>${fmtInt(grandTotal)}</strong></td>
        </tr>
      </tbody>
    </table>

    <div class="section-heading" style="margin-top: 18px;">Summary by Floor Level</div>
    <table class="report-table" style="max-width: 760px;">
      <thead>
        <tr>
          <th class="center" style="width:36px;">No.</th>
          <th>Floor</th>
          <th class="center">Charge Types</th>
          <th class="num">Units</th>
          <th class="num">Schedules</th>
          <th class="num">Meters</th>
          <th class="num">Total</th>
        </tr>
      </thead>
      <tbody>
        ${floorOverviewHtml}
        <tr class="summary-row">
          <td colspan="2" class="num"><strong>Grand Total</strong></td>
          <td class="num center"><strong>${fmtInt(rows.length)}</strong></td>
          <td class="num"><strong>${fmtInt(grandUnits)}</strong></td>
          <td class="num"><strong>${fmtInt(grandSchedules)}</strong></td>
          <td class="num"><strong>${fmtInt(grandMeters)}</strong></td>
          <td class="num"><strong>${fmtInt(grandTotal)}</strong></td>
        </tr>
      </tbody>
    </table>
  `;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  ${getPmsFaviconLinkTag()}
  <title>${escapeHtml(reportTitle)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Noto+Sans+Myanmar:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #475569;
      font-family: 'Inter', 'Noto Sans Myanmar', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
      color: #0f172a;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .preview-toolbar {
      position: sticky;
      top: 0;
      z-index: 100;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 24px;
      background: #1e293b;
      color: #fff;
      box-shadow: 0 2px 8px rgba(0,0,0,0.25);
    }
    .preview-toolbar-title {
      font-size: 13px;
      font-weight: 700;
      color: #e2e8f0;
    }
    .preview-toolbar-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .preview-btn {
      padding: 6px 14px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid transparent;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .preview-btn-print { background: #10b981; color: #fff; }
    .preview-btn-print:hover { background: #059669; }
    .preview-btn-close {
      background: rgba(255,255,255,0.12);
      color: #f1f5f9;
      border-color: rgba(255,255,255,0.2);
    }
${REPORT_EXPORT_STYLES}
    .preview-container {
      padding: 24px 16px;
      display: flex;
      justify-content: center;
    }
    .report-sheet {
      background: #fff;
      width: 297mm;
      min-height: 210mm;
      padding: 14mm 16mm;
      box-shadow: 0 4px 24px rgba(0,0,0,0.35);
      border-radius: 2px;
    }
    .report-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 12px;
      margin-bottom: 14px;
    }
    .report-title { font-size: 20px; line-height: 24px; font-weight: 800; color: #0f172a; }
    .report-subtitle { font-size: 13px; line-height: 16px; font-weight: 600; color: #475569; margin-top: 4px; }
    .report-meta { text-align: right; font-size: 11px; color: #475569; line-height: 1.5; }
    .filter-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 14px;
    }
    .filter-chip {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 11px;
      font-weight: 600;
      color: #334155;
    }
    .section-heading {
      font-size: 12px;
      font-weight: 800;
      color: #065f46;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      margin-bottom: 8px;
    }
    .report-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10.5px;
    }
    .report-table th,
    .report-table td {
      border: 1px solid #cbd5e1;
      padding: 6px 7px;
      vertical-align: middle;
    }
    .report-table thead th {
      background: #059669;
      color: #ffffff;
      font-weight: 700;
      text-align: left;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      white-space: nowrap;
    }
    .report-table tbody tr:nth-child(even):not(.summary-row):not(.subtotal-row) { background: #f8fafc; }
    .report-table th.num,
    .report-table td.num { text-align: right; font-variant-numeric: tabular-nums; }
    .report-table th.center,
    .report-table td.center { text-align: center; }
    .nowrap { white-space: nowrap; }
    .subtotal-row td {
      background: #ecfdf5;
      color: #065f46;
      border-top: 1.5px solid #6ee7b7;
      border-bottom: 1.5px solid #6ee7b7;
      font-size: 10.5px;
    }
    .summary-row td {
      background: #f1f5f9;
      border-top: 2px solid #0f172a;
      font-size: 11px;
    }
    @page { size: A4 landscape; margin: 10mm 12mm; }
    @media print {
      body { background: #fff !important; }
      .no-print { display: none !important; }
      .preview-container { padding: 0 !important; display: block !important; }
      .report-sheet {
        width: 100% !important;
        min-height: auto !important;
        padding: 0 !important;
        box-shadow: none !important;
      }
    }
  </style>
</head>
<body>
  <div class="preview-toolbar no-print">
    <div class="preview-toolbar-title">
      ${escapeHtml(reportTitle)} — Showing ${startRow.toLocaleString()}–${endRow.toLocaleString()} of ${totalRows.toLocaleString()} Row${totalRows !== 1 ? 's' : ''} (${fmtInt(uniqueFloors.size)} Floor${uniqueFloors.size !== 1 ? 's' : ''} • ${fmtInt(uniqueChargeTypeIds.size)} Charge Type${uniqueChargeTypeIds.size !== 1 ? 's' : ''})
    </div>
    <div class="preview-toolbar-actions">
      ${renderReportPaginationHtml(safePage, totalPages, pageSize)}
      ${REPORT_EXPORT_BUTTON_HTML}
      <button class="preview-btn preview-btn-close" onclick="window.close()">
        Close
      </button>
    </div>
  </div>
  <div class="preview-container">
    <div class="report-sheet">
      <div class="report-header">
        <div>
          <div class="report-title">${escapeHtml(reportTitle)}</div>
          <div class="report-subtitle">${escapeHtml(subtitleProp)}</div>
        </div>
        <div class="report-meta">
          <div><strong>Generated:</strong> ${escapeHtml(generatedAt)}</div>
          <div><strong>Floors:</strong> ${fmtInt(uniqueFloors.size)} &nbsp;|&nbsp; <strong>Charge Types:</strong> ${fmtInt(uniqueChargeTypeIds.size)} &nbsp;|&nbsp; <strong>Total:</strong> ${fmtInt(grandTotal)}</div>
          <div><strong>Page:</strong> ${safePage.toLocaleString()} of ${totalPages.toLocaleString()} (${startRow.toLocaleString()}–${endRow.toLocaleString()})</div>
        </div>
      </div>
      ${filterBadges.length > 0 ? `<div class="filter-bar">${filterBadges.map((b) => `<span class="filter-chip">${escapeHtml(b)}</span>`).join('')}</div>` : ''}
      ${tableHtml}
    </div>
  </div>
  ${renderReportExportModalAndScript(`${reportTitle} - ${subtitleProp}`)}
</body>
</html>`;

    return Boolean(
      openHtmlPreviewWindow(html, {
        targetWindow,
        onLoad: (w) => bindReportPaginationEvents(w, safePage, totalPages, pageSize, renderPage),
      }),
    );
  };

  return renderPage(1, 100);
}
