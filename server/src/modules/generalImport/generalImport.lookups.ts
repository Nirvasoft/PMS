import { prisma } from '../../common/database';

/**
 * PostgreSQL prepared statements support at most 32,767 bind variables.
 * Chunking `in` array filters well below that threshold prevents Prisma P2035 errors on large files.
 */
const BIND_CHUNK_SIZE = 5000;

export function chunkArray<T>(items: T[], size = BIND_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function findInvoicesByNumbers(companyId: string, invoiceNumbers: string[]) {
  if (invoiceNumbers.length === 0) return [];
  const out: {
    invoiceNumber: string;
    tenantId: string;
    tenant: { id: string; code: string | null; firstName: string | null; lastName: string | null; companyName: string | null } | null;
  }[] = [];
  for (const chunk of chunkArray(invoiceNumbers)) {
    const batch = await prisma.invoice.findMany({
      where: {
        companyId,
        invoiceNumber: { in: chunk, mode: 'insensitive' },
      },
      select: {
        invoiceNumber: true,
        tenantId: true,
        tenant: { select: { id: true, code: true, firstName: true, lastName: true, companyName: true } },
      },
    });
    out.push(...batch);
  }
  return out;
}

/**
 * Orders tenants so those homed on `propertyId` come LAST. Callers build code -> tenant Maps
 * where the last entry wins, so a same-property tenant takes precedence over a same-code
 * tenant that belongs to another property of the company (Tenant codes are unique per property).
 */
export function preferPropertyTenants<T extends { propertyId?: string | null }>(list: T[], propertyId?: string | null): T[] {
  if (!propertyId) return list;
  return [...list].sort((a, b) => Number(a.propertyId === propertyId) - Number(b.propertyId === propertyId));
}

export async function findTenantsByCodes(companyId: string, tenantCodes: string[], propertyId?: string | null) {
  if (tenantCodes.length === 0) return [];
  const out: {
    id: string;
    propertyId: string | null;
    code: string | null;
    firstName: string | null;
    lastName: string | null;
    companyName: string | null;
    isBlacklisted: boolean;
  }[] = [];
  for (const chunk of chunkArray(tenantCodes)) {
    const batch = await prisma.tenant.findMany({
      where: {
        companyId,
        deletedAt: null,
        code: { in: chunk, mode: 'insensitive' },
      },
      select: { id: true, propertyId: true, code: true, firstName: true, lastName: true, companyName: true, isBlacklisted: true },
    });
    out.push(...batch);
  }
  return preferPropertyTenants(out, propertyId);
}

export async function findUnitsByNumbers(unitCandidates: string[]) {
  if (unitCandidates.length === 0) return [];
  const out: { id: string; propertyId: string; unitNumber: string }[] = [];
  for (const chunk of chunkArray(unitCandidates)) {
    const batch = await prisma.unit.findMany({
      where: {
        deletedAt: null,
        unitNumber: { in: chunk, mode: 'insensitive' },
      },
      select: { id: true, propertyId: true, unitNumber: true },
    });
    out.push(...batch);
  }
  return out;
}

export async function findActiveLeasesByUnitIds(companyId: string, unitIds: string[]) {
  if (unitIds.length === 0) return [];
  const out: { id: string; tenantId: string; unitId: string }[] = [];
  for (const chunk of chunkArray(unitIds)) {
    const batch = await prisma.lease.findMany({
      where: {
        companyId,
        deletedAt: null,
        unitId: { in: chunk },
        status: { in: ['active', 'draft', 'pending'] },
      },
      select: { id: true, tenantId: true, unitId: true },
    });
    out.push(...batch);
  }
  return out;
}

export interface LeaseImportContext {
  units: { id: string; unitNumber: string; floorNumber: number | null; floorLabel: string | null; propertyId: string; status: string }[];
  tenants: { id: string; propertyId: string | null; code: string | null; firstName: string | null; lastName: string | null; companyName: string | null; isBlacklisted: boolean }[];
  properties: { id: string; code: string | null; name: string }[];
  existingLeases: { leaseNumber: string; tenantId: string }[];
  chargeTypes: { id: string; code: string; name: string; category: string }[];
  floorSetups: { propertyId: string; floorNumber: number; floorLabel: string }[];
  knownLeaseNumbers: Set<string>;
  knownLeaseTenant: Set<string>;
  propByCode: Map<string, string>;
  propByName: Map<string, string>;
  tenantMap: Map<string, LeaseImportContext['tenants'][number]>;
  tenantByName: Map<string, LeaseImportContext['tenants'][number]>;
  unitMap: Map<string, LeaseImportContext['units'][number]>;
  chargeTypeByCode: Map<string, LeaseImportContext['chargeTypes'][number]>;
}

export async function loadLeaseImportContext(companyId: string, includeFloors: boolean, preferredPropertyId?: string | null): Promise<LeaseImportContext> {
  const [units, rawTenants, properties, existingLeases, chargeTypes, floorSetups] = await Promise.all([
    prisma.unit.findMany({
      where: { property: { companyId }, deletedAt: null },
      select: { id: true, unitNumber: true, floorNumber: true, floorLabel: true, propertyId: true, status: true },
    }),
    prisma.tenant.findMany({
      where: { companyId, deletedAt: null },
      select: { id: true, propertyId: true, code: true, firstName: true, lastName: true, companyName: true, isBlacklisted: true },
    }),
    prisma.property.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }),
    prisma.lease.findMany({
      where: { companyId, deletedAt: null },
      select: { leaseNumber: true, tenantId: true },
    }),
    prisma.chargeType.findMany({
      where: { OR: [{ companyId }, { companyId: null }], isActive: true },
      select: { id: true, code: true, name: true, category: true },
    }),
    includeFloors
      ? prisma.floorSetup.findMany({
          where: { property: { companyId } },
          select: { propertyId: true, floorNumber: true, floorLabel: true },
        })
      : Promise.resolve([]),
  ]);

  // Same-code tenants may exist in several properties — put the import's property last so it wins in the code/name Maps.
  const tenants = preferPropertyTenants(rawTenants, preferredPropertyId);
  const tenantById = new Map(tenants.map((t) => [t.id, t]));
  const knownLeaseNumbers = new Set<string>();
  const knownLeaseTenant = new Set<string>();
  for (const l of existingLeases) {
    if (!l.leaseNumber) continue;
    const numStr = l.leaseNumber.trim().toLowerCase();
    knownLeaseNumbers.add(numStr);
    if (l.tenantId) {
      knownLeaseTenant.add(`${numStr}|${l.tenantId.toLowerCase()}`);
      const t = tenantById.get(l.tenantId);
      if (t) {
        if (t.code) knownLeaseTenant.add(`${numStr}|${t.code.trim().toLowerCase()}`);
        if (t.companyName) knownLeaseTenant.add(`${numStr}|${t.companyName.trim().toLowerCase()}`);
        const fullName = `${t.firstName || ''} ${t.lastName || ''}`.trim().toLowerCase();
        if (fullName) knownLeaseTenant.add(`${numStr}|${fullName}`);
        if (t.firstName) knownLeaseTenant.add(`${numStr}|${t.firstName.trim().toLowerCase()}`);
      }
    }
  }

  const propByCode = new Map(properties.filter((p) => p.code).map((p) => [p.code!.toLowerCase(), p.id]));
  const propByName = new Map(properties.map((p) => [p.name.toLowerCase(), p.id]));
  const tenantMap = new Map(tenants.filter((t) => t.code).map((t) => [t.code!.toLowerCase(), t]));
  const tenantByName = new Map(tenants.map((t) => [t.firstName ? t.firstName.toLowerCase() : '', t]));
  for (const t of tenants) {
    if (t.companyName) tenantByName.set(t.companyName.toLowerCase(), t);
    const full = `${t.firstName || ''} ${t.lastName || ''}`.trim().toLowerCase();
    if (full) tenantByName.set(full, t);
  }

  const unitMap = new Map(units.map((u) => [`${u.propertyId}|${u.unitNumber.toLowerCase()}`, u]));
  const chargeTypeByCode = new Map(chargeTypes.map((c) => [c.code.trim().toLowerCase(), c]));

  return {
    units,
    tenants,
    properties,
    existingLeases,
    chargeTypes,
    floorSetups,
    knownLeaseNumbers,
    knownLeaseTenant,
    propByCode,
    propByName,
    tenantMap,
    tenantByName,
    unitMap,
    chargeTypeByCode,
  };
}

