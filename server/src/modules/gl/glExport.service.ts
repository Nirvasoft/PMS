import ExcelJS from 'exceljs';

interface GlExcelColumn {
  key: string;
  header: string;
  width: number;
  numeric?: boolean;
}

function createStyledGlSheet(title: string, subtitle: string, columns: GlExcelColumn[]) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'NirvaSoft PMS';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(title);
  sheet.columns = columns.map((c) => ({ key: c.key, width: c.width }));

  sheet.mergeCells(1, 1, 1, columns.length);
  const titleCell = sheet.getCell('A1');
  titleCell.value = title;
  titleCell.font = { bold: true, size: 14, color: { argb: 'FF059669' } };
  titleCell.alignment = { horizontal: 'left', vertical: 'middle' };
  sheet.getRow(1).height = 26;

  sheet.mergeCells(2, 1, 2, columns.length);
  const subCell = sheet.getCell('A2');
  subCell.value = subtitle;
  subCell.font = { size: 10, color: { argb: 'FF555555' } };
  sheet.getRow(2).height = 18;

  const headerRow = sheet.getRow(4);
  headerRow.height = 22;
  columns.forEach((c, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = c.header;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF10B981' } };
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.alignment = {
      vertical: 'middle',
      horizontal: c.numeric ? 'right' : 'left',
      wrapText: false,
    };
  });

  return { workbook, sheet };
}

function addGlDataRow(sheet: ExcelJS.Worksheet, values: Array<string | number>, numericStartCol: number) {
  const row = sheet.addRow(values);
  row.eachCell((cell, colNum) => {
    cell.border = { bottom: { style: 'hair', color: { argb: 'FFE0E0E0' } } };
    if (colNum >= numericStartCol) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: false };
    } else {
      cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: false };
    }
  });
}

function addGlSummaryRow(
  sheet: ExcelJS.Worksheet,
  values: Array<string | number>,
  numericStartCol: number,
  isHighlight = false,
) {
  const row = sheet.addRow(values);
  row.height = 21;
  row.eachCell((cell, colNum) => {
    cell.font = { bold: true, size: 11 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: isHighlight ? 'FFECFDF5' : 'FFF1F5F9' },
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF94A3B8' } },
      bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
    };
    if (colNum >= numericStartCol) {
      cell.numFmt = '#,##0.00';
      cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: false };
    } else {
      cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: false };
    }
  });
}

const ENTRY_MODE_MAP: Record<string, string> = {
  ar_invoice: 'SI',
  ar_receipt: 'CBR',
  ap_invoice: 'PI',
  ap_payment: 'CBP',
  manual: 'JV',
  adjustment: 'ADJ',
  depreciation: 'DEP',
  bank_recon: 'BR',
};

function mapEntryMode(entryType: string): string {
  return ENTRY_MODE_MAP[entryType] || (entryType || 'JV').toUpperCase().slice(0, 4);
}

function fmtDmy(iso: string): string {
  const d = iso.split('T')[0].split('-');
  return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : iso;
}

export interface TrialBalanceExportData {
  rows: Array<{
    code: string;
    name: string;
    accountType: string;
    accountSubtype?: string | null;
    totalDebit: number;
    totalCredit: number;
    netBalance: number;
  }>;
  summary: {
    totalDebit: number;
    totalCredit: number;
    isBalanced: boolean;
  };
}

export interface DetailedTrialBalanceExportData {
  periodLabel: string;
  effectiveFromDate: string;
  effectiveToDate: string;
  accounts: Array<{
    code: string;
    name: string;
    openingDebit: number;
    openingCredit: number;
    periodDebit: number;
    periodCredit: number;
    department?: { code?: string | null } | null;
    costCenter?: { code?: string | null } | null;
    transactions: Array<{
      journalNumber: string;
      entryType: string;
      entryDate: string;
      description?: string | null;
      debit: number;
      credit: number;
      department?: { code?: string | null } | null;
      costCenter?: { code?: string | null } | null;
    }>;
  }>;
  summary: {
    totalDebit: number;
    totalCredit: number;
  };
}

export interface BalanceSheetExportData {
  isBalanced: boolean;
  assets: Array<{ code: string; name: string; accountSubtype?: string | null; netBalance: number }>;
  liabilities: Array<{ code: string; name: string; accountSubtype?: string | null; netBalance: number }>;
  equity: Array<{ code: string; name: string; accountSubtype?: string | null; netBalance: number }>;
  totalAssets: number;
  totalLiabilities: number;
  retainedEarnings: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
}

