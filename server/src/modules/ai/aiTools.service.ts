import { prisma } from '../../common/database';
import {
  aiLiveDataService,
  ALL_LIVE_DOMAINS,
  buildNullablePropertyWhere,
  buildTenantPropertyScopeWhere,
  hasDomainPermission,
  LIVE_DOMAIN_LABELS,
  type LiveDomain,
  type ResolvedScope,
} from './aiLiveData.service';
import { hasUserPermission } from './pmsKnowledgeBase';
import type { AiActionLink } from './ai.service';

export interface AiToolContext {
  user: { sub: string; companyId: string; roles: string[] };
  permissions: string[];
  requestedPropertyId?: string;
  currentPath?: string;
  isMy: boolean;
}

export interface AiToolResult {
  result: Record<string, unknown>;
  usedLiveData: boolean;
  scopeLabel?: string;
  suggestedActions?: AiActionLink[];
}

interface ToolExecutionEnv {
  args: Record<string, unknown>;
  ctx: AiToolContext;
  scope: ResolvedScope;
  propWhere: Record<string, unknown>;
}

const VALID_LIVE_DOMAINS = new Set<LiveDomain>(ALL_LIVE_DOMAINS);

const SUMMARY_DOMAIN_ACTIONS: Partial<
  Record<LiveDomain, { label: string; labelMy: string; path: string; section: string; perm: string }>
> = {
  roles: { label: 'Roles & Permissions', labelMy: 'Roles & Permissions', path: '/admin/roles', section: 'Administration', perm: 'roles.read' },
  users: { label: 'Users', labelMy: 'Users (အသုံးပြုသူများ)', path: '/admin/users', section: 'Administration', perm: 'users.read' },
  departments: { label: 'Divisions', labelMy: 'Divisions (ဌာနများ)', path: '/admin/departments', section: 'Administration', perm: 'departments.read' },
  positions: { label: 'Positions', labelMy: 'Positions (ရာထူးများ)', path: '/admin/positions', section: 'Administration', perm: 'positions.read' },
  properties: { label: 'Properties', labelMy: 'Properties', path: '/admin/properties', section: 'Organization', perm: 'properties.read' },
  branches: { label: 'Company & Branches', labelMy: 'Company & Branches', path: '/admin/company', section: 'Organization', perm: 'company.read' },
  charge_types: { label: 'Charge Types', labelMy: 'Charge Types', path: '/admin/billing/charge-types', section: 'Billing', perm: 'billing-charge-types.read' },
  meters: { label: 'Meter Setup', labelMy: 'Meter Setup', path: '/admin/billing/meter-setup', section: 'Billing', perm: 'meter.read' },
};

/**
 * Bidirectional English <-> Myanmar location terms for regions, cities, and Yangon townships
 * so queries like "Yangon" or "Bahan" match Burmese addresses ("ရန်ကုန်", "ဗဟန်း") and vice versa.
 */
const MYANMAR_LOCATION_SYNONYMS: ReadonlyArray<readonly string[]> = [
  ['yangon', 'rangoon', 'ရန်ကုန်'],
  ['mandalay', 'မန္တလေး'],
  ['naypyitaw', 'nay pyi taw', 'နေပြည်တော်'],
  ['bago', 'ပဲခူး'],
  ['taunggyi', 'တောင်ကြီး'],
  ['mawlamyine', 'မော်လမြိုင်'],
  ['pathein', 'ပုသိမ်'],
  ['pyay', 'ပြည်'],
  ['monywa', 'မုံရွာ'],
  ['meiktila', 'မိတ္ထီလာ'],
  ['magway', 'မကွေး'],
  ['myitkyina', 'မြစ်ကြီးနား'],
  ['lashio', 'လားရှိုး'],
  ['sittwe', 'စစ်တွေ'],
  ['dawei', 'ထားဝယ်'],
  ['myeik', 'မြိတ်'],
  ['bahan', 'ဗဟန်း'],
  ['hlaing', 'hlaine', 'လှိုင်'],
  ['kamayut', 'ကမာရွတ်'],
  ['sanchaung', 'san chaung', 'စမ်းချောင်း'],
  ['mayangone', 'mayangon', 'မရမ်းကုန်း'],
  ['latha', 'လသာ'],
  ['lanmadaw', 'လမ်းမတော်'],
  ['kyauktada', 'ကျောက်တံတား'],
  ['pabedan', 'ပန်းဘဲတန်း'],
  ['botahtaung', 'ဗိုလ်တထောင်'],
  ['pazundaung', 'ပုဇွန်တောင်'],
  ['ahlone', 'ahlon', 'အလုံ'],
  ['kyimyindaing', 'kyeemyindaing', 'ကြည့်မြင်တိုင်'],
  ['dagon', 'ဒဂုံ'],
  ['north dagon', 'ဒဂုံမြောက်', 'မြောက်ဒဂုံ'],
  ['south dagon', 'ဒဂုံတောင်', 'တောင်ဒဂုံ'],
  ['east dagon', 'ဒဂုံအရှေ့', 'အရှေ့ဒဂုံ'],
  ['tamwe', 'tarmwe', 'တာမွေ'],
  ['yankin', 'ရန်ကင်း'],
  ['thingangyun', 'သင်္ဃန်းကျွန်း'],
  ['mingalar taung nyunt', 'mingala taungnyunt', 'မင်္ဂလာတောင်ညွန့်'],
  ['mingaladon', 'မင်္ဂလာဒုံ'],
  ['insein', 'အင်းစိန်'],
  ['north okkalapa', 'မြောက်ဥက္ကလာပ'],
  ['south okkalapa', 'တောင်ဥက္ကလာပ'],
  ['thaketa', 'သာကေတ'],
  ['dawbon', 'ဒေါပုံ'],
  ['thanlyin', 'syriam', 'သန်လျင်'],
  ['shwepyitha', 'ရွှေပြည်သာ'],
  ['hlaingthaya', 'hlaing thar yar', 'လှိုင်သာယာ'],
  ['dalla', 'dala', 'ဒလ'],
];

function hasPerm(ctx: AiToolContext, required: string[]): boolean {
  return hasUserPermission(ctx.permissions, ctx.user.roles, required);
}

