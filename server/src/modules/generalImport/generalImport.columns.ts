import ExcelJS from 'exceljs';
import { AppError } from '../../common/errors';
import { excelCellToString, parseUtcCalendarDate } from '../../common/excel/excelHelpers';
import { yieldEventLoop } from './generalImport.lookups';

export type ImportType = 'meter' | 'unit' | 'lease' | 'tenant' | 'lead' | 'invoice' | 'charge' | 'coa';
export const IMPORT_TYPES: ImportType[] = ['meter', 'unit', 'lease', 'tenant', 'lead', 'invoice', 'charge', 'coa'];

export interface ColumnDef {
  header: string;
  key: string;
  required?: boolean;
  samples: (string | number)[];
}

export interface ParsedRow {
  rowNo: number;
  data: Record<string, string>;
}

export interface PreviewRow {
  rowNo: number;
  data: Record<string, string>;
  status: 'valid' | 'skip' | 'error';
  /** Error messages when status is 'error'; informational notes otherwise. */
  errors: string[];
}

/** Floor column may hold either the floor label or the floor number. */
export function resolveFloor<T extends { floorLabel: string; floorNumber: number }>(floors: T[], text: string): T | undefined {
  const t = (text || '').trim().toLowerCase();
  if (!t) return undefined;
  return floors.find((f) => f.floorLabel.toLowerCase() === t) ?? floors.find((f) => String(f.floorNumber) === t);
}

/** Identity of a meter_setups row for the skip rule: Meter No + Floor + Category. */
export const meterKey = (meterNo: string, floorId: string | null, category: string) =>
  `${meterNo.toLowerCase()}|${floorId ?? ''}|${category.toLowerCase()}`;

export const METER_TYPES = ['mepe', 'sub_meter', 'ct_meter', 'water_meter', 'lighting'];
export const METER_CATEGORIES = ['lighting', 'water', 'aircon', 'aircon_lighting', 'lighting_telenor'];
export const USAGE_TYPES = ['tenant_used', 'common_used', 'office_used'];
export const CALC_TYPES = ['per_unit', 'fixed'];
export const TENANT_KYC_STATUSES = ['pending', 'in_review', 'verified', 'rejected', 'expired'] as const;

export function normalizeTenantKycStatus(raw: string): string {
  const s = norm(raw);
  if (s === 'inreview' || s === 'review' || s === 'submitted') return 'in_review';
  if (s === 'approved' || s === 'complete' || s === 'completed') return 'verified';
  return s;
}

