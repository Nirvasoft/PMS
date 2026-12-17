import ExcelJS from 'exceljs';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { billingSchedulesService } from '../billing/billingSchedules.service';
import { chargeTypesService } from '../billing/chargeTypes.service';
import { setScheduleTypeByIds } from '../billing/scheduleType.helper';
import type { Prisma } from '@prisma/client';

const EXPORT_COLUMNS: Partial<ExcelJS.Column>[] = [
  { header: 'Property',   key: 'property',   width: 20 },
  { header: 'Tenant',     key: 'tenant',     width: 20, style: { numFmt: '@' } },
  { header: 'P Unit',     key: 'unitCode',   width: 16 },
  { header: 'Meter Type', key: 'meterType',  width: 16 },
  { header: 'Meter No',   key: 'meterNo',    width: 16, style: { numFmt: '@' } },
  { header: 'Category',   key: 'category',   width: 14 },
  { header: 'Rate',       key: 'rate',       width: 10 },
  { header: 'Start Unit', key: 'startUnit',  width: 12 },
  { header: 'End Unit',   key: 'endUnit',    width: 12 },
  { header: 'Total Unit', key: 'totalUnit',  width: 12 },
  { header: 'Start Date', key: 'startDate',  width: 14, style: { numFmt: 'm/d/yyyy' } },
  { header: 'End Date',   key: 'endDate',    width: 14, style: { numFmt: 'm/d/yyyy' } },
  { header: 'Bill Date',  key: 'billDate',   width: 14, style: { numFmt: 'm/d/yyyy' } },
];

// 'Tenant' (matched by Tenant Code) is optional on import — a blank cell just leaves the
// row's tenantCode unset — so it's not in the required column list.
const REQUIRED_IMPORT_COLUMNS = [
  'meter no', 'p unit', 'meter type', 'category', 'rate',
  'start unit', 'end unit', 'start date', 'end date', 'bill date',
];

// Mirrors client/src/pages/admin/BillingPage/MeterSetupPage.tsx's METER_TYPES/CATEGORIES labels.
const METER_TYPE_LABELS: Record<string, string> = {
  mepe: 'MEPE Meter',
  sub_meter: 'Sub Meter',
  ct_meter: 'CT Meter',
  water_meter: 'Water Meter',
  lighting: 'Lighting',
};