export class GlExportService {
  async buildTrialBalanceXlsx(
    data: TrialBalanceExportData,
    fromDate?: string,
    toDate?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const periodText =
      fromDate || toDate ? `Period: ${fromDate || 'Start'} to ${toDate || 'Current'}` : 'Period: All Time';
    const { workbook, sheet } = createStyledGlSheet(
      'Trial Balance',
      `${periodText}   |   Status: ${data.summary.isBalanced ? 'Balanced' : 'Unbalanced'}`,
      [
        { key: 'code', header: 'Code', width: 14 },
        { key: 'name', header: 'Account Name', width: 34 },
        { key: 'accountType', header: 'Type', width: 16 },
        { key: 'accountSubtype', header: 'Subtype', width: 20 },
        { key: 'totalDebit', header: 'Debit', width: 18, numeric: true },
        { key: 'totalCredit', header: 'Credit', width: 18, numeric: true },
        { key: 'netBalance', header: 'Net Balance', width: 18, numeric: true },
      ],
    );

    for (const r of data.rows) {
      addGlDataRow(
        sheet,
        [
          r.code,
          r.name,
          r.accountType,
          r.accountSubtype || '',
          Number(r.totalDebit || 0),
          Number(r.totalCredit || 0),
          Number(r.netBalance || 0),
        ],
        5,
      );
    }

    addGlSummaryRow(
      sheet,
      [
        '',
        'TOTALS',
        '',
        data.summary.isBalanced ? 'Balanced' : 'Unbalanced',
        Number(data.summary.totalDebit || 0),
        Number(data.summary.totalCredit || 0),
        Number((data.summary.totalDebit || 0) - (data.summary.totalCredit || 0)),
      ],
      5,
    );

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return { buffer, filename: `trial-balance-${toDate || 'current'}.xlsx` };
  }

  buildTrialBalanceCsv(data: TrialBalanceExportData, toDate?: string): { csv: string; filename: string } {
    const esc = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const header = 'Code,Account Name,Type,Subtype,Total Debit,Total Credit,Net Balance\n';
    const rows = data.rows
      .map(
        (r) =>
          `${esc(r.code)},${esc(r.name)},${esc(r.accountType)},${esc(r.accountSubtype || '')},${r.totalDebit.toFixed(2)},${r.totalCredit.toFixed(2)},${r.netBalance.toFixed(2)}`,
      )
      .join('\n');
    const netDiff = (data.summary.totalDebit - data.summary.totalCredit).toFixed(2);
    const totals = `\n"","TOTALS","","",${data.summary.totalDebit.toFixed(2)},${data.summary.totalCredit.toFixed(2)},${netDiff}`;
    const balanced = `\n"","Balanced: ${data.summary.isBalanced ? 'YES' : 'NO'}","","","","",""`;
    return {
      csv: '\uFEFF' + header + rows + totals + balanced,
      filename: `trial-balance-${toDate || 'current'}.csv`,
    };
  }