export const COLUMNS: Record<ImportType, ColumnDef[]> = {
  tenant: [
    { header: 'Property Code', key: 'propertyCode', samples: ['PRP-001', 'PRP-001'] },
    { header: 'Tenant Type', key: 'tenantType', required: true, samples: ['individual', 'company'] },
    { header: 'Code', key: 'code', required: true, samples: ['TEN-001', 'TEN-002'] },
    { header: 'Name', key: 'name', required: true, samples: ['John Smith', 'ABC Trading Co., Ltd.'] },
    { header: 'DOB', key: 'dob', samples: ['1990-05-12', '1985-11-30'] },
    { header: 'Gender', key: 'gender', samples: ['male', 'female'] },
    { header: 'Mobile', key: 'mobile', samples: ['09123456789', '09987654321'] },
    { header: 'Address', key: 'address', samples: ['No. 1, Main Street', 'No. 2, Park Road'] },
    { header: 'Currency', key: 'currency', samples: ['MMK', 'USD'] },
    { header: 'NRC', key: 'nrc', samples: ['12/BaHaNa(N)123456', ''] },
    { header: 'KYC Status', key: 'kycStatus', samples: ['verified', 'pending'] },
  ],
  meter: [
    { header: 'Property Code', key: 'propertyCode', samples: ['PRP-001', 'PRP-001'] },
    { header: 'Floor', key: 'floor', samples: ['1F', '2F'] },
    { header: 'Meter Type', key: 'meterType', required: true, samples: ['mepe', 'sub_meter'] },
    { header: 'Meter No', key: 'meterNo', samples: ['MTR-001', 'MTR-002'] },
    { header: 'Main Meter', key: 'mainMeter', samples: ['', 'MTR-001'] },
    { header: 'Category', key: 'category', required: true, samples: ['lighting', 'aircon'] },
    { header: 'Maintenance Fee', key: 'maintenanceFee', samples: [0, 10] },
    { header: 'Usage Type', key: 'usageType', samples: ['tenant_used', 'common_used'] },
    { header: 'Rate', key: 'rate', samples: [250, 300] },
    { header: 'Calculation Type', key: 'calculationType', samples: ['per_unit', 'fixed'] },
    { header: 'Unit Number', key: 'unitNumber', samples: ['A-101', ''] },
  ],
  unit: [
    { header: 'Unit Number', key: 'unitNumber', required: true, samples: ['A-101', 'A-102'] },
    { header: 'Unit Type', key: 'unitType', required: true, samples: ['1br', '2br'] },
    { header: 'Floor Number', key: 'floorNumber', samples: [1, 1] },
    { header: 'Floor Label', key: 'floorLabel', samples: ['1F', '1F'] },
    { header: 'Zone', key: 'zone', samples: ['North', 'South'] },
    { header: 'Area Sqft', key: 'areaSqft', samples: [650, 900] },
    { header: 'Bedrooms', key: 'bedroomCount', samples: [1, 2] },
    { header: 'Bathrooms', key: 'bathroomCount', samples: [1, 2] },
    { header: 'Furnishing', key: 'furnishing', samples: ['unfurnished', 'furnished'] },
    { header: 'Rate', key: 'rate', samples: [500, 750] },
    { header: 'Currency', key: 'currency', required: true, samples: ['USD', 'USD'] },
    { header: 'Description', key: 'description', samples: ['Sample unit', ''] },
  ],
  lease: [
    { header: 'Property', key: 'propertyCode', samples: ['PRP-001', 'PRP-001', 'PRP-001'] },
    { header: 'Unit', key: 'unitNumber', required: true, samples: ['A-101', 'A-101', 'A-102'] },
    { header: 'TenantCode', key: 'tenantCode', required: true, samples: ['TEN-001', 'TEN-001', 'TEN-002'] },
    { header: 'LeaseNumber', key: 'leaseNumber', required: true, samples: ['LSE-2026-001', 'LSE-2026-001', 'LSE-2026-002'] },
    { header: 'StartDate', key: 'startDate', required: true, samples: ['2026-01-01', '2026-01-01', '2026-02-01'] },
    { header: 'EndDate', key: 'endDate', required: true, samples: ['2026-12-31', '2026-12-31', '2027-01-31'] },
    { header: 'HandoverDate', key: 'handoverDate', samples: ['2025-12-28', '2025-12-28', '2026-01-25'] },
    { header: 'LeaseTerm', key: 'leaseTermMonths', samples: [12, 12, 12] },
    { header: 'RentAmount', key: 'rentAmount', required: true, samples: [1500, 1500, 2000] },
    { header: 'Currency', key: 'currency', samples: ['USD', 'USD', 'USD'] },
    { header: 'ContractStartDate', key: 'contractStartDate', samples: ['2026-01-01', '2026-01-01', '2026-02-01'] },
    { header: 'ContractEndDate', key: 'contractEndDate', samples: ['2026-12-31', '2026-12-31', '2027-01-31'] },
    { header: 'Status', key: 'status', samples: ['active', 'active', 'draft'] },
    { header: 'Charges Code', key: 'chargesCode', samples: ['CHG-ELEC', 'CHG-WATER', 'CHG-MAINT'] },
    { header: 'Charges Name', key: 'chargesName', samples: ['Electricity Charge', 'Water Charge', 'Maintenance Charge'] },
    { header: 'Charges Amount', key: 'chargesAmount', samples: [100, 50, 150] },
  ],
  lead: [
    { header: 'PropertyCode', key: 'propertyCode', samples: ['PRP-001', 'PRP-001'] },
    { header: 'LeadNumber', key: 'leadNumber', required: true, samples: ['LD-2026-001', 'LD-2026-002'] },
    { header: 'TenantCode', key: 'tenantCode', samples: ['TEN-001', 'TEN-002'] },
    { header: 'TenantName', key: 'tenantName', required: true, samples: ['John Doe', 'Acme Corp'] },
    { header: 'Email', key: 'email', samples: ['john@example.com', 'info@acme.com'] },
    { header: 'Phone', key: 'phone', samples: ['012345678', '019876543'] },
    { header: 'Mobile', key: 'mobile', samples: ['09123456789', '09987654321'] },
    { header: 'unt_type', key: 'unitType', samples: ['1br', 'commercial'] },
    { header: 'MinAreaSqft', key: 'minAreaSqft', samples: [500, 1000] },
    { header: 'MaxAreaSqft', key: 'maxAreaSqft', samples: [800, 1500] },
    { header: 'MinBudget', key: 'minBudget', samples: [1000, 2500] },
    { header: 'MaxBudget', key: 'maxBudget', samples: [1500, 3500] },
    { header: 'LeaseTermsMonth', key: 'leaseTermMonths', samples: [12, 24] },
    { header: 'Address', key: 'address', samples: ['123 Main St', '456 Business Rd'] },
    { header: 'door type', key: 'doorType', samples: ['glass_door', 'roller_shutter'] },
    { header: 'productplan', key: 'productPlan', samples: ['plan_a', 'plan_b'] },
    { header: 'applicantDate', key: 'applicantDate', samples: ['2026-01-15', '2026-02-01'] },
  ],
  invoice: [
    { header: 'InvoiceDate', key: 'invoiceDate', required: true, samples: ['2026-03-01', '2026-03-01', '2026-03-05'] },
    { header: 'Invoice', key: 'invoiceNumber', required: true, samples: ['INV-2026-001', 'INV-2026-001', 'INV-2026-002'] },
    { header: 'SecondRef', key: 'secondRef', samples: ['REF-001', 'REF-001', 'REF-002'] },
    { header: 'TenantCode', key: 'tenantCode', required: true, samples: ['TEN-001', 'TEN-001', 'TEN-002'] },
    { header: 'TenantName', key: 'tenantName', samples: ['John Smith', 'John Smith', 'Acme Corp'] },
    { header: 'Property', key: 'propertyCode', samples: ['PRP-001', 'PRP-001', 'PRP-001'] },
    { header: 'Floor', key: 'floor', samples: ['1F', '1F', '2F'] },
    { header: 'Unit', key: 'unitNumber', samples: ['A-101', 'A-101', 'A-201'] },
    { header: 'Period', key: 'period', samples: ['2026-03-01 - 2026-03-31', '2026-03-01 - 2026-03-31', '2026-03-01 - 2026-03-31'] },
    { header: 'Currency', key: 'currency', samples: ['USD', 'USD', 'USD'] },
    { header: 'Description', key: 'description', samples: ['Monthly Rent & Electricity', 'Monthly Rent & Electricity', 'Office Space Rental'] },
    { header: 'ChargeType', key: 'chargeType', required: true, samples: ['RENT', 'ELECTRICITY', 'RENT'] },
    { header: 'Qty', key: 'quantity', samples: [1, 100, 1] },
    { header: 'Unit Price', key: 'unitPrice', samples: [1000, 2.5, 2500] },
    { header: 'Tax', key: 'tax', samples: [50, 12.5, 125] },
    { header: 'Total', key: 'total', samples: [1050, 262.5, 2625] },
    { header: 'Paid', key: 'paid', samples: [0, 0, 2625] },
    { header: 'Status', key: 'status', samples: ['issued', 'issued', 'paid'] },
    { header: 'DueDate', key: 'dueDate', required: true, samples: ['2026-03-15', '2026-03-15', '2026-03-20'] },
  ],
  charge: [
    { header: 'Charges Code', key: 'code', required: true, samples: ['CHG-RENT', 'CHG-ELEC', 'CHG-WATER'] },
    { header: 'Charges Name', key: 'name', required: true, samples: ['Rental Charge', 'Electricity Charge', 'Water Charge'] },
    { header: 'Charges Category', key: 'category', required: true, samples: ['rent', 'utility', 'utility'] },
    { header: 'Account Code', key: 'glAccountCode', samples: ['4001', '4900', '4900'] },
    { header: 'Is_Taxable', key: 'isTaxable', samples: ['No', 'Yes', 'No'] },
  ],
  coa: [
    { header: 'AccCode', key: 'accCode', required: true, samples: ['1100', '1100', '1000'] },
    { header: 'AccDescription', key: 'accDescription', required: true, samples: ['Accounts Receivable', 'Accounts Receivable', 'Assets'] },
    { header: 'AccCategory', key: 'accCategory', required: true, samples: ['Current Assets', 'Current Assets', 'Current Assets'] },
    { header: 'Cost Center', key: 'costCenter', samples: ['First Floor', '2nd Floor', ''] },
    { header: 'Department', key: 'department', samples: ['01 Development', '01 Development', ''] },
    { header: 'Parent Code', key: 'parentCode', samples: ['1000', '1000', ''] },
  ],
};

