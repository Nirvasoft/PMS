import { prisma } from '../../common/database';
import { getUserFloorScope, getUserPropertyScope } from '../../middleware/propertyAccessGuard';
import { hasUserPermission, isAdminRoles } from './pmsKnowledgeBase';

export type LiveDomain =
  | 'units'
  | 'tenants'
  | 'leases'
  | 'schedules'
  | 'invoices'
  | 'receipts'
  | 'maintenance'
  | 'roles'
  | 'users'
  | 'departments'
  | 'positions'
  | 'properties'
  | 'branches'
  | 'charge_types'
  | 'meters';

export const ALL_LIVE_DOMAINS: ReadonlyArray<LiveDomain> = [
  'units',
  'tenants',
  'leases',
  'schedules',
  'invoices',
  'receipts',
  'maintenance',
  'roles',
  'users',
  'departments',
  'positions',
  'properties',
  'branches',
  'charge_types',
  'meters',
];

export const LIVE_DOMAIN_PERMISSIONS: Record<LiveDomain, string[]> = {
  units: ['unit.read', 'properties.read'],
  tenants: ['tenants.read'],
  leases: ['leases.read'],
  schedules: ['billing-schedules.read'],
  invoices: ['billing-invoices.read'],
  receipts: ['ar-receipts.read'],
  maintenance: ['maintenance-tickets.read'],
  roles: ['roles.read'],
  users: ['users.read'],
  departments: ['departments.read'],
  positions: ['positions.read'],
  properties: ['properties.read'],
  branches: ['company.read', 'company.manage'],
  charge_types: ['billing-charge-types.read', 'charge-category.read'],
  meters: ['meter.read'],
};

export const LIVE_DOMAIN_LABELS: Record<LiveDomain, { en: string; my: string; section: string }> = {
  units: { en: 'P-Units', my: 'P-Units (အခန်းများ)', section: 'Organization' },
  tenants: { en: 'Tenants', my: 'Tenants (ငှားရမ်းသူများ)', section: 'Organization' },
  leases: { en: 'Leases', my: 'Leases (စာချုပ်များ)', section: 'Organization' },
  schedules: { en: 'Billing Schedules', my: 'Billing Schedules', section: 'Billing' },
  invoices: { en: 'Invoices', my: 'Invoices (ငွေတောင်းခံလွှာ)', section: 'Billing' },
  receipts: { en: 'AR Receipts', my: 'AR Receipts (ငွေလက်ခံ)', section: 'Accounts Receivable' },
  maintenance: { en: 'Maintenance Tickets', my: 'Maintenance Tickets', section: 'Maintenance' },
  roles: { en: 'Administration -> Roles & Permissions', my: 'Administration -> Roles & Permissions', section: 'Administration' },
  users: { en: 'Administration -> Users', my: 'Administration -> Users (အသုံးပြုသူများ)', section: 'Administration' },
  departments: { en: 'Administration -> Divisions', my: 'Administration -> Divisions (ဌာနများ)', section: 'Administration' },
  positions: { en: 'Administration -> Positions', my: 'Administration -> Positions (ရာထူးများ)', section: 'Administration' },
  properties: { en: 'Properties', my: 'Properties (အဆောက်အဦများ)', section: 'Organization' },
  branches: { en: 'Company & Branches', my: 'Company & Branches', section: 'Organization' },
  charge_types: { en: 'Charge Types', my: 'Charge Types', section: 'Billing' },
  meters: { en: 'Meter Setup', my: 'Meter Setup (မီတာ)', section: 'Billing' },
};

export function hasDomainPermission(
  domain: LiveDomain,
  userPermissions: string[],
  userRoles: string[],
): boolean {
  return hasUserPermission(userPermissions, userRoles, LIVE_DOMAIN_PERMISSIONS[domain]);
}

export interface LiveDataSnapshot {
  scopeLabel: string;
  usedLiveData: boolean;
  domainsQueried: LiveDomain[];
  deniedDomains: LiveDomain[];
  promptBlock: string;
  fallbackSummaryEn: string;
  fallbackSummaryMy: string;
}