const CATEGORY_LABELS: Record<string, string> = {
  lighting: 'Lighting',
  water: 'Water',
  aircon: 'AirCon',
  aircon_lighting: 'Aircon/Lighting',
  lighting_telenor: 'Lighting(Telenor)',
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

function toDateOnly(d: Date): string {
  return d.toISOString().split('T')[0];
}

function formatMonthYear(d: Date): string {
  return `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function resolveCanonicalTenantCode(t: {
  tenantType?: string | null;
  code?: string | null;
  firstName?: string | null;
}): string {
  const code = (t.code || '').trim();
  const first = (t.firstName || '').trim();
  return t.tenantType === 'company' ? (code || first) : (first || code);
}

/**
 * Formats meter billing schedule description as:
 *   "<ChargeName> @<UnitNo> [<MeterNo>] <Month Year>" (e.g. "MEPE @MB1-OCG9 [SUB-01] April 2026")
 * where Month Year is derived from the record's Start Date.
 */
function buildMeterScheduleDescription(
  chargeName: string,
  unitNumber: string | null | undefined,
  startDate: Date,
  meterNo?: string | null,
): string {
  const cleanCharge = (chargeName || '').trim();
  const cleanUnit = (unitNumber || '').trim();
  const cleanMeter = (meterNo || '').trim();
  const monthYear = formatMonthYear(startDate);
  return [
    cleanCharge,
    cleanUnit ? `@${cleanUnit}` : '',
    cleanMeter ? `[${cleanMeter}]` : '',
    monthYear,
  ].filter(Boolean).join(' ');
}

interface MeterSetupChargeInfo {
  meterNo: string;
  meterType: string;
  maintenanceFee: Prisma.Decimal | number | null;
  chargeTypeId: string | null;
  chargeType: {
    id: string;
    name: string;
    code: string;
    departmentCenterId: string | null;
    costCenterId: string | null;
    glAccountCode: string | null;
  } | null;
}

/**
 * Resolves the recurring meter maintenance fee from Meter Setup.
 * Lighting meters store Total Watt (W) in `maintenanceFee`, so they NEVER incur a meter maintenance fee.
 */
function resolveMeterMaintenanceFee(
  setup: Pick<MeterSetupChargeInfo, 'meterType' | 'maintenanceFee'> | null | undefined,
): number {
  if (!setup) return 0;
  if ((setup.meterType || '').trim().toLowerCase() === 'lighting') return 0;
  const fee = Number(setup.maintenanceFee ?? 0);
  if (!Number.isFinite(fee) || fee <= 0) return 0;
  return Math.round(fee * 100) / 100;
}

async function buildMeterSetupLookup(propertyId: string, companyId: string) {
  const setups = await prisma.meterSetup.findMany({
    where: { propertyId, companyId, isActive: true },
    select: {
      meterNo: true,
      meterType: true,
      maintenanceFee: true,
      chargeTypeId: true,
      chargeType: {
        select: {
          id: true,
          name: true,
          code: true,
          departmentCenterId: true,
          costCenterId: true,
          glAccountCode: true,
        },
      },
    },
    orderBy: [{ updatedAt: 'desc' }],
  });

  const exactMap = new Map<string, MeterSetupChargeInfo>();
  const strippedMap = new Map<string, MeterSetupChargeInfo>();

  const register = (map: Map<string, MeterSetupChargeInfo>, key: string, item: MeterSetupChargeInfo) => {
    if (!key) return;
    const prev = map.get(key);
    // Prefer an entry that actually has a chargeType linked from Meter Setup
    if (!prev || (!prev.chargeTypeId && item.chargeTypeId)) {
      map.set(key, item);
    }
  };

  for (const s of setups) {
    const key = s.meterNo.trim().toLowerCase();
    register(exactMap, key, s);
    const stripped = key.replace(/^0+/, '');
    if (stripped && stripped !== key) {
      register(strippedMap, stripped, s);
    }
  }

  return (meterNo: string): MeterSetupChargeInfo | null => {
    const key = String(meterNo ?? '').trim().toLowerCase();
    if (!key) return null;
    const exact = exactMap.get(key);
    if (exact) return exact;
    const stripped = key.replace(/^0+/, '');
    return stripped ? (strippedMap.get(stripped) ?? null) : null;
  };
}

/** "YYYY-MM-DD" -> a real UTC-midnight Date, so the cell's `m/d/yyyy` numFmt renders it correctly. */
function isoToUtcDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

/**
 * Unwraps ExcelJS cell values — handling formula cells (`{ formula, result }`),
 * rich text (`{ richText: [...] }`), hyperlinks (`{ text, hyperlink }`), and formula errors.
 */
function unwrapCellValue(v: unknown, field: string, rowNumber: number): unknown {
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    if ('error' in obj && obj.error != null) {
      throw AppError.badRequest(
        `Row ${rowNumber}: Excel formula error "${String(obj.error)}" in ${field}`,
        'INVALID_FILE',
      );
    }
    if ('result' in obj) {
      return unwrapCellValue(obj.result, field, rowNumber);
    }
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText.map((part: any) => String(part?.text ?? '')).join('');
    }
    if ('text' in obj) {
      return unwrapCellValue(obj.text, field, rowNumber);
    }
  }
  return v;
}

/**
 * Parses a date cell to a UTC-midnight Date matching its displayed calendar date.
 * Avoids the classic off-by-one bug where `new Date("9/1/2026")` is parsed as local
 * midnight, then shifts to the previous day once read back in UTC (e.g. any TZ ahead
 * of UTC — including Asia/Yangon, where this app runs).
 */
function parseDateCell(raw: unknown, field: string, rowNumber: number): Date {
  const v = unwrapCellValue(raw, field, rowNumber);
  if (v instanceof Date && !isNaN(v.getTime())) {
    // ExcelJS date cells are UTC-based; re-anchor via UTC getters to strip any time-of-day.
    return new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
  }
  if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 2958465) {
    // Excel serial date number (epoch 1899-12-30 in UTC)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    if (!isNaN(d.getTime())) {
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    }
  }
  if (typeof v === 'string' && v.trim()) {
    const s = v.trim();
    const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // M/D/YYYY or MM/DD/YYYY
    if (slash) {
      const [, m, d, y] = slash;
      return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    }
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); // YYYY-MM-DD
    if (iso) {
      const [, y, m, d] = iso;
      return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    }
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) return new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
  }
  throw AppError.badRequest(`Row ${rowNumber}: invalid ${field} "${String(v ?? '')}"`, 'INVALID_FILE');
}

function parseNumberCell(raw: unknown, field: string, rowNumber: number): number {
  const v = unwrapCellValue(raw, field, rowNumber);
  if (typeof v === 'number') {
    if (Number.isFinite(v)) return v;
  } else if (typeof v === 'string') {
    const cleaned = v.replace(/,/g, '').trim();
    if (cleaned !== '') {
      const n = Number(cleaned);
      if (Number.isFinite(n)) return n;
    }
  }
  throw AppError.badRequest(`Row ${rowNumber}: invalid ${field} "${String(v ?? '')}"`, 'INVALID_FILE');
}

/** ELECTRICITY/WATER are the only utility ChargeType codes seeded system-wide (see chargeTypes.service.ts). */
function resolveChargeTypeCode(meterTypeLabel: string, categoryLabel: string): 'WATER' | 'ELECTRICITY' {
  return `${meterTypeLabel} ${categoryLabel}`.toLowerCase().includes('water') ? 'WATER' : 'ELECTRICITY';
}


async function resolveChargeTypeId(companyId: string, code: string): Promise<string | null> {
  const companySpecific = await prisma.chargeType.findFirst({ where: { code, companyId } });
  if (companySpecific) return companySpecific.id;
  const system = await prisma.chargeType.findFirst({ where: { code, companyId: null } });
  return system?.id ?? null;
}

interface FloorControlOptions {
  floorNumber?: number;
  floorScope?: number[] | null;
}

function formatFloorLabel(
  floorNumber: number | null | undefined,
  floorLabel: string | null | undefined,
  floorSetupMap?: Map<number, string>,
): string {
  if (floorLabel && String(floorLabel).trim()) return String(floorLabel).trim();
  if (floorNumber != null) {
    const setupLabel = floorSetupMap?.get(floorNumber);
    if (setupLabel) return setupLabel;
    return `Floor ${floorNumber}`;
  }
  return '';
}

function sanitizeFilenameSegment(text: string): string {
  return text.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Parses & validates an uploaded .xlsx into create-ready rows, shared by preview and import. */
async function parseImportRows(
  propertyId: string,
  companyId: string,
  fileBuffer: Buffer,
  floorOptions: FloorControlOptions = {},
): Promise<Omit<Prisma.MeterRecordListCreateManyInput, 'companyId' | 'propertyId'>[]> {
  const { floorNumber: selectedFloorNumber, floorScope } = floorOptions;
  if (floorScope && selectedFloorNumber !== undefined && !floorScope.includes(selectedFloorNumber)) {
    throw new AppError(403, 'FLOOR_ACCESS_DENIED', 'You do not have access to the selected floor');
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(fileBuffer as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw AppError.badRequest('No worksheet found in the uploaded file', 'INVALID_FILE');

  const colIndex: Record<string, number> = {};
  sheet.getRow(1).eachCell((cell, colNumber) => {
    colIndex[String(unwrapCellValue(cell.value, 'header', 1) ?? '').trim().toLowerCase()] = colNumber;
  });

  const missing = REQUIRED_IMPORT_COLUMNS.filter((c) => !(c in colIndex));
  if (missing.length > 0) {
    throw AppError.badRequest(`Missing column(s): ${missing.join(', ')}`, 'INVALID_FILE');
  }

  const [units, floorSetups, tenants] = await Promise.all([
    prisma.unit.findMany({
      where: { propertyId, deletedAt: null },
      select: { id: true, unitNumber: true, floorNumber: true, floorLabel: true },
    }),
    prisma.floorSetup.findMany({
      where: { propertyId, companyId },
      select: { floorNumber: true, floorLabel: true },
    }),
    prisma.tenant.findMany({
      where: { companyId, deletedAt: null },
      select: { tenantType: true, code: true, firstName: true },
    }),
  ]);
  const floorSetupMap = new Map(floorSetups.map((f) => [f.floorNumber, f.floorLabel.trim()]));
  const unitByCode = new Map(units.map((u) => [u.unitNumber.trim().toLowerCase(), u]));
  const knownCodes = new Map<string, string>();
  const strippedNumericCodes = new Map<string, string | null>();
  const registerCode = (rawKey: string, canonical: string, overwrite = false) => {
    const k = rawKey.trim().toLowerCase();
    if (!k) return;
    if (overwrite || !knownCodes.has(k)) knownCodes.set(k, canonical);
    if (/^\d+$/.test(k)) {
      const stripped = k.replace(/^0+/, '') || '0';
      const existing = strippedNumericCodes.get(stripped);
      if (existing === undefined) strippedNumericCodes.set(stripped, canonical);
      else if (existing !== null && existing.toLowerCase() !== canonical.toLowerCase()) strippedNumericCodes.set(stripped, null);
    }
  };
  for (const t of tenants) {
    const canonical = resolveCanonicalTenantCode(t);
    if (!canonical) continue;
    registerCode(canonical, canonical, true);
    if (t.firstName?.trim()) registerCode(t.firstName, canonical);
    if (t.code?.trim()) registerCode(t.code, canonical);
  }
  const resolveImportedTenantCode = (cellText: string): string | null => {
    const k = cellText.trim().toLowerCase();
    if (!k) return null;
    const exact = knownCodes.get(k);
    if (exact) return exact;
    if (/^\d+$/.test(k)) {
      const stripped = k.replace(/^0+/, '') || '0';
      return strippedNumericCodes.get(stripped) ?? null;
    }
    return null;
  };

  const selectedFloorLabel =
    selectedFloorNumber !== undefined ? formatFloorLabel(selectedFloorNumber, null, floorSetupMap) : '';
  const cell = (row: ExcelJS.Row, name: string, rowNumber: number) =>
    unwrapCellValue(row.getCell(colIndex[name]).value, name, rowNumber);
  const rows: Omit<Prisma.MeterRecordListCreateManyInput, 'companyId' | 'propertyId'>[] = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const meterNo = String(cell(row, 'meter no', rowNumber) ?? '').trim();
    if (!meterNo) return; // skip blank rows

    const unitCode = String(cell(row, 'p unit', rowNumber) ?? '').trim();
    const unit = unitByCode.get(unitCode.toLowerCase());
    const unitId = unit?.id;
    if (!unitId) {
      throw AppError.badRequest(`Row ${rowNumber}: unit "${unitCode}" not found in this property`, 'INVALID_FILE');
    }

    const unitFloorLabel = formatFloorLabel(unit.floorNumber, unit.floorLabel, floorSetupMap) || 'Unassigned floor';
    if (floorScope && floorScope.length > 0) {
      if (unit.floorNumber === null || !floorScope.includes(unit.floorNumber)) {
        throw new AppError(
          403,
          'FLOOR_ACCESS_DENIED',
          `Row ${rowNumber}: unit "${unitCode}" (${unitFloorLabel}) is outside your allowed floor access`,
        );
      }
    }
    if (selectedFloorNumber !== undefined && unit.floorNumber !== selectedFloorNumber) {
      throw AppError.badRequest(
        `Row ${rowNumber}: unit "${unitCode}" (${unitFloorLabel}) does not belong to selected floor "${selectedFloorLabel}"`,
        'FLOOR_MISMATCH',
      );
    }

    let tenantCode: string | null = null;
    if ('tenant' in colIndex) {
      const tenantCodeCell = String(cell(row, 'tenant', rowNumber) ?? '').trim();
      if (tenantCodeCell) {
        const knownCode = resolveImportedTenantCode(tenantCodeCell);
        if (!knownCode) {
          throw AppError.badRequest(`Row ${rowNumber}: tenant "${tenantCodeCell}" not found`, 'INVALID_FILE');
        }
        tenantCode = knownCode;
      }
    }

    const startUnit = parseNumberCell(cell(row, 'start unit', rowNumber), 'Start Unit', rowNumber);
    const endUnit = parseNumberCell(cell(row, 'end unit', rowNumber), 'End Unit', rowNumber);
    if (startUnit < 0) {
      throw AppError.badRequest(`Row ${rowNumber}: Start Unit cannot be negative`, 'INVALID_FILE');
    }
    if (endUnit < 0) {
      throw AppError.badRequest(`Row ${rowNumber}: End Unit cannot be negative`, 'INVALID_FILE');
    }
    if (endUnit < startUnit) {
      throw AppError.badRequest(`Row ${rowNumber}: End Unit cannot be less than Start Unit`, 'INVALID_FILE');
    }

    const rate = parseNumberCell(cell(row, 'rate', rowNumber), 'Rate', rowNumber);
    if (rate < 0) {
      throw AppError.badRequest(`Row ${rowNumber}: Rate cannot be negative`, 'INVALID_FILE');
    }

    const startDate = parseDateCell(cell(row, 'start date', rowNumber), 'Start Date', rowNumber);
    const endDate = parseDateCell(cell(row, 'end date', rowNumber), 'End Date', rowNumber);
    if (endDate < startDate) {
      throw AppError.badRequest(`Row ${rowNumber}: End Date cannot be earlier than Start Date`, 'INVALID_FILE');
    }
    const billDate = parseDateCell(cell(row, 'bill date', rowNumber), 'Bill Date', rowNumber);

    rows.push({
      unitId,
      tenantCode,
      meterNo,
      meterType: String(cell(row, 'meter type', rowNumber) ?? '').trim(),
      category: String(cell(row, 'category', rowNumber) ?? '').trim(),
      rate,
      startUnit,
      endUnit,
      startDate,
      endDate,
      billDate,
    });
  });

  if (rows.length === 0) {
    throw AppError.badRequest('No valid rows found to import', 'INVALID_FILE');
  }

  return rows;
}

class MeterRecordsService {
  /**
   * Lists the floors of a property available to the current user (filtered by Role floor scope).
   */
  async getAvailableFloors(
    propertyId: string,
    companyId: string,
    floorScope?: number[] | null,
  ): Promise<{ floors: Array<{ floorNumber: number; floorLabel: string }>; restricted: boolean }> {
    const [floorSetups, unitFloors] = await Promise.all([
      prisma.floorSetup.findMany({
        where: {
          propertyId,
          companyId,
          ...(floorScope && floorScope.length > 0 ? { floorNumber: { in: floorScope } } : {}),
        },
        select: { floorNumber: true, floorLabel: true },
        orderBy: { floorNumber: 'asc' },
      }),
      prisma.unit.findMany({
        where: {
          propertyId,
          deletedAt: null,
          floorNumber: floorScope && floorScope.length > 0 ? { in: floorScope } : { not: null },
        },
        distinct: ['floorNumber'],
        select: { floorNumber: true, floorLabel: true },
        orderBy: { floorNumber: 'asc' },
      }),
    ]);

    const floorMap = new Map<number, string>();
    for (const f of floorSetups) {
      floorMap.set(f.floorNumber, f.floorLabel.trim() || `Floor ${f.floorNumber}`);
    }
    for (const u of unitFloors) {
      if (u.floorNumber != null && !floorMap.has(u.floorNumber)) {
        floorMap.set(u.floorNumber, (u.floorLabel || '').trim() || `Floor ${u.floorNumber}`);
      }
    }

    const floors = Array.from(floorMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([floorNumber, floorLabel]) => ({ floorNumber, floorLabel }));

    return {
      floors,
      restricted: Boolean(floorScope && floorScope.length > 0),
    };
  }

  /**
   * Generates a fill-in-the-blanks billing sheet for the given cycle: one row per active
   * Meter Setup entry, with Property/Tenant/Meter No/P Unit/Meter Type/Category/Rate pre-filled
   * from Meter Setup (and the unit/tenant it's assigned to), Start/End Unit defaulted to 0,
   * Start/End Date left blank, and Bill Date stamped with the chosen cycle date — ready for
   * the user to fill in readings and dates, then re-import via importExcel().
   * Supports optional Floor filtering (`floorNumber`) and Role floor scoping (`floorScope`).
   */
  async exportTemplate(
    propertyId: string,
    companyId: string,
    billDate: string,
    occupiedOnly = false,
    floorOptions: FloorControlOptions = {},
  ): Promise<{ buffer: Buffer; filename: string }> {
    const { floorNumber: selectedFloorNumber, floorScope } = floorOptions;
    if (floorScope && selectedFloorNumber !== undefined && !floorScope.includes(selectedFloorNumber)) {
      throw new AppError(403, 'FLOOR_ACCESS_DENIED', 'You do not have access to the selected floor');
    }
    const effectiveFloors: number[] | null =
      selectedFloorNumber !== undefined
        ? [selectedFloorNumber]
        : floorScope && floorScope.length > 0
          ? floorScope
          : null;
    const effectiveFloorSet = effectiveFloors ? new Set(effectiveFloors) : null;

    const property = await prisma.property.findFirst({
      where: { id: propertyId, companyId },
      select: { code: true, name: true },
    });
    if (!property) throw AppError.notFound('Property');

    const targetBillDate = isoToUtcDate(billDate);

    // Batch-load required data in parallel and exclude lighting meters, which are auto-billed via lease schedules.
    const [meterSetups, allUtilityMeters, activeLeases, allPrevRecords, floorSetups] = await Promise.all([
      prisma.meterSetup.findMany({
        where: { propertyId, companyId, isActive: true, meterType: { not: 'lighting' } },
        include: { floor: { select: { floorNumber: true, floorLabel: true } } },
        orderBy: { meterNo: 'asc' },
      }),
      prisma.utilityMeter.findMany({
        where: {
          propertyId,
          isActive: true,
          unit: { deletedAt: null },
        },
        select: {
          id: true,
          unitId: true,
          meterSerialNo: true,
          lastReading: true,
          unit: { select: { unitNumber: true, floorNumber: true, floorLabel: true } },
        },
      }),
      prisma.lease.findMany({
        where: { propertyId, companyId, status: 'active', deletedAt: null },
        select: {
          unitId: true,
          tenant: { select: { code: true, firstName: true, tenantType: true } },
        },
        orderBy: { startDate: 'desc' },
      }),
      prisma.meterRecordList.findMany({
        where: { companyId, propertyId },
        orderBy: [{ endDate: 'desc' }, { billDate: 'desc' }, { createdAt: 'desc' }],
        select: { meterNo: true, unitId: true, endUnit: true, billDate: true },
      }),
      prisma.floorSetup.findMany({
        where: { propertyId, companyId },
        select: { floorNumber: true, floorLabel: true },
      }),
    ]);

    const floorSetupMap = new Map(floorSetups.map((f) => [f.floorNumber, f.floorLabel.trim()]));


    type UtilityEntry = (typeof allUtilityMeters)[number];
    const utilityByKey = new Map<string, UtilityEntry[]>();
    const addUtilityKey = (key: string, entry: UtilityEntry) => {
      if (!key) return;
      let list = utilityByKey.get(key);
      if (!list) {
        list = [];
        utilityByKey.set(key, list);
      }
      if (!list.some((existing) => existing.id === entry.id)) {
        list.push(entry);
      }
    };
    for (const um of allUtilityMeters) {
      const serial = (um.meterSerialNo || '').trim().toLowerCase();
      if (!serial) continue;
      addUtilityKey(serial, um);
      const sepIdx = serial.indexOf('::');
      if (sepIdx > 0) {
        addUtilityKey(serial.slice(0, sepIdx).trim(), um);
      }
    }

    // Map unitId -> active lease tenant code (first seen = latest startDate)
    const activeTenantByUnit = new Map<string, string>();
    for (const l of activeLeases) {
      if (activeTenantByUnit.has(l.unitId)) continue;
      const tenantCode = l.tenant ? resolveCanonicalTenantCode(l.tenant) : '';
      activeTenantByUnit.set(l.unitId, tenantCode);
    }

    // Map (meterNo + unitId) and (meterNo) -> latest previous End Unit
    // Prefer records with billDate <= targetBillDate; fall back to any record.
    const prevEndLteByMeterUnit = new Map<string, number>();
    const prevEndAnyByMeterUnit = new Map<string, number>();
    const prevEndLteByMeter = new Map<string, number>();
    const prevEndAnyByMeter = new Map<string, number>();
    for (const rec of allPrevRecords) {
      const mKey = (rec.meterNo || '').trim().toLowerCase();
      if (!mKey) continue;
      const endVal = rec.endUnit.toNumber();
      const muKey = `${mKey}|${rec.unitId}`;
      const isLte = rec.billDate <= targetBillDate;
      if (!prevEndAnyByMeterUnit.has(muKey)) prevEndAnyByMeterUnit.set(muKey, endVal);
      if (!prevEndAnyByMeter.has(mKey)) prevEndAnyByMeter.set(mKey, endVal);
      if (isLte) {
        if (!prevEndLteByMeterUnit.has(muKey)) prevEndLteByMeterUnit.set(muKey, endVal);
        if (!prevEndLteByMeter.has(mKey)) prevEndLteByMeter.set(mKey, endVal);
      }
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'NirvaSoft PMS';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Meter Records');
    sheet.columns = EXPORT_COLUMNS;
    sheet.getRow(1).font = { bold: true };

    for (const m of meterSetups) {
      const trimmedMeterNo = m.meterNo.trim();
      const meterKey = trimmedMeterNo.toLowerCase();
      const matchedUtilityMeters = meterKey ? (utilityByKey.get(meterKey) ?? []) : [];

      const rowsToEmit: Array<UtilityEntry | null> = matchedUtilityMeters.length > 0 ? matchedUtilityMeters : [null];
      for (const utilityMeter of rowsToEmit) {
        // Apply Floor filter / Role floor scope:
        // - Assigned meter: controlled by its assigned unit's floorNumber
        // - Unassigned meter (All Rooms): controlled by meterSetup.floor.floorNumber
        if (effectiveFloorSet) {
          const rowFloorNumber = utilityMeter
            ? (utilityMeter.unit?.floorNumber ?? null)
            : (m.floor?.floorNumber ?? null);
          if (rowFloorNumber === null || !effectiveFloorSet.has(rowFloorNumber)) {
            continue;
          }
        }

        let unitCode = '';
        let tenant = '';
        let hasActiveLease = false;
        if (utilityMeter) {
          unitCode = utilityMeter.unit?.unitNumber ?? '';
          if (activeTenantByUnit.has(utilityMeter.unitId)) {
            hasActiveLease = true;
            tenant = activeTenantByUnit.get(utilityMeter.unitId) ?? '';
          }
        }

        // Skip meters on unoccupied units when occupiedOnly is requested.
        if (occupiedOnly && !hasActiveLease) continue;

        let prevEnd: number | undefined;
        if (meterKey) {
          if (utilityMeter) {
            const muKey = `${meterKey}|${utilityMeter.unitId}`;
            prevEnd = prevEndLteByMeterUnit.get(muKey) ?? prevEndAnyByMeterUnit.get(muKey);
          } else {
            prevEnd = prevEndLteByMeter.get(meterKey) ?? prevEndAnyByMeter.get(meterKey);
          }
        }

        const startUnit =
          prevEnd !== undefined
            ? prevEnd
            : utilityMeter?.lastReading
              ? utilityMeter.lastReading.toNumber()
              : 0;

        sheet.addRow({
          property: property.name,
          tenant,
          unitCode,
          meterType: METER_TYPE_LABELS[m.meterType] || m.meterType,
          meterNo: m.meterNo,
          category: CATEGORY_LABELS[m.category] || m.category,
          rate: m.rate ? m.rate.toNumber() : 0,
          startUnit,
          endUnit: 0,
          totalUnit: 0,
          startDate: '',
          endDate: '',
          billDate: targetBillDate,
        });
      }
    }

    // Data validation: Start/End Date must be real dates, and End Unit must exceed Start
    // Unit on the same row. Applied a few hundred rows past the generated data too, so
    // rows the user adds manually for extra meters stay validated.
    // Column layout (1-indexed): A=Property B=Tenant C=P Unit D=Meter Type E=Meter No
    //   F=Category G=Rate H=Start Unit I=End Unit J=Total Unit K=Start Date L=End Date M=Bill Date
    const lastRow = Math.max(sheet.rowCount, 2) + 200;
    for (let row = 2; row <= lastRow; row++) {
      const dateRule: ExcelJS.DataValidation = {
        type: 'date', operator: 'between', allowBlank: true,
        showErrorMessage: true, errorStyle: 'error',
        errorTitle: 'Invalid Date', error: 'Please enter a valid date.',
        formulae: [new Date(Date.UTC(2000, 0, 1)), new Date(Date.UTC(2099, 11, 31))],
      };
      sheet.getCell(`K${row}`).dataValidation = dateRule; // Start Date
      sheet.getCell(`L${row}`).dataValidation = dateRule; // End Date
      sheet.getCell(`I${row}`).dataValidation = {         // End Unit >= Start Unit (0 usage allowed)
        type: 'decimal', operator: 'greaterThanOrEqual', allowBlank: true,
        showErrorMessage: true, errorStyle: 'error',
        errorTitle: 'Invalid End Unit', error: 'End Unit cannot be less than Start Unit.',
        formulae: [`H${row}`],
      };
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    const floorPart =
      selectedFloorNumber !== undefined
        ? `-${sanitizeFilenameSegment(formatFloorLabel(selectedFloorNumber, null, floorSetupMap)) || `Floor-${selectedFloorNumber}`}`
        : '';
    return {
      buffer: Buffer.from(arrayBuffer),
      filename: `meter-records-${property.code || property.name || propertyId}${floorPart}-${billDate}.xlsx`,
    };
  }

  /**
   * Parses an uploaded .xlsx without writing anything, so the client can show the rows as a
   * preview before the user confirms the import. Resolves each row's current tenant, floor, and
   * whether it's billable, mirroring exactly what importExcel() would do.
   */
  async previewExcel(
    propertyId: string,
    companyId: string,
    fileBuffer: Buffer,
    floorOptions: FloorControlOptions = {},
  ) {
    const rows = await parseImportRows(propertyId, companyId, fileBuffer, floorOptions);
    const [findMeterSetup, existingMeterSchedules, propertyUnits, floorSetups, activeLeases] = await Promise.all([
      buildMeterSetupLookup(propertyId, companyId),
      prisma.billingSchedule.findMany({
        where: {
          companyId,
          propertyId,
          meterNo: { not: null },
          status: { in: ['active', 'confirmed', 'paused'] },
        },
        select: { id: true, meterNo: true, status: true, startDate: true, endDate: true },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.unit.findMany({
        where: { propertyId },
        select: { id: true, unitNumber: true, floorNumber: true, floorLabel: true },
      }),
      prisma.floorSetup.findMany({
        where: { propertyId, companyId },
        select: { floorNumber: true, floorLabel: true },
      }),
      prisma.lease.findMany({
        where: { propertyId, companyId, status: 'active', deletedAt: null },
        orderBy: { startDate: 'desc' },
        select: {
          unitId: true,
          tenantId: true,
          tenant: { select: { tenantType: true, code: true, firstName: true } },
        },
      }),
    ]);

    const floorSetupMap = new Map(floorSetups.map((f) => [f.floorNumber, f.floorLabel.trim()]));
    const unitById = new Map(propertyUnits.map((u) => [u.id, u]));
    const activeLeaseByUnit = new Map<string, (typeof activeLeases)[number]>();
    for (const l of activeLeases) {
      if (!activeLeaseByUnit.has(l.unitId)) {
        activeLeaseByUnit.set(l.unitId, l);
      }
    }

    const unbilledExactMap = new Map<string, (typeof existingMeterSchedules)[number]>();
    const unbilledStrippedMap = new Map<string, (typeof existingMeterSchedules)[number]>();
    for (const s of existingMeterSchedules) {
      const key = (s.meterNo || '').trim().toLowerCase();
      if (!key) continue;
      if (!unbilledExactMap.has(key)) unbilledExactMap.set(key, s);
      const stripped = key.replace(/^0+/, '');
      if (stripped && stripped !== key && !unbilledStrippedMap.has(stripped)) {
        unbilledStrippedMap.set(stripped, s);
      }
    }
    const findUnbilledSchedule = (meterNo: string) => {
      const key = String(meterNo ?? '').trim().toLowerCase();
      if (!key) return null;
      const exact = unbilledExactMap.get(key);
      if (exact) return exact;
      const stripped = key.replace(/^0+/, '');
      return stripped ? (unbilledStrippedMap.get(stripped) ?? null) : null;
    };

    return rows.map((r) => {
      const unit = unitById.get(r.unitId as string);
      const lease = activeLeaseByUnit.get(r.unitId as string);
      const meterSetup = findMeterSetup(r.meterNo);
      const canonicalMeterNo = (meterSetup?.meterNo || String(r.meterNo ?? '')).trim();
      const maintenanceFee = resolveMeterMaintenanceFee(meterSetup);

      // Show the sheet's own Tenant Code; fall back to the unit's currently active lease's
      // tenant when the cell was left blank (informational only — not what gets stored).
      let tenant = (r.tenantCode as string | null) ?? '';
      if (!tenant && lease?.tenant) {
        tenant = resolveCanonicalTenantCode(lease.tenant);
      }

      const startDate = r.startDate as Date;
      const endDate = r.endDate as Date;
      const quantity = Number(r.endUnit) - Number(r.startUnit);
      const zeroUsage = quantity === 0;
      const zeroUsageMaintOnly = zeroUsage && maintenanceFee > 0;
      const chargeName = zeroUsageMaintOnly
        ? 'Meter Maintenance Fee'
        : meterSetup?.chargeType?.name || resolveChargeTypeCode(r.meterType, r.category);
      const unbilled = findUnbilledSchedule(canonicalMeterNo) ?? findUnbilledSchedule(r.meterNo);
      let unbilledConflict: string | null = null;
      if (unbilled) {
        const samePeriod =
          toDateOnly(unbilled.startDate) === toDateOnly(startDate) &&
          Boolean(unbilled.endDate && toDateOnly(unbilled.endDate) === toDateOnly(endDate));
        if (!samePeriod) {
          unbilledConflict = `Unbilled ${unbilled.status} schedule exists (${toDateOnly(unbilled.startDate)} to ${unbilled.endDate ? toDateOnly(unbilled.endDate) : '—'}) — bill or cancel it first`;
        }
      }

      return {
        meterNo: r.meterNo,
        unitCode: unit?.unitNumber ?? '',
        floorNumber: unit?.floorNumber ?? null,
        floor: formatFloorLabel(unit?.floorNumber, unit?.floorLabel, floorSetupMap),
        meterType: r.meterType,
        category: r.category,
        chargeTypeName: chargeName,
        description: buildMeterScheduleDescription(chargeName, unit?.unitNumber ?? '', startDate, canonicalMeterNo),
        rate: Number(r.rate),
        maintenanceFee,
        startUnit: Number(r.startUnit),
        endUnit: Number(r.endUnit),
        quantity,
        startDate: toDateOnly(startDate),
        endDate: toDateOnly(endDate),
        billDate: toDateOnly(r.billDate as Date),
        tenant,
        willBill: Boolean(lease?.tenantId) && !unbilledConflict && (!zeroUsage || maintenanceFee > 0),
        zeroUsage,
        unbilledConflict,
      };
    });
  }

  /**
   * Bulk-appends rows from an uploaded .xlsx (columns matching the Export layout) into the
   * meter_record_list audit log — never surfaced in any UI list — and, for each row whose
   * unit currently has an active tenant, binds it to a one-off BillingSchedule (quantity =
   * End Unit - Start Unit, amount = rate) so it flows into the normal invoicing
   * cycle. If an unbilled (active/confirmed/paused) schedule already exists for that meter
   * covering a different period, the new-period row is skipped with a warning so the
   * unbilled previous month is never overwritten.
   */
  async importExcel(
    propertyId: string,
    companyId: string,
    userId: string,
    fileBuffer: Buffer,
    floorOptions: FloorControlOptions = {},
  ): Promise<{
    imported: number;
    updated: number;
    billingSchedulesCreated: number;
    billingSchedulesUpdated: number;
    skipped: number;
    zeroUsageSkipped: number;
    duplicatesSkipped: number;
    unbilledSkipped: number;
    unbilledWarnings: string[];
  }> {
    const property = await prisma.property.findFirst({ where: { id: propertyId, companyId } });
    if (!property) throw AppError.notFound('Property');

    const parsedRows = await parseImportRows(propertyId, companyId, fileBuffer, floorOptions);

    const [
      findMeterSetup,
      propertyUnits,
      existingHistory,
      existingMeterSchedules,
      activeLeases,
      fallbackChargeTypes,
      activeGlAccounts,
    ] = await Promise.all([
      buildMeterSetupLookup(propertyId, companyId),
      prisma.unit.findMany({ where: { propertyId }, select: { id: true, unitNumber: true } }),
      prisma.meterRecordList.findMany({
        where: { companyId, propertyId },
        select: {
          id: true,
          unitId: true,
          tenantCode: true,
          meterNo: true,
          meterType: true,
          category: true,
          rate: true,
          startUnit: true,
          endUnit: true,
          startDate: true,
          endDate: true,
          billDate: true,
        },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.billingSchedule.findMany({
        where: {
          companyId,
          propertyId,
          meterNo: { not: null },
          status: { not: 'cancelled' },
        },
        select: {
          id: true,
          unitId: true,
          chargeTypeId: true,
          meterNo: true,
          status: true,
          amount: true,
          quantity: true,
          startDate: true,
          endDate: true,
          nextBillingDate: true,
        },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      }),
      prisma.lease.findMany({
        where: { propertyId, companyId, status: 'active', deletedAt: null },
        orderBy: { startDate: 'desc' },
        select: { id: true, unitId: true, tenantId: true },
      }),
      prisma.chargeType.findMany({
        where: {
          code: { in: ['WATER', 'ELECTRICITY'] },
          OR: [{ companyId }, { companyId: null }],
        },
        select: {
          id: true,
          companyId: true,
          name: true,
          code: true,
          departmentCenterId: true,
          costCenterId: true,
          glAccountCode: true,
        },
      }),
      prisma.glAccount.findMany({
        where: {
          companyId,
          isActive: true,
          OR: [{ propertyId }, { propertyId: null }],
        },
        orderBy: { propertyId: 'asc' },
        select: { code: true, propertyId: true, departmentCenterId: true, costCenterId: true },
      }),
    ]);

    const unitNumberById = new Map(propertyUnits.map((u) => [u.id, u.unitNumber]));
    const activeLeaseByUnit = new Map<string, { id: string; tenantId: string }>();
    for (const l of activeLeases) {
      if (!activeLeaseByUnit.has(l.unitId)) {
        activeLeaseByUnit.set(l.unitId, { id: l.id, tenantId: l.tenantId });
      }
    }
    type FallbackChargeType = (typeof fallbackChargeTypes)[number];
    const fallbackChargeTypeByCode = new Map<string, FallbackChargeType>();
    for (const ct of fallbackChargeTypes) {
      const codeKey = ct.code.toUpperCase();
      const prev = fallbackChargeTypeByCode.get(codeKey);
      // Prefer company-specific over system-wide (companyId: null)
      if (!prev || (!prev.companyId && ct.companyId)) {
        fallbackChargeTypeByCode.set(codeKey, ct);
      }
    }
    const glCentersByCode = new Map<string, { departmentCenterId: string | null; costCenterId: string | null }>();
    for (const gl of activeGlAccounts) {
      const k = gl.code.trim();
      if (!k) continue;
      // Property-specific row wins over company-wide (propertyId: null)
      if (!glCentersByCode.has(k) || gl.propertyId === propertyId) {
        glCentersByCode.set(k, {
          departmentCenterId: gl.departmentCenterId,
          costCenterId: gl.costCenterId,
        });
      }
    }
    const leaseFallbackCentersCache = new Map<string, { departmentCenterId: string | null; costCenterId: string | null }>();
    const canonicalMeterNoFor = (raw: string): string => {
      const setup = findMeterSetup(raw);
      return (setup?.meterNo || String(raw ?? '')).trim();
    };

    // Index existing non-cancelled meter billing schedules by meterNo (exact + leading-zero tolerant)
    // BEFORE inserting history so rows blocked by an unbilled previous period are never persisted.
    type TrackedSchedule = {
      id: string;
      unitId: string | null;
      chargeTypeId: string;
      meterNo: string;
      status: string;
      amount: number;
      quantity: number;
      startDate: Date;
      endDate: Date | null;
      nextBillingDate: Date | null;
    };
    const schedExactMap = new Map<string, TrackedSchedule>();
    const schedStrippedMap = new Map<string, TrackedSchedule>();
    const registerTrackedSchedule = (s: TrackedSchedule, overwrite = false) => {
      const key = s.meterNo.trim().toLowerCase();
      if (!key) return;
      if (overwrite || !schedExactMap.has(key)) schedExactMap.set(key, s);
      const stripped = key.replace(/^0+/, '');
      if (stripped && stripped !== key && (overwrite || !schedStrippedMap.has(stripped))) {
        schedStrippedMap.set(stripped, s);
      }
    };
    for (const s of existingMeterSchedules) {
      if (s.meterNo) {
        registerTrackedSchedule({
          id: s.id,
          unitId: s.unitId,
          chargeTypeId: s.chargeTypeId,
          meterNo: s.meterNo,
          status: s.status,
          amount: Number(s.amount),
          quantity: Number(s.quantity),
          startDate: s.startDate,
          endDate: s.endDate,
          nextBillingDate: s.nextBillingDate,
        });
      }
    }
    const findExistingMeterSchedule = (meterNo: string): TrackedSchedule | null => {
      const key = String(meterNo ?? '').trim().toLowerCase();
      if (!key) return null;
      const exact = schedExactMap.get(key);
      if (exact) return exact;
      const stripped = key.replace(/^0+/, '');
      return stripped ? (schedStrippedMap.get(stripped) ?? null) : null;
    };

    // Index existing meter_record_list rows by Meter No + Start Date + End Date.
    // - If a period is already billed (schedule status === 'completed'), lock BOTH history & schedule.
    // - If a period is still unbilled (active/confirmed/paused or no schedule yet) and values changed
    //   (correction re-import), update BOTH meter_record_list and billing_schedules in sync.
    const dupeKey = (meterNo: string, startDate: Date, endDate: Date) =>
      `${canonicalMeterNoFor(meterNo).toLowerCase()}|${toDateOnly(startDate)}|${toDateOnly(endDate)}`;
    type ExistingHistoryRow = (typeof existingHistory)[number];
    const existingHistoryMap = new Map<string, ExistingHistoryRow>();
    for (const e of existingHistory) {
      const k = dupeKey(e.meterNo, e.startDate, e.endDate);
      if (!existingHistoryMap.has(k)) {
        existingHistoryMap.set(k, e);
      }
    }

    const seenInSheet = new Set<string>();
    let duplicatesSkipped = 0;
    let updatedHistoryCount = 0;
    let unbilledSkipped = 0;
    const unbilledWarnings: string[] = [];
    const newHistoryRows: Prisma.MeterRecordListCreateManyInput[] = [];
    const historyRowsToUpdate: Array<{
      id: string;
      row: Omit<Prisma.MeterRecordListCreateManyInput, 'companyId' | 'propertyId'>;
    }> = [];
    const unchangedDuplicateRows: Array<Omit<Prisma.MeterRecordListCreateManyInput, 'companyId' | 'propertyId'>> = [];

    for (const r of parsedRows) {
      const canonicalNo = canonicalMeterNoFor(r.meterNo as string);
      const rowStart = r.startDate as Date;
      const rowEnd = r.endDate as Date;

      // Guard: if this meter already has an unbilled schedule for a DIFFERENT period,
      // skip/block importing the new period so the unbilled previous period is never overwritten.
      const existingSched =
        findExistingMeterSchedule(canonicalNo) ?? findExistingMeterSchedule(r.meterNo as string);
      if (existingSched && ['active', 'confirmed', 'paused'].includes(existingSched.status)) {
        const samePeriod =
          toDateOnly(existingSched.startDate) === toDateOnly(rowStart) &&
          Boolean(existingSched.endDate && toDateOnly(existingSched.endDate) === toDateOnly(rowEnd));
        if (!samePeriod) {
          unbilledSkipped++;
          const unitNo = unitNumberById.get(r.unitId as string) ?? '';
          unbilledWarnings.push(
            `Meter ${canonicalNo}${unitNo ? ` (${unitNo})` : ''}: unbilled ${existingSched.status} schedule (${toDateOnly(existingSched.startDate)} to ${existingSched.endDate ? toDateOnly(existingSched.endDate) : '—'}) — bill or cancel it before importing ${toDateOnly(rowStart)} to ${toDateOnly(rowEnd)}`,
          );
          continue;
        }
      }

      const key = dupeKey(r.meterNo as string, rowStart, rowEnd);
      if (seenInSheet.has(key)) {
        duplicatesSkipped++;
        continue;
      }
      seenInSheet.add(key);

      const prevHist = existingHistoryMap.get(key);
      if (prevHist) {
        // Already billed/completed period: lock both history and schedule
        if (existingSched && existingSched.status === 'completed') {
          duplicatesSkipped++;
          continue;
        }

        const histChanged =
          prevHist.unitId !== (r.unitId as string) ||
          (prevHist.tenantCode ?? null) !== ((r.tenantCode as string | null) ?? null) ||
          prevHist.meterType !== (r.meterType as string) ||
          prevHist.category !== (r.category as string) ||
          Number(prevHist.rate) !== Number(r.rate) ||
          Number(prevHist.startUnit) !== Number(r.startUnit) ||
          Number(prevHist.endUnit) !== Number(r.endUnit) ||
          toDateOnly(prevHist.billDate) !== toDateOnly(r.billDate as Date);

        if (histChanged) {
          historyRowsToUpdate.push({ id: prevHist.id, row: r });
        } else {
          duplicatesSkipped++;
          unchangedDuplicateRows.push(r);
        }
      } else {
        newHistoryRows.push({ ...r, companyId, propertyId });
      }
    }

    if (newHistoryRows.length > 0) {
      await prisma.meterRecordList.createMany({ data: newHistoryRows });
    }
    if (historyRowsToUpdate.length > 0) {
      await prisma.$transaction(
        historyRowsToUpdate.map(({ id, row }) =>
          prisma.meterRecordList.update({
            where: { id },
            data: {
              unitId: row.unitId as string,
              tenantCode: (row.tenantCode as string | null) ?? null,
              meterNo: row.meterNo as string,
              meterType: row.meterType as string,
              category: row.category as string,
              rate: Number(row.rate),
              startUnit: Number(row.startUnit),
              endUnit: Number(row.endUnit),
              startDate: row.startDate as Date,
              endDate: row.endDate as Date,
              billDate: row.billDate as Date,
            },
          }),
        ),
      );
      updatedHistoryCount = historyRowsToUpdate.length;
    }

    let billingSchedulesCreated = 0;
    let billingSchedulesUpdated = 0;
    let skipped = 0;
    let zeroUsageSkipped = 0;

    // Ensure current_bill_* columns exist once before the update loop
    try {
      await billingSchedulesService.ensureBillPeriodColumns();
    } catch (_e) {}

    const scheduleRows: Array<{
      row: Omit<Prisma.MeterRecordListCreateManyInput, 'companyId' | 'propertyId'>;
      mode: 'new' | 'updated' | 'unchanged_duplicate';
    }> = [
      ...newHistoryRows.map((row) => ({ row, mode: 'new' as const })),
      ...historyRowsToUpdate.map(({ row }) => ({ row, mode: 'updated' as const })),
      ...unchangedDuplicateRows.map((row) => ({ row, mode: 'unchanged_duplicate' as const })),
    ];

    let meterMaintenanceChargeTypePromise: Promise<{
      id: string;
      name: string;
      code: string;
      departmentCenterId: string | null;
      costCenterId: string | null;
      glAccountCode: string | null;
    }> | null = null;
    const getMeterMaintenanceChargeType = () => {
      if (!meterMaintenanceChargeTypePromise) {
        meterMaintenanceChargeTypePromise = chargeTypesService.ensureMeterMaintenanceChargeType(
          companyId,
          propertyId,
        );
      }
      return meterMaintenanceChargeTypePromise;
    };

    for (const { row: r, mode } of scheduleRows) {
      const isDuplicateHistory = mode !== 'new';
      const meterType = r.meterType as string;
      const category = r.category as string;
      const meterSetup = findMeterSetup(r.meterNo);
      const canonicalMeterNo = (meterSetup?.meterNo || String(r.meterNo ?? '')).trim();
      const maintenanceFee = resolveMeterMaintenanceFee(meterSetup);
      const quantity = Number(r.endUnit) - Number(r.startUnit);
      const startDate = r.startDate as Date;
      const endDate = r.endDate as Date;
      const billDate = r.billDate as Date;

      const existingSchedule =
        findExistingMeterSchedule(canonicalMeterNo) ?? findExistingMeterSchedule(r.meterNo);

      // Zero usage (End Unit === Start Unit) WITH no meter maintenance fee:
      // already recorded in meter_record_list history above; never create a 0-amount Billing Schedule.
      // If an unbilled same-period schedule existed (e.g. corrected down to 0 usage), cancel it cleanly.
      // When maintenanceFee > 0, we STILL create/update a METER_MAINTENANCE billing schedule.
      if (quantity === 0 && maintenanceFee === 0) {
        if (
          existingSchedule &&
          ['active', 'confirmed', 'paused'].includes(existingSchedule.status) &&
          toDateOnly(existingSchedule.startDate) === toDateOnly(startDate) &&
          Boolean(existingSchedule.endDate && toDateOnly(existingSchedule.endDate) === toDateOnly(endDate))
        ) {
          await prisma.billingSchedule.update({
            where: { id: existingSchedule.id },
            data: { status: 'cancelled', nextBillingDate: null },
          });
          try {
            await prisma.$executeRaw`
              UPDATE "billing_schedules"
              SET "current_bill_start_date" = NULL, "current_bill_end_date" = NULL
              WHERE "id" = ${existingSchedule.id}::uuid
            `;
          } catch (_e) {}
          registerTrackedSchedule({ ...existingSchedule, status: 'cancelled', nextBillingDate: null }, true);
          billingSchedulesUpdated++;
        }
        if (mode !== 'unchanged_duplicate') {
          zeroUsageSkipped++;
        }
        continue;
      }

      const lease = activeLeaseByUnit.get(r.unitId as string);
      if (!lease) {
        if (!isDuplicateHistory) skipped++;
        continue;
      }

      const isZeroUsageMaintOnly = quantity === 0 && maintenanceFee > 0;
      let chargeTypeId: string | null = null;
      let chargeType: {
        id: string;
        name: string;
        code: string;
        departmentCenterId: string | null;
        costCenterId: string | null;
        glAccountCode: string | null;
      } | null = null;
      let scheduleAmount: number;
      let scheduleQuantity: number;

      if (isZeroUsageMaintOnly) {
        const maintCt = await getMeterMaintenanceChargeType();
        chargeTypeId = maintCt.id;
        chargeType = maintCt;
        scheduleAmount = maintenanceFee;
        scheduleQuantity = 1;
      } else {
        const fallbackCt = fallbackChargeTypeByCode.get(resolveChargeTypeCode(meterType, category));
        chargeTypeId = meterSetup?.chargeTypeId || fallbackCt?.id || null;

        if (!chargeTypeId) {
          if (!isDuplicateHistory) skipped++;
          continue;
        }

        chargeType =
          meterSetup?.chargeType && meterSetup.chargeType.id === chargeTypeId
            ? meterSetup.chargeType
            : fallbackCt && fallbackCt.id === chargeTypeId
              ? fallbackCt
              : await prisma.chargeType.findUnique({
                  where: { id: chargeTypeId },
                  select: { id: true, name: true, code: true, departmentCenterId: true, costCenterId: true, glAccountCode: true },
                });
        scheduleAmount = Number(r.rate);
        scheduleQuantity = quantity;
      }

      let departmentCenterId = chargeType?.departmentCenterId ?? null;
      let costCenterId = chargeType?.costCenterId ?? null;
      if ((!departmentCenterId || !costCenterId) && chargeType?.glAccountCode?.trim()) {
        const glAccount = glCentersByCode.get(chargeType.glAccountCode.trim());
        departmentCenterId = departmentCenterId || glAccount?.departmentCenterId || null;
        costCenterId = costCenterId || glAccount?.costCenterId || null;
      }
      if (!departmentCenterId || !costCenterId) {
        let fallbackCenters = leaseFallbackCentersCache.get(lease.id);
        if (!fallbackCenters) {
          const fallbackSchedule = await prisma.billingSchedule.findFirst({
            where: {
              leaseId: lease.id,
              departmentCenterId: { not: null },
              costCenterId: { not: null },
            },
            select: { departmentCenterId: true, costCenterId: true },
          });
          fallbackCenters = {
            departmentCenterId: fallbackSchedule?.departmentCenterId || null,
            costCenterId: fallbackSchedule?.costCenterId || null,
          };
          leaseFallbackCentersCache.set(lease.id, fallbackCenters);
        }
        departmentCenterId = departmentCenterId || fallbackCenters.departmentCenterId;
        costCenterId = costCenterId || fallbackCenters.costCenterId;
      }

      const unitNumber = unitNumberById.get(r.unitId as string) ?? '';
      const chargeName = chargeType?.name || (isZeroUsageMaintOnly ? 'Meter Maintenance Fee' : meterType);
      const description = buildMeterScheduleDescription(chargeName, unitNumber, startDate, canonicalMeterNo);

      if (existingSchedule && existingSchedule.status !== 'cancelled') {
        if (isDuplicateHistory) {
          // For re-imports of an already-recorded period:
          // - Never re-open a schedule already invoiced/completed
          // - Only update when the schedule still represents this same unbilled period
          const samePeriod =
            toDateOnly(existingSchedule.startDate) === toDateOnly(startDate) &&
            Boolean(existingSchedule.endDate && toDateOnly(existingSchedule.endDate) === toDateOnly(endDate));
          if (existingSchedule.status === 'completed' || !samePeriod) {
            continue;
          }
          // If history was unchanged AND schedule already has identical values, skip cleanly
          if (
            mode === 'unchanged_duplicate' &&
            existingSchedule.unitId === (r.unitId as string) &&
            existingSchedule.chargeTypeId === chargeTypeId &&
            existingSchedule.amount === scheduleAmount &&
            existingSchedule.quantity === scheduleQuantity &&
            existingSchedule.nextBillingDate &&
            toDateOnly(existingSchedule.nextBillingDate) === toDateOnly(billDate)
          ) {
            continue;
          }
        }

        const updated = await prisma.billingSchedule.update({
          where: { id: existingSchedule.id },
          data: {
            unitId: r.unitId as string,
            tenantId: lease.tenantId,
            leaseId: lease.id,
            departmentCenterId,
            costCenterId,
            chargeTypeId,
            meterNo: canonicalMeterNo,
            description,
            amount: scheduleAmount,
            quantity: scheduleQuantity,
            currency: property.currency,
            billingCycle: 'monthly',
            billingDay: property.billingDay,
            startDate,
            endDate,
            nextBillingDate: billDate,
            isProrated: false,
            prorateStart: null,
            status: 'active',
          },
          select: {
            id: true,
            unitId: true,
            chargeTypeId: true,
            meterNo: true,
            status: true,
            amount: true,
            quantity: true,
            startDate: true,
            endDate: true,
            nextBillingDate: true,
          },
        });
        await setScheduleTypeByIds(updated.id, 'meter_import');
        // Clear any previously confirmed Billing Period dates so staff re-confirms cleanly
        try {
          await prisma.$executeRaw`
            UPDATE "billing_schedules"
            SET "current_bill_start_date" = NULL, "current_bill_end_date" = NULL
            WHERE "id" = ${updated.id}::uuid
          `;
        } catch (_e) {}
        registerTrackedSchedule(
          {
            id: updated.id,
            unitId: updated.unitId,
            chargeTypeId: updated.chargeTypeId,
            meterNo: updated.meterNo || canonicalMeterNo,
            status: updated.status,
            amount: Number(updated.amount),
            quantity: Number(updated.quantity),
            startDate: updated.startDate,
            endDate: updated.endDate,
            nextBillingDate: updated.nextBillingDate,
          },
          true,
        );
        billingSchedulesUpdated++;
      } else {
        const created = await billingSchedulesService.create(companyId, {
          propertyId,
          unitId: r.unitId,
          tenantId: lease.tenantId,
          leaseId: lease.id,
          departmentCenterId,
          costCenterId,
          chargeTypeId,
          meterNo: canonicalMeterNo,
          description,
          amount: scheduleAmount,
          quantity: scheduleQuantity,
          currency: property.currency,
          billingCycle: 'monthly',
          billingDay: property.billingDay,
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString(),
          nextBillingDate: billDate.toISOString(),
          isProrated: false,
          scheduleType: 'meter_import',
        }, userId);
        registerTrackedSchedule(
          {
            id: created.id,
            unitId: created.unitId,
            chargeTypeId: created.chargeTypeId,
            meterNo: canonicalMeterNo,
            status: created.status,
            amount: Number(created.amount),
            quantity: Number(created.quantity),
            startDate: created.startDate,
            endDate: created.endDate,
            nextBillingDate: created.nextBillingDate,
          },
          true,
        );
        billingSchedulesCreated++;
      }
    }

    return {
      imported: newHistoryRows.length,
      updated: updatedHistoryCount,
      billingSchedulesCreated,
      billingSchedulesUpdated,
      skipped,
      zeroUsageSkipped,
      duplicatesSkipped,
      unbilledSkipped,
      unbilledWarnings,
    };
  }

  async getReportFilters(companyId: string, propertyId?: string, floorScope?: number[] | null) {
    const formatFloor = (u: { floorNumber: number | null; floorLabel: string | null }) => {
      if (u.floorLabel && String(u.floorLabel).trim()) return String(u.floorLabel).trim();
      if (u.floorNumber != null) return `Floor ${u.floorNumber}`;
      return '';
    };

    const floorWhere = floorScope && floorScope.length > 0 ? { floorNumber: { in: floorScope } } : {};

    const [unitRows, tenantRows, recordMeta] = await Promise.all([
      prisma.unit.findMany({
        where: {
          companyId,
          deletedAt: null,
          ...(propertyId ? { propertyId } : {}),
          ...floorWhere,
        },
        select: {
          unitNumber: true,
          floorNumber: true,
          floorLabel: true,
        },
      }),
      prisma.tenant.findMany({
        where: {
          companyId,
          deletedAt: null,
        },
        select: {
          code: true,
          firstName: true,
          lastName: true,
        },
      }),
      prisma.meterRecordList.findMany({
        where: {
          companyId,
          ...(propertyId ? { propertyId } : {}),
          ...(floorScope && floorScope.length > 0 ? { unit: { floorNumber: { in: floorScope } } } : {}),
        },
        select: {
          meterType: true,
          category: true,
          tenantCode: true,
        },
      }),
    ]);

    const floorSet = new Set<string>();
    const unitMap = new Map<string, { unitNumber: string; floor: string }>();
    for (const u of unitRows) {
      const floor = formatFloor(u);
      if (floor) floorSet.add(floor);
      if (u.unitNumber) {
        unitMap.set(u.unitNumber, { unitNumber: u.unitNumber, floor });
      }
    }

    const tenantByFirstName = new Map<string, { code: string; name: string }>();
    const tenantByLegacyCode = new Map<string, { code: string; name: string }>();
    for (const t of tenantRows) {
      const first = (t.firstName || '').trim();
      const last = (t.lastName || '').trim();
      const legacy = (t.code || '').trim();
      if (first) {
        tenantByFirstName.set(first.toLowerCase(), { code: first, name: last });
      }
      if (legacy) {
        tenantByLegacyCode.set(legacy.toLowerCase(), { code: first || legacy, name: last });
      }
    }

    const meterTypeSet = new Set<string>(Object.values(METER_TYPE_LABELS));
    const categorySet = new Set<string>(Object.values(CATEGORY_LABELS));
    for (const r of recordMeta) {
      if (r.meterType?.trim()) meterTypeSet.add(r.meterType.trim());
      if (r.category?.trim()) categorySet.add(r.category.trim());
      if (r.tenantCode?.trim()) {
        const key = r.tenantCode.trim().toLowerCase();
        if (!tenantByFirstName.has(key)) {
          const legacyMatch = tenantByLegacyCode.get(key);
          if (legacyMatch) {
            tenantByFirstName.set(legacyMatch.code.toLowerCase(), legacyMatch);
          } else {
            tenantByFirstName.set(key, { code: r.tenantCode.trim(), name: '' });
          }
        }
      }
    }

    return {
      floors: Array.from(floorSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      units: Array.from(unitMap.values()).sort((a, b) =>
        a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }),
      ),
      tenants: Array.from(tenantByFirstName.values()).sort((a, b) =>
        a.code.localeCompare(b.code, undefined, { numeric: true }),
      ),
      meterTypes: Array.from(meterTypeSet).sort((a, b) => a.localeCompare(b)),
      categories: Array.from(categorySet).sort((a, b) => a.localeCompare(b)),
    };
  }

  async listReportRecords(
    companyId: string,
    params: {
      propertyId?: string;
      billDateFrom?: string;
      billDateTo?: string;
      startDateFrom?: string;
      endDateTo?: string;
      floor?: string;
      unitNumber?: string;
      tenantCode?: string;
      meterType?: string;
      category?: string;
      meterNo?: string;
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
      floorScope?: number[] | null;
    },
  ) {
    const where: Prisma.MeterRecordListWhereInput = { companyId };
    if (params.propertyId) where.propertyId = params.propertyId;

    if (params.billDateFrom || params.billDateTo) {
      where.billDate = {
        ...(params.billDateFrom ? { gte: isoToUtcDate(params.billDateFrom) } : {}),
        ...(params.billDateTo ? { lte: isoToUtcDate(params.billDateTo) } : {}),
      };
    }
    if (params.startDateFrom) {
      where.startDate = { gte: isoToUtcDate(params.startDateFrom) };
    }
    if (params.endDateTo) {
      where.endDate = { lte: isoToUtcDate(params.endDateTo) };
    }
    if (params.meterType) {
      where.meterType = { equals: params.meterType.trim(), mode: 'insensitive' };
    }
    if (params.category) {
      where.category = { equals: params.category.trim(), mode: 'insensitive' };
    }
    if (params.meterNo) {
      where.meterNo = { contains: params.meterNo.trim(), mode: 'insensitive' };
    }
    if (params.unitNumber || (params.floorScope && params.floorScope.length > 0)) {
      where.unit = {
        ...(params.unitNumber ? { unitNumber: { equals: params.unitNumber.trim(), mode: 'insensitive' } } : {}),
        ...(params.floorScope && params.floorScope.length > 0 ? { floorNumber: { in: params.floorScope } } : {}),
      };
    }

    const rows = await prisma.meterRecordList.findMany({
      where,
      include: {
        property: { select: { id: true, name: true, code: true, currency: true } },
        unit: { select: { id: true, unitNumber: true, floorNumber: true, floorLabel: true } },
      },
      orderBy: [{ billDate: 'desc' }, { meterNo: 'asc' }],
    });

    const distinctTenantCodes = Array.from(
      new Set(rows.map((r) => r.tenantCode?.trim()).filter((c): c is string => Boolean(c))),
    );
    const tenantByFirstName = new Map<string, { code: string; name: string }>();
    const tenantByLegacyCode = new Map<string, { code: string; name: string }>();
    if (distinctTenantCodes.length > 0) {
      const tenants = await prisma.tenant.findMany({
        where: {
          companyId,
          OR: [
            { firstName: { in: distinctTenantCodes, mode: 'insensitive' } },
            { code: { in: distinctTenantCodes, mode: 'insensitive' } },
          ],
        },
        select: { code: true, firstName: true, lastName: true },
      });
      for (const t of tenants) {
        const first = (t.firstName || '').trim();
        const last = (t.lastName || '').trim();
        const legacy = (t.code || '').trim();
        if (first) {
          tenantByFirstName.set(first.toLowerCase(), { code: first, name: last });
        }
        if (legacy) {
          tenantByLegacyCode.set(legacy.toLowerCase(), { code: first || legacy, name: last });
        }
      }
    }

    const formatFloor = (u: { floorNumber: number | null; floorLabel: string | null } | null) => {
      if (!u) return '';
      if (u.floorLabel && String(u.floorLabel).trim()) return String(u.floorLabel).trim();
      if (u.floorNumber != null) return `Floor ${u.floorNumber}`;
      return '';
    };

    let records = rows.map((r) => {
      const startUnit = Number(r.startUnit);
      const endUnit = Number(r.endUnit);
      const totalUnit = Number((endUnit - startUnit).toFixed(2));
      const rate = Number(r.rate);
      const amount = Number((totalUnit * rate).toFixed(2));
      const rawCode = r.tenantCode?.trim() || '';
      const matched = rawCode
        ? tenantByFirstName.get(rawCode.toLowerCase()) ??
          tenantByLegacyCode.get(rawCode.toLowerCase())
        : undefined;
      const tCode = matched ? matched.code : rawCode;
      const tName = matched ? matched.name : '';

      return {
        id: r.id,
        propertyId: r.propertyId,
        propertyName: r.property?.name || '',
        propertyCode: r.property?.code || '',
        currency: r.property?.currency || 'MMK',
        unitId: r.unitId,
        unitNumber: r.unit?.unitNumber || '',
        floor: formatFloor(r.unit),
        tenantCode: tCode,
        tenantName: tName,
        meterNo: r.meterNo,
        meterType: r.meterType,
        category: r.category,
        rate,
        startUnit,
        endUnit,
        totalUnit,
        amount,
        startDate: toDateOnly(r.startDate),
        endDate: toDateOnly(r.endDate),
        billDate: toDateOnly(r.billDate),
      };
    });

    if (params.floor) {
      const fl = params.floor.trim().toLowerCase();
      records = records.filter((r) => r.floor.toLowerCase() === fl);
    }
    if (params.tenantCode) {
      const q = params.tenantCode.trim().toLowerCase();
      records = records.filter(
        (r) =>
          r.tenantCode.toLowerCase() === q ||
          r.tenantCode.toLowerCase().includes(q) ||
          r.tenantName.toLowerCase().includes(q),
      );
    }

    const dir = params.sortOrder === 'desc' ? -1 : 1;
    const sortBy = params.sortBy || 'billDate';
    records.sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'unitNumber':
          cmp = a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true });
          break;
        case 'floor':
          cmp = a.floor.localeCompare(b.floor, undefined, { numeric: true });
          break;
        case 'tenant':
          cmp = (a.tenantCode || a.tenantName).localeCompare(b.tenantCode || b.tenantName, undefined, { numeric: true });
          break;
        case 'meterNo':
          cmp = a.meterNo.localeCompare(b.meterNo, undefined, { numeric: true });
          break;
        case 'meterType':
          cmp = a.meterType.localeCompare(b.meterType);
          break;
        case 'category':
          cmp = a.category.localeCompare(b.category);
          break;
        case 'totalUnit':
          cmp = a.totalUnit - b.totalUnit;
          break;
        case 'amount':
          cmp = a.amount - b.amount;
          break;
        case 'startDate':
          cmp = a.startDate.localeCompare(b.startDate);
          break;
        case 'endDate':
          cmp = a.endDate.localeCompare(b.endDate);
          break;
        case 'billDate':
        default:
          cmp = a.billDate.localeCompare(b.billDate);
          break;
      }
      if (cmp !== 0) return cmp * dir;
      return a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }) || a.meterNo.localeCompare(b.meterNo);
    });

    return { data: records, total: records.length };
  }
}

export const meterRecordsService = new MeterRecordsService();