function deniedResult(requiredPermission: string, scopeLabel: string): AiToolResult {
  return {
    result: { error: 'ACCESS_DENIED', requiredPermission },
    usedLiveData: false,
    scopeLabel,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function dateStr(d?: Date | null): string | null {
  return d ? d.toISOString().split('T')[0] : null;
}

function formatFloor(unit?: { floorLabel?: string | null; floorNumber?: number | null } | null): string | null {
  if (!unit) return null;
  if (unit.floorLabel) return unit.floorLabel;
  return unit.floorNumber != null ? `Floor ${unit.floorNumber}` : null;
}

function tenantDisplayName(t?: {
  tenantType?: string | null;
  companyName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
} | null): string {
  if (!t) return '—';
  if (t.tenantType && t.tenantType !== 'individual') {
    return (t.companyName || t.lastName || t.firstName || '—').trim();
  }
  return (t.lastName || t.companyName || t.firstName || '—').trim();
}

function cleanInput(val: unknown): string {
  return typeof val === 'string' ? val.replace(/[\u200B-\u200D\uFEFF]/g, '').trim() : '';
}

function expandLocationTerms(raw: string): string[] {
  const clean = cleanInput(raw);
  if (!clean) return [];
  const lower = clean.toLowerCase();
  const terms = new Set<string>([clean]);
  for (const group of MYANMAR_LOCATION_SYNONYMS) {
    if (group.some((alias) => lower === alias || lower.includes(alias) || (alias.includes(lower) && lower.length >= 4))) {
      for (const alias of group) terms.add(alias);
    }
  }
  return Array.from(terms);
}

function buildAddressOrClauses(terms: string[]) {
  return terms.flatMap((loc) => [
    { addressLine1: { contains: loc, mode: 'insensitive' as const } },
    { addressLine2: { contains: loc, mode: 'insensitive' as const } },
    { city: { contains: loc, mode: 'insensitive' as const } },
    { state: { contains: loc, mode: 'insensitive' as const } },
    { country: { contains: loc, mode: 'insensitive' as const } },
  ]);
}

/**
 * Gemini REST API Function Declarations (read-only, permission-checked PMS tools).
 */
export const GEMINI_TOOL_DECLARATIONS = [
  {
    name: 'get_pms_summary',
    description:
      'Get live aggregate counts, totals, and lists for the organization and active property: units & per-floor vacant breakdown, tenants, active & expiring leases, billing schedules pending review vs confirmed, overdue/unpaid/MTD invoices, MTD receipts, open maintenance tickets, roles (system vs custom count, role names, user count per role), users (active/inactive/locked), departments/divisions, positions, properties, branches, charge_types, and meters (by meter type).',
    parameters: {
      type: 'OBJECT',
      properties: {
        domains: {
          type: 'ARRAY',
          description:
            'List of domains to query: units, tenants, leases, schedules, invoices, receipts, maintenance, roles, users, departments, positions, properties, branches, charge_types, meters. Leave empty for an overall operational summary.',
          items: { type: 'STRING' },
        },
      },
    },
  },
  {
    name: 'lookup_unit',
    description:
      'Search specific P-Units by unit number, floor number, or status (available, occupied, reserved, maintenance, not_for_rent). Returns unit details, floor, rate/currency, and current active lease & tenant.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Unit number or partial code (e.g. "A-101", "205", "G-01"). Optional if filtering by floorNumber or status.',
        },
        status: {
          type: 'STRING',
          description: 'Optional unit status filter: available, occupied, reserved, maintenance, not_for_rent.',
        },
        floorNumber: {
          type: 'INTEGER',
          description: 'Optional integer floor number (e.g. 0 for Ground Floor, 1 for 1F, 2 for 2F).',
        },
      },
    },
  },
  {
    name: 'lookup_tenant',
    description:
      'Search specific Tenants by name (English or Myanmar), company name, tenant code, phone/mobile, email, ID/NRC number, OR by address/city/township/region (supports English <-> Myanmar location matching like Yangon <-> ရန်ကုန်, Bahan <-> ဗဟန်း). Returns totalMatched count plus up to 10 matching tenants with full profile details (address, phone, mobile, viber, email, ID/NRC, father name, contact person, KYC, active leases, unpaid invoices).',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional tenant name, company name, code, phone/mobile, email, or ID number to search for.',
        },
        addressQuery: {
          type: 'STRING',
          description: 'Optional city, township, region, or street keyword to filter tenants by address (e.g. "Yangon", "Bahan", "ရန်ကုန်", "Mandalay").',
        },
      },
    },
  },
  {
    name: 'lookup_lease',
    description:
      'Search specific Leases by lease number, unit number, tenant name, status (active, draft, expired, terminated), or leases expiring within a given number of days.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional lease number, unit number, or tenant name.',
        },
        status: {
          type: 'STRING',
          description: 'Optional status filter: active, draft, expired, terminated.',
        },
        expiringWithinDays: {
          type: 'INTEGER',
          description: 'Optional number of days from today to find active leases expiring soon (e.g. 30, 60, 90).',
        },
      },
    },
  },
  {
    name: 'lookup_invoice',
    description:
      'Search specific Invoices by invoice number, tenant name, unit number, or status (draft, issued, sent, partially_paid, paid, overdue, voided). Returns amounts, due date, and outstanding balance.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional invoice number, tenant name, or unit number.',
        },
        status: {
          type: 'STRING',
          description: 'Optional status filter: draft, issued, sent, partially_paid, paid, overdue, voided.',
        },
      },
    },
  },
  {
    name: 'lookup_meter_records',
    description:
      'Search recent Meter Records (electricity/water readings) by meter number, unit number, or tenant code. Returns latest readings with start unit, end unit, usage, rate, and bill date.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional meter number, unit number, or tenant code.',
        },
      },
    },
  },
  {
    name: 'lookup_receipt',
    description:
      'Search AR Receipts (payments collected from tenants) by receipt number, tenant name/code, payment reference, status (pending, confirmed, reversed, refunded), or paymentMethod (cash, bank_transfer, cheque, online, giro, credit_card).',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional receipt number, tenant name/code, or payment reference.',
        },
        status: {
          type: 'STRING',
          description: 'Optional receipt status: pending, confirmed, reversed, refunded.',
        },
        paymentMethod: {
          type: 'STRING',
          description: 'Optional payment method: cash, bank_transfer, cheque, online, giro, credit_card.',
        },
      },
    },
  },
  {
    name: 'lookup_maintenance_ticket',
    description:
      'Search Maintenance Tickets by ticket number, title, unit number, status (open, assigned, in_progress, pending_parts, completed, closed, cancelled, reopened), priority (P1, P2, P3, P4), or urgentOnly flag.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional ticket number, title keyword, or unit number.',
        },
        status: {
          type: 'STRING',
          description: 'Optional status filter: open, assigned, in_progress, pending_parts, completed, closed, cancelled, reopened.',
        },
        priority: {
          type: 'STRING',
          description: 'Optional priority filter: P1, P2, P3, P4.',
        },
        urgentOnly: {
          type: 'BOOLEAN',
          description: 'Set true to return only urgent or P1 tickets.',
        },
      },
    },
  },
  {
    name: 'lookup_ap_invoice',
    description:
      'Search Accounts Payable (AP) vendor invoices by AP invoice number, vendor name, vendor invoice number, PO reference, status (pending, approved, partially_paid, paid, overdue, rejected), or overdueOnly flag.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional AP invoice number, vendor name, vendor invoice no, or PO reference.',
        },
        status: {
          type: 'STRING',
          description: 'Optional status filter: pending, approved, partially_paid, paid, overdue, rejected.',
        },
        overdueOnly: {
          type: 'BOOLEAN',
          description: 'Set true to return only unpaid/partially paid AP invoices past due date.',
        },
      },
    },
  },
  {
    name: 'get_finance_summary',
    description:
      'Get live Finance, AR & AP analytics for the active property (and GL journal counts for the company): AR Aging buckets (current, 1-30, 31-60, 61-90, 90+ days overdue) by currency, MTD Collection Rate (billed vs collected), AP unpaid/overdue totals & MTD expenses, and GL Journal Entry counts (posted vs draft).',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
];