export async function findUnitChargesByUnitIds(unitIds: string[]) {
  if (unitIds.length === 0) return [];
  const out: { id: string; unitId: string; chargeTypeId: string; amount: any }[] = [];
  for (const chunk of chunkArray(unitIds)) {
    const batch = await prisma.unitCharge.findMany({
      where: { unitId: { in: chunk } },
      select: { id: true, unitId: true, chargeTypeId: true, amount: true },
    });
    out.push(...batch);
  }
  return out;
}

export type LeaseCandidateInvoiceLine = {
  id: string;
  invoiceId: string;
  chargeTypeId: string;
  description: string;
  quantity: any;
  unitPrice: any;
  amount: any;
  lineTotal: any;
  periodFrom: Date | null;
  periodTo: Date | null;
  chargeType: { id: string; code: string; name: string; category: string } | null;
};

export type LeaseCandidateInvoice = {
  id: string;
  invoiceNumber: string;
  secondRef: string | null;
  notes: string | null;
  leaseId: string | null;
  unitId: string | null;
  tenantId: string;
  invoiceDate: Date;
  periodFrom: Date | null;
  periodTo: Date | null;
  status: string;
  totalAmount: any;
  paidAmount: any;
  lines: LeaseCandidateInvoiceLine[];
};

export type LeaseWindowFilter = {
  startDate: Date;
  graceStart: Date;
  endDate: Date;
  leaseNumLower: string;
};

