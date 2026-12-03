import { Router, Request, Response } from 'express';
import { prisma } from '../../common/database';
import { asyncHandler } from '../../middleware';
import { getUserPropertyScope, getUserFloorScope } from '../../middleware/propertyAccessGuard';

export const searchRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isAdminUser(roles: string[] = []): boolean {
  return roles.some((r) => {
    const norm = r.toLowerCase().replace(/\s+/g, '_');
    return norm === 'admin' || norm === 'super_admin';
  });
}

function formatTenantName(t: {
  tenantType?: string | null;
  companyName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  code?: string | null;
}): string {
  if (t.tenantType && t.tenantType !== 'individual') {
    return (t.companyName || t.lastName || t.firstName || t.code || 'Unnamed Tenant').trim();
  }
  const full = (t.lastName || '').trim() || [t.firstName, t.lastName].filter(Boolean).join(' ').trim();
  return full || t.companyName || t.code || 'Unnamed Tenant';
}

export interface GlobalSearchRecordItem {
  id: string;
  title: string;
  subtitle: string;
  path: string;
}

export interface GlobalSearchGroup {
  entity: 'tenants' | 'leases' | 'invoices' | 'units' | 'users';
  label: string;
  searchAllLabel: string;
  searchAllPath: string;
  items: GlobalSearchRecordItem[];
}

/**
 * GET /api/v1/search?q=<query>&propertyId=<optional>
 * Permission-checked, property/floor-scoped global record search across Core 5 entities:
 * Tenants, Leases, Invoices, Units, Users.
 */