export const COA_SUBTYPE_DEFS: { subtype: string; accountType: 'asset' | 'liability' | 'equity' | 'income' | 'expense'; normalBalance: 'debit' | 'credit' }[] = [
  { subtype: 'Non-Current Assets', accountType: 'asset', normalBalance: 'debit' },
  { subtype: 'Accumulated Depreciation', accountType: 'asset', normalBalance: 'credit' },
  { subtype: 'Current Assets', accountType: 'asset', normalBalance: 'debit' },
  { subtype: 'Other Accounts Receivable', accountType: 'asset', normalBalance: 'debit' },
  { subtype: 'Other Assets', accountType: 'asset', normalBalance: 'debit' },
  { subtype: 'Non-Current Liabilities', accountType: 'liability', normalBalance: 'credit' },
  { subtype: 'Current Liabilities', accountType: 'liability', normalBalance: 'credit' },
  { subtype: 'Other Accounts Payable', accountType: 'liability', normalBalance: 'credit' },
  { subtype: 'Capital', accountType: 'equity', normalBalance: 'credit' },
  { subtype: 'Reserve', accountType: 'equity', normalBalance: 'credit' },
  { subtype: 'Retained Earnings', accountType: 'equity', normalBalance: 'credit' },
  { subtype: 'Net Profit', accountType: 'equity', normalBalance: 'credit' },
  { subtype: 'Sales', accountType: 'income', normalBalance: 'credit' },
  { subtype: 'Other Revenue', accountType: 'income', normalBalance: 'credit' },
  { subtype: 'Opening Stocks', accountType: 'expense', normalBalance: 'debit' },
  { subtype: 'Purchase', accountType: 'expense', normalBalance: 'debit' },
  { subtype: 'Carriage Inwards', accountType: 'expense', normalBalance: 'debit' },
  { subtype: 'Closing Stocks', accountType: 'expense', normalBalance: 'credit' },
  { subtype: 'Cost of Sales', accountType: 'expense', normalBalance: 'debit' },
  { subtype: 'Income & Expenses', accountType: 'income', normalBalance: 'credit' },
  { subtype: 'Income Tax', accountType: 'expense', normalBalance: 'debit' },
  { subtype: 'Other Comprehensive Income', accountType: 'income', normalBalance: 'credit' },
  { subtype: 'Cost & Expenses', accountType: 'expense', normalBalance: 'debit' },
  { subtype: 'Direct Expenses', accountType: 'expense', normalBalance: 'debit' },
  { subtype: 'Overheads', accountType: 'expense', normalBalance: 'debit' },
];

