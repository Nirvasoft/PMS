import fs from 'fs/promises';
import path from 'path';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { emitNotification } from '../../common/socket';
import { deleteUnitPhotoBlob, saveUnitPhotoBlob } from '../../common/unitPhotoStore';
import { webPushService } from '../notifications/services/web-push.service';
import { invalidateMallPublicCache } from './publicCache';

export interface SubmitShopProfileInput {
  brandName?: string;
  tradeCategory?: string;
  tradeSubcategory?: string;
  description?: string;
  openingHours?: string;
  contactPhone?: string;
  viberNumber?: string;
  facebookUrl?: string;
  removePhoto?: boolean;
}

function cleanText(val: unknown, maxLen: number): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s) return null;
  return s.slice(0, maxLen);
}

function cleanFacebookUrl(val: unknown): string | null {
  const s = cleanText(val, 300);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(www\.)?(facebook\.com|fb\.com|m\.facebook\.com)\//i.test(s)) {
    return `https://${s}`;
  }
  // Allow page handle or URL safely
  if (/^javascript:/i.test(s) || /^data:/i.test(s)) {
    throw AppError.validation('Invalid Facebook URL');
  }
  return `https://${s}`;
}

function mimeToExt(mimeType: string | null | undefined, filename?: string | null): string {
  const mt = String(mimeType || '').toLowerCase();
  if (mt === 'image/png') return '.png';
  if (mt === 'image/webp') return '.webp';
  if (mt === 'image/gif') return '.gif';
  if (mt === 'image/jpeg' || mt === 'image/jpg') return '.jpg';
  const ext = filename ? path.extname(filename).toLowerCase() : '';
  if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) return ext === '.jpeg' ? '.jpg' : ext;
  return '.jpg';
}

function parseImageDataUrl(dataUrl: string): { mimeType: string; buffer: Buffer } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  return {
    mimeType: match[1].toLowerCase(),
    buffer: Buffer.from(match[2], 'base64'),
  };
}

class ShopProfileRequestsService {
  private async resolveTenantUnits(companyId: string, userId: string) {
    const resident = await prisma.resident.findFirst({
      where: { companyId, userId, isActive: true },
      include: {
        unit: {
          include: {
            property: { select: { id: true, name: true, code: true } },
            shopProfile: true,
          },
        },
        lease: { select: { id: true, leaseNumber: true, status: true } },
      },
    });

    if (!resident) {
      throw AppError.notFound('No active residence found for this user');
    }

    const activeLeases = resident.tenantId
      ? await prisma.lease.findMany({
          where: {
            companyId,
            tenantId: resident.tenantId,
            status: { in: ['active', 'expiring_soon', 'renewed'] },
            deletedAt: null,
          },
          include: {
            unit: {
              include: {
                property: { select: { id: true, name: true, code: true } },
                shopProfile: true,
              },
            },
          },
          orderBy: { startDate: 'desc' },
        })
      : [];

    type UnitRow = {
      unitId: string;
      unitNumber: string;
      floorLabel: string | null;
      floorNumber: number | null;
      areaSqft: number | null;
      unitStatus: string;
      floorPlanUrl: string | null;
      propertyId: string;
      propertyName: string;
      leaseId: string | null;
      leaseNumber: string | null;
      shopProfile: typeof resident.unit.shopProfile;
    };

    const byUnitId = new Map<string, UnitRow>();
    for (const l of activeLeases) {
      if (!l.unit || byUnitId.has(l.unitId)) continue;
      byUnitId.set(l.unitId, {
        unitId: l.unit.id,
        unitNumber: l.unit.unitNumber,
        floorLabel: l.unit.floorLabel,
        floorNumber: l.unit.floorNumber,
        areaSqft: l.unit.areaSqft ? Number(l.unit.areaSqft) : null,
        unitStatus: l.unit.status,
        floorPlanUrl: l.unit.floorPlanUrl,
        propertyId: l.unit.property.id,
        propertyName: l.unit.property.name,
        leaseId: l.id,
        leaseNumber: l.leaseNumber,
        shopProfile: l.unit.shopProfile,
      });
    }

    if (!byUnitId.has(resident.unit.id)) {
      byUnitId.set(resident.unit.id, {
        unitId: resident.unit.id,
        unitNumber: resident.unit.unitNumber,
        floorLabel: resident.unit.floorLabel,
        floorNumber: resident.unit.floorNumber,
        areaSqft: resident.unit.areaSqft ? Number(resident.unit.areaSqft) : null,
        unitStatus: resident.unit.status,
        floorPlanUrl: resident.unit.floorPlanUrl,
        propertyId: resident.unit.property.id,
        propertyName: resident.unit.property.name,
        leaseId: resident.lease?.id ?? resident.leaseId ?? null,
        leaseNumber: resident.lease?.leaseNumber ?? null,
        shopProfile: resident.unit.shopProfile,
      });
    }

    return { resident, units: Array.from(byUnitId.values()), byUnitId };
  }