searchRouter.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const requestedPropId =
      typeof req.query.propertyId === 'string' && UUID_RE.test(req.query.propertyId)
        ? req.query.propertyId
        : undefined;

    if (q.length < 2) {
      res.json({ success: true, data: { groups: [] as GlobalSearchGroup[] } });
      return;
    }

    const companyId = req.user!.companyId;
    const userId = req.user!.sub;
    const roles = req.user!.roles || [];
    const perms = req.user!.permissions || [];
    const isAdmin = isAdminUser(roles);

    const can = (perm: string) => isAdmin || perms.includes(perm);

    const [allowedPropertyIds, allowedFloors] = isAdmin
      ? [null, null]
      : await Promise.all([getUserPropertyScope(userId), getUserFloorScope(userId)]);

    // Resolve effective property filter: intersect requested propertyId with user's allowed scope
    let effectivePropertyFilter: { equals?: string; in?: string[] } | undefined;
    if (requestedPropId) {
      if (allowedPropertyIds && !allowedPropertyIds.includes(requestedPropId)) {
        res.json({ success: true, data: { groups: [] as GlobalSearchGroup[] } });
        return;
      }
      effectivePropertyFilter = { equals: requestedPropId };
    } else if (allowedPropertyIds) {
      effectivePropertyFilter = { in: allowedPropertyIds };
    }

    const TAKE = 5;
    const encodedQ = encodeURIComponent(q);

    const [tenants, leases, invoices, units, users] = await Promise.all([
      // 1. Tenants
      can('tenants.read')
        ? prisma.tenant.findMany({
            where: {
              companyId,
              deletedAt: null,
              ...(effectivePropertyFilter
                ? {
                    OR: [
                      { propertyId: effectivePropertyFilter },
                      { leases: { some: { propertyId: effectivePropertyFilter } } },
                    ],
                  }
                : {}),
              AND: [
                {
                  OR: [
                    { lastName: { contains: q, mode: 'insensitive' } },
                    { firstName: { contains: q, mode: 'insensitive' } },
                    { companyName: { contains: q, mode: 'insensitive' } },
                    { code: { contains: q, mode: 'insensitive' } },
                    { email: { contains: q, mode: 'insensitive' } },
                    { phone: { contains: q, mode: 'insensitive' } },
                    { mobile: { contains: q, mode: 'insensitive' } },
                    { idNumber: { contains: q, mode: 'insensitive' } },
                  ],
                },
              ],
            },
            select: {
              id: true,
              tenantType: true,
              code: true,
              firstName: true,
              lastName: true,
              companyName: true,
              phone: true,
              email: true,
            },
            orderBy: { updatedAt: 'desc' },
            take: TAKE,
          })
        : Promise.resolve([]),

      // 2. Leases
      can('leases.read')
        ? prisma.lease.findMany({
            where: {
              companyId,
              ...(effectivePropertyFilter ? { propertyId: effectivePropertyFilter } : {}),
              ...(allowedFloors ? { unit: { floorNumber: { in: allowedFloors } } } : {}),
              OR: [
                { leaseNumber: { contains: q, mode: 'insensitive' } },
                { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
                { tenant: { lastName: { contains: q, mode: 'insensitive' } } },
                { tenant: { firstName: { contains: q, mode: 'insensitive' } } },
                { tenant: { companyName: { contains: q, mode: 'insensitive' } } },
                { tenant: { code: { contains: q, mode: 'insensitive' } } },
              ],
            },
            select: {
              id: true,
              leaseNumber: true,
              status: true,
              unit: { select: { unitNumber: true } },
              tenant: { select: { tenantType: true, code: true, firstName: true, lastName: true, companyName: true } },
            },
            orderBy: { updatedAt: 'desc' },
            take: TAKE,
          })
        : Promise.resolve([]),

      // 3. Invoices
      can('billing-invoices.read')
        ? prisma.invoice.findMany({
            where: {
              companyId,
              ...(effectivePropertyFilter ? { propertyId: effectivePropertyFilter } : {}),
              OR: [
                { invoiceNumber: { contains: q, mode: 'insensitive' } },
                { secondRef: { contains: q, mode: 'insensitive' } },
                { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
                { tenant: { lastName: { contains: q, mode: 'insensitive' } } },
                { tenant: { firstName: { contains: q, mode: 'insensitive' } } },
                { tenant: { companyName: { contains: q, mode: 'insensitive' } } },
                { tenant: { code: { contains: q, mode: 'insensitive' } } },
              ],
            },
            select: {
              id: true,
              invoiceNumber: true,
              status: true,
              unit: { select: { unitNumber: true } },
              tenant: { select: { tenantType: true, code: true, firstName: true, lastName: true, companyName: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: TAKE,
          })
        : Promise.resolve([]),

      // 4. Units
      can('properties.read')
        ? prisma.unit.findMany({
            where: {
              companyId,
              deletedAt: null,
              ...(effectivePropertyFilter ? { propertyId: effectivePropertyFilter } : {}),
              ...(allowedFloors ? { floorNumber: { in: allowedFloors } } : {}),
              OR: [
                { unitNumber: { contains: q, mode: 'insensitive' } },
                { floorLabel: { contains: q, mode: 'insensitive' } },
                { zone: { contains: q, mode: 'insensitive' } },
                { ownerName: { contains: q, mode: 'insensitive' } },
              ],
            },
            select: {
              id: true,
              propertyId: true,
              unitNumber: true,
              floorLabel: true,
              status: true,
              property: { select: { name: true } },
            },
            orderBy: { unitNumber: 'asc' },
            take: TAKE,
          })
        : Promise.resolve([]),

      // 5. Users
      can('users.read')
        ? prisma.user.findMany({
            where: {
              companyId,
              deletedAt: null,
              OR: [
                { email: { contains: q, mode: 'insensitive' } },
                { profile: { firstName: { contains: q, mode: 'insensitive' } } },
                { profile: { lastName: { contains: q, mode: 'insensitive' } } },
                { profile: { employeeId: { contains: q, mode: 'insensitive' } } },
              ],
            },
            select: {
              id: true,
              email: true,
              profile: { select: { firstName: true, lastName: true, jobTitle: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: TAKE,
          })
        : Promise.resolve([]),
    ]);

    const groups: GlobalSearchGroup[] = [];

    if (tenants.length > 0) {
      groups.push({
        entity: 'tenants',
        label: 'Tenants',
        searchAllLabel: `Search "${q}" in Tenants`,
        searchAllPath: `/admin/tenants?search=${encodedQ}`,
        items: tenants.map((t) => {
          const codeOrContact = t.code || t.phone || t.email || '';
          return {
            id: t.id,
            title: formatTenantName(t),
            subtitle: codeOrContact ? `Tenant · ${codeOrContact}` : 'Tenant',
            path: `/admin/tenants/${t.id}`,
          };
        }),
      });
    }

    if (leases.length > 0) {
      groups.push({
        entity: 'leases',
        label: 'Leases',
        searchAllLabel: `Search "${q}" in Leases`,
        searchAllPath: `/admin/leases?search=${encodedQ}`,
        items: leases.map((l) => {
          const parts = ['Lease', l.unit?.unitNumber, l.tenant ? formatTenantName(l.tenant) : null].filter(Boolean);
          return {
            id: l.id,
            title: l.leaseNumber,
            subtitle: parts.join(' · '),
            path: `/admin/leases/${l.id}`,
          };
        }),
      });
    }

    if (invoices.length > 0) {
      groups.push({
        entity: 'invoices',
        label: 'Invoices',
        searchAllLabel: `Search "${q}" in Invoices`,
        searchAllPath: `/admin/billing/invoices?search=${encodedQ}`,
        items: invoices.map((inv) => {
          const parts = [
            'Invoice',
            inv.tenant ? formatTenantName(inv.tenant) : null,
            inv.unit?.unitNumber,
          ].filter(Boolean);
          return {
            id: inv.id,
            title: inv.invoiceNumber,
            subtitle: parts.join(' · '),
            path: `/admin/billing/invoices/${inv.id}`,
          };
        }),
      });
    }

    if (units.length > 0) {
      groups.push({
        entity: 'units',
        label: 'Units',
        searchAllLabel: `Search "${q}" in Properties`,
        searchAllPath: `/admin/properties`,
        items: units.map((u) => {
          const parts = ['Unit', u.property?.name, u.floorLabel || u.status].filter(Boolean);
          return {
            id: u.id,
            title: u.unitNumber,
            subtitle: parts.join(' · '),
            path: `/admin/properties/${u.propertyId}`,
          };
        }),
      });
    }

    if (users.length > 0) {
      groups.push({
        entity: 'users',
        label: 'Users',
        searchAllLabel: `Search "${q}" in Users`,
        searchAllPath: `/admin/users?search=${encodedQ}`,
        items: users.map((u) => {
          const fullName = [u.profile?.firstName, u.profile?.lastName].filter(Boolean).join(' ').trim();
          return {
            id: u.id,
            title: fullName || u.email,
            subtitle: `User · ${u.email}`,
            path: `/admin/users/${u.id}`,
          };
        }),
      });
    }

    res.json({ success: true, data: { groups } });
  }),
);