export function resolveCoaCategory(
  rawCategory: string,
  rawCode?: string,
): { accountType: 'asset' | 'liability' | 'equity' | 'income' | 'expense'; accountSubtype: string | null; normalBalance: 'debit' | 'credit' } {
  const clean = (rawCategory || '').trim();
  const low = clean.toLowerCase();
  const normKey = low.replace(/[\s_-]+/g, '');

  for (const def of COA_SUBTYPE_DEFS) {
    if (def.subtype.toLowerCase() === low || def.subtype.toLowerCase().replace(/[\s_-]+/g, '') === normKey) {
      return { accountType: def.accountType, accountSubtype: def.subtype, normalBalance: def.normalBalance };
    }
  }

  if (['asset', 'assets', '1'].includes(low)) {
    return { accountType: 'asset', accountSubtype: 'Current Assets', normalBalance: 'debit' };
  }
  if (['liability', 'liabilities', '2'].includes(low)) {
    return { accountType: 'liability', accountSubtype: 'Current Liabilities', normalBalance: 'credit' };
  }
  if (['equity', '3'].includes(low)) {
    return { accountType: 'equity', accountSubtype: 'Capital', normalBalance: 'credit' };
  }
  if (['income', 'revenue', 'revenues', '4'].includes(low)) {
    return { accountType: 'income', accountSubtype: 'Sales', normalBalance: 'credit' };
  }
  if (['costofsales', '5'].includes(normKey)) {
    return { accountType: 'expense', accountSubtype: 'Cost of Sales', normalBalance: 'debit' };
  }
  if (['otherincome&tax', 'otherincometax', '6'].includes(normKey)) {
    return { accountType: 'income', accountSubtype: 'Income & Expenses', normalBalance: 'credit' };
  }
  if (['expense', 'expenses', '7'].includes(low)) {
    return { accountType: 'expense', accountSubtype: 'Overheads', normalBalance: 'debit' };
  }

  const subtype = clean ? clean.slice(0, 50) : null;
  if (low.includes('accumulated') && low.includes('depreciation')) {
    return { accountType: 'asset', accountSubtype: subtype || 'Accumulated Depreciation', normalBalance: 'credit' };
  }
  if (low.includes('asset') || low.includes('receivable') || low.includes('cash') || low.includes('bank') || low.includes('prepaid')) {
    return { accountType: 'asset', accountSubtype: subtype || 'Current Assets', normalBalance: 'debit' };
  }
  if (low.includes('liabilit') || low.includes('payable') || low.includes('deposit') || low.includes('accrued')) {
    return { accountType: 'liability', accountSubtype: subtype || 'Current Liabilities', normalBalance: 'credit' };
  }
  if (low.includes('equity') || low.includes('capital') || low.includes('reserve') || low.includes('retained') || low.includes('profit')) {
    return { accountType: 'equity', accountSubtype: subtype || 'Capital', normalBalance: 'credit' };
  }
  if (low.includes('income') && !low.includes('tax') || low.includes('revenue') || low.includes('sale') || low.includes('rent')) {
    return { accountType: 'income', accountSubtype: subtype || 'Sales', normalBalance: 'credit' };
  }
  if (low.includes('expense') || low.includes('cost') || low.includes('overhead') || low.includes('purchase') || low.includes('tax')) {
    return { accountType: 'expense', accountSubtype: subtype || 'Overheads', normalBalance: 'debit' };
  }

  const firstChar = (rawCode || '').trim()[0];
  if (firstChar === '2') return { accountType: 'liability', accountSubtype: subtype || 'Current Liabilities', normalBalance: 'credit' };
  if (firstChar === '3') return { accountType: 'equity', accountSubtype: subtype || 'Capital', normalBalance: 'credit' };
  if (firstChar === '4' || firstChar === '6') return { accountType: 'income', accountSubtype: subtype || 'Sales', normalBalance: 'credit' };
  if (['5', '7', '8', '9'].includes(firstChar)) return { accountType: 'expense', accountSubtype: subtype || 'Overheads', normalBalance: 'debit' };

  return { accountType: 'asset', accountSubtype: subtype || 'Current Assets', normalBalance: 'debit' };
}