  /** Tenant Portal: list all units with live ShopProfile + latest pending/reviewed request */
  async listForPortalTenant(companyId: string, userId: string, requestedUnitId?: string) {
    const { units } = await this.resolveTenantUnits(companyId, userId);
    const filteredUnits = requestedUnitId
      ? units.filter((u) => u.unitId === requestedUnitId)
      : units;
    const unitIds = filteredUnits.map((u) => u.unitId);

    const [requests, placedTiles] = unitIds.length
      ? await Promise.all([
          prisma.shopProfileUpdateRequest.findMany({
            where: { companyId, unitId: { in: unitIds } },
            orderBy: { createdAt: 'desc' },
          }),
          prisma.mallFloorPlanItem.findMany({
            where: { companyId, unitId: { in: unitIds }, kind: 'unit' },
            select: { unitId: true },
            distinct: ['unitId'],
          }),
        ])
      : [[], []];

    const placedUnitIds = new Set(placedTiles.map((t) => t.unitId).filter((id): id is string => Boolean(id)));

    const reqsByUnit = new Map<string, typeof requests>();
    for (const r of requests) {
      const list = reqsByUnit.get(r.unitId) || [];
      list.push(r);
      reqsByUnit.set(r.unitId, list);
    }

    return {
      totalUnits: units.length,
      units: filteredUnits.map((u) => {
        const unitReqs = reqsByUnit.get(u.unitId) || [];
        const pendingRequest = unitReqs.find((r) => r.status === 'pending') || null;
        const latestRequest = unitReqs[0] || null;
        const p = u.shopProfile;
        return {
          unitId: u.unitId,
          unitNumber: u.unitNumber,
          floorLabel: u.floorLabel,
          floorNumber: u.floorNumber,
          areaSqft: u.areaSqft,
          unitStatus: u.unitStatus,
          propertyId: u.propertyId,
          propertyName: u.propertyName,
          leaseId: u.leaseId,
          leaseNumber: u.leaseNumber,
          placedOnMap: placedUnitIds.has(u.unitId),
          photoUrl: u.floorPlanUrl || p?.logoUrl || null,
          profile: p
            ? {
                shopNumber: p.shopNumber,
                brandName: p.brandName,
                tradeCategory: p.tradeCategory,
                tradeSubcategory: p.tradeSubcategory,
                description: p.description,
                openingHours: p.openingHours,
                contactPhone: p.contactPhone,
                viberNumber: p.viberNumber,
                facebookUrl: p.facebookUrl,
                isAnchor: p.isAnchor,
                updatedAt: p.updatedAt.toISOString(),
              }
            : null,
          pendingRequest: pendingRequest ? this.serializeRequest(pendingRequest) : null,
          latestRequest: latestRequest ? this.serializeRequest(latestRequest) : null,
        };
      }),
    };
  }