export interface ResolvedScope {
  propertyIds: string[] | null; // active UI filter (null = All Properties)
  allowedPropertyIds: string[] | null; // role-level allowed properties (null = unrestricted)
  singlePropertyId?: string;
  floorScope: number[] | null;
  scopeLabel: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Matches TenantsListPage / tenants.service.ts property scoping:
 * a tenant belongs to the active property scope if tenant.propertyId matches
 * OR they have any non-deleted lease in that property.
 */
export function buildTenantPropertyScopeWhere(propertyIds: string[] | null): Record<string, unknown> {
  if (!propertyIds || propertyIds.length === 0) return {};
  const propFilter = propertyIds.length === 1 ? propertyIds[0] : { in: propertyIds };
  return {
    OR: [
      { propertyId: propFilter },
      { leases: { some: { propertyId: propFilter, deletedAt: null } } },
    ],
  };
}

/**
 * Property filter for models where `propertyId: null` represents a company-wide record
 * (e.g. ChargeType, ApInvoice, Expense).
 */
export function buildNullablePropertyWhere(propertyIds: string[] | null): Record<string, unknown> {
  if (!propertyIds || propertyIds.length === 0) return {};
  return {
    OR: [{ propertyId: null }, { propertyId: { in: propertyIds } }],
  };
}

function formatPreviewList(items: string[], max = 15, sep = ', '): string {
  if (items.length === 0) return '';
  const shown = items.slice(0, max).join(sep);
  return items.length > max ? `${shown}${sep}+${items.length - max} more` : shown;
}

function fmtAmount(n: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatCurrencyTotals(totals: Record<string, number>): string {
  const entries = Object.entries(totals).filter(([, v]) => Math.abs(v) > 0.0001);
  if (entries.length === 0) return '0';
  return entries.map(([cur, amt]) => `${cur} ${fmtAmount(amt)}`).join(', ');
}

/**
 * Detects domains explicitly named in the user's message (without falling back to default summary domains).
 */
export function detectExplicitLiveDomains(message: string): LiveDomain[] {
  const q = message.trim().toLowerCase();
  const domains = new Set<LiveDomain>();

  if (/unit|p-unit|punit|room|floor|vacant|available|occupied|occupancy|reserved|အခန်း|အထပ်|ယူနစ်|အခန်းလွတ်/i.test(q)) {
    domains.add('units');
  }
  if (/tenant|customer|lessee|ငှားရမ်းသူ|တဲနန့်/i.test(q)) {
    domains.add('tenants');
  }
  if (/lease|contract|expir|renew|စာချုပ်|သက်တမ်း/i.test(q)) {
    domains.add('leases');
  }
  if (/schedule|review|confirm|pending review|due schedule|ဘီလ်လင်း|အတည်ပြု|ကွန်ဖမ်း/i.test(q)) {
    domains.add('schedules');
  }
  if (/invoice|overdue|unpaid|billed|billing|outstanding|debt|ငွေတောင်းခံလွှာ|အင်ဗွိုက်|ရက်ကျော်|ကြွေးကျန်|ဘေလ်/i.test(q)) {
    domains.add('invoices');
  }
  if (/receipt|payment|collect|revenue|paid|ငွေလက်ခံ|ဝင်ငွေ|ရီဆိ|ပေးချေ/i.test(q)) {
    domains.add('receipts');
  }
  if (/maintenance|ticket|repair|urgent|work order|ပြုပြင်/i.test(q)) {
    domains.add('maintenance');
  }
  if (/\brole(s)?\b|ရိုးလ်|ရာထူးခွင့်ပြု/i.test(q)) {
    domains.add('roles');
  }
  if (/\buser(s)?\b|staff|account|အသုံးပြုသူ|ယူဆာ|ဝန်ထမ်း/i.test(q)) {
    domains.add('users');
  }
  if (/department|division|ဌာန/i.test(q)) {
    domains.add('departments');
  }
  if (/\bposition(s)?\b|ရာထူး/i.test(q)) {
    domains.add('positions');
  }
  if (/propert(y|ies)|building|အဆောက်အဦ|ပရော်ပါတီ/i.test(q)) {
    domains.add('properties');
  }
  if (/branch(es)?|ရုံးခွဲ/i.test(q)) {
    domains.add('branches');
  }
  if (/charge[\s_-]*type|charge[\s_-]*categor|အခကြေးငွေအမျိုးအစား/i.test(q)) {
    domains.add('charge_types');
  }
  if (/\bmeter(s)?\b|မီတာ/i.test(q)) {
    domains.add('meters');
  }

  return Array.from(domains);
}

/**
 * Detects whether the user's message asks for live counts/figures/status, and which domains apply.
 */
function detectRequestedLiveDomains(message: string, currentPath?: string): LiveDomain[] {
  const q = message.trim().toLowerCase();

  const wantsData =
    /how many|count|total|summary|overview|status|stats|stat|rate|occupancy|vacant|available|overdue|unpaid|pending|expir|today|this month|revenue|collected|open ticket|urgent|list|check|report|balance|outstanding|what are the|which/i.test(q) ||
    /ဘယ်နှ|စုစုပေါင်း|ကျန်|လွတ်|အခြေအနေ|ရက်ကျော်|ကြွေးကျန်|ဝင်ငွေ|ဘယ်လောက်|အရေအတွက်|စာရင်း|ဒီလ|ဒီနေ့|ဘာတွေရှိ/i.test(q);

  if (!wantsData) return [];

  const domains = new Set<LiveDomain>(detectExplicitLiveDomains(message));

  // If the user asked for a general summary ("overview", "status", "summary", "ဒီနေ့အခြေအနေ")
  // without specifying a single module, return core operational metrics (or current page's domain).
  if (domains.size === 0) {
    const p = (currentPath || '').toLowerCase();
    if (p.includes('/roles')) domains.add('roles');
    else if (p.includes('/users')) domains.add('users');
    else if (p.includes('/departments')) domains.add('departments');
    else if (p.includes('/positions')) domains.add('positions');
    else if (p.includes('/properties')) domains.add('units');
    else if (p.includes('/tenants')) domains.add('tenants');
    else if (p.includes('/leases')) domains.add('leases');
    else if (p.includes('/schedules')) domains.add('schedules');
    else if (p.includes('/invoices')) domains.add('invoices');
    else if (p.includes('/meter')) domains.add('meters');
    else if (p.includes('/charge-types')) domains.add('charge_types');
    else if (p.includes('/ar/')) { domains.add('invoices'); domains.add('receipts'); }
    else if (p.includes('/maintenance')) domains.add('maintenance');
    else {
      domains.add('units');
      domains.add('leases');
      domains.add('schedules');
      domains.add('invoices');
    }
  }

  return Array.from(domains);
}

export class AiLiveDataService {
  async resolveScope(
    user: { sub: string; companyId: string; roles: string[] },
    requestedPropertyId?: string,
  ): Promise<ResolvedScope> {
    const isAdmin = isAdminRoles(user.roles);
    const [allowedProps, floorScope] = await Promise.all([
      isAdmin ? Promise.resolve(null) : getUserPropertyScope(user.sub),
      isAdmin ? Promise.resolve(null) : getUserFloorScope(user.sub),
    ]);

    const cleanPropId = requestedPropertyId && UUID_REGEX.test(requestedPropertyId)
      ? requestedPropertyId
      : undefined;

    if (cleanPropId) {
      if (allowedProps && !allowedProps.includes(cleanPropId)) {
        // Requested property is outside user's assigned scope — fall back to their allowed scope
        return {
          propertyIds: allowedProps,
          allowedPropertyIds: allowedProps,
          floorScope,
          scopeLabel: allowedProps.length === 1 ? 'Assigned Property' : 'Assigned Properties',
        };
      }
      const prop = await prisma.property.findFirst({
        where: { id: cleanPropId, companyId: user.companyId, deletedAt: null },
        select: { id: true, name: true },
      });
      if (prop) {
        return {
          propertyIds: [prop.id],
          allowedPropertyIds: allowedProps,
          singlePropertyId: prop.id,
          floorScope,
          scopeLabel: prop.name,
        };
      }
    }

    if (allowedProps && allowedProps.length === 1) {
      const prop = await prisma.property.findFirst({
        where: { id: allowedProps[0], companyId: user.companyId, deletedAt: null },
        select: { id: true, name: true },
      });
      return {
        propertyIds: allowedProps,
        allowedPropertyIds: allowedProps,
        singlePropertyId: prop?.id,
        floorScope,
        scopeLabel: prop?.name || 'Assigned Property',
      };
    }

    return {
      propertyIds: allowedProps,
      allowedPropertyIds: allowedProps,
      floorScope,
      scopeLabel: allowedProps ? `${allowedProps.length} Assigned Properties` : 'All Properties',
    };
  }

  async getLiveSnapshot(
    user: { sub: string; companyId: string; roles: string[] },
    userPermissions: string[],
    options: {
      message: string;
      currentPath?: string;
      propertyId?: string;
      domains?: LiveDomain[];
    },
  ): Promise<LiveDataSnapshot> {
    const scope = await this.resolveScope(user, options.propertyId);
    const requestedDomains = options.domains && options.domains.length > 0
      ? options.domains
      : detectRequestedLiveDomains(options.message, options.currentPath);

    if (requestedDomains.length === 0) {
      return {
        scopeLabel: scope.scopeLabel,
        usedLiveData: false,
        domainsQueried: [],
        deniedDomains: [],
        promptBlock: '',
        fallbackSummaryEn: '',
        fallbackSummaryMy: '',
      };
    }

    const deniedDomains = requestedDomains.filter((d) => !hasDomainPermission(d, userPermissions, user.roles));

    const propWhere = scope.propertyIds
      ? (scope.propertyIds.length === 1 ? { propertyId: scope.propertyIds[0] } : { propertyId: { in: scope.propertyIds } })
      : {};

    const today = new Date();
    const todayEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const in30Days = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000);

    const promptLines: string[] = [];
    const enLines: string[] = [];
    const myLines: string[] = [];
    const domainsQueried: LiveDomain[] = [];

    // 1. Units (with floor breakdown)
    if (requestedDomains.includes('units') && hasUserPermission(userPermissions, user.roles, ['unit.read', 'properties.read'])) {
      domainsQueried.push('units');
      const unitWhere: Record<string, unknown> = {
        companyId: user.companyId,
        deletedAt: null,
        ...propWhere,
        ...(scope.floorScope ? { floorNumber: { in: scope.floorScope } } : {}),
      };

      const [statusGroups, floorGroups, floorSetups] = await Promise.all([
        prisma.unit.groupBy({ by: ['status'], where: unitWhere, _count: true }),
        prisma.unit.groupBy({ by: ['floorNumber', 'status'], where: unitWhere, _count: true }),
        scope.singlePropertyId
          ? prisma.floorSetup.findMany({
              where: { propertyId: scope.singlePropertyId },
              select: { floorNumber: true, floorLabel: true },
            })
          : Promise.resolve([]),
      ]);

      const counts: Record<string, number> = {
        total: 0, available: 0, occupied: 0, reserved: 0, maintenance: 0, not_for_rent: 0,
      };
      for (const row of statusGroups) {
        counts[row.status] = (counts[row.status] || 0) + row._count;
        counts.total += row._count;
      }
      const occRate = counts.total > 0 ? Math.round((counts.occupied / counts.total) * 100) : 0;

      const labelMap = new Map(floorSetups.map((f) => [f.floorNumber, f.floorLabel]));
      const byFloor = new Map<number, { total: number; available: number; occupied: number; reserved: number }>();
      for (const row of floorGroups) {
        if (row.floorNumber == null) continue;
        const entry = byFloor.get(row.floorNumber) || { total: 0, available: 0, occupied: 0, reserved: 0 };
        entry.total += row._count;
        if (row.status === 'available') entry.available += row._count;
        if (row.status === 'occupied') entry.occupied += row._count;
        if (row.status === 'reserved') entry.reserved += row._count;
        byFloor.set(row.floorNumber, entry);
      }

      const floorSummary = [...byFloor.entries()]
        .sort((a, b) => a[0] - b[0])
        .slice(0, 20)
        .map(([fn, c]) => `${labelMap.get(fn) || `Floor ${fn}`}: ${c.available} available / ${c.occupied} occupied / ${c.total} total`)
        .join('; ');

      promptLines.push(
        `Units: Total=${counts.total}, Available=${counts.available}, Occupied=${counts.occupied}, Reserved=${counts.reserved}, Maintenance=${counts.maintenance}, NotForRent=${counts.not_for_rent}, OccupancyRate=${occRate}%` +
        (floorSummary ? `\n  By Floor: ${floorSummary}` : ''),
      );
      enLines.push(`- **Units**: ${counts.total} total — **${counts.available} available**, ${counts.occupied} occupied, ${counts.reserved} reserved, ${counts.maintenance} maintenance (${occRate}% occupancy).`);
      myLines.push(`- **အခန်းများ (P-Units)**: စုစုပေါင်း ${counts.total} ခန်း — **အခန်းလွတ် ${counts.available}**, ငှားရမ်းထားပြီး ${counts.occupied}, Reserved ${counts.reserved}, Maintenance ${counts.maintenance} (Occupancy ${occRate}%)။`);
    }

    // 2. Tenants (scoped to active property via tenant.propertyId OR non-deleted lease in property)
    if (requestedDomains.includes('tenants') && hasUserPermission(userPermissions, user.roles, ['tenants.read'])) {
      domainsQueried.push('tenants');
      const tenantWhere: Record<string, unknown> = {
        companyId: user.companyId,
        deletedAt: null,
        ...buildTenantPropertyScopeWhere(scope.propertyIds),
      };
      const tenantGroups = await prisma.tenant.groupBy({
        by: ['tenantType'],
        where: tenantWhere,
        _count: true,
      });
      let total = 0;
      let individual = 0;
      let company = 0;
      for (const g of tenantGroups) {
        total += g._count;
        if (g.tenantType === 'individual') individual += g._count;
        else company += g._count;
      }
      promptLines.push(`Tenants (${scope.scopeLabel}): Total=${total}, Individual=${individual}, Company=${company}`);
      enLines.push(`- **Tenants (${scope.scopeLabel})**: ${total} total (${company} company, ${individual} individual).`);
      myLines.push(`- **ငှားရမ်းသူများ (${scope.scopeLabel})**: စုစုပေါင်း ${total} ဦး (Company ${company}, Individual ${individual})။`);
    }

    // 3. Leases
    if (requestedDomains.includes('leases') && hasUserPermission(userPermissions, user.roles, ['leases.read'])) {
      domainsQueried.push('leases');
      const leaseWhere: Record<string, unknown> = {
        companyId: user.companyId,
        deletedAt: null,
        ...propWhere,
        ...(scope.floorScope ? { unit: { floorNumber: { in: scope.floorScope } } } : {}),
      };
      const [statusGroups, expiringSoon] = await Promise.all([
        prisma.lease.groupBy({ by: ['status'], where: leaseWhere, _count: true }),
        prisma.lease.findMany({
          where: {
            ...leaseWhere,
            status: 'active',
            endDate: { gte: today, lte: in30Days },
          },
          select: { leaseNumber: true, endDate: true, unit: { select: { unitNumber: true } } },
          orderBy: { endDate: 'asc' },
          take: 5,
        }),
      ]);
      const counts: Record<string, number> = { total: 0, active: 0, draft: 0, expired: 0, terminated: 0 };
      for (const g of statusGroups) {
        counts[g.status] = (counts[g.status] || 0) + g._count;
        counts.total += g._count;
      }
      const expList = expiringSoon
        .map((l) => `${l.leaseNumber} (Unit ${l.unit?.unitNumber || '-'}, ends ${l.endDate.toISOString().split('T')[0]})`)
        .join(', ');
      promptLines.push(
        `Leases: Total=${counts.total}, Active=${counts.active}, Draft=${counts.draft}, Expired=${counts.expired}, Terminated=${counts.terminated}, ExpiringWithin30Days=${expiringSoon.length}` +
        (expList ? ` [${expList}]` : ''),
      );
      enLines.push(`- **Leases**: ${counts.active} active, ${counts.draft} draft, ${expiringSoon.length} expiring within 30 days.`);
      myLines.push(`- **စာချုပ်များ (Leases)**: Active ${counts.active} စောင်, Draft ${counts.draft} စောင်, ရက် ၃၀ အတွင်း သက်တမ်းကုန်မည် ${expiringSoon.length} စောင်။`);
    }

    // 4. Billing Schedules (due as of today)
    if (requestedDomains.includes('schedules') && hasUserPermission(userPermissions, user.roles, ['billing-schedules.read'])) {
      domainsQueried.push('schedules');
      const schedWhere: Record<string, unknown> = {
        companyId: user.companyId,
        ...propWhere,
        ...(scope.floorScope ? { unit: { floorNumber: { in: scope.floorScope } } } : {}),
      };
      const [allGroups, duePendingCount, dueConfirmedCount] = await Promise.all([
        prisma.billingSchedule.groupBy({ by: ['status'], where: schedWhere, _count: true }),
        prisma.billingSchedule.count({
          where: {
            ...schedWhere,
            status: 'active',
            nextBillingDate: { lte: todayEnd },
            OR: [{ leaseId: null }, { lease: { status: 'active', deletedAt: null } }],
          },
        }),
        prisma.billingSchedule.count({
          where: {
            ...schedWhere,
            status: 'confirmed',
            nextBillingDate: { lte: todayEnd },
            OR: [{ leaseId: null }, { lease: { status: 'active', deletedAt: null } }],
          },
        }),
      ]);
      const counts: Record<string, number> = { total: 0, active: 0, confirmed: 0, paused: 0 };
      for (const g of allGroups) {
        counts[g.status] = (counts[g.status] || 0) + g._count;
        counts.total += g._count;
      }
      promptLines.push(
        `Billing Schedules: Total=${counts.total}, Active=${counts.active}, Confirmed=${counts.confirmed}, Paused=${counts.paused}; DueAsOfToday: PendingReview=${duePendingCount}, ConfirmedReadyToBill=${dueConfirmedCount}`,
      );
      enLines.push(`- **Billing Schedules**: **${duePendingCount} pending review** due today, **${dueConfirmedCount} confirmed** ready for Run Billing (${counts.active} active, ${counts.paused} paused).`);
      myLines.push(`- **Billing Schedules**: ယနေ့အထိ **Review စောင့်ဆိုင်း ${duePendingCount} ခု**, **Confirm ပြီး (Run Billing ထုတ်ရန်အသင့်) ${dueConfirmedCount} ခု** (Active ${counts.active}, Paused ${counts.paused})။`);
    }

    // 5. Invoices
    if (requestedDomains.includes('invoices') && hasUserPermission(userPermissions, user.roles, ['billing-invoices.read'])) {
      domainsQueried.push('invoices');
      const invWhere: Record<string, unknown> = {
        companyId: user.companyId,
        invoiceType: 'invoice',
        ...propWhere,
        ...(scope.floorScope ? { unit: { floorNumber: { in: scope.floorScope } } } : {}),
      };

      const [statusGroups, openInvoices, mtdInvoices] = await Promise.all([
        prisma.invoice.groupBy({ by: ['status'], where: invWhere, _count: true }),
        prisma.invoice.findMany({
          where: { ...invWhere, status: { in: ['issued', 'sent', 'partially_paid', 'overdue'] } },
          select: { status: true, currency: true, totalAmount: true, paidAmount: true },
        }),
        prisma.invoice.groupBy({
          by: ['currency'],
          where: { ...invWhere, status: { not: 'void' }, invoiceDate: { gte: monthStart } },
          _count: true,
          _sum: { totalAmount: true },
        }),
      ]);

      const counts: Record<string, number> = { total: 0, draft: 0, issued: 0, sent: 0, partially_paid: 0, paid: 0, overdue: 0 };
      for (const g of statusGroups) {
        counts[g.status] = (counts[g.status] || 0) + g._count;
        counts.total += g._count;
      }
      const overdueTotals: Record<string, number> = {};
      const unpaidTotals: Record<string, number> = {};
      for (const inv of openInvoices) {
        const outstanding = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
        unpaidTotals[inv.currency] = (unpaidTotals[inv.currency] || 0) + outstanding;
        if (inv.status === 'overdue') {
          overdueTotals[inv.currency] = (overdueTotals[inv.currency] || 0) + outstanding;
        }
      }
      const mtdTotals: Record<string, number> = {};
      let mtdCount = 0;
      for (const m of mtdInvoices) {
        mtdCount += m._count;
        mtdTotals[m.currency] = (mtdTotals[m.currency] || 0) + Number(m._sum.totalAmount || 0);
      }

      promptLines.push(
        `Invoices: Total=${counts.total}, Overdue=${counts.overdue} (Outstanding: ${formatCurrencyTotals(overdueTotals)}), OpenUnpaid=${openInvoices.length} (Outstanding: ${formatCurrencyTotals(unpaidTotals)}), Paid=${counts.paid}, Draft=${counts.draft}, ThisMonthBilled=${mtdCount} (${formatCurrencyTotals(mtdTotals)})`,
      );
      enLines.push(`- **Invoices**: **${counts.overdue} overdue** (${formatCurrencyTotals(overdueTotals)}), ${openInvoices.length} total unpaid (${formatCurrencyTotals(unpaidTotals)}), ${mtdCount} billed this month (${formatCurrencyTotals(mtdTotals)}).`);
      myLines.push(`- **Invoices**: **ရက်ကျော် (Overdue) ${counts.overdue} စောင်** (${formatCurrencyTotals(overdueTotals)}), မရှင်းရသေး စုစုပေါင်း ${openInvoices.length} စောင် (${formatCurrencyTotals(unpaidTotals)}), ယခုလထုတ်ပြီး ${mtdCount} စောင် (${formatCurrencyTotals(mtdTotals)})။`);
    }

    // 6. Receipts (MTD collected)
    if (requestedDomains.includes('receipts') && hasUserPermission(userPermissions, user.roles, ['ar-receipts.read'])) {
      domainsQueried.push('receipts');
      const mtdReceipts = await prisma.receipt.groupBy({
        by: ['currency'],
        where: {
          companyId: user.companyId,
          status: 'confirmed',
          receiptDate: { gte: monthStart },
          ...propWhere,
        },
        _count: true,
        _sum: { amount: true },
      });
      let count = 0;
      const totals: Record<string, number> = {};
      for (const r of mtdReceipts) {
        count += r._count;
        totals[r.currency] = (totals[r.currency] || 0) + Number(r._sum.amount || 0);
      }
      promptLines.push(`Receipts (This Month Confirmed): Count=${count}, Collected=${formatCurrencyTotals(totals)}`);
      enLines.push(`- **Receipts (This Month)**: ${count} confirmed receipts totaling **${formatCurrencyTotals(totals)}**.`);
      myLines.push(`- **ငွေလက်ခံ (Receipts - ယခုလ)**: ${count} စောင်၊ စုစုပေါင်း **${formatCurrencyTotals(totals)}**။`);
    }

    // 7. Maintenance Tickets
    if (requestedDomains.includes('maintenance') && hasUserPermission(userPermissions, user.roles, ['maintenance-tickets.read'])) {
      domainsQueried.push('maintenance');
      const ticketWhere: Record<string, unknown> = {
        companyId: user.companyId,
        ...propWhere,
      };
      const [statusGroups, urgentOpen] = await Promise.all([
        prisma.maintenanceTicket.groupBy({ by: ['status'], where: ticketWhere, _count: true }),
        prisma.maintenanceTicket.count({
          where: { ...ticketWhere, status: { in: ['open', 'assigned', 'in_progress', 'reopened'] }, priority: 'P1' },
        }),
      ]);
      const counts: Record<string, number> = { open: 0, in_progress: 0, assigned: 0, completed: 0 };
      for (const g of statusGroups) {
        counts[g.status] = (counts[g.status] || 0) + g._count;
      }
      const activeTotal = (counts.open || 0) + (counts.assigned || 0) + (counts.in_progress || 0);
      promptLines.push(`Maintenance Tickets: Open/Active=${activeTotal} (Open=${counts.open}, Assigned=${counts.assigned}, InProgress=${counts.in_progress}), UrgentP1=${urgentOpen}, Completed=${counts.completed}`);
      enLines.push(`- **Maintenance Tickets**: ${activeTotal} active (${urgentOpen} P1 urgent).`);
      myLines.push(`- **Maintenance Tickets**: ဖွင့်ထားဆဲ ${activeTotal} ခု (အရေးကြီး P1: ${urgentOpen} ခု)။`);
    }

    // 8. Roles (system vs custom + role names + assigned user counts)
    if (requestedDomains.includes('roles') && hasUserPermission(userPermissions, user.roles, ['roles.read'])) {
      domainsQueried.push('roles');
      const roles = await prisma.role.findMany({
        where: { companyId: user.companyId, isActive: true },
        select: {
          name: true,
          isSystem: true,
          _count: { select: { userRoles: { where: { user: { deletedAt: null } } } } },
        },
        orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      });
      const systemCount = roles.filter((r) => r.isSystem).length;
      const customCount = roles.length - systemCount;
      const roleDetails = roles
        .map((r) => `${r.name} (${r.isSystem ? 'System' : 'Custom'}, ${r._count.userRoles} ${r._count.userRoles === 1 ? 'user' : 'users'})`)
        .join('; ');
      promptLines.push(
        `Roles (Organization-wide): Total=${roles.length} (System=${systemCount}, Custom=${customCount})${roleDetails ? ` | List: ${roleDetails}` : ''}`,
      );
      enLines.push(
        `- **Roles**: **${roles.length} total** (${systemCount} system, ${customCount} custom)${roleDetails ? ` — ${roleDetails}` : ''}.`,
      );
      myLines.push(
        `- **Roles**: စုစုပေါင်း **${roles.length} ခု** (System ${systemCount} ခု၊ Custom ${customCount} ခု)${roleDetails ? ` — ${roleDetails}` : ''}။`,
      );
    }

    // 9. Users (active / inactive / locked)
    if (requestedDomains.includes('users') && hasUserPermission(userPermissions, user.roles, ['users.read'])) {
      domainsQueried.push('users');
      const [totalUsers, activeUsers, lockedUsers] = await Promise.all([
        prisma.user.count({ where: { companyId: user.companyId, deletedAt: null } }),
        prisma.user.count({ where: { companyId: user.companyId, deletedAt: null, isActive: true } }),
        prisma.user.count({ where: { companyId: user.companyId, deletedAt: null, isLocked: true } }),
      ]);
      const inactiveUsers = Math.max(0, totalUsers - activeUsers);
      promptLines.push(`Users (Organization-wide): Total=${totalUsers}, Active=${activeUsers}, Inactive=${inactiveUsers}, Locked=${lockedUsers}`);
      enLines.push(`- **Users**: **${totalUsers} total** (${activeUsers} active, ${inactiveUsers} inactive, ${lockedUsers} locked).`);
      myLines.push(`- **Users**: စုစုပေါင်း **${totalUsers} ဦး** (Active ${activeUsers}၊ Inactive ${inactiveUsers}၊ Locked ${lockedUsers})။`);
    }

    // 10. Divisions / Departments
    if (requestedDomains.includes('departments') && hasUserPermission(userPermissions, user.roles, ['departments.read'])) {
      domainsQueried.push('departments');
      const departments = await prisma.department.findMany({
        where: { companyId: user.companyId, isActive: true },
        select: { name: true, code: true },
        orderBy: { name: 'asc' },
      });
      const preview = formatPreviewList(departments.map((d) => (d.code ? `${d.name} (${d.code})` : d.name)));
      promptLines.push(`Divisions/Departments (Organization-wide): Total=${departments.length}${preview ? ` | List: ${preview}` : ''}`);
      enLines.push(`- **Divisions / Departments**: **${departments.length} active**${preview ? ` (${preview})` : ''}.`);
      myLines.push(`- **ဌာနများ (Divisions)**: စုစုပေါင်း **${departments.length} ခု**${preview ? ` (${preview})` : ''}။`);
    }

    // 11. Positions
    if (requestedDomains.includes('positions') && hasUserPermission(userPermissions, user.roles, ['positions.read'])) {
      domainsQueried.push('positions');
      const positions = await prisma.position.findMany({
        where: { companyId: user.companyId, isActive: true },
        select: { name: true },
        orderBy: [{ level: 'asc' }, { name: 'asc' }],
      });
      const preview = formatPreviewList(positions.map((p) => p.name));
      promptLines.push(`Positions (Organization-wide): Total=${positions.length}${preview ? ` | List: ${preview}` : ''}`);
      enLines.push(`- **Positions**: **${positions.length} active**${preview ? ` (${preview})` : ''}.`);
      myLines.push(`- **ရာထူးများ (Positions)**: စုစုပေါင်း **${positions.length} ခု**${preview ? ` (${preview})` : ''}။`);
    }

    // 12. Properties (always lists all properties accessible to the user's role, plus notes Active Property filter)
    if (requestedDomains.includes('properties') && hasUserPermission(userPermissions, user.roles, ['properties.read'])) {
      domainsQueried.push('properties');
      const propListWhere: Record<string, unknown> = {
        companyId: user.companyId,
        deletedAt: null,
        ...(scope.allowedPropertyIds ? { id: { in: scope.allowedPropertyIds } } : {}),
      };
      const properties = await prisma.property.findMany({
        where: propListWhere,
        select: {
          id: true,
          name: true,
          propertyType: true,
          status: true,
          _count: { select: { units: { where: { deletedAt: null } } } },
        },
        orderBy: { name: 'asc' },
      });
      const preview = formatPreviewList(
        properties.map((p) => {
          const activeTag = scope.singlePropertyId === p.id ? ', currently active' : '';
          return `${p.name} (${p.propertyType}, ${p.status}, ${p._count.units} units${activeTag})`;
        }),
        15,
        '; ',
      );
      const activeNoteEn = scope.singlePropertyId ? ` (Active Property selected: ${scope.scopeLabel})` : '';
      const activeNoteMy = scope.singlePropertyId ? ` (လက်ရှိ Active Property: ${scope.scopeLabel})` : '';
      promptLines.push(`Properties (All Accessible): Total=${properties.length}${activeNoteEn}${preview ? ` | List: ${preview}` : ''}`);
      enLines.push(`- **Properties**: **${properties.length} total**${activeNoteEn}${preview ? ` — ${preview}` : ''}.`);
      myLines.push(`- **Properties**: စုစုပေါင်း **${properties.length} ခု**${activeNoteMy}${preview ? ` — ${preview}` : ''}။`);
    }

    // 13. Branches
    if (requestedDomains.includes('branches') && hasUserPermission(userPermissions, user.roles, ['company.read', 'company.manage'])) {
      domainsQueried.push('branches');
      const branches = await prisma.branch.findMany({
        where: { companyId: user.companyId, isActive: true },
        select: { name: true, code: true },
        orderBy: { name: 'asc' },
      });
      const preview = formatPreviewList(branches.map((b) => (b.code ? `${b.name} (${b.code})` : b.name)));
      promptLines.push(`Branches (Organization-wide): Total=${branches.length}${preview ? ` | List: ${preview}` : ''}`);
      enLines.push(`- **Branches**: **${branches.length} active**${preview ? ` (${preview})` : ''}.`);
      myLines.push(`- **ရုံးခွဲများ (Branches)**: စုစုပေါင်း **${branches.length} ခု**${preview ? ` (${preview})` : ''}။`);
    }

    // 14. Charge Types
    if (requestedDomains.includes('charge_types') && hasUserPermission(userPermissions, user.roles, ['billing-charge-types.read', 'charge-category.read'])) {
      domainsQueried.push('charge_types');
      const ctWhere: Record<string, unknown> = {
        companyId: user.companyId,
        isActive: true,
        ...buildNullablePropertyWhere(scope.propertyIds),
      };
      const ctGroups = await prisma.chargeType.groupBy({
        by: ['category'],
        where: ctWhere,
        _count: true,
      });
      const totalCt = ctGroups.reduce((sum, g) => sum + g._count, 0);
      const breakdown = ctGroups
        .sort((a, b) => b._count - a._count)
        .map((g) => `${g.category}: ${g._count}`)
        .join(', ');
      promptLines.push(`Charge Types: Total=${totalCt}${breakdown ? ` (${breakdown})` : ''}`);
      enLines.push(`- **Charge Types**: **${totalCt} active**${breakdown ? ` (${breakdown})` : ''}.`);
      myLines.push(`- **Charge Types**: စုစုပေါင်း **${totalCt} မျိုး**${breakdown ? ` (${breakdown})` : ''}။`);
    }

    // 15. Meter Setups
    if (requestedDomains.includes('meters') && hasUserPermission(userPermissions, user.roles, ['meter.read'])) {
      domainsQueried.push('meters');
      const meterGroups = await prisma.meterSetup.groupBy({
        by: ['meterType'],
        where: { companyId: user.companyId, isActive: true, ...propWhere },
        _count: true,
      });
      const totalMeters = meterGroups.reduce((sum, g) => sum + g._count, 0);
      const breakdown = meterGroups
        .sort((a, b) => b._count - a._count)
        .map((g) => `${g.meterType}: ${g._count}`)
        .join(', ');
      promptLines.push(`Meter Setups: Total=${totalMeters}${breakdown ? ` (${breakdown})` : ''}`);
      enLines.push(`- **Meters**: **${totalMeters} active**${breakdown ? ` (${breakdown})` : ''}.`);
      myLines.push(`- **မီတာများ (Meters)**: စုစုပေါင်း **${totalMeters} လုံး**${breakdown ? ` (${breakdown})` : ''}။`);
    }

    if (domainsQueried.length === 0) {
      return {
        scopeLabel: scope.scopeLabel,
        usedLiveData: false,
        domainsQueried: [],
        deniedDomains,
        promptBlock: '',
        fallbackSummaryEn: '',
        fallbackSummaryMy: '',
      };
    }

    return {
      scopeLabel: scope.scopeLabel,
      usedLiveData: true,
      domainsQueried,
      deniedDomains,
      promptBlock: [
        `=== LIVE PMS DATA SNAPSHOT (Scope: ${scope.scopeLabel}, Date: ${today.toISOString().split('T')[0]}) ===`,
        ...promptLines,
      ].join('\n'),
      fallbackSummaryEn: `**Live Summary (${scope.scopeLabel})**\n` + enLines.join('\n'),
      fallbackSummaryMy: `**လက်ရှိအခြေအနေ (${scope.scopeLabel})**\n` + myLines.join('\n'),
    };
  }
}

export const aiLiveDataService = new AiLiveDataService();