export function normalizeCoaDimKey(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/([a-z])\1+/g, '$1');
}

type CoaDimEntry = { id: string; code: string; name: string };

export function buildCoaDimLookupMap(
  items: Array<{ id: string; code: string; name: string; description?: string | null }>,
): Map<string, CoaDimEntry> {
  const map = new Map<string, CoaDimEntry>();
  const addKey = (key: string, entry: CoaDimEntry) => {
    const clean = key.trim().replace(/\s+/g, ' ').toLowerCase();
    if (clean) {
      map.set(clean, entry);
      map.set(normalizeCoaDimKey(clean), entry);
    }
  };
  for (const item of items) {
    const code = item.code.trim();
    const name = item.name.trim();
    const entry: CoaDimEntry = { id: item.id, code, name };
    addKey(code, entry);
    addKey(name, entry);
    addKey(`${code} ${name}`, entry);
    addKey(`${code}-${name}`, entry);
    addKey(`${code} - ${name}`, entry);
    if (item.description) {
      addKey(item.description, entry);
      addKey(`${code} ${item.description.trim()}`, entry);
    }
  }
  return map;
}

export function cleanOptionalCoaDim(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (['-', '--', '---', 'n/a', 'na', 'none', 'null', 'nil'].includes(trimmed.toLowerCase())) {
    return '';
  }
  return trimmed;
}