const TOOL_REQUIRED_PERMISSIONS: Record<string, string[]> = {
  lookup_unit: ['unit.read', 'properties.read'],
  lookup_tenant: ['tenants.read'],
  lookup_lease: ['leases.read'],
  lookup_invoice: ['billing-invoices.read'],
  lookup_meter_records: ['meter.read', 'reports-meter-records.read'],
  lookup_receipt: ['ar-receipts.read'],
  lookup_maintenance_ticket: ['maintenance-tickets.read'],
  lookup_ap_invoice: ['ap-invoices.read'],
  get_finance_summary: ['ar-aging.read', 'ar-receipts.read', 'ap-invoices.read', 'ap-expenses.read', 'finance-journal.read'],
};

/**
 * Returns only the Gemini function declarations that this user has permission to invoke,
 * and narrows `get_pms_summary` to only list domains the user is authorized to view.
 */
export function getAllowedToolDeclarations(userPermissions: string[], userRoles: string[]) {
  const allowedDomains = ALL_LIVE_DOMAINS.filter((d) =>
    hasDomainPermission(d, userPermissions, userRoles),
  );

  return GEMINI_TOOL_DECLARATIONS.flatMap((decl) => {
    if (decl.name === 'get_pms_summary') {
      if (allowedDomains.length === 0) return [];
      const domainList = allowedDomains.join(', ');
      return [{
        ...decl,
        description: `Get live aggregate counts, totals, and lists for the organization and active property across your permitted domains ONLY: ${domainList}.`,
        parameters: {
          ...decl.parameters,
          properties: {
            domains: {
              type: 'ARRAY',
              description: `List of permitted domains to query (ONLY from: ${domainList}). Leave empty for a summary of your accessible operational domains.`,
              items: { type: 'STRING' },
            },
          },
        },
      }];
    }

    const req = TOOL_REQUIRED_PERMISSIONS[decl.name];
    if (req && !hasUserPermission(userPermissions, userRoles, req)) {
      return [];
    }
    return [decl];
  });
}

export class AiToolsService {
  async executeTool(
    toolName: string,
    rawArgs: Record<string, unknown> | undefined,
    ctx: AiToolContext,
  ): Promise<AiToolResult> {
    const scope = await aiLiveDataService.resolveScope(ctx.user, ctx.requestedPropertyId);
    const propWhere = scope.propertyIds
      ? (scope.propertyIds.length === 1 ? { propertyId: scope.propertyIds[0] } : { propertyId: { in: scope.propertyIds } })
      : {};
    const env: ToolExecutionEnv = { args: rawArgs || {}, ctx, scope, propWhere };

    switch (toolName) {
      case 'get_pms_summary': return this.handlePmsSummary(env);
      case 'lookup_unit': return this.handleLookupUnit(env);
      case 'lookup_tenant': return this.handleLookupTenant(env);
      case 'lookup_lease': return this.handleLookupLease(env);
      case 'lookup_invoice': return this.handleLookupInvoice(env);
      case 'lookup_meter_records': return this.handleLookupMeterRecords(env);
      case 'lookup_receipt': return this.handleLookupReceipt(env);
      case 'lookup_maintenance_ticket': return this.handleLookupMaintenanceTicket(env);
      case 'lookup_ap_invoice': return this.handleLookupApInvoice(env);
      case 'get_finance_summary': return this.handleFinanceSummary(env);
      default:
        return {
          result: { error: `Unknown tool: ${toolName}` },
          usedLiveData: false,
          scopeLabel: scope.scopeLabel,
        };
    }
  }

  private async handlePmsSummary({ args, ctx, scope }: ToolExecutionEnv): Promise<AiToolResult> {
    const rawDomains = Array.isArray(args.domains) ? (args.domains as string[]) : [];
    const requested = rawDomains.filter((d): d is LiveDomain => VALID_LIVE_DOMAINS.has(d as LiveDomain));

    const deniedRequested = requested.filter(
      (d) => !hasDomainPermission(d, ctx.permissions, ctx.user.roles),
    );
    const allowedRequested = requested.filter((d) =>
      hasDomainPermission(d, ctx.permissions, ctx.user.roles),
    );

    if (requested.length > 0 && allowedRequested.length === 0) {
      const deniedNames = deniedRequested.map((d) => LIVE_DOMAIN_LABELS[d].en);
      return {
        result: {
          error: 'ACCESS_DENIED',
          deniedDomains: deniedRequested,
          deniedSections: deniedNames,
          message: `You do not have menu permission to access: ${deniedNames.join(', ')}.`,
        },
        usedLiveData: false,
        scopeLabel: scope.scopeLabel,
      };
    }

    const defaultAllowed = (['units', 'leases', 'schedules', 'invoices'] as LiveDomain[]).filter((d) =>
      hasDomainPermission(d, ctx.permissions, ctx.user.roles),
    );
    const targetDomains: LiveDomain[] = requested.length > 0
      ? allowedRequested
      : defaultAllowed;

    if (targetDomains.length === 0) {
      return {
        result: {
          error: 'ACCESS_DENIED',
          message: 'Your role does not have permission to view operational summary data.',
        },
        usedLiveData: false,
        scopeLabel: scope.scopeLabel,
      };
    }

    const snap = await aiLiveDataService.getLiveSnapshot(ctx.user, ctx.permissions, {
      message: `summary ${targetDomains.join(' ')}`,
      currentPath: ctx.currentPath,
      propertyId: ctx.requestedPropertyId,
      domains: targetDomains,
    });

    const suggestedActions: AiActionLink[] = [];
    for (const dom of snap.domainsQueried) {
      const meta = SUMMARY_DOMAIN_ACTIONS[dom];
      if (!meta) continue;
      if (!hasPerm(ctx, [meta.perm])) continue;
      suggestedActions.push({
        label: ctx.isMy ? meta.labelMy : meta.label,
        path: meta.path,
        allowed: true,
        section: meta.section,
      });
    }

    return {
      result: {
        scope: snap.scopeLabel,
        summary: snap.promptBlock || 'No accessible summary domains for your permissions.',
        ...(deniedRequested.length > 0
          ? {
              deniedDomains: deniedRequested,
              accessDeniedNote: `ACCESS_DENIED for: ${deniedRequested.map((d) => LIVE_DOMAIN_LABELS[d].en).join(', ')}. Do NOT answer or guess anything about those restricted sections.`,
            }
          : {}),
      },
      usedLiveData: snap.usedLiveData,
      scopeLabel: snap.scopeLabel,
      suggestedActions,
    };
  }