  async buildDetailedTrialBalanceXlsx(
    data: DetailedTrialBalanceExportData,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { workbook, sheet } = createStyledGlSheet(
      'Detailed Trial',
      `Date : ${data.periodLabel}   |   All Amount in MMK`,
      [
        { key: 'accCode', header: 'Acc. Code', width: 14 },
        { key: 'accDesc', header: 'Acc. Description', width: 28 },
        { key: 'refNo', header: 'Ref.#', width: 16 },
        { key: 'mode', header: 'Mode', width: 10 },
        { key: 'date', header: 'Date', width: 14 },
        { key: 'description', header: 'Description', width: 34 },
        { key: 'department', header: 'Department', width: 14 },
        { key: 'cc', header: 'CC', width: 14 },
        { key: 'curr', header: 'Curr.', width: 10 },
        { key: 'rate', header: 'Rate', width: 10, numeric: true },
        { key: 'amount', header: 'Amount', width: 16, numeric: true },
        { key: 'debit', header: 'Debit', width: 16, numeric: true },
        { key: 'credit', header: 'Credit', width: 16, numeric: true },
        { key: 'balance', header: 'Balance', width: 16, numeric: true },
      ],
    );

    for (const acc of data.accounts) {
      if (Math.abs(acc.openingDebit) >= 0.005 || Math.abs(acc.openingCredit) >= 0.005) {
        const netOpen = Number(acc.openingDebit || 0) - Number(acc.openingCredit || 0);
        addGlDataRow(
          sheet,
          [
            acc.code,
            acc.name,
            'OPENING',
            'OB',
            fmtDmy(data.effectiveFromDate),
            'Opening Balance',
            acc.department?.code || '-',
            acc.costCenter?.code || '-',
            'MMK',
            1.0,
            netOpen,
            Number(acc.openingDebit || 0),
            Number(acc.openingCredit || 0),
            '',
          ],
          10,
        );
      }

      for (const tx of acc.transactions) {
        const signedAmt = Number(tx.debit || 0) - Number(tx.credit || 0);
        addGlDataRow(
          sheet,
          [
            acc.code,
            acc.name,
            tx.journalNumber,
            mapEntryMode(tx.entryType),
            fmtDmy(tx.entryDate),
            tx.description || acc.name,
            tx.department?.code || '-',
            tx.costCenter?.code || '-',
            'MMK',
            1.0,
            signedAmt,
            Number(tx.debit || 0),
            Number(tx.credit || 0),
            '',
          ],
          10,
        );
      }

      const accTotalDebit = Number(acc.openingDebit || 0) + Number(acc.periodDebit || 0);
      const accTotalCredit = Number(acc.openingCredit || 0) + Number(acc.periodCredit || 0);
      const accNet = accTotalDebit - accTotalCredit;

      addGlSummaryRow(
        sheet,
        ['', '', '', '', '', '', '', '', `Sub Total (${acc.code})`, '', '', accTotalDebit, accTotalCredit, accNet],
        12,
      );
      addGlSummaryRow(
        sheet,
        ['', '', '', '', '', '', '', '', `Total (${acc.code})`, '', '', accTotalDebit, accTotalCredit, accNet],
        12,
      );
      sheet.addRow([]);
    }

    addGlSummaryRow(
      sheet,
      [
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        'Grand Total',
        '',
        '',
        Number(data.summary.totalDebit || 0),
        Number(data.summary.totalCredit || 0),
        Number((data.summary.totalDebit || 0) - (data.summary.totalCredit || 0)),
      ],
      12,
      true,
    );

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return { buffer, filename: `detailed-trial-balance-${data.effectiveToDate}.xlsx` };
  }

  async buildBalanceSheetXlsx(
    data: BalanceSheetExportData,
    asOfDate: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { workbook, sheet } = createStyledGlSheet(
      'Balance Sheet',
      `As of Date: ${asOfDate}   |   Status: ${data.isBalanced ? 'Balanced (A = L + E)' : 'Out of Balance'}`,
      [
        { key: 'code', header: 'Code', width: 14 },
        { key: 'name', header: 'Account Name', width: 38 },
        { key: 'section', header: 'Section', width: 18 },
        { key: 'accountSubtype', header: 'Subtype', width: 24 },
        { key: 'netBalance', header: 'Net Balance', width: 22, numeric: true },
      ],
    );

    for (const r of data.assets) {
      addGlDataRow(sheet, [r.code, r.name, 'Assets', r.accountSubtype || '', Number(r.netBalance || 0)], 5);
    }
    addGlSummaryRow(sheet, ['', 'Total Assets', '', '', Number(data.totalAssets || 0)], 5, true);
    sheet.addRow([]);

    for (const r of data.liabilities) {
      addGlDataRow(sheet, [r.code, r.name, 'Liabilities', r.accountSubtype || '', Number(r.netBalance || 0)], 5);
    }
    addGlSummaryRow(sheet, ['', 'Total Liabilities', '', '', Number(data.totalLiabilities || 0)], 5);
    sheet.addRow([]);

    for (const r of data.equity) {
      addGlDataRow(sheet, [r.code, r.name, 'Equity', r.accountSubtype || '', Number(r.netBalance || 0)], 5);
    }
    if (data.retainedEarnings !== 0) {
      addGlDataRow(
        sheet,
        ['', 'Retained Earnings (Current Period)', 'Equity', 'retained_earnings', Number(data.retainedEarnings || 0)],
        5,
      );
    }
    addGlSummaryRow(sheet, ['', 'Total Equity', '', '', Number(data.totalEquity || 0)], 5);
    sheet.addRow([]);

    addGlSummaryRow(
      sheet,
      ['', 'Total Liabilities + Equity', '', '', Number(data.totalLiabilitiesAndEquity || 0)],
      5,
      true,
    );

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return { buffer, filename: `balance-sheet-${asOfDate}.xlsx` };
  }
}

export const glExportService = new GlExportService();