export const INVOICE_HEADER_SELECT = {
  id: true,
  invoiceNumber: true,
  secondRef: true,
  notes: true,
  leaseId: true,
  unitId: true,
  tenantId: true,
  invoiceDate: true,
  periodFrom: true,
  periodTo: true,
  status: true,
  totalAmount: true,
  paidAmount: true,
} as const;

export const yieldEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export async function findCandidateInvoicesForLeaseBatch(
  companyId: string,
  batchUnitIds: string[],
  batchRefLowerSet: Set<string>,
  batchWindowsByUnitTenant: Map<string, LeaseWindowFilter[]>,
  chargeTypeById: Map<string, { id: string; code: string; name: string; category: string }>,
  prematchedNullUnitInvoices: Omit<LeaseCandidateInvoice, 'lines'>[],
): Promise<LeaseCandidateInvoice[]> {
  if (batchUnitIds.length === 0 && batchRefLowerSet.size === 0) return [];

  const invById = new Map<string, Omit<LeaseCandidateInvoice, 'lines'>>();
  const batchRefLowerArr = Array.from(batchRefLowerSet);

  const isRelevantForBatch = (inv: Omit<LeaseCandidateInvoice, 'lines'>): boolean => {
    if (inv.secondRef && batchRefLowerSet.size > 0 && batchRefLowerSet.has(inv.secondRef.trim().toLowerCase())) {
      return true;
    }
    if (inv.notes && batchRefLowerArr.length > 0) {
      const notesLower = inv.notes.toLowerCase();
      if (batchRefLowerArr.some((ref) => notesLower.includes(ref))) {
        return true;
      }
    }
    if (!inv.unitId || !inv.tenantId) return false;
    const windows = batchWindowsByUnitTenant.get(`${inv.unitId}|${inv.tenantId}`);
    if (!windows || windows.length === 0) return false;

    return windows.some((w) => {
      if (inv.periodFrom && inv.periodFrom >= w.graceStart && inv.periodFrom <= w.endDate) {
        return true;
      }
      if (inv.periodTo && inv.periodTo > w.startDate && inv.periodTo <= w.endDate) {
        return true;
      }
      if (!inv.periodFrom && !inv.periodTo && inv.invoiceDate >= w.graceStart && inv.invoiceDate <= w.endDate) {
        return true;
      }
      return false;
    });
  };

  if (batchUnitIds.length > 0) {
    const batch = await prisma.invoice.findMany({
      where: {
        companyId,
        status: { not: 'void' },
        unitId: { in: batchUnitIds },
      },
      select: INVOICE_HEADER_SELECT,
    });
    for (const inv of batch) {
      if (isRelevantForBatch(inv)) {
        invById.set(inv.id, inv);
      }
    }
  }

  for (const inv of prematchedNullUnitInvoices) {
    if (inv.secondRef && batchRefLowerSet.has(inv.secondRef.trim().toLowerCase())) {
      invById.set(inv.id, inv);
    }
  }

  const rawInvoices = Array.from(invById.values());
  if (rawInvoices.length === 0) return [];

  const linesByInvoiceId = new Map<string, LeaseCandidateInvoiceLine[]>();
  const rawInvoiceIds = rawInvoices.map((inv) => inv.id);
  for (const idChunk of chunkArray(rawInvoiceIds, 250)) {
    const chunkLines = await prisma.invoiceLine.findMany({
      where: { invoiceId: { in: idChunk } },
      select: {
        id: true,
        invoiceId: true,
        chargeTypeId: true,
        description: true,
        quantity: true,
        unitPrice: true,
        amount: true,
        lineTotal: true,
        periodFrom: true,
        periodTo: true,
      },
    });
    for (const ln of chunkLines) {
      let arr = linesByInvoiceId.get(ln.invoiceId);
      if (!arr) {
        arr = [];
        linesByInvoiceId.set(ln.invoiceId, arr);
      }
      arr.push({
        ...ln,
        chargeType: chargeTypeById.get(ln.chargeTypeId) ?? null,
      });
    }
  }

  return rawInvoices.map((inv) => ({
    ...inv,
    lines: linesByInvoiceId.get(inv.id) || [],
  }));
}