  private async handleLookupUnit({ args, ctx, scope, propWhere }: ToolExecutionEnv): Promise<AiToolResult> {
    if (!hasPerm(ctx, ['unit.read', 'properties.read'])) {
      return deniedResult('unit.read', scope.scopeLabel);
    }

    const q = cleanInput(args.query);
    const status = cleanInput(args.status).toLowerCase();
    const floorNumber = typeof args.floorNumber === 'number' && Number.isInteger(args.floorNumber)
      ? args.floorNumber
      : undefined;

    if (floorNumber !== undefined && scope.floorScope && !scope.floorScope.includes(floorNumber)) {
      return {
        result: { error: 'FLOOR_ACCESS_DENIED', message: `Your role does not have access to floor ${floorNumber}.` },
        usedLiveData: false,
        scopeLabel: scope.scopeLabel,
      };
    }

    const where: Record<string, unknown> = {
      companyId: ctx.user.companyId,
      deletedAt: null,
      ...propWhere,
      ...(floorNumber !== undefined
        ? { floorNumber }
        : scope.floorScope
          ? { floorNumber: { in: scope.floorScope } }
          : {}),
      ...(status ? { status } : {}),
      ...(q
        ? {
            OR: [
              { unitNumber: { contains: q, mode: 'insensitive' } },
              { floorLabel: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const canReadLeases = hasPerm(ctx, ['leases.read']);
    const units = await prisma.unit.findMany({
      where,
      select: {
        id: true,
        propertyId: true,
        unitNumber: true,
        floorNumber: true,
        floorLabel: true,
        unitType: true,
        areaSqft: true,
        status: true,
        rate: true,
        currency: true,
        property: { select: { name: true } },
        ...(canReadLeases
          ? {
              leases: {
                where: { status: 'active', deletedAt: null },
                select: {
                  leaseNumber: true,
                  rentAmount: true,
                  currency: true,
                  startDate: true,
                  endDate: true,
                  tenant: { select: { tenantType: true, companyName: true, firstName: true, lastName: true } },
                },
                take: 1,
              },
            }
          : {}),
      },
      orderBy: [{ floorNumber: 'asc' }, { unitNumber: 'asc' }],
      take: 8,
    });

    const formatted = units.map((u: any) => {
      const activeLease = u.leases?.[0];
      return {
        unitNumber: u.unitNumber,
        property: u.property?.name || null,
        floor: formatFloor(u),
        unitType: u.unitType,
        areaSqft: u.areaSqft != null ? Number(u.areaSqft) : null,
        status: u.status,
        rate: u.rate != null ? Number(u.rate) : null,
        currency: u.currency,
        activeLease: activeLease
          ? {
              leaseNumber: activeLease.leaseNumber,
              tenant: tenantDisplayName(activeLease.tenant),
              rentAmount: Number(activeLease.rentAmount),
              currency: activeLease.currency,
              startDate: dateStr(activeLease.startDate),
              endDate: dateStr(activeLease.endDate),
            }
          : null,
      };
    });

    const actions: AiActionLink[] = units.length > 0
      ? [{
          label: ctx.isMy ? `Property Detail (${units[0].property?.name || 'P-Units'})` : `Open ${units[0].property?.name || 'Property'} P-Units`,
          path: `/admin/properties/${units[0].propertyId}`,
          allowed: true,
          section: 'Organization',
        }]
      : [];

    return {
      result: { scope: scope.scopeLabel, count: formatted.length, units: formatted },
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: actions,
    };
  }

  private async handleLookupTenant({ args, ctx, scope, propWhere }: ToolExecutionEnv): Promise<AiToolResult> {
    if (!hasPerm(ctx, ['tenants.read'])) {
      return deniedResult('tenants.read', scope.scopeLabel);
    }

    const cleanQ = cleanInput(args.query);
    const cleanAddrQ = cleanInput(args.addressQuery);
    if (!cleanQ && !cleanAddrQ) {
      return {
        result: { error: 'Please provide a tenant name, code, phone, email, or address/city/township to search.' },
        usedLiveData: false,
        scopeLabel: scope.scopeLabel,
      };
    }

    const andClauses: Record<string, unknown>[] = [];
    const tenantPropScope = buildTenantPropertyScopeWhere(scope.propertyIds);
    if (Object.keys(tenantPropScope).length > 0) {
      andClauses.push(tenantPropScope);
    }

    if (cleanQ) {
      const asciiDigitsQ = cleanQ.replace(/[\u1040-\u1049]/g, (ch) => String(ch.charCodeAt(0) - 0x1040));
      const compactQ = cleanQ.replace(/\s+/g, '');
      const noHonorificQ = compactQ.replace(/^(ဆရာမ|ဆရာ|မောင်|ဒေါ်|ဦး|ကို|မ)/, '').trim();
      const phoneDigits = asciiDigitsQ.replace(/[\s\-()+]/g, '');
      const phoneNoLeadingZero = /^0\d{6,}$/.test(phoneDigits) ? phoneDigits.slice(1) : '';

      const searchTerms = Array.from(
        new Set(
          [
            cleanQ,
            compactQ,
            noHonorificQ.length >= 2 ? noHonorificQ : '',
            asciiDigitsQ !== cleanQ ? asciiDigitsQ : '',
            phoneNoLeadingZero,
          ].filter(Boolean),
        ),
      );

      andClauses.push({
        OR: [
          ...searchTerms.flatMap((term) => [
            { firstName: { contains: term, mode: 'insensitive' as const } },
            { lastName: { contains: term, mode: 'insensitive' as const } },
            { companyName: { contains: term, mode: 'insensitive' as const } },
            { code: { contains: term, mode: 'insensitive' as const } },
            { phone: { contains: term, mode: 'insensitive' as const } },
            { mobile: { contains: term, mode: 'insensitive' as const } },
            { viberNumber: { contains: term, mode: 'insensitive' as const } },
            { email: { contains: term, mode: 'insensitive' as const } },
            { idNumber: { contains: term, mode: 'insensitive' as const } },
            { contactPersonName: { contains: term, mode: 'insensitive' as const } },
          ]),
          ...buildAddressOrClauses(expandLocationTerms(cleanQ)),
        ],
      });
    }

    if (cleanAddrQ) {
      andClauses.push({ OR: buildAddressOrClauses(expandLocationTerms(cleanAddrQ)) });
    }

    const canReadLeases = hasPerm(ctx, ['leases.read']);
    const canReadInvoices = hasPerm(ctx, ['billing-invoices.read']);
    const tenantWhere: Record<string, unknown> = {
      companyId: ctx.user.companyId,
      deletedAt: null,
      ...(andClauses.length > 0 ? { AND: andClauses } : {}),
    };

    const [totalMatched, tenants] = await Promise.all([
      prisma.tenant.count({ where: tenantWhere }),
      prisma.tenant.findMany({
        where: tenantWhere,
        select: {
          id: true,
          code: true,
          firstName: true,
          lastName: true,
          companyName: true,
          tenantType: true,
          currency: true,
          phone: true,
          mobile: true,
          viberNumber: true,
          email: true,
          addressLine1: true,
          addressLine2: true,
          city: true,
          state: true,
          postalCode: true,
          country: true,
          idType: true,
          idNumber: true,
          fatherName: true,
          fatherNrc: true,
          dateOfBirth: true,
          gender: true,
          nationality: true,
          companyRegNo: true,
          companyType: true,
          gstRegNo: true,
          contactPersonName: true,
          contactPersonPhone: true,
          contactPersonEmail: true,
          contactPersonRole: true,
          kycStatus: true,
          isBlacklisted: true,
          isActive: true,
          notes: true,
          tags: true,
          ...(canReadLeases
            ? {
                leases: {
                  where: { deletedAt: null, status: 'active', ...propWhere },
                  select: {
                    leaseNumber: true,
                    rentAmount: true,
                    currency: true,
                    endDate: true,
                    unit: { select: { unitNumber: true, floorLabel: true, floorNumber: true } },
                  },
                  take: 5,
                },
              }
            : {}),
          ...(canReadInvoices
            ? {
                invoices: {
                  where: {
                    invoiceType: 'invoice',
                    status: { in: ['issued', 'sent', 'partially_paid', 'overdue'] },
                    ...propWhere,
                  },
                  select: {
                    invoiceNumber: true,
                    status: true,
                    dueDate: true,
                    totalAmount: true,
                    paidAmount: true,
                    currency: true,
                  },
                  orderBy: { dueDate: 'asc' },
                  take: 5,
                },
              }
            : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    const formatted = tenants.map((t: any) => {
      const openInvoices = (t.invoices || []).map((inv: any) => ({
        invoiceNumber: inv.invoiceNumber,
        status: inv.status,
        dueDate: dateStr(inv.dueDate),
        outstanding: Math.max(0, round2(Number(inv.totalAmount) - Number(inv.paidAmount))),
        currency: inv.currency,
      }));
      const addressParts = [
        t.addressLine1,
        t.addressLine2,
        t.city,
        t.state,
        t.postalCode,
        t.country,
      ].filter((p) => typeof p === 'string' && p.trim().length > 0);

      return {
        code: t.firstName || t.code || null,
        name: tenantDisplayName(t),
        tenantType: t.tenantType,
        currency: t.currency,
        address: addressParts.length > 0 ? addressParts.join(', ') : null,
        phone: t.phone || null,
        mobile: t.mobile || null,
        viberNumber: t.viberNumber || null,
        email: t.email || null,
        idType: t.idType || null,
        idNumber: t.idNumber || null,
        fatherName: t.fatherName || null,
        fatherNrc: t.fatherNrc || null,
        dateOfBirth: dateStr(t.dateOfBirth),
        gender: t.gender || null,
        nationality: t.nationality || null,
        ...(t.companyRegNo || t.companyType || t.gstRegNo
          ? {
              companyRegNo: t.companyRegNo || null,
              companyType: t.companyType || null,
              gstRegNo: t.gstRegNo || null,
            }
          : {}),
        ...(t.contactPersonName || t.contactPersonPhone || t.contactPersonEmail
          ? {
              contactPerson: {
                name: t.contactPersonName || null,
                phone: t.contactPersonPhone || null,
                email: t.contactPersonEmail || null,
                role: t.contactPersonRole || null,
              },
            }
          : {}),
        kycStatus: t.kycStatus || null,
        isBlacklisted: Boolean(t.isBlacklisted),
        isActive: Boolean(t.isActive),
        notes: t.notes || null,
        tags: Array.isArray(t.tags) ? t.tags : [],
        activeLeases: (t.leases || []).map((l: any) => ({
          leaseNumber: l.leaseNumber,
          unit: l.unit?.unitNumber || null,
          floor: formatFloor(l.unit),
          rentAmount: Number(l.rentAmount),
          currency: l.currency,
          endDate: dateStr(l.endDate),
        })),
        openInvoicesCount: openInvoices.length,
        openInvoices,
      };
    });

    const actions: AiActionLink[] = tenants.length === 1
      ? [{
          label: ctx.isMy ? `Tenant အသေးစိတ် (${tenantDisplayName(tenants[0])})` : `Open Tenant (${tenantDisplayName(tenants[0])})`,
          path: `/admin/tenants/${tenants[0].id}`,
          allowed: true,
          section: 'Organization',
        }]
      : totalMatched > 1
        ? [{
            label: ctx.isMy ? 'Tenants စာရင်း ကြည့်ရန်' : 'Open Tenants List',
            path: '/admin/tenants',
            allowed: true,
            section: 'Organization',
          }]
        : [];

    return {
      result: {
        scope: scope.scopeLabel,
        totalMatched,
        showing: formatted.length,
        tenants: formatted,
      },
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: actions,
    };
  }

  private async handleLookupLease({ args, ctx, scope, propWhere }: ToolExecutionEnv): Promise<AiToolResult> {
    if (!hasPerm(ctx, ['leases.read'])) {
      return deniedResult('leases.read', scope.scopeLabel);
    }

    const q = cleanInput(args.query);
    const status = cleanInput(args.status).toLowerCase();
    const expiringDays = typeof args.expiringWithinDays === 'number' && args.expiringWithinDays > 0
      ? Math.min(args.expiringWithinDays, 365)
      : undefined;

    const where: Record<string, unknown> = {
      companyId: ctx.user.companyId,
      deletedAt: null,
      ...propWhere,
      ...(scope.floorScope ? { unit: { floorNumber: { in: scope.floorScope } } } : {}),
      ...(status ? { status } : {}),
      ...(expiringDays
        ? {
            status: 'active',
            endDate: { gte: new Date(), lte: new Date(Date.now() + expiringDays * 86_400_000) },
          }
        : {}),
      ...(q
        ? {
            OR: [
              { leaseNumber: { contains: q, mode: 'insensitive' } },
              { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
              { tenant: { firstName: { contains: q, mode: 'insensitive' } } },
              { tenant: { lastName: { contains: q, mode: 'insensitive' } } },
              { tenant: { companyName: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const leases = await prisma.lease.findMany({
      where,
      select: {
        id: true,
        leaseNumber: true,
        status: true,
        startDate: true,
        endDate: true,
        rentAmount: true,
        currency: true,
        billingCycle: true,
        property: { select: { name: true } },
        unit: { select: { unitNumber: true, floorLabel: true, floorNumber: true } },
        tenant: { select: { tenantType: true, companyName: true, firstName: true, lastName: true } },
      },
      orderBy: expiringDays ? { endDate: 'asc' } : { createdAt: 'desc' },
      take: 8,
    });

    const formatted = leases.map((l) => ({
      leaseNumber: l.leaseNumber,
      status: l.status,
      property: l.property?.name || null,
      unit: l.unit?.unitNumber || null,
      floor: formatFloor(l.unit),
      tenant: tenantDisplayName(l.tenant),
      startDate: dateStr(l.startDate),
      endDate: dateStr(l.endDate),
      rentAmount: Number(l.rentAmount),
      currency: l.currency,
      billingCycle: l.billingCycle,
    }));

    const actions: AiActionLink[] = leases.length === 1
      ? [{
          label: ctx.isMy ? `Lease အသေးစိတ် (${leases[0].leaseNumber})` : `Open Lease ${leases[0].leaseNumber}`,
          path: `/admin/leases/${leases[0].id}`,
          allowed: true,
          section: 'Organization',
        }]
      : [];

    return {
      result: { scope: scope.scopeLabel, count: formatted.length, leases: formatted },
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: actions,
    };
  }

  private async handleLookupInvoice({ args, ctx, scope, propWhere }: ToolExecutionEnv): Promise<AiToolResult> {
    if (!hasPerm(ctx, ['billing-invoices.read'])) {
      return deniedResult('billing-invoices.read', scope.scopeLabel);
    }

    const q = cleanInput(args.query);
    const status = cleanInput(args.status).toLowerCase();
    const where: Record<string, unknown> = {
      companyId: ctx.user.companyId,
      invoiceType: 'invoice',
      ...propWhere,
      ...(scope.floorScope ? { unit: { floorNumber: { in: scope.floorScope } } } : {}),
      ...(status ? { status } : {}),
      ...(q
        ? {
            OR: [
              { invoiceNumber: { contains: q, mode: 'insensitive' } },
              { secondRef: { contains: q, mode: 'insensitive' } },
              { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
              { tenant: { firstName: { contains: q, mode: 'insensitive' } } },
              { tenant: { lastName: { contains: q, mode: 'insensitive' } } },
              { tenant: { companyName: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const invoices = await prisma.invoice.findMany({
      where,
      select: {
        id: true,
        invoiceNumber: true,
        status: true,
        billType: true,
        invoiceDate: true,
        dueDate: true,
        totalAmount: true,
        paidAmount: true,
        currency: true,
        unit: { select: { unitNumber: true, floorLabel: true, floorNumber: true } },
        tenant: { select: { tenantType: true, companyName: true, firstName: true, lastName: true } },
      },
      orderBy: status === 'overdue' ? { dueDate: 'asc' } : { invoiceDate: 'desc' },
      take: 8,
    });

    const formatted = invoices.map((inv) => {
      const total = Number(inv.totalAmount);
      const paid = Number(inv.paidAmount);
      return {
        invoiceNumber: inv.invoiceNumber,
        status: inv.status,
        billType: inv.billType,
        invoiceDate: dateStr(inv.invoiceDate),
        dueDate: dateStr(inv.dueDate),
        unit: inv.unit?.unitNumber || null,
        floor: formatFloor(inv.unit),
        tenant: tenantDisplayName(inv.tenant),
        totalAmount: total,
        paidAmount: paid,
        outstanding: Math.max(0, round2(total - paid)),
        currency: inv.currency,
      };
    });

    const actions: AiActionLink[] = invoices.length === 1
      ? [{
          label: ctx.isMy ? `Invoice ကြည့်ရန် (${invoices[0].invoiceNumber})` : `Open Invoice ${invoices[0].invoiceNumber}`,
          path: `/admin/billing/invoices/${invoices[0].id}`,
          allowed: true,
          section: 'Billing',
        }]
      : [];

    return {
      result: { scope: scope.scopeLabel, count: formatted.length, invoices: formatted },
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: actions,
    };
  }

  private async handleLookupMeterRecords({ args, ctx, scope, propWhere }: ToolExecutionEnv): Promise<AiToolResult> {
    if (!hasPerm(ctx, ['meter.read', 'reports-meter-records.read'])) {
      return deniedResult('meter.read', scope.scopeLabel);
    }

    const q = cleanInput(args.query);
    const where: Record<string, unknown> = {
      companyId: ctx.user.companyId,
      ...propWhere,
      ...(scope.floorScope ? { unit: { floorNumber: { in: scope.floorScope } } } : {}),
      ...(q
        ? {
            OR: [
              { meterNo: { contains: q, mode: 'insensitive' } },
              { tenantCode: { contains: q, mode: 'insensitive' } },
              { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const records = await prisma.meterRecordList.findMany({
      where,
      select: {
        meterNo: true,
        meterType: true,
        category: true,
        tenantCode: true,
        startUnit: true,
        endUnit: true,
        rate: true,
        startDate: true,
        endDate: true,
        billDate: true,
        unit: { select: { unitNumber: true, floorLabel: true, floorNumber: true } },
      },
      orderBy: [{ billDate: 'desc' }, { createdAt: 'desc' }],
      take: 8,
    });

    const formatted = records.map((r) => {
      const start = Number(r.startUnit);
      const end = Number(r.endUnit);
      return {
        meterNo: r.meterNo,
        meterType: r.meterType,
        category: r.category,
        unit: r.unit?.unitNumber || null,
        floor: formatFloor(r.unit),
        tenantCode: r.tenantCode,
        startUnit: start,
        endUnit: end,
        usage: round2(end - start),
        rate: Number(r.rate),
        startDate: dateStr(r.startDate),
        endDate: dateStr(r.endDate),
        billDate: dateStr(r.billDate),
      };
    });

    return {
      result: { scope: scope.scopeLabel, count: formatted.length, meterRecords: formatted },
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: hasPerm(ctx, ['reports-meter-records.read'])
        ? [{
            label: ctx.isMy ? 'Meter Record Report ကြည့်ရန်' : 'Open Meter Record Report',
            path: '/reports/meter-records',
            allowed: true,
            section: 'Reports',
          }]
        : [],
    };
  }

  private async handleLookupReceipt({ args, ctx, scope, propWhere }: ToolExecutionEnv): Promise<AiToolResult> {
    if (!hasPerm(ctx, ['ar-receipts.read'])) {
      return deniedResult('ar-receipts.read', scope.scopeLabel);
    }

    const q = cleanInput(args.query);
    const status = cleanInput(args.status).toLowerCase();
    const paymentMethod = cleanInput(args.paymentMethod).toLowerCase();

    const where: Record<string, unknown> = {
      companyId: ctx.user.companyId,
      ...propWhere,
      ...(status ? { status } : {}),
      ...(paymentMethod ? { paymentMethod } : {}),
      ...(q
        ? {
            OR: [
              { receiptNumber: { contains: q, mode: 'insensitive' } },
              { paymentReference: { contains: q, mode: 'insensitive' } },
              {
                tenant: {
                  OR: [
                    { companyName: { contains: q, mode: 'insensitive' } },
                    { firstName: { contains: q, mode: 'insensitive' } },
                    { lastName: { contains: q, mode: 'insensitive' } },
                    { code: { contains: q, mode: 'insensitive' } },
                  ],
                },
              },
            ],
          }
        : {}),
    };

    const receipts = await prisma.receipt.findMany({
      where,
      select: {
        receiptNumber: true,
        receiptDate: true,
        paymentMethod: true,
        paymentReference: true,
        amount: true,
        currency: true,
        status: true,
        glPosted: true,
        property: { select: { name: true } },
        tenant: { select: { tenantType: true, companyName: true, firstName: true, lastName: true, code: true } },
        _count: { select: { allocations: true } },
      },
      orderBy: { receiptDate: 'desc' },
      take: 10,
    });

    const formatted = receipts.map((r) => ({
      receiptNumber: r.receiptNumber,
      receiptDate: dateStr(r.receiptDate),
      property: r.property?.name || null,
      tenant: tenantDisplayName(r.tenant),
      tenantCode: r.tenant?.code || null,
      amount: Number(r.amount),
      currency: r.currency,
      paymentMethod: r.paymentMethod,
      paymentReference: r.paymentReference,
      status: r.status,
      glPosted: r.glPosted,
      allocatedInvoicesCount: r._count.allocations,
    }));

    return {
      result: { scope: scope.scopeLabel, count: formatted.length, receipts: formatted },
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: [{
        label: ctx.isMy ? 'AR Receipts ကြည့်ရန်' : 'Open AR Receipts',
        path: '/admin/ar/receipts',
        allowed: true,
        section: 'Accounts Receivable',
      }],
    };
  }

  private async handleLookupMaintenanceTicket({ args, ctx, scope, propWhere }: ToolExecutionEnv): Promise<AiToolResult> {
    if (!hasPerm(ctx, ['maintenance-tickets.read'])) {
      return deniedResult('maintenance-tickets.read', scope.scopeLabel);
    }

    const q = cleanInput(args.query);
    const status = cleanInput(args.status).toLowerCase();
    const priority = cleanInput(args.priority).toUpperCase();
    const urgentOnly = args.urgentOnly === true;

    const andClauses: Record<string, unknown>[] = [];
    if (scope.floorScope) {
      andClauses.push({ unit: { floorNumber: { in: scope.floorScope } } });
    }
    if (urgentOnly) {
      andClauses.push({ OR: [{ isUrgent: true }, { priority: 'P1' }] });
    }
    if (q) {
      andClauses.push({
        OR: [
          { ticketNumber: { contains: q, mode: 'insensitive' } },
          { title: { contains: q, mode: 'insensitive' } },
          { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    const tickets = await prisma.maintenanceTicket.findMany({
      where: {
        companyId: ctx.user.companyId,
        deletedAt: null,
        ...propWhere,
        ...(status ? { status } : {}),
        ...(priority ? { priority } : {}),
        ...(andClauses.length > 0 ? { AND: andClauses } : {}),
      },
      select: {
        ticketNumber: true,
        title: true,
        priority: true,
        status: true,
        isUrgent: true,
        estimatedCost: true,
        actualCost: true,
        slaResolveDueAt: true,
        createdAt: true,
        property: { select: { name: true } },
        unit: { select: { unitNumber: true, floorLabel: true, floorNumber: true } },
        category: { select: { name: true } },
        assignedTo: { select: { email: true, profile: { select: { firstName: true, lastName: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    const formatted = tickets.map((t) => ({
      ticketNumber: t.ticketNumber,
      title: t.title,
      property: t.property?.name || null,
      unit: t.unit?.unitNumber || null,
      floor: formatFloor(t.unit),
      category: t.category?.name || null,
      priority: t.priority,
      status: t.status,
      isUrgent: t.isUrgent,
      assignedTo: [t.assignedTo?.profile?.firstName, t.assignedTo?.profile?.lastName]
        .filter(Boolean)
        .join(' ')
        .trim() || t.assignedTo?.email || null,
      estimatedCost: t.estimatedCost != null ? Number(t.estimatedCost) : null,
      actualCost: t.actualCost != null ? Number(t.actualCost) : null,
      slaResolveDueAt: dateStr(t.slaResolveDueAt),
      createdAt: dateStr(t.createdAt),
    }));

    return {
      result: { scope: scope.scopeLabel, count: formatted.length, tickets: formatted },
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: [{
        label: ctx.isMy ? 'Maintenance Tickets ကြည့်ရန်' : 'Open Maintenance Tickets',
        path: '/admin/maintenance/tickets',
        allowed: true,
        section: 'Maintenance',
      }],
    };
  }

  private async handleLookupApInvoice({ args, ctx, scope }: ToolExecutionEnv): Promise<AiToolResult> {
    if (!hasPerm(ctx, ['ap-invoices.read'])) {
      return deniedResult('ap-invoices.read', scope.scopeLabel);
    }

    const q = cleanInput(args.query);
    const status = cleanInput(args.status).toLowerCase();
    const overdueOnly = args.overdueOnly === true;

    const andClauses: Record<string, unknown>[] = [];
    const nullablePropFilter = buildNullablePropertyWhere(scope.propertyIds);
    if (Object.keys(nullablePropFilter).length > 0) {
      andClauses.push(nullablePropFilter);
    }
    if (overdueOnly) {
      andClauses.push({
        status: { in: ['pending', 'approved', 'partially_paid', 'overdue'] },
        dueDate: { lt: new Date() },
      });
    }
    if (q) {
      andClauses.push({
        OR: [
          { apInvoiceNumber: { contains: q, mode: 'insensitive' } },
          { vendorName: { contains: q, mode: 'insensitive' } },
          { vendorInvoiceNo: { contains: q, mode: 'insensitive' } },
          { poReference: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const apInvoices = await prisma.apInvoice.findMany({
      where: {
        companyId: ctx.user.companyId,
        ...(status && !overdueOnly ? { status } : {}),
        ...(andClauses.length > 0 ? { AND: andClauses } : {}),
      },
      select: {
        apInvoiceNumber: true,
        vendorName: true,
        vendorInvoiceNo: true,
        poReference: true,
        invoiceDate: true,
        dueDate: true,
        totalAmount: true,
        paidAmount: true,
        currency: true,
        status: true,
        glPosted: true,
        property: { select: { name: true } },
      },
      orderBy: { dueDate: 'asc' },
      take: 10,
    });

    const formatted = apInvoices.map((inv) => {
      const total = Number(inv.totalAmount);
      const paid = Number(inv.paidAmount);
      return {
        apInvoiceNumber: inv.apInvoiceNumber,
        vendorName: inv.vendorName,
        vendorInvoiceNo: inv.vendorInvoiceNo,
        poReference: inv.poReference,
        property: inv.property?.name || 'Company-wide',
        invoiceDate: dateStr(inv.invoiceDate),
        dueDate: dateStr(inv.dueDate),
        totalAmount: total,
        paidAmount: paid,
        balance: Math.max(0, round2(total - paid)),
        currency: inv.currency,
        status: inv.status,
        glPosted: inv.glPosted,
      };
    });

    return {
      result: { scope: scope.scopeLabel, count: formatted.length, apInvoices: formatted },
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: [{
        label: ctx.isMy ? 'AP Invoices ကြည့်ရန်' : 'Open AP Invoices',
        path: '/admin/ap/invoices',
        allowed: true,
        section: 'Accounts Payable',
      }],
    };
  }

  private async handleFinanceSummary({ ctx, scope, propWhere }: ToolExecutionEnv): Promise<AiToolResult> {
    const canArAging = hasPerm(ctx, ['ar-aging.read']);
    const canArReceipts = hasPerm(ctx, ['ar-receipts.read']);
    const canApInvoices = hasPerm(ctx, ['ap-invoices.read']);
    const canApExpenses = hasPerm(ctx, ['ap-expenses.read']);
    const canGl = hasPerm(ctx, ['finance-journal.read']);

    if (!canArAging && !canArReceipts && !canApInvoices && !canApExpenses && !canGl) {
      return deniedResult(
        'ar-aging.read or ar-receipts.read or ap-invoices.read or ap-expenses.read or finance-journal.read',
        scope.scopeLabel,
      );
    }

    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const nullablePropFilter = buildNullablePropertyWhere(scope.propertyIds);
    const summaryResult: Record<string, unknown> = { scope: scope.scopeLabel, asOfDate: dateStr(today) };
    const actions: AiActionLink[] = [];

    if (canArAging) {
      const openInvoices = await prisma.invoice.findMany({
        where: {
          companyId: ctx.user.companyId,
          invoiceType: 'invoice',
          status: { in: ['issued', 'sent', 'partially_paid', 'overdue'] },
          ...propWhere,
        },
        select: { dueDate: true, totalAmount: true, paidAmount: true, currency: true },
      });

      const agingByCurrency: Record<string, {
        current: number;
        days1to30: number;
        days31to60: number;
        days61to90: number;
        days90Plus: number;
        totalOutstanding: number;
        openCount: number;
      }> = {};

      for (const inv of openInvoices) {
        const outstanding = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
        if (outstanding <= 0.0001) continue;
        const cur = inv.currency || 'USD';
        const bucket = (agingByCurrency[cur] ||= {
          current: 0,
          days1to30: 0,
          days31to60: 0,
          days61to90: 0,
          days90Plus: 0,
          totalOutstanding: 0,
          openCount: 0,
        });
        bucket.openCount += 1;
        bucket.totalOutstanding = round2(bucket.totalOutstanding + outstanding);
        const daysOverdue = Math.floor((todayStart.getTime() - new Date(inv.dueDate).getTime()) / 86_400_000);
        if (daysOverdue <= 0) bucket.current = round2(bucket.current + outstanding);
        else if (daysOverdue <= 30) bucket.days1to30 = round2(bucket.days1to30 + outstanding);
        else if (daysOverdue <= 60) bucket.days31to60 = round2(bucket.days31to60 + outstanding);
        else if (daysOverdue <= 90) bucket.days61to90 = round2(bucket.days61to90 + outstanding);
        else bucket.days90Plus = round2(bucket.days90Plus + outstanding);
      }

      summaryResult.arAgingByCurrency = agingByCurrency;
      actions.push({
        label: ctx.isMy ? 'AR Aging Report' : 'Open AR Aging Report',
        path: '/admin/ar/aging',
        allowed: true,
        section: 'Accounts Receivable',
      });
    }

    if (canArAging && canArReceipts) {
      const [mtdBilled, mtdCollected] = await Promise.all([
        prisma.invoice.groupBy({
          by: ['currency'],
          where: {
            companyId: ctx.user.companyId,
            invoiceType: 'invoice',
            status: { in: ['issued', 'sent', 'partially_paid', 'paid', 'overdue'] },
            invoiceDate: { gte: monthStart },
            ...propWhere,
          },
          _sum: { totalAmount: true },
        }),
        prisma.receipt.groupBy({
          by: ['currency'],
          where: {
            companyId: ctx.user.companyId,
            status: 'confirmed',
            receiptDate: { gte: monthStart },
            ...propWhere,
          },
          _sum: { amount: true },
        }),
      ]);

      const currencies = new Set([...mtdBilled.map((b) => b.currency), ...mtdCollected.map((c) => c.currency)]);
      const billedMap = new Map(mtdBilled.map((b) => [b.currency, Number(b._sum.totalAmount || 0)]));
      const collectedMap = new Map(mtdCollected.map((c) => [c.currency, Number(c._sum.amount || 0)]));
      const mtdCollectionRate: Record<string, { billed: number; collected: number; collectionRatePct: number | null }> = {};
      for (const cur of currencies) {
        const billed = round2(billedMap.get(cur) || 0);
        const collected = round2(collectedMap.get(cur) || 0);
        mtdCollectionRate[cur] = {
          billed,
          collected,
          collectionRatePct: billed > 0 ? Math.round((collected / billed) * 1000) / 10 : null,
        };
      }
      summaryResult.mtdCollectionRateByCurrency = mtdCollectionRate;
    }

    if (canApInvoices) {
      const apOpen = await prisma.apInvoice.findMany({
        where: {
          companyId: ctx.user.companyId,
          status: { in: ['pending', 'approved', 'partially_paid', 'overdue'] },
          ...nullablePropFilter,
        },
        select: { totalAmount: true, paidAmount: true, currency: true, dueDate: true },
      });
      const unpaidByCurrency: Record<string, number> = {};
      const overdueByCurrency: Record<string, number> = {};
      let overdueCount = 0;
      for (const inv of apOpen) {
        const bal = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
        unpaidByCurrency[inv.currency] = round2((unpaidByCurrency[inv.currency] || 0) + bal);
        if (new Date(inv.dueDate) < todayStart && bal > 0.0001) {
          overdueCount += 1;
          overdueByCurrency[inv.currency] = round2((overdueByCurrency[inv.currency] || 0) + bal);
        }
      }
      summaryResult.apSummary = {
        openCount: apOpen.length,
        overdueCount,
        unpaidByCurrency,
        overdueByCurrency,
      };
      actions.push({
        label: ctx.isMy ? 'AP Invoices' : 'Open AP Invoices',
        path: '/admin/ap/invoices',
        allowed: true,
        section: 'Accounts Payable',
      });
    }

    if (canApExpenses) {
      const expGroups = await prisma.expense.groupBy({
        by: ['currency'],
        where: {
          companyId: ctx.user.companyId,
          expenseDate: { gte: monthStart },
          ...nullablePropFilter,
        },
        _count: true,
        _sum: { amount: true },
      });
      summaryResult.mtdExpenses = expGroups.map((e) => ({
        currency: e.currency,
        count: e._count,
        totalAmount: round2(Number(e._sum.amount || 0)),
      }));
    }

    if (canGl) {
      const [glStatus, glMtdPosted] = await Promise.all([
        prisma.journalEntry.groupBy({
          by: ['status'],
          where: { companyId: ctx.user.companyId },
          _count: true,
        }),
        prisma.journalEntry.count({
          where: { companyId: ctx.user.companyId, status: 'posted', entryDate: { gte: monthStart } },
        }),
      ]);
      const counts: Record<string, number> = {};
      for (const g of glStatus) counts[g.status] = g._count;
      summaryResult.glJournalsCompanyWide = {
        postedTotal: counts.posted || 0,
        draftTotal: counts.draft || 0,
        reversedTotal: counts.reversed || 0,
        postedThisMonth: glMtdPosted,
      };
      actions.push({
        label: ctx.isMy ? 'Journal Entries' : 'Open Journal Entries',
        path: '/admin/finance/journal',
        allowed: true,
        section: 'Finance',
      });
    }

    return {
      result: summaryResult,
      usedLiveData: true,
      scopeLabel: scope.scopeLabel,
      suggestedActions: actions.slice(0, 3),
    };
  }
}

export const aiToolsService = new AiToolsService();