  private serializeRequest(r: any) {
    return {
      id: r.id,
      unitId: r.unitId,
      propertyId: r.propertyId,
      brandName: r.brandName,
      tradeCategory: r.tradeCategory,
      tradeSubcategory: r.tradeSubcategory,
      description: r.description,
      openingHours: r.openingHours,
      contactPhone: r.contactPhone,
      viberNumber: r.viberNumber,
      facebookUrl: r.facebookUrl,
      photoDataUrl: r.photoDataUrl,
      photoFilename: r.photoFilename,
      removePhoto: Boolean(r.removePhoto),
      status: r.status,
      reviewNote: r.reviewNote,
      reviewedAt: r.reviewedAt ? new Date(r.reviewedAt).toISOString() : null,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    };
  }

  /** Tenant Portal: submit (or update existing pending) shop profile change request */
  async submitPortalRequest(
    companyId: string,
    userId: string,
    unitId: string,
    input: SubmitShopProfileInput,
    file?: Express.Multer.File,
  ) {
    const { resident, byUnitId } = await this.resolveTenantUnits(companyId, userId);
    const unitInfo = byUnitId.get(unitId);
    if (!unitInfo) {
      throw AppError.forbidden('You do not have access to edit this unit shop profile.');
    }

    const brandName = cleanText(input.brandName, 150);
    if (!brandName) {
      throw AppError.validation('Shop / Brand Name is required');
    }

    const tradeCategory = cleanText(input.tradeCategory, 100) || 'Other';
    const tradeSubcategory = cleanText(input.tradeSubcategory, 100);
    const description = cleanText(input.description, 1500);
    const openingHours = cleanText(input.openingHours, 150);
    const contactPhone = cleanText(input.contactPhone, 50);
    const viberNumber = cleanText(input.viberNumber, 50);
    const facebookUrl = cleanFacebookUrl(input.facebookUrl);
    const removePhoto = Boolean(input.removePhoto);

    let uploadedPhotoDataUrl: string | undefined;
    let uploadedPhotoFilename: string | undefined;
    let uploadedPhotoMimeType: string | undefined;

    if (file) {
      if (!file.mimetype || !file.mimetype.startsWith('image/')) {
        throw AppError.validation('Only image files (JPG, PNG, WEBP, GIF) are allowed');
      }
      if (file.size > 5 * 1024 * 1024) {
        throw AppError.validation('Shop photo must be 5 MB or smaller');
      }
      uploadedPhotoDataUrl = `data:${file.mimetype};base64,${file.buffer.toString('base64')}`;
      uploadedPhotoFilename = file.originalname.slice(0, 255);
      uploadedPhotoMimeType = file.mimetype;
    }

    const existingPending = await prisma.shopProfileUpdateRequest.findFirst({
      where: { companyId, unitId, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });

    const saved = existingPending
      ? await prisma.shopProfileUpdateRequest.update({
          where: { id: existingPending.id },
          data: {
            submittedByUserId: userId,
            residentId: resident.id,
            brandName,
            tradeCategory,
            tradeSubcategory,
            description,
            openingHours,
            contactPhone,
            viberNumber,
            facebookUrl,
            ...(uploadedPhotoDataUrl
              ? {
                  photoDataUrl: uploadedPhotoDataUrl,
                  photoFilename: uploadedPhotoFilename,
                  photoMimeType: uploadedPhotoMimeType,
                  removePhoto: false,
                }
              : removePhoto
                ? {
                    photoDataUrl: null,
                    photoFilename: null,
                    photoMimeType: null,
                    removePhoto: true,
                  }
                : {}),
          },
        })
      : await prisma.shopProfileUpdateRequest.create({
          data: {
            companyId,
            propertyId: unitInfo.propertyId,
            unitId,
            residentId: resident.id,
            submittedByUserId: userId,
            brandName,
            tradeCategory,
            tradeSubcategory,
            description,
            openingHours,
            contactPhone,
            viberNumber,
            facebookUrl,
            photoDataUrl: uploadedPhotoDataUrl ?? null,
            photoFilename: uploadedPhotoFilename ?? null,
            photoMimeType: uploadedPhotoMimeType ?? null,
            removePhoto: uploadedPhotoDataUrl ? false : removePhoto,
            status: 'pending',
          },
        });

    // Notify management users with mall-shops.write (or Super Admins) asynchronously
    void this.notifyAdminsOfPendingRequest(
      companyId,
      unitInfo.propertyId,
      unitInfo.unitNumber,
      brandName,
      userId,
    );

    return this.serializeRequest(saved);
  }

  private async notifyAdminsOfPendingRequest(
    companyId: string,
    propertyId: string,
    unitNumber: string,
    brandName: string,
    excludeUserId: string,
  ) {
    try {
      const adminUsers = await prisma.user.findMany({
        where: {
          companyId,
          isActive: true,
          id: { not: excludeUserId },
          userRoles: {
            some: {
              role: {
                OR: [
                  { name: { equals: 'Super Admin', mode: 'insensitive' } },
                  {
                    rolePermissions: {
                      some: {
                        permission: { code: { in: ['mall-shops.write', 'mall-shops.read'] } },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
        select: { id: true },
        take: 25,
      });

      const title = 'Shop Profile Approval Request';
      const body = `${brandName} (Unit ${unitNumber}) submitted shop directory changes for review.`;

      await Promise.all(
        adminUsers.map(async (u) => {
          try {
            const notif = await prisma.inAppNotification.create({
              data: {
                companyId,
                userId: u.id,
                title,
                body,
                icon: 'store',
                actionType: 'navigate',
                actionUrl: `/admin/mall/shops?tab=requests`,
                entityType: 'shop_profile_request',
              },
            });
            emitNotification(u.id, {
              id: notif.id,
              title: notif.title,
              body: notif.body,
              icon: notif.icon,
              actionUrl: notif.actionUrl,
            });
          } catch {
            // Best-effort notification
          }
        }),
      );
    } catch {
      // Never fail submission due to notification errors
    }
  }

  /** Tenant Portal: withdraw own pending request */
  async cancelPortalRequest(companyId: string, userId: string, requestId: string) {
    const req = await prisma.shopProfileUpdateRequest.findFirst({
      where: { id: requestId, companyId },
    });
    if (!req) throw AppError.notFound('Shop profile request');
    if (req.submittedByUserId !== userId) {
      throw AppError.forbidden('You can only withdraw your own request');
    }
    if (req.status !== 'pending') {
      throw AppError.validation('Only pending requests can be withdrawn');
    }
    await prisma.shopProfileUpdateRequest.delete({ where: { id: requestId } });
    return { deleted: true, id: requestId };
  }

  /** Admin: list shop profile update requests for review */
  async listForAdmin(companyId: string, params: { propertyId?: string; status?: string }) {
    const where: any = { companyId };
    if (params.propertyId) where.propertyId = params.propertyId;
    if (params.status && params.status !== 'all') where.status = params.status;

    const baseCountWhere: any = { companyId };
    if (params.propertyId) baseCountWhere.propertyId = params.propertyId;

    const [rows, pendingCount, approvedCount, rejectedCount] = await Promise.all([
      prisma.shopProfileUpdateRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        take: 100,
        include: {
          property: { select: { id: true, name: true } },
          unit: {
            select: {
              id: true,
              unitNumber: true,
              floorLabel: true,
              floorNumber: true,
              status: true,
              floorPlanUrl: true,
              shopProfile: true,
              leases: {
                where: { status: { in: ['active', 'expiring_soon', 'renewed'] }, deletedAt: null },
                take: 1,
                select: {
                  leaseNumber: true,
                  tenant: {
                    select: {
                      companyName: true,
                      firstName: true,
                      lastName: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
      prisma.shopProfileUpdateRequest.count({ where: { ...baseCountWhere, status: 'pending' } }),
      prisma.shopProfileUpdateRequest.count({ where: { ...baseCountWhere, status: 'approved' } }),
      prisma.shopProfileUpdateRequest.count({ where: { ...baseCountWhere, status: 'rejected' } }),
    ]);

    const userIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.submittedByUserId, r.reviewedByUserId])
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const users = userIds.length
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: {
            id: true,
            email: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        })
      : [];
    const userMap = new Map(
      users.map((u) => {
        const last = (u.profile?.lastName || '').trim();
        const first = (u.profile?.firstName || '').trim();
        const isNumericFirst = /^\d+$/.test(first);
        const display = isNumericFirst && last ? last : `${first} ${last}`.trim() || u.email;
        return [u.id, display];
      }),
    );

    return {
      pendingCount,
      approvedCount,
      rejectedCount,
      data: rows.map((r) => {
        const lease = r.unit?.leases?.[0];
        const tLast = (lease?.tenant?.lastName || '').trim();
        const tFirst = (lease?.tenant?.firstName || '').trim();
        const cleanTenantPerson = /^\d+$/.test(tFirst) && tLast ? tLast : `${tFirst} ${tLast}`.trim();
        const tenantName =
          lease?.tenant?.companyName ||
          cleanTenantPerson ||
          userMap.get(r.submittedByUserId) ||
          'Tenant';
        const cur = r.unit?.shopProfile;
        return {
          ...this.serializeRequest(r),
          propertyName: r.property?.name || '',
          unitNumber: r.unit?.unitNumber || '',
          floorLabel: r.unit?.floorLabel || (r.unit?.floorNumber !== null && r.unit?.floorNumber !== undefined ? `Floor ${r.unit.floorNumber}` : ''),
          tenantName,
          submittedByName: userMap.get(r.submittedByUserId) || 'Tenant',
          reviewedByName: r.reviewedByUserId ? userMap.get(r.reviewedByUserId) || 'Admin' : null,
          currentPhotoUrl: r.unit?.floorPlanUrl || cur?.logoUrl || null,
          currentProfile: cur
            ? {
                brandName: cur.brandName,
                tradeCategory: cur.tradeCategory,
                tradeSubcategory: cur.tradeSubcategory,
                description: cur.description,
                openingHours: cur.openingHours,
                contactPhone: cur.contactPhone,
                viberNumber: cur.viberNumber,
                facebookUrl: cur.facebookUrl,
              }
            : null,
        };
      }),
    };
  }

  /** Auto-place a unit tile in a free non-overlapping spot on its floor plan if not already placed */
  private async ensureUnitPlacedOnFloorPlan(
    companyId: string,
    propertyId: string,
    unit: { id: string; floorLabel: string | null; floorNumber: number | null; areaSqft: any },
  ): Promise<boolean> {
    const existingTile = await prisma.mallFloorPlanItem.findFirst({
      where: { companyId, propertyId, unitId: unit.id, kind: 'unit' },
      select: { id: true },
    });
    if (existingTile) return false;

    const floorKey =
      (unit.floorLabel || '').trim() ||
      (unit.floorNumber !== null && unit.floorNumber !== undefined
        ? `Floor ${unit.floorNumber}`
        : 'Ground Floor');

    const [setting, items] = await Promise.all([
      prisma.mallFloorPlanSetting.findFirst({ where: { companyId, propertyId, floorKey } }),
      prisma.mallFloorPlanItem.findMany({
        where: { companyId, propertyId, floorKey },
        select: { x: true, y: true, w: true, h: true },
      }),
    ]);

    const columns = Math.max(20, setting?.columns ?? 60);
    const sqftPerCell = Math.max(1, Number(setting?.sqftPerCell ?? 50) || 50);
    const areaSqft = Number(unit.areaSqft || 0);

    let w = 4;
    let h = 3;
    if (areaSqft > 0) {
      const cells = Math.max(4, Math.min(36, Math.round(areaSqft / sqftPerCell)));
      w = Math.max(2, Math.min(8, Math.round(Math.sqrt(cells))));
      h = Math.max(2, Math.min(8, Math.round(cells / w)));
    }
    w = Math.min(w, columns - 2);

    const overlaps = (cx: number, cy: number, cw: number, ch: number, pad: number) =>
      items.some(
        (it) =>
          cx < it.x + it.w + pad &&
          cx + cw + pad > it.x &&
          cy < it.y + it.h + pad &&
          cy + ch + pad > it.y,
      );

    const maxBottom = items.reduce((m, it) => Math.max(m, it.y + it.h), 0);
    let spot: { x: number; y: number } | null = null;

    // Pass 1: find free spot with 1-cell breathing margin; Pass 2: exact fit
    for (const pad of [1, 0]) {
      for (let y = 1; y <= maxBottom + 12 && !spot; y++) {
        for (let x = 1; x <= Math.max(1, columns - w); x++) {
          if (!overlaps(x, y, w, h, pad)) {
            spot = { x, y };
            break;
          }
        }
      }
      if (spot) break;
    }

    if (!spot) {
      spot = { x: 1, y: maxBottom + 2 };
    }

    await prisma.mallFloorPlanItem.create({
      data: {
        companyId,
        propertyId,
        floorKey,
        kind: 'unit',
        unitId: unit.id,
        label: null,
        x: spot.x,
        y: spot.y,
        w,
        h,
        angle: 0,
      },
    });
    return true;
  }

  /** Admin: approve request and publish live to ShopProfile + Public Directory */
  async approveRequest(companyId: string, adminUserId: string, requestId: string, reviewNote?: string) {
    const req = await prisma.shopProfileUpdateRequest.findFirst({
      where: { id: requestId, companyId },
      include: {
        unit: {
          select: {
            id: true,
            unitNumber: true,
            propertyId: true,
            zone: true,
            floorLabel: true,
            floorNumber: true,
            areaSqft: true,
          },
        },
      },
    });
    if (!req) throw AppError.notFound('Shop profile request');
    if (req.status !== 'pending') {
      throw AppError.validation(`This request has already been ${req.status}`);
    }

    const propertyId = req.propertyId;
    const unitId = req.unitId;

    // 1. Handle photo persistence (DB blob + disk) if uploaded or removed
    let newPhotoUrl: string | null | undefined;
    if (req.photoDataUrl) {
      const parsed = parseImageDataUrl(req.photoDataUrl);
      if (parsed) {
        const ext = mimeToExt(parsed.mimeType, req.photoFilename);
        const filename = `floor-plan${ext}`;
        const uploadDir = path.join(process.cwd(), 'uploads', 'units', propertyId, unitId);
        await fs.mkdir(uploadDir, { recursive: true });
        await fs.writeFile(path.join(uploadDir, filename), parsed.buffer);
        await saveUnitPhotoBlob(propertyId, unitId, filename, parsed.mimeType, parsed.buffer);
        newPhotoUrl = `/uploads/units/${propertyId}/${unitId}/${filename}?v=${Date.now()}`;
      }
    } else if (req.removePhoto) {
      await deleteUnitPhotoBlob(unitId);
      try {
        await fs.rm(path.join(process.cwd(), 'uploads', 'units', propertyId, unitId), {
          recursive: true,
          force: true,
        });
      } catch {
        // Ignore missing disk directory
      }
      newPhotoUrl = null;
    }

    // 2. Sync Unit zone + floorPlanUrl if changed
    const unitUpdate: Record<string, any> = {};
    if (req.tradeCategory && req.tradeCategory !== req.unit.zone) {
      unitUpdate.zone = req.tradeCategory;
    }
    if (newPhotoUrl !== undefined) {
      unitUpdate.floorPlanUrl = newPhotoUrl;
    }
    if (Object.keys(unitUpdate).length > 0) {
      await prisma.unit.update({ where: { id: unitId }, data: unitUpdate });
    }

    // 3. Upsert live ShopProfile
    const profileFields: Record<string, any> = {
      brandName: req.brandName,
      tradeCategory: req.tradeCategory || req.unit.zone || 'Other',
      tradeSubcategory: req.tradeSubcategory,
      description: req.description,
      openingHours: req.openingHours,
      contactPhone: req.contactPhone,
      viberNumber: req.viberNumber,
      facebookUrl: req.facebookUrl,
    };
    if (newPhotoUrl !== undefined) {
      profileFields.logoUrl = newPhotoUrl;
    }

    await prisma.shopProfile.upsert({
      where: { unitId },
      create: {
        unitId,
        companyId,
        propertyId,
        shopNumber: req.unit.unitNumber,
        ...profileFields,
      },
      update: profileFields,
    });

    // 3b. Auto-place unit tile on its 2D Floor Plan if not placed yet so View on Map & QR immediately find it
    await this.ensureUnitPlacedOnFloorPlan(companyId, propertyId, req.unit);

    // 4. Mark request approved (drop raw base64 blob now that it's saved in unitPhotoBlob)
    const updated = await prisma.shopProfileUpdateRequest.update({
      where: { id: requestId },
      data: {
        status: 'approved',
        reviewedByUserId: adminUserId,
        reviewedAt: new Date(),
        reviewNote: cleanText(reviewNote, 500),
        photoDataUrl: null,
      },
    });

    invalidateMallPublicCache(propertyId);

    // 5. Notify tenant (In-App + Socket + Web Push)
    const shopLabel = req.brandName || req.unit.unitNumber;
    void this.notifyTenantResult(
      companyId,
      req.submittedByUserId,
      'Shop Profile Approved',
      `Your shop profile for ${shopLabel} (Unit ${req.unit.unitNumber}) is now live on the Shopping Directory.`,
    );

    return this.serializeRequest(updated);
  }

  /** Admin: reject request with mandatory reason and notify tenant */
  async rejectRequest(companyId: string, adminUserId: string, requestId: string, reviewNote?: string) {
    const reason = cleanText(reviewNote, 500);
    if (!reason) {
      throw AppError.validation('Please provide a reason for rejecting this request');
    }

    const req = await prisma.shopProfileUpdateRequest.findFirst({
      where: { id: requestId, companyId },
      include: { unit: { select: { unitNumber: true } } },
    });
    if (!req) throw AppError.notFound('Shop profile request');
    if (req.status !== 'pending') {
      throw AppError.validation(`This request has already been ${req.status}`);
    }

    const updated = await prisma.shopProfileUpdateRequest.update({
      where: { id: requestId },
      data: {
        status: 'rejected',
        reviewedByUserId: adminUserId,
        reviewedAt: new Date(),
        reviewNote: reason,
      },
    });

    void this.notifyTenantResult(
      companyId,
      req.submittedByUserId,
      'Shop Profile Needs Changes',
      `Your shop profile update for Unit ${req.unit.unitNumber} was declined: ${reason}`,
    );

    return this.serializeRequest(updated);
  }

  private async notifyTenantResult(companyId: string, userId: string, title: string, body: string) {
    try {
      const notif = await prisma.inAppNotification.create({
        data: {
          companyId,
          userId,
          title,
          body,
          icon: 'store',
          actionType: 'navigate',
          actionUrl: '/portal/shop',
          entityType: 'shop_profile_request',
        },
      });
      emitNotification(userId, {
        id: notif.id,
        title: notif.title,
        body: notif.body,
        icon: notif.icon,
        actionUrl: notif.actionUrl,
      });
    } catch {
      // Continue to push even if in-app insert fails
    }

    try {
      await webPushService.sendToPortalUserDetailed(userId, {
        title,
        body,
        url: '/portal/shop',
        tag: `shop-profile-${Date.now()}`,
      });
    } catch {
      // Best-effort push
    }
  }
}

export const shopProfileRequestsService = new ShopProfileRequestsService();