export function resolveCoaDim(map: Map<string, CoaDimEntry>, raw?: string | null): CoaDimEntry | null {
  const cleaned = cleanOptionalCoaDim(raw);
  if (!cleaned) return null;
  const clean = cleaned.replace(/\s+/g, ' ').toLowerCase();
  return map.get(clean) || map.get(normalizeCoaDimKey(clean)) || null;
}

export function normalizeImportType(type: string): string {
  if (type === 'charges') return 'charge';
  if (['account', 'accounts', 'chart-of-accounts', 'chart_of_accounts'].includes(type)) return 'coa';
  return type;
}

// ── Cell helpers (delegated to shared UTC-safe excelHelpers) ─────────────────

const cellToString = excelCellToString;

export function num(raw?: string | null): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(String(raw).replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const validDate = (s: string) => DATE_RE.test(s) && !isNaN(new Date(s).getTime());
export function parseDateStr(s?: string): Date | null {
  return parseUtcCalendarDate(s);
}
export const norm = (s?: string | null) => (s ? String(s).trim().toLowerCase().replace(/[\s-]+/g, '_') : '');

// ── Core ─────────────────────────────────────────────────────────────────────

export function assertType(type: string): asserts type is ImportType {
  const normType = normalizeImportType(type);
  if (!IMPORT_TYPES.includes(normType as ImportType)) {
    throw AppError.badRequest(`Unknown import type "${type}"`, 'INVALID_IMPORT_TYPE');
  }
}

export async function parseWorkbook(type: ImportType, buffer: Buffer): Promise<ParsedRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw AppError.badRequest('File is not a valid .xlsx workbook', 'INVALID_FILE');
  }
  await yieldEventLoop();
  const sheet = workbook.worksheets[0];
  if (!sheet) throw AppError.badRequest('Workbook has no sheets', 'EMPTY_FILE');

  const cols = COLUMNS[type];
  const headerRow = sheet.getRow(1);
  const colIndex: Record<string, number> = {};
  const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');
  headerRow.eachCell((cell, idx) => {
    const rawH = cellToString(cell.value);
    const h = rawH.toLowerCase();
    const nh = normalize(rawH);
    const def = cols.find((c) => {
      const ch = c.header.toLowerCase();
      if (ch === h || normalize(c.header) === nh) return true;
      if (c.key === 'accCode' && ['acccode', 'accountcode', 'code', 'glaccountcode', 'acctcode', 'accountno', 'accno'].includes(nh)) return true;
      if (c.key === 'accDescription' && ['accdescription', 'accountdescription', 'accountname', 'accname', 'name', 'description', 'title'].includes(nh)) return true;
      if (c.key === 'accCategory' && ['acccategory', 'accountcategory', 'category', 'accounttype', 'acctype', 'type', 'subtype', 'accountsubtype'].includes(nh)) return true;
      if (c.key === 'costCenter' && ['costcenter', 'costcentercode', 'cc', 'cccode', 'costcentername'].includes(nh)) return true;
      if (c.key === 'department' && ['department', 'departmentcode', 'dept', 'deptcode', 'departmentcenter', 'departmentcentercode', 'departmentname'].includes(nh)) return true;
      if (c.key === 'parentCode' && ['parentcode', 'parentaccount', 'parentaccountcode', 'parent', 'parentacc', 'parentacccode'].includes(nh)) return true;
      if (c.key === 'code' && ['chargescode', 'chargecode', 'code'].includes(nh)) return true;
      if (c.key === 'name' && ['chargesname', 'chargename', 'name', 'chargestitle'].includes(nh)) return true;
      if (c.key === 'category' && ['chargescategory', 'chargecategory', 'category'].includes(nh)) return true;
      if (c.key === 'glAccountCode' && ['accountcode', 'glaccountcode', 'account', 'glaccount', 'glaccountno', 'gl_account_code', 'acctcode'].includes(nh)) return true;
      if (c.key === 'isTaxable' && ['istaxable', 'taxable', 'is_taxable'].includes(nh)) return true;
      if (c.key === 'unitType' && ['unttype', 'unittype'].includes(nh)) return true;
      if (c.key === 'doorType' && nh === 'doortype') return true;
      if (c.key === 'productPlan' && nh === 'productplan') return true;
      if (c.key === 'applicantDate' && nh === 'applicantdate') return true;
      if (c.key === 'invoiceNumber' && ['invoice', 'invoiceno', 'invoicenumber', 'inv', 'invno'].includes(nh)) return true;
      if (c.key === 'secondRef' && ['secondref', 'second_ref', 'secondreference', 'ref2', '2ndref', 'secondrefno'].includes(nh)) return true;
      if (c.key === 'invoiceDate' && ['invoicedate', 'invdate'].includes(nh)) return true;
      if (c.key === 'tenantCode' && ['tenantcode', 'tencode', 'customerno'].includes(nh)) return true;
      if (c.key === 'tenantName' && ['tenantname', 'tenname', 'customername'].includes(nh)) return true;
      if (c.key === 'propertyCode' && ['property', 'propertycode', 'prop', 'propertyfloor'].includes(nh)) return true;
      if (c.key === 'floor' && ['floor', 'floorlabel', 'floornumber'].includes(nh)) return true;
      if (c.key === 'unitNumber' && ['unit', 'unitnumber', 'unitno'].includes(nh)) return true;
      if (c.key === 'period' && ['period', 'billingperiod'].includes(nh)) return true;
      if (c.key === 'unitPeriod' && ['unitperiod'].includes(nh)) return true;
      if (c.key === 'chargeType' && ['chargetype', 'chargetypename'].includes(nh)) return true;
      if (c.key === 'quantity' && ['qty', 'quantity', 'count'].includes(nh)) return true;
      if (c.key === 'unitPrice' && ['unitprice', 'price', 'rate'].includes(nh)) return true;
      if (c.key === 'paid' && ['paid', 'paidamount'].includes(nh)) return true;
      if (c.key === 'status' && ['status', 'paidstatus', 'paymentstatus', 'invoicestatus'].includes(nh)) return true;
      if (c.key === 'leaseNumber' && ['leasenumber', 'leaseno', 'lease_number'].includes(nh)) return true;
      if (c.key === 'handoverDate' && ['handoverdate', 'handover_date'].includes(nh)) return true;
      if (c.key === 'leaseTermMonths' && ['leaseterm', 'leaseterms', 'leasetermmonths', 'term', 'terms', 'qty', 'quantity'].includes(nh)) return true;
      if (c.key === 'contractStartDate' && ['contractstartdate', 'contract_start_date'].includes(nh)) return true;
      if (c.key === 'contractEndDate' && ['contractenddate', 'contract_end_date'].includes(nh)) return true;
      if (c.key === 'startDate' && ['startdate', 'start_date'].includes(nh)) return true;
      if (c.key === 'endDate' && ['enddate', 'end_date'].includes(nh)) return true;
      if (c.key === 'rentAmount' && ['rentamount', 'rent', 'rent_amount'].includes(nh)) return true;
      if (c.key === 'dueDate' && ['duedate', 'due_date'].includes(nh)) return true;
      if (c.key === 'chargesCode' && ['chargescode', 'chargecode', 'chgcode', 'charges_code', 'charge_code'].includes(nh)) return true;
      if (c.key === 'chargesName' && ['chargesname', 'chargename', 'chgname', 'charges_name', 'charge_name', 'chargestitle'].includes(nh)) return true;
      if (c.key === 'chargesAmount' && ['chargesamount', 'chargeamount', 'chgamount', 'charges_amount', 'charge_amount', 'chargesamt'].includes(nh)) return true;
      if (c.key === 'currency' && ['currency', 'currencycode', 'curr'].includes(nh)) return true;
      if (c.key === 'nrc' && ['nrc', 'nric', 'nrcno', 'nrcnumber', 'idnumber', 'idno'].includes(nh)) return true;
      if (c.key === 'kycStatus' && ['kycstatus', 'kyc', 'verificationstatus'].includes(nh)) return true;
      return false;
    });
    if (def) colIndex[def.key] = idx;
  });
  const missing = cols.filter((c) => c.required && !colIndex[c.key]).map((c) => c.header);
  if (missing.length) {
    throw AppError.badRequest(
      `Wrong file format for this import type. Missing column(s): ${missing.join(', ')}`,
      'MISSING_COLUMNS',
    );
  }

  const rows: ParsedRow[] = [];
  sheet.eachRow((row, rowNo) => {
    if (rowNo === 1) return;
    const data: Record<string, string> = {};
    let hasData = false;
    for (const c of cols) {
      const v = colIndex[c.key] ? cellToString(row.getCell(colIndex[c.key]).value) : '';
      data[c.key] = v;
      if (v.trim() !== '') hasData = true;
    }
    // Skip completely blank rows
    if (hasData) {
      rows.push({ rowNo: rowNo - 1, data }); // header is Excel row 1, so first data row is #1
    }
  });
  await yieldEventLoop();
  if (rows.length === 0) throw AppError.badRequest('The file contains no data rows', 'EMPTY_FILE');
  return rows;
}

export function checkRequired(type: ImportType, d: Record<string, string>): string[] {
  return COLUMNS[type].filter((c) => c.required && !d[c.key]).map((c) => `${c.header} is required`);
}

export function checkNumbers(d: Record<string, string>, keys: string[], labels: Record<string, string>): string[] {
  const errs: string[] = [];
  for (const k of keys) {
    if (d[k] !== '' && Number.isNaN(num(d[k]))) errs.push(`${labels[k]} must be a number`);
  }
  return errs;
}

// Per-type validation. `ctx` holds lookups loaded once per request.
