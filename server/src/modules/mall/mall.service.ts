import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { invoicesService } from '../billing/invoices.service';
import { logger } from '../../common/logger';
import { customShapeConvexUvParts } from './customShape';
import { leadsService } from '../crm/leads.service';
import { emitNotification } from '../../common/socket';
import { invalidateMallPublicCache } from './publicCache';
import { hasReachableChannel, parseContactChannels, type ContactChannel } from '../properties/contactChannels';

class MallService {
  // ═══════════════════════════════════════
  //  MALL PROPERTY CONFIG
  // ═══════════════════════════════════════

  async getMallProperty(propertyId: string, companyId: string) {
    return prisma.mallProperty.findFirst({ where: { propertyId, companyId } });
  }

  async upsertMallProperty(propertyId: string, companyId: string, data: any) {
    const result = await prisma.mallProperty.upsert({
      where: { propertyId },
      create: { propertyId, companyId, ...data },
      update: data,
    });
    invalidateMallPublicCache(propertyId);
    return result;
  }

  // ═══════════════════════════════════════
  //  SHOP PROFILES
  // ═══════════════════════════════════════

  async listShops(companyId: string, params: {
    propertyId?: string; tradeCategory?: string; shopZone?: string;
    isAnchor?: boolean; page?: number; limit?: number;
  }) {
    const { propertyId, tradeCategory, shopZone, isAnchor, page = 1, limit = 50 } = params;
    const where: any = { companyId };
    if (propertyId) where.propertyId = propertyId;
    if (tradeCategory) where.tradeCategory = tradeCategory;
    if (shopZone) where.shopZone = shopZone;
    if (isAnchor !== undefined) where.isAnchor = isAnchor;

    const [data, total] = await Promise.all([
      prisma.shopProfile.findMany({
        where, skip: (page - 1) * limit, take: limit,
        orderBy: { shopNumber: 'asc' },
        include: {
          unit: {
            select: {
              unitNumber: true, status: true, areaSqft: true, floorLabel: true, floorNumber: true, floorPlanUrl: true,
              leases: {
                where: { status: 'active' },
                take: 1,
                select: {
                  id: true, leaseNumber: true, endDate: true, rentAmount: true,
                  tenant: { select: { companyName: true } },
                  commercialLease: {
                    select: { hasPercentageRent: true, percentageRentRate: true },
                  },
                },
              },
            },
          },
        },
      }),
      prisma.shopProfile.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  // ═══════════════════════════════════════
  //  SHOP MAP (floor plan grid)
  // ═══════════════════════════════════════

  async getFloorPlan(companyId: string, propertyId: string, floorKey: string) {
    const [items, setting] = await Promise.all([
      prisma.mallFloorPlanItem.findMany({
        where: { companyId, propertyId, floorKey },
        orderBy: [{ y: 'asc' }, { x: 'asc' }],
      }),
      prisma.mallFloorPlanSetting.findFirst({ where: { companyId, propertyId, floorKey } }),
    ]);

    // Drop tiles whose unit no longer exists / belongs elsewhere (no FK on purpose)
    const unitIds = Array.from(new Set(items.map((i) => i.unitId).filter((id): id is string => !!id)));
    const validUnits = unitIds.length
      ? new Set((await prisma.unit.findMany({
          where: { id: { in: unitIds }, companyId, propertyId },
          select: { id: true },
        })).map((u) => u.id))
      : new Set<string>();

    return {
      sqftPerCell: setting ? Number(setting.sqftPerCell) : 50,
      columns: setting?.columns ?? 60,
      items: items
        .filter((i) => i.kind !== 'corridor' && (!i.unitId || validUnits.has(i.unitId)))
        .map((i) => ({
          id: i.id, kind: i.kind, unitId: i.unitId, label: i.label,
          x: i.x, y: i.y, w: i.w, h: i.h, angle: i.angle,
        })),
    };
  }

  async saveFloorPlan(
    companyId: string,
    propertyId: string,
    floorKey: string,
    data: {
      sqftPerCell: number; columns: number; allowOverlap?: boolean;
      items: Array<{ kind: string; unitId?: string | null; label?: string | null; x: number; y: number; w: number; h: number; angle?: number }>;
    },
  ) {
    if (!floorKey) {
      throw AppError.validation('Floor key is required');
    }
    const { sqftPerCell } = data;
    const items = data.items.filter((i) => i.kind !== 'corridor');
    const columns = Math.max(data.columns, 10, ...items.map((it) => it.x + it.w));

    // Every tile must have valid unit assignment
    for (const it of items) {
      if (it.kind === 'unit' && !it.unitId) throw AppError.validation('A unit tile has no unit assigned');
      if (it.kind !== 'unit' && it.unitId) throw AppError.validation('Only unit tiles can have a unit assigned');
    }

    const getRotatedTileBox = (t: { x: number; y: number; w: number; h: number; angle?: number }) => {
      const cx = t.x + t.w * 0.5;
      const cy = t.y + t.h * 0.5;
      const hw = t.w * 0.5;
      const hh = t.h * 0.5;
      const rad = ((t.angle ?? 0) * Math.PI) / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const vx = -uy;
      const vy = ux;
      return {
        cx,
        cy,
        ux,
        uy,
        vx,
        vy,
        corners: [
          { x: cx - hw * ux - hh * vx, y: cy - hw * uy - hh * vy },
          { x: cx + hw * ux - hh * vx, y: cy + hw * uy - hh * vy },
          { x: cx + hw * ux + hh * vx, y: cy + hw * uy + hh * vy },
          { x: cx - hw * ux + hh * vx, y: cy - hw * uy + hh * vy },
        ],
        axes: [
          { x: ux, y: uy },
          { x: vx, y: vy },
        ],
      };
    };

    const rectsOverlap = (
      a: { x: number; y: number; w: number; h: number },
      b: { x: number; y: number; w: number; h: number },
    ) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    const isAtriumTransitOverlap = (
      a: { kind: string; x: number; y: number; w: number; h: number },
      b: { kind: string; x: number; y: number; w: number; h: number },
    ) => {
      const isTransit = (k: string) =>
        k === 'stairs' || k === 'escalator' || k === 'info' || k === 'marker';
      if ((a.kind === 'atrium' && isTransit(b.kind)) || (b.kind === 'atrium' && isTransit(a.kind))) {
        return rectsOverlap(a, b);
      }
      return false;
    };

    const CIRCLE_24_UV: Array<[number, number]> = Array.from({ length: 24 }, (_, i) => {
      const theta = (i * 2 * Math.PI) / 24;
      return [0.485 * Math.cos(theta), 0.485 * Math.sin(theta)];
    });

    const UNIT_SHAPE_CONVEX_UV_PARTS: Record<string, Array<Array<[number, number]>>> = {
      circle: [CIRCLE_24_UV],
      'ring-curve': [
        [[-0.22, -0.22], [0.22, -0.22], [0.22, 0.22], [-0.22, 0.22]],
      ],
      'trapezoid-ring': [
        [[-0.22, -0.22], [0.22, -0.22], [0.22, 0.22], [-0.22, 0.22]],
      ],
      'arch-tl': [
        [[-0.48, -0.48], [0.18, -0.48], [0.18, -0.24], [-0.48, -0.24]],
        [[-0.48, -0.48], [-0.24, -0.48], [-0.24, 0.48], [-0.48, 0.48]],
      ],
      'arch-tr': [
        [[-0.18, -0.48], [0.48, -0.48], [0.48, -0.24], [-0.18, -0.24]],
        [[0.24, -0.48], [0.48, -0.48], [0.48, 0.48], [0.24, 0.48]],
      ],
      'arch-bl': [
        [[-0.48, 0.24], [0.18, 0.24], [0.18, 0.48], [-0.48, 0.48]],
        [[-0.48, -0.48], [-0.24, -0.48], [-0.24, 0.48], [-0.48, 0.48]],
      ],
      'arch-br': [
        [[-0.18, 0.24], [0.48, 0.24], [0.48, 0.48], [-0.18, 0.48]],
        [[0.24, -0.48], [0.48, -0.48], [0.48, 0.48], [0.24, 0.48]],
      ],
      'slope-b-l': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.16]]],
      'slope-b-r': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.16], [-0.5, 0.5]]],
      'slope-t-l': [[[-0.5, -0.16], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]],
      'slope-t-r': [[[-0.5, -0.5], [0.5, -0.16], [0.5, 0.5], [-0.5, 0.5]]],
      'slope-l-t': [[[-0.14, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]],
      'slope-l-b': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.14, 0.5]]],
      'slope-r-t': [[[-0.5, -0.5], [0.14, -0.5], [0.5, 0.5], [-0.5, 0.5]]],
      'slope-r-b': [[[-0.5, -0.5], [0.5, -0.5], [0.14, 0.5], [-0.5, 0.5]]],
      'chamfer-tr': [[[-0.5, -0.5], [0.06, -0.5], [0.5, -0.06], [0.5, 0.5], [-0.5, 0.5]]],
      'curve-tr': [[[-0.5, -0.5], [0.06, -0.5], [0.5, -0.06], [0.5, 0.5], [-0.5, 0.5]]],
      'chamfer-tl': [[[-0.06, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.06]]],
      'curve-tl': [[[-0.06, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.06]]],
      'chamfer-br': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.06], [0.06, 0.5], [-0.5, 0.5]]],
      'curve-br': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.06], [0.06, 0.5], [-0.5, 0.5]]],
      'chamfer-bl': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.06, 0.5], [-0.5, 0.06]]],
      'curve-bl': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.06, 0.5], [-0.5, 0.06]]],
      'bevel-l': [[[-0.14, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.14, 0.5], [-0.5, 0.0]]],
      'bevel-r': [[[-0.5, -0.5], [0.14, -0.5], [0.5, 0.0], [0.14, 0.5], [-0.5, 0.5]]],
      'bevel-t': [[[0.0, -0.5], [0.5, -0.14], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.14]]],
      'bevel-b': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.14], [0.0, 0.5], [-0.5, 0.14]]],
      'notch-tl': [
        [[0.16, -0.48], [0.48, -0.48], [0.48, 0.48], [0.16, 0.48]],
        [[-0.48, 0.16], [0.48, 0.16], [0.48, 0.48], [-0.48, 0.48]],
      ],
      'notch-tr': [
        [[-0.48, -0.48], [-0.16, -0.48], [-0.16, 0.48], [-0.48, 0.48]],
        [[-0.48, 0.16], [0.48, 0.16], [0.48, 0.48], [-0.48, 0.48]],
      ],
      'notch-br': [
        [[-0.48, -0.48], [0.48, -0.48], [0.48, -0.16], [-0.48, -0.16]],
        [[-0.48, -0.48], [-0.16, -0.48], [-0.16, 0.48], [-0.48, 0.48]],
      ],
      'notch-bl': [
        [[-0.48, -0.48], [0.48, -0.48], [0.48, -0.16], [-0.48, -0.16]],
        [[0.16, -0.48], [0.48, -0.48], [0.48, 0.48], [0.16, 0.48]],
      ],
      'notch-br-chamfer-tl': [
        [[-0.08, -0.48], [0.48, -0.48], [0.48, -0.16], [-0.44, -0.16]],
        [[-0.16, -0.48], [-0.16, 0.48], [-0.48, 0.48], [-0.48, -0.08]],
      ],
      'notch-tr-chamfer-bl': [
        [[-0.48, -0.48], [-0.16, -0.48], [-0.16, 0.48], [-0.48, 0.08]],
        [[-0.44, 0.16], [0.48, 0.16], [0.48, 0.48], [-0.08, 0.48]],
      ],
      'notch-bl-chamfer-tr': [
        [[-0.48, -0.48], [0.08, -0.48], [0.44, -0.16], [-0.48, -0.16]],
        [[0.16, -0.48], [0.48, -0.08], [0.48, 0.48], [0.16, 0.48]],
      ],
      'notch-tl-chamfer-br': [
        [[0.16, -0.48], [0.48, -0.48], [0.48, 0.08], [0.16, 0.48]],
        [[-0.48, 0.16], [0.44, 0.16], [0.08, 0.48], [-0.48, 0.48]],
      ],
      'step-tl': [
        [[-0.08, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.08, 0.5]],
        [[-0.5, -0.08], [-0.08, -0.08], [-0.08, 0.5], [-0.5, 0.5]],
      ],
      'step-tr': [
        [[-0.5, -0.5], [0.08, -0.5], [0.08, 0.5], [-0.5, 0.5]],
        [[0.08, -0.08], [0.5, -0.08], [0.5, 0.5], [0.08, 0.5]],
      ],
      'step-br': [
        [[-0.5, -0.5], [0.08, -0.5], [0.08, 0.5], [-0.5, 0.5]],
        [[0.08, -0.5], [0.5, -0.5], [0.5, 0.08], [0.08, 0.08]],
      ],
      'step-bl': [
        [[-0.08, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.08, 0.5]],
        [[-0.5, -0.5], [-0.08, -0.5], [-0.08, 0.08], [-0.5, 0.08]],
      ],
      'crescent-l': [
        [[-0.48, -0.5], [0.5, -0.5], [0.5, -0.16], [-0.16, -0.16]],
        [[-0.16, -0.16], [0.5, -0.16], [0.5, 0.16], [-0.16, 0.16]],
        [[-0.16, 0.16], [0.5, 0.16], [0.5, 0.5], [-0.48, 0.5]],
      ],
      'crescent-r': [
        [[-0.5, -0.5], [0.48, -0.5], [0.16, -0.16], [-0.5, -0.16]],
        [[-0.5, -0.16], [0.16, -0.16], [0.16, 0.16], [-0.5, 0.16]],
        [[-0.5, 0.16], [0.16, 0.16], [0.48, 0.5], [-0.5, 0.5]],
      ],
      'crescent-t': [
        [[-0.5, -0.48], [-0.16, -0.16], [-0.16, 0.5], [-0.5, 0.5]],
        [[-0.16, -0.16], [0.16, -0.16], [0.16, 0.5], [-0.16, 0.5]],
        [[0.16, -0.16], [0.5, -0.48], [0.5, 0.5], [0.16, 0.5]],
      ],
      'crescent-b': [
        [[-0.5, -0.5], [-0.16, -0.5], [-0.16, 0.16], [-0.5, 0.48]],
        [[-0.16, -0.5], [0.16, -0.5], [0.16, 0.16], [-0.16, 0.16]],
        [[0.16, -0.5], [0.5, -0.5], [0.5, 0.48], [0.16, 0.16]],
      ],
      'step-t-mid': [
        [[-0.5, -0.5], [-0.22, -0.5], [-0.22, 0.5], [-0.5, 0.5]],
        [[-0.22, -0.12], [0.22, -0.12], [0.22, 0.5], [-0.22, 0.5]],
        [[0.22, -0.5], [0.5, -0.5], [0.5, 0.5], [0.22, 0.5]],
      ],
      'u-court-t': [
        [[-0.5, -0.5], [-0.22, -0.5], [-0.22, 0.5], [-0.5, 0.5]],
        [[-0.22, -0.12], [0.22, -0.12], [0.22, 0.5], [-0.22, 0.5]],
        [[0.22, -0.5], [0.5, -0.5], [0.5, 0.5], [0.22, 0.5]],
      ],
      'step-b-mid': [
        [[-0.5, -0.5], [-0.22, -0.5], [-0.22, 0.5], [-0.5, 0.5]],
        [[-0.22, -0.5], [0.22, -0.5], [0.22, 0.12], [-0.22, 0.12]],
        [[0.22, -0.5], [0.5, -0.5], [0.5, 0.5], [0.22, 0.5]],
      ],
      'u-court-b': [
        [[-0.5, -0.5], [-0.22, -0.5], [-0.22, 0.5], [-0.5, 0.5]],
        [[-0.22, -0.5], [0.22, -0.5], [0.22, 0.12], [-0.22, 0.12]],
        [[0.22, -0.5], [0.5, -0.5], [0.5, 0.5], [0.22, 0.5]],
      ],
      'pie-wedge': [[[-0.5, -0.5], [0.5, -0.5], [0.14, 0.5], [-0.14, 0.5]]],
      'wedge-tl': [[[-0.5, -0.5], [0.5, -0.5], [0.5, -0.32], [-0.32, 0.5], [-0.5, 0.5]]],
      'wedge-tr': [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [0.32, 0.5], [-0.5, -0.32]]],
      'wedge-bl': [[[-0.5, -0.5], [-0.32, -0.5], [0.5, 0.32], [0.5, 0.5], [-0.5, 0.5]]],
      'wedge-br': [[[0.32, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, 0.32]]],
      'wing-bend-l': [
        [[-0.22, -0.5], [0.5, -0.5], [0.5, 0.04], [-0.5, 0.04], [-0.5, -0.14]],
        [[-0.5, 0.04], [0.25, 0.04], [-0.12, 0.5], [-0.5, 0.5]],
      ],
      'wing-bend-r': [
        [[-0.5, -0.5], [0.22, -0.5], [0.5, -0.14], [0.5, 0.04], [-0.5, 0.04]],
        [[-0.25, 0.04], [0.5, 0.04], [0.5, 0.5], [0.12, 0.5]],
      ],
      trapezoid: [[[-0.36, -0.5], [0.36, -0.5], [0.5, 0.5], [-0.5, 0.5]]],
      'trapezoid-l': [[[-0.28, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]],
      'trapezoid-r': [[[-0.5, -0.5], [0.28, -0.5], [0.5, 0.5], [-0.5, 0.5]]],
    };

    const getTrueShapePolys = (
      t: { kind: string; label?: string | null; x: number; y: number; w: number; h: number; angle?: number },
      g: { cx: number; cy: number; ux: number; uy: number; vx: number; vy: number },
    ): Array<{ corners: Array<{ x: number; y: number }>; extraAxes: Array<{ x: number; y: number }> }> | null => {
      let uvParts: Array<Array<[number, number]>> | null = null;
      const trimmed = (t.label ?? '').trim();

      if (t.kind !== 'unit' && t.kind !== 'corridor') {
        let variant = '';
        if (trimmed.startsWith('lm:')) {
          const body = trimmed.slice(3).split('|')[0];
          variant = body.endsWith('+L') || body.endsWith('-L') ? body.slice(0, -2) : body;
        } else if (t.kind === 'atrium') {
          variant = trimmed === 'atrium:rect' ? 'rect' : 'circle';
        } else if (t.kind === 'marker' || t.kind === 'info') {
          variant = 'circle';
        }
        const polyMatch = variant.match(/^poly(8|12|24)$/);
        if (polyMatch) {
          const faces = Number(polyMatch[1]);
          const cosStep = Math.cos(Math.PI / faces);
          const uv: Array<[number, number]> = [];
          for (let i = 0; i < faces; i++) {
            const theta = -Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / faces;
            const u = 0.5 * Math.max(-1, Math.min(1, Math.cos(theta) / cosStep));
            const v = 0.5 * Math.max(-1, Math.min(1, Math.sin(theta) / cosStep));
            uv.push([u, v]);
          }
          uvParts = [uv];
        } else if (variant === 'circle' || variant.endsWith('-circle') || variant === 'spiral-circle') {
          uvParts = [CIRCLE_24_UV];
        }
      } else if (t.kind === 'unit' && trimmed.startsWith('unit:')) {
        const mode = trimmed.slice(5).split(':')[0];
        uvParts = mode === 'custom' ? customShapeConvexUvParts(trimmed) : UNIT_SHAPE_CONVEX_UV_PARTS[mode] ?? null;
      }

      if (!uvParts || uvParts.length === 0) return null;
      return uvParts.map((uv) => {
        const corners = uv.map(([u, v]) => ({
          x: g.cx + g.ux * (u * t.w) + g.vx * (v * t.h),
          y: g.cy + g.uy * (u * t.w) + g.vy * (v * t.h),
        }));
        const extraAxes: Array<{ x: number; y: number }> = [];
        for (let i = 0; i < corners.length; i++) {
          const p0 = corners[i];
          const p1 = corners[(i + 1) % corners.length];
          const ex = p1.x - p0.x;
          const ey = p1.y - p0.y;
          const len = Math.hypot(ex, ey);
          if (len > 1e-3) {
            extraAxes.push({ x: -ey / len, y: ex / len });
          }
        }
        return { corners, extraAxes };
      });
    };

    const areConvexPartsSeparated = (
      cornersA: ReadonlyArray<{ x: number; y: number }>,
      cornersB: ReadonlyArray<{ x: number; y: number }>,
      axes: ReadonlyArray<{ x: number; y: number }>,
      eps = 1e-4,
    ) => {
      for (const ax of axes) {
        let minA = Infinity;
        let maxA = -Infinity;
        for (const c of cornersA) {
          const p = c.x * ax.x + c.y * ax.y;
          if (p < minA) minA = p;
          if (p > maxA) maxA = p;
        }
        let minB = Infinity;
        let maxB = -Infinity;
        for (const c of cornersB) {
          const p = c.x * ax.x + c.y * ax.y;
          if (p < minB) minB = p;
          if (p > maxB) maxB = p;
        }
        if (maxA <= minB + eps || maxB <= minA + eps) return true;
      }
      return false;
    };

    const areRotatedRectsSeparated = (
      a: { kind: string; label?: string | null; x: number; y: number; w: number; h: number; angle?: number },
      b: { kind: string; label?: string | null; x: number; y: number; w: number; h: number; angle?: number },
    ) => {
      const angleA = a.angle ?? 0;
      const angleB = b.angle ?? 0;
      const ga = getRotatedTileBox(a);
      const gb = getRotatedTileBox(b);
      const polysA = getTrueShapePolys(a, ga);
      const polysB = getTrueShapePolys(b, gb);
      if (angleA === 0 && angleB === 0 && !polysA && !polysB) return false;
      if (!polysA && !polysB && rectsOverlap(a, b)) return false;

      const partsA = polysA ?? [{ corners: ga.corners, extraAxes: [] }];
      const partsB = polysB ?? [{ corners: gb.corners, extraAxes: [] }];

      for (const partA of partsA) {
        for (const partB of partsB) {
          const axes = [...ga.axes, ...gb.axes, ...partA.extraAxes, ...partB.extraAxes];
          if (!areConvexPartsSeparated(partA.corners, partB.corners, axes)) {
            return false;
          }
        }
      }
      return true;
    };

    const getRotatedWorldAABB = (t: { x: number; y: number; w: number; h: number; angle?: number }) => {
      const angle = t.angle ?? 0;
      if (angle === 0) {
        return { minX: t.x, maxX: t.x + t.w, minY: t.y, maxY: t.y + t.h };
      }
      const { corners } = getRotatedTileBox(t);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const c of corners) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
      return { minX, maxX, minY, maxY };
    };

    const rotatedWorldBoundsOverlap = (
      a: { x: number; y: number; w: number; h: number; angle?: number },
      b: { x: number; y: number; w: number; h: number; angle?: number },
    ) => {
      const ba = getRotatedWorldAABB(a);
      const bb = getRotatedWorldAABB(b);
      return ba.minX < bb.maxX - 1e-4 && ba.maxX > bb.minX + 1e-4 && ba.minY < bb.maxY - 1e-4 && ba.maxY > bb.minY + 1e-4;
    };

    // Tiles must not overlap each other (except Elevator / Escalator / Lift / Stairs placed strictly inside an Atrium),
    // unless the editor explicitly saved with "Allow Overlap" turned on.
    if (!data.allowOverlap) {
      for (let a = 0; a < items.length; a++) {
        for (let b = a + 1; b < items.length; b++) {
          const p = items[a];
          const q = items[b];
          if (isAtriumTransitOverlap(p, q)) continue;
          if (rotatedWorldBoundsOverlap(p, q) && !areRotatedRectsSeparated(p, q)) {
            throw AppError.validation('Tiles overlap each other — move them apart before saving');
          }
        }
      }
    }

    const uniqueUnitIds = Array.from(new Set(items.map((i) => i.unitId).filter((id): id is string => !!id)));

    // Units must belong to this company + property
    if (uniqueUnitIds.length) {
      const found = await prisma.unit.count({ where: { id: { in: uniqueUnitIds }, companyId, propertyId } });
      if (found !== uniqueUnitIds.length) {
        throw AppError.validation('One or more units do not belong to this property');
      }
    }

    await prisma.$transaction([
      // A unit moved from another floor must leave its old tiles
      ...(uniqueUnitIds.length
        ? [prisma.mallFloorPlanItem.deleteMany({ where: { companyId, propertyId, unitId: { in: uniqueUnitIds } } })]
        : []),
      prisma.mallFloorPlanItem.deleteMany({ where: { companyId, propertyId, floorKey } }),
      ...(items.length
        ? [prisma.mallFloorPlanItem.createMany({
            data: items.map((it) => ({
              companyId, propertyId, floorKey,
              kind: it.kind, unitId: it.unitId ?? null, label: it.label ?? null,
              x: it.x, y: it.y, w: it.w, h: it.h, angle: it.angle ?? 0,
            })),
          })]
        : []),
      prisma.mallFloorPlanSetting.upsert({
        where: { propertyId_floorKey: { propertyId, floorKey } },
        create: { companyId, propertyId, floorKey, sqftPerCell, columns },
        update: { sqftPerCell, columns },
      }),
    ]);

    invalidateMallPublicCache(propertyId);
    return this.getFloorPlan(companyId, propertyId, floorKey);
  }

  async getShopProfile(unitId: string, companyId: string) {
    return prisma.shopProfile.findFirst({
      where: { unitId, companyId },
      include: {
        unit: {
          select: {
            unitNumber: true, status: true, areaSqft: true, floorLabel: true, floorNumber: true, floorPlanUrl: true,
            leases: {
              where: { status: 'active' }, take: 1,
              include: { tenant: true, commercialLease: true },
            },
          },
        },
      },
    });
  }

  async listAvailableUnits(companyId: string, propertyId: string) {
    return prisma.unit.findMany({
      where: {
        companyId,
        propertyId,
        isActive: true,
        shopProfile: { is: null }, // units without a shop profile (any status)
      },
      select: {
        id: true,
        unitNumber: true,
        unitType: true,
        floorLabel: true,
        floorNumber: true,
        areaSqft: true,
        status: true,
        floorPlanUrl: true,
      },
      orderBy: { unitNumber: 'asc' },
    });
  }

  async upsertShopProfile(unitId: string, companyId: string, data: any) {
    const unit = await prisma.unit.findFirst({ where: { id: unitId, companyId } });
    if (!unit) throw AppError.notFound('Unit');

    if (data.tradeCategory && data.tradeCategory !== unit.zone) {
      await prisma.unit.update({ where: { id: unitId }, data: { zone: data.tradeCategory } });
    }

    const profile = await prisma.shopProfile.upsert({
      where: { unitId },
      create: { unitId, companyId, propertyId: unit.propertyId, tradeCategory: unit.zone || 'Other', ...data },
      update: data,
    });
    invalidateMallPublicCache(unit.propertyId);
    return profile;
  }

  async deleteShopProfile(unitId: string, companyId: string) {
    const profile = await prisma.shopProfile.findFirst({ where: { unitId, companyId } });
    if (!profile) throw AppError.notFound('Shop profile');

    await prisma.$transaction([
      prisma.mallFloorPlanItem.deleteMany({ where: { unitId, companyId } }),
      prisma.shopProfile.delete({ where: { unitId } }),
    ]);
    invalidateMallPublicCache(profile.propertyId);
    return { deleted: true, unitId };
  }

  async getTenantMix(propertyId: string, companyId: string) {
    const [shops, mallProp] = await Promise.all([
      prisma.shopProfile.findMany({
        where: { propertyId, companyId },
        include: { unit: { select: { areaSqft: true, status: true, floorLabel: true, floorNumber: true } } },
      }),
      this.getMallProperty(propertyId, companyId),
    ]);

    const configuredShops = mallProp?.totalShops ?? 0;
    const configuredGla = Number(mallProp?.totalGlaSqft || 0);
    const shopsGla = shops.reduce((s, sp) => s + Number(sp.unit.areaSqft || 0), 0);

    const totalShops = shops.length > 0 ? Math.max(shops.length, configuredShops) : configuredShops;
    const totalGla = shopsGla > 0 ? Math.max(shopsGla, configuredGla) : configuredGla;
    const occupiedShops = shops.filter(s => s.unit.status === 'occupied').length;
    const occupancyRate = totalShops > 0 ? (occupiedShops / totalShops) * 100 : 0;

    const catMap = new Map<string, { count: number; gla: number }>();
    for (const sp of shops) {
      const cat = sp.tradeCategory || 'Other';
      const existing = catMap.get(cat) || { count: 0, gla: 0 };
      existing.count++;
      existing.gla += Number(sp.unit.areaSqft || 0);
      catMap.set(cat, existing);
    }

    const byCategory = Array.from(catMap.entries())
      .map(([category, { count, gla }]) => ({
        category, shopCount: count, glaSqft: gla,
        pct: totalGla > 0 ? Math.round((gla / totalGla) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.glaSqft - a.glaSqft);

    const anchorTenants = shops
      .filter(s => s.isAnchor)
      .map(s => ({
        brandName: s.brandName,
        glaSqft: Number(s.unit.areaSqft || 0),
        floorLabel: s.unit.floorLabel || (s.unit.floorNumber != null ? `Floor ${s.unit.floorNumber}` : ''),
      }));

    return { totalShops, totalGlaSqft: totalGla, occupancyRate, byCategory, anchorTenants };
  }

  // ═══════════════════════════════════════
  //  COMMERCIAL LEASES
  // ═══════════════════════════════════════

  async getCommercialLease(leaseId: string, companyId: string) {
    return prisma.commercialLease.findFirst({
      where: { leaseId, companyId },
    });
  }

  async upsertCommercialLease(leaseId: string, companyId: string, data: any) {
    const lease = await prisma.lease.findFirst({
      where: { id: leaseId, companyId },
      include: { property: { select: { id: true, name: true } } },
    });
    if (!lease) throw AppError.notFound('Lease');

    const mapped: any = { ...data };
    if (data.fitOutStartDate) mapped.fitOutStartDate = new Date(data.fitOutStartDate);
    if (data.fitOutEndDate) mapped.fitOutEndDate = new Date(data.fitOutEndDate);

    // Exclusivity enforcement: check for conflicts
    let exclusivityWarning: string | null = null;
    if (data.exclusivityCategory) {
      const conflicting = await prisma.commercialLease.findMany({
        where: {
          companyId,
          exclusivityCategory: data.exclusivityCategory,
          leaseId: { not: leaseId },
          lease: { status: 'active', propertyId: lease.propertyId },
        },
        include: {
          lease: {
            select: { leaseNumber: true, tenant: { select: { companyName: true } }, unit: { select: { unitNumber: true } } },
          },
        },
      });

      if (conflicting.length > 0) {
        const conflicts = conflicting.map(c =>
          `${c.lease.tenant?.companyName || 'Unknown'} (Unit ${c.lease.unit?.unitNumber}, Lease ${c.lease.leaseNumber})`
        ).join('; ');
        exclusivityWarning = `Exclusivity conflict for "${data.exclusivityCategory}": ${conflicts}`;
        logger.warn(`Exclusivity conflict on property ${lease.property?.name}: ${exclusivityWarning}`);
      }
    }

    const result = await prisma.commercialLease.upsert({
      where: { leaseId },
      create: { leaseId, companyId, ...mapped },
      update: mapped,
    });

    return { ...result, exclusivityWarning };
  }

  // ═══════════════════════════════════════
  //  GTO SUBMISSIONS
  // ═══════════════════════════════════════

  async submitGto(companyId: string, submittedBy: string, data: any) {
    const lease = await prisma.lease.findFirst({
      where: { id: data.leaseId, companyId },
    });
    if (!lease) throw AppError.notFound('Lease');

    const commLease = await prisma.commercialLease.findUnique({
      where: { leaseId: data.leaseId },
    });

    let percentageRent = 0;
    let naturalBreakpoint: number | null = null;
    let gtoAboveBreakpoint: number | null = null;
    let totalRentDue = Number(lease.rentAmount);

    if (commLease?.hasPercentageRent && commLease.percentageRentRate) {
      const rate = Number(commLease.percentageRentRate);
      const breakpoint = commLease.percentageRentType === 'artificial' && commLease.artificialBreakpoint
        ? Number(commLease.artificialBreakpoint)
        : Number(lease.rentAmount) / rate;

      naturalBreakpoint = breakpoint;
      gtoAboveBreakpoint = Math.max(0, data.grossTurnover - breakpoint);
      percentageRent = gtoAboveBreakpoint * rate;
      totalRentDue = Number(lease.rentAmount) + percentageRent;
    }

    const submission = await prisma.gtoSubmission.create({
      data: {
        companyId,
        propertyId: data.propertyId,
        unitId: data.unitId,
        leaseId: data.leaseId,
        tenantId: data.tenantId,
        submissionMonth: data.submissionMonth,
        submissionYear: data.submissionYear,
        grossTurnover: data.grossTurnover,
        currency: data.currency || 'USD',
        cashSales: data.cashSales,
        cardSales: data.cardSales,
        onlineSales: data.onlineSales,
        otherSales: data.otherSales,
        submittedBy,
        submissionMethod: 'manual',
        baseRent: lease.rentAmount,
        naturalBreakpoint,
        gtoAboveBreakpoint,
        percentageRent,
        totalRentDue,
        notes: data.notes,
      },
    });

    // Generate supplementary invoice for percentage rent if > 0
    if (percentageRent > 0.01) {
      try {
        // Find or create PERCENTAGE_RENT charge type
        let chargeType = await prisma.chargeType.findFirst({
          where: { code: 'PERCENTAGE_RENT' },
        });
        if (!chargeType) {
          chargeType = await prisma.chargeType.create({
            data: {
              code: 'PERCENTAGE_RENT',
              name: 'Percentage Rent',
              category: 'rent',
              glAccountCode: '4100',
              isTaxable: false,
              isSystem: true,
              companyId: null,
            },
          });
        }

        const monthName = new Date(2025, data.submissionMonth - 1).toLocaleString('default', { month: 'long' });
        const today = new Date();
        const dueDate = new Date(today);
        dueDate.setDate(dueDate.getDate() + 14);

        const invoice = await invoicesService.createManual(
          companyId,
          {
            propertyId: data.propertyId,
            unitId: data.unitId,
            tenantId: data.tenantId,
            leaseId: data.leaseId,
            invoiceDate: today.toISOString().split('T')[0],
            dueDate: dueDate.toISOString().split('T')[0],
            currency: data.currency || 'USD',
            notes: `Percentage rent — ${monthName} ${data.submissionYear} (GTO: ${data.currency || 'USD'} ${Number(data.grossTurnover).toLocaleString()})`,
            lines: [{
              chargeTypeId: chargeType.id,
              description: `Percentage Rent — ${monthName} ${data.submissionYear} (GTO above breakpoint: ${data.currency || 'USD'} ${gtoAboveBreakpoint?.toLocaleString()})`,
              quantity: 1,
              unitPrice: percentageRent,
              taxRate: 0,
            }],
          },
          submittedBy,
        );

        // Link invoice to GTO submission
        await prisma.gtoSubmission.update({
          where: { id: submission.id },
          data: { invoiceId: invoice.id },
        });

        logger.info(`GTO submission ${submission.id}: Created percentage rent invoice ${invoice.invoiceNumber} for ${data.currency || 'USD'} ${percentageRent.toFixed(2)}`);

        return { ...submission, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber };
      } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
        logger.error(`GTO submission ${submission.id}: Failed to create percentage rent invoice: ${_errObj.message}`);
        // Return the submission even if invoice creation fails — don't block the GTO
      }
    }

    return submission;
  }

  async listGtoSubmissions(companyId: string, params: {
    propertyId?: string; leaseId?: string; month?: number;
    year?: number; verified?: boolean; page?: number; limit?: number;
  }) {
    const { propertyId, leaseId, month, year, verified, page = 1, limit = 50 } = params;
    const where: any = { companyId };
    if (propertyId) where.propertyId = propertyId;
    if (leaseId) where.leaseId = leaseId;
    if (month) where.submissionMonth = month;
    if (year) where.submissionYear = year;
    if (verified !== undefined) where.verified = verified;

    const [data, total] = await Promise.all([
      prisma.gtoSubmission.findMany({
        where, skip: (page - 1) * limit, take: limit,
        orderBy: [{ submissionYear: 'desc' }, { submissionMonth: 'desc' }],
        include: {
          unit: { select: { unitNumber: true } },
          tenant: { select: { companyName: true } },
          lease: { select: { leaseNumber: true } },
        },
      }),
      prisma.gtoSubmission.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  async verifyGto(id: string, companyId: string, verifiedBy: string, data: any) {
    const gto = await prisma.gtoSubmission.findFirst({
      where: { id, companyId },
      include: { unit: { include: { shopProfile: true } } },
    });
    if (!gto) throw AppError.notFound('GTO submission');

    let posValidated = false;
    let variancePct = data.variancePct ?? null;

    // Auto POS cross-validation:
    // If the shop has a POS system configured, compare sales breakdown vs GTO total
    if (gto.unit?.shopProfile?.posSystem) {
      const salesBreakdown = [
        Number(gto.cashSales || 0),
        Number(gto.cardSales || 0),
        Number(gto.onlineSales || 0),
        Number(gto.otherSales || 0),
      ];
      const breakdownTotal = salesBreakdown.reduce((s, v) => s + v, 0);
      const reportedGto = Number(gto.grossTurnover);

      if (breakdownTotal > 0 && reportedGto > 0) {
        // Calculate variance between sum of sales channels and reported total
        variancePct = Math.abs((breakdownTotal - reportedGto) / reportedGto);
        posValidated = variancePct <= 0.05; // within 5% = POS validated

        logger.info(
          `GTO ${id} POS cross-check: breakdown=${breakdownTotal}, reported=${reportedGto}, ` +
          `variance=${(variancePct * 100).toFixed(2)}%, validated=${posValidated}`
        );
      }
    }

    return prisma.gtoSubmission.update({
      where: { id },
      data: {
        verified: data.verified,
        verifiedBy,
        verifiedAt: new Date(),
        variancePct: variancePct !== null ? variancePct : undefined,
        posValidated,
        notes: data.notes || gto.notes,
      },
    });
  }

  async getGtoSummary(propertyId: string, companyId: string, month: number, year: number) {
    const submissions = await prisma.gtoSubmission.findMany({
      where: { propertyId, companyId, submissionMonth: month, submissionYear: year },
    });

    const totalShopsRequired = await prisma.commercialLease.count({
      where: {
        companyId,
        turnoverReportingRequired: true,
        lease: { status: 'active', propertyId },
      },
    });

    const totalGto = submissions.reduce((s, g) => s + Number(g.grossTurnover), 0);
    const totalBaseRent = submissions.reduce((s, g) => s + Number(g.baseRent || 0), 0);
    const totalPercentageRent = submissions.reduce((s, g) => s + Number(g.percentageRent), 0);

    return {
      month, year,
      totalShopsRequired,
      submitted: submissions.length,
      pending: totalShopsRequired - submissions.length,
      totalGto,
      totalBaseRent,
      totalPercentageRent,
      totalRent: totalBaseRent + totalPercentageRent,
    };
  }

  async getPendingGtoAlerts(propertyId: string, companyId: string, month: number, year: number) {
    // Get all leases requiring GTO reporting
    const requiredLeases = await prisma.commercialLease.findMany({
      where: {
        companyId,
        turnoverReportingRequired: true,
        lease: { status: 'active', propertyId },
      },
      include: {
        lease: {
          select: {
            id: true, leaseNumber: true, tenantId: true,
            tenant: { select: { id: true, companyName: true, firstName: true, lastName: true } },
            unit: { select: { id: true, unitNumber: true } },
          },
        },
      },
    });

    // Get already submitted
    const submitted = await prisma.gtoSubmission.findMany({
      where: { propertyId, companyId, submissionMonth: month, submissionYear: year },
      select: { leaseId: true },
    });
    const submittedLeaseIds = new Set(submitted.map(s => s.leaseId));

    const now = new Date();
    const alerts = requiredLeases
      .filter(cl => !submittedLeaseIds.has(cl.leaseId))
      .map(cl => {
        const dueDay = cl.gtoReportingDay || 15;
        const dueDate = new Date(year, month - 1, dueDay);
        const daysUntilDue = Math.ceil((dueDate.getTime() - now.getTime()) / 86400000);
        const isOverdue = daysUntilDue < 0;
        const tenantName = cl.lease.tenant?.companyName ||
          `${cl.lease.tenant?.firstName || ''} ${cl.lease.tenant?.lastName || ''}`.trim() || 'Unknown';

        return {
          leaseId: cl.leaseId,
          leaseNumber: cl.lease.leaseNumber,
          unitNumber: cl.lease.unit?.unitNumber,
          unitId: cl.lease.unit?.id,
          tenantId: cl.lease.tenantId,
          tenantName,
          gtoReportingDay: dueDay,
          dueDate: dueDate.toISOString(),
          daysUntilDue,
          isOverdue,
          severity: isOverdue ? 'critical' : daysUntilDue <= 3 ? 'warning' : 'info',
        };
      })
      .sort((a, b) => a.daysUntilDue - b.daysUntilDue); // most urgent first

    return { month, year, alerts, totalPending: alerts.length };
  }

  // ═══════════════════════════════════════
  //  CAM COST POOLS
  // ═══════════════════════════════════════

  async listCamPools(companyId: string, propertyId: string, year?: number) {
    const where: any = { companyId, propertyId };
    if (year && !isNaN(year)) where.year = year;
    return prisma.camCostPool.findMany({
      where,
      orderBy: { name: 'asc' },
      include: { _count: { select: { billings: true } } },
    });
  }

  async createCamPool(companyId: string, data: any) {
    return prisma.camCostPool.create({
      data: { companyId, ...data },
    });
  }

  async updateCamPool(id: string, companyId: string, data: any) {
    const pool = await prisma.camCostPool.findFirst({ where: { id, companyId } });
    if (!pool) throw AppError.notFound('CAM pool');
    return prisma.camCostPool.update({ where: { id }, data });
  }

  async listCamBillings(companyId: string, params: {
    propertyId?: string; month?: number; year?: number; unitId?: string;
  }) {
    const where: any = { companyId };
    if (params.propertyId) where.propertyId = params.propertyId;
    if (params.month) where.billingMonth = params.month;
    if (params.year) where.billingYear = params.year;
    if (params.unitId) where.unitId = params.unitId;

    return prisma.camBilling.findMany({
      where,
      orderBy: [{ billingYear: 'desc' }, { billingMonth: 'desc' }],
      include: {
        pool: { select: { name: true, poolType: true } },
        unit: { select: { unitNumber: true } },
        tenant: { select: { companyName: true } },
      },
    });
  }

  async listCamReconciliations(companyId: string, propertyId: string, year: number) {
    return prisma.camReconciliation.findMany({
      where: { companyId, propertyId, reconYear: year },
      include: {
        pool: { select: { name: true } },
        unit: { select: { unitNumber: true } },
        tenant: { select: { companyName: true } },
      },
    });
  }

  /**
   * Generate monthly CAM billings for all active pools in a property.
   * For each pool × each active unit: allocate monthly cost proportionate to GLA.
   * Auto-creates invoices via billing engine for each allocation.
   */
  async generateCamBillings(companyId: string, propertyId: string, month: number, year: number) {
    const mall = await prisma.mallProperty.findFirst({ where: { propertyId, companyId } });
    const adminFeePct = mall ? Number(mall.camAdminFeePct) : 0.10;

    const pools = await prisma.camCostPool.findMany({
      where: { companyId, propertyId, year, isActive: true },
    });
    if (!pools.length) throw AppError.badRequest('No active CAM pools for this property/year');

    // Active units with CAM-included commercial leases
    const units = await prisma.unit.findMany({
      where: {
        propertyId, companyId, isActive: true,
        leases: {
          some: {
            status: 'active',
            commercialLease: { camIncluded: true },
          },
        },
      },
      include: {
        leases: {
          where: { status: 'active' },
          take: 1,
          include: { commercialLease: true },
          orderBy: { startDate: 'desc' },
        },
      },
    });

    if (!units.length) throw AppError.badRequest('No active units with CAM-included leases');

    const totalGla = units.reduce((sum, u) => sum + (Number(u.areaSqft) || 0), 0);
    if (totalGla === 0) throw AppError.badRequest('Total GLA is zero — cannot allocate');

    // Get or create CAM_CHARGE charge type for invoicing
    const camChargeType = await this.getOrCreateChargeType('CAM_CHARGE', 'CAM Charge', 'cam');

    const results: any[] = [];
    let invoiceCount = 0;

    const monthName = new Date(year, month - 1).toLocaleString('default', { month: 'long' });
    const today = new Date();
    const dueDate = new Date(today);
    dueDate.setDate(dueDate.getDate() + 30);

    for (const pool of pools) {
      const monthlyPoolAmount = Number(pool.budgetedAmount) / 12;
      const adminFeeTotal = monthlyPoolAmount * adminFeePct;
      const totalPoolCost = monthlyPoolAmount + adminFeeTotal;

      for (const unit of units) {
        const lease = unit.leases[0];
        if (!lease) continue;

        // Skip units in fit-out period (rent-free)
        const cl = lease.commercialLease;
        if (cl?.fitOutRentFree && cl.fitOutStartDate && cl.fitOutEndDate) {
          const billingDate = new Date(year, month - 1, 1);
          if (billingDate >= cl.fitOutStartDate && billingDate <= cl.fitOutEndDate) {
            logger.info(`Skipping CAM billing for unit ${unit.id} — in fit-out period (${cl.fitOutStartDate.toISOString().split('T')[0]} to ${cl.fitOutEndDate.toISOString().split('T')[0]})`);
            continue;
          }
        }

        const unitGla = Number(unit.areaSqft) || 0;
        const allocationPct = unitGla / totalGla;
        const allocatedAmount = Math.round(totalPoolCost * allocationPct * 100) / 100;
        const adminFee = Math.round(adminFeeTotal * allocationPct * 100) / 100;

        const billing = await prisma.camBilling.upsert({
          where: {
            uq_cam_billing: {
              poolId: pool.id, unitId: unit.id,
              billingMonth: month, billingYear: year,
            },
          },
          update: { unitGlaSqft: unitGla, totalGlaSqft: totalGla, allocationPct, poolAmount: totalPoolCost, adminFee, allocatedAmount },
          create: {
            companyId, propertyId, poolId: pool.id, unitId: unit.id,
            tenantId: lease.tenantId, leaseId: lease.id,
            billingMonth: month, billingYear: year,
            unitGlaSqft: unitGla, totalGlaSqft: totalGla,
            allocationPct, poolAmount: totalPoolCost, adminFee, allocatedAmount,
            status: 'pending',
          },
        });

        // Generate invoice for this CAM billing if not already invoiced
        if (!billing.invoiceId && allocatedAmount > 0) {
          try {
            const invoice = await invoicesService.createManual(
              companyId,
              {
                propertyId,
                unitId: unit.id,
                tenantId: lease.tenantId,
                leaseId: lease.id,
                invoiceDate: today.toISOString().split('T')[0],
                dueDate: dueDate.toISOString().split('T')[0],
                currency: 'USD',
                notes: `CAM Charge — ${pool.name} (${monthName} ${year})`,
                lines: [{
                  chargeTypeId: camChargeType.id,
                  description: `CAM Charge — ${pool.name} (${monthName} ${year}), GLA: ${unitGla} sqft, Allocation: ${(allocationPct * 100).toFixed(2)}%`,
                  quantity: 1,
                  unitPrice: allocatedAmount,
                  taxRate: 0,
                }],
              },
              '00000000-0000-0000-0000-000000000000', // system user
            );

            await prisma.camBilling.update({
              where: { id: billing.id },
              data: { invoiceId: invoice.id, status: 'invoiced' },
            });

            invoiceCount++;
            logger.info(`CAM billing ${billing.id}: Invoice ${invoice.invoiceNumber} created for ${allocatedAmount.toFixed(2)}`);
          } catch (err: unknown) {
            logger.error(`CAM billing ${billing.id}: Failed to create invoice: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        results.push(billing);
      }
    }

    return { generated: results.length, invoicesCreated: invoiceCount, pools: pools.length, units: units.length, totalGla, month, year };
  }


  /**
   * Annual CAM reconciliation: compare estimated monthly billings vs actual cost per pool/unit.
   * variance = (actual_pool_cost × allocation%) − sum(monthly_billings)
   * Auto-creates debit/credit note invoices for variance > $1.
   */
  async runCamReconciliation(companyId: string, propertyId: string, year: number) {
    const mall = await prisma.mallProperty.findFirst({ where: { propertyId, companyId } });
    const adminFeePct = mall ? Number(mall.camAdminFeePct) : 0.10;

    const pools = await prisma.camCostPool.findMany({ where: { companyId, propertyId, year } });
    if (!pools.length) throw AppError.badRequest('No CAM pools found for this year');

    const camReconChargeType = await this.getOrCreateChargeType('CAM_RECONCILIATION', 'CAM Reconciliation Adjustment', 'cam');

    const results: any[] = [];
    let invoiceCount = 0;
    const today = new Date();
    const dueDate = new Date(today);
    dueDate.setDate(dueDate.getDate() + 30);

    for (const pool of pools) {
      const billings = await prisma.camBilling.findMany({
        where: { poolId: pool.id, billingYear: year },
        include: { unit: { select: { id: true } } },
      });

      const byUnit = new Map<string, typeof billings>();
      for (const b of billings) {
        if (!byUnit.has(b.unitId)) byUnit.set(b.unitId, []);
        byUnit.get(b.unitId)!.push(b);
      }

      for (const [unitId, unitBillings] of byUnit) {
        const totalEstimated = unitBillings.reduce((s, b) => s + Number(b.allocatedAmount), 0);
        const allocationPct = Number(unitBillings[0].allocationPct);
        const totalActual = Number(pool.actualAmount) * (1 + adminFeePct) * allocationPct;
        const variance = Math.round((totalActual - totalEstimated) * 100) / 100;

        const recon = await prisma.camReconciliation.upsert({
          where: { uq_cam_recon: { poolId: pool.id, unitId, reconYear: year } },
          update: { totalEstimated, totalActual, variance, status: 'draft' },
          create: {
            companyId, propertyId, poolId: pool.id, unitId,
            tenantId: unitBillings[0].tenantId,
            reconYear: year, totalEstimated, totalActual, variance, status: 'draft',
          },
        });

        const action = variance > 1 ? 'debit_note' : variance < -1 ? 'credit_note' : 'none';

        // Create debit/credit note invoice for significant variance (> $1)
        if (action !== 'none' && !recon.invoiceId) {
          try {
            const absVariance = Math.abs(variance);
            const noteType = action === 'debit_note' ? 'Debit Note' : 'Credit Note';
            const invoice = await invoicesService.createManual(
              companyId,
              {
                propertyId,
                unitId,
                tenantId: unitBillings[0].tenantId,
                leaseId: unitBillings[0].leaseId,
                invoiceDate: today.toISOString().split('T')[0],
                dueDate: dueDate.toISOString().split('T')[0],
                currency: 'USD',
                notes: `CAM Reconciliation ${noteType} — ${pool.name} (FY${year}). Estimated: $${totalEstimated.toFixed(2)}, Actual: $${totalActual.toFixed(2)}`,
                lines: [{
                  chargeTypeId: camReconChargeType.id,
                  description: `CAM Reconciliation ${noteType} — ${pool.name} (FY${year}), Variance: $${variance.toFixed(2)}`,
                  quantity: 1,
                  unitPrice: action === 'debit_note' ? absVariance : -absVariance,
                  taxRate: 0,
                }],
              },
              '00000000-0000-0000-0000-000000000000', // system user
            );

            await prisma.camReconciliation.update({
              where: { id: recon.id },
              data: { invoiceId: invoice.id, status: 'finalized' },
            });

            invoiceCount++;
            logger.info(`CAM recon ${recon.id}: ${noteType} invoice ${invoice.invoiceNumber} for $${absVariance.toFixed(2)}`);
          } catch (err: unknown) {
            logger.error(`CAM recon ${recon.id}: Failed to create ${action} invoice: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        results.push({ ...recon, action });
      }
    }

    return {
      year,
      reconciliations: results.length,
      invoicesCreated: invoiceCount,
      totalVariance: results.reduce((s, r) => s + Number(r.variance), 0),
      data: results,
    };
  }

  // ═══════════════════════════════════════
  //  MALL EVENTS
  // ═══════════════════════════════════════

  async listEvents(companyId: string, params: {
    propertyId?: string; status?: string; from?: string; to?: string;
    page?: number; limit?: number;
  }) {
    const { propertyId, status, from, to, page = 1, limit = 20 } = params;
    const where: any = { companyId };
    if (propertyId) where.propertyId = propertyId;
    if (status) where.status = status;
    if (from || to) {
      where.startDate = {};
      if (from) where.startDate.gte = new Date(from);
      if (to) where.startDate.lte = new Date(to);
    }

    const [data, total] = await Promise.all([
      prisma.mallEvent.findMany({
        where, skip: (page - 1) * limit, take: limit,
        orderBy: { startDate: 'desc' },
        include: { _count: { select: { booths: true } } },
      }),
      prisma.mallEvent.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  async createEvent(companyId: string, createdBy: string, data: any) {
    return prisma.mallEvent.create({
      data: {
        companyId, createdBy,
        ...data,
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
      },
    });
  }

  async updateEvent(id: string, companyId: string, data: any) {
    const ev = await prisma.mallEvent.findFirst({ where: { id, companyId } });
    if (!ev) throw AppError.notFound('Event');

    const mapped: any = { ...data };
    if (data.startDate) mapped.startDate = new Date(data.startDate);
    if (data.endDate) mapped.endDate = new Date(data.endDate);

    return prisma.mallEvent.update({ where: { id }, data: mapped });
  }

  async getEventDetail(id: string, companyId: string) {
    return prisma.mallEvent.findFirst({
      where: { id, companyId },
      include: {
        booths: {
          include: { tenant: { select: { companyName: true } } },
          orderBy: { boothNumber: 'asc' },
        },
      },
    });
  }

  async createBooth(eventId: string, companyId: string, data: any) {
    const event = await prisma.mallEvent.findFirst({ where: { id: eventId, companyId } });
    if (!event) throw AppError.notFound('Event');

    const days = Math.ceil(
      (new Date(data.endDate).getTime() - new Date(data.startDate).getTime()) / 86400000
    ) + 1;
    const totalAmount = data.dailyRate ? data.dailyRate * days : null;

    return prisma.boothRental.create({
      data: {
        eventId, companyId, propertyId: event.propertyId,
        ...data,
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
        totalAmount,
      },
    });
  }

  async updateBooth(id: string, companyId: string, data: any) {
    const booth = await prisma.boothRental.findFirst({ where: { id, companyId } });
    if (!booth) throw AppError.notFound('Booth');

    // Recalculate total if dates or rate changed
    const startDate = data.startDate ? new Date(data.startDate) : booth.startDate;
    const endDate = data.endDate ? new Date(data.endDate) : booth.endDate;
    const dailyRate = data.dailyRate !== undefined ? Number(data.dailyRate) : Number(booth.dailyRate || 0);

    if (data.startDate || data.endDate || data.dailyRate !== undefined) {
      const days = Math.ceil((endDate.getTime() - startDate.getTime()) / 86400000) + 1;
      data.totalAmount = dailyRate > 0 ? dailyRate * days : null;
    }
    if (data.startDate) data.startDate = new Date(data.startDate);
    if (data.endDate) data.endDate = new Date(data.endDate);

    return prisma.boothRental.update({
      where: { id },
      data,
      include: { tenant: { select: { id: true, firstName: true, lastName: true, companyName: true } } },
    });
  }

  async invoiceBooth(boothId: string, companyId: string, userId: string) {
    const booth = await prisma.boothRental.findFirst({
      where: { id: boothId, companyId },
      include: { event: true },
    });
    if (!booth) throw AppError.notFound('Booth');
    if (booth.invoiceId) throw AppError.badRequest('Booth already invoiced');
    if (!booth.tenantId) throw AppError.badRequest('Booth must have a tenant before invoicing');
    if (!booth.totalAmount || Number(booth.totalAmount) <= 0) {
      throw AppError.badRequest('Booth has no billable amount');
    }

    // Find or create BOOTH_RENTAL charge type
    let chargeType = await prisma.chargeType.findFirst({
      where: { code: 'BOOTH_RENTAL', OR: [{ companyId }, { companyId: null }] },
    });
    if (!chargeType) {
      chargeType = await prisma.chargeType.create({
        data: { companyId, code: 'BOOTH_RENTAL', name: 'Booth Rental', category: 'revenue', isSystem: true },
      });
    }

    const days = Math.ceil(
      (new Date(booth.endDate).getTime() - new Date(booth.startDate).getTime()) / 86400000
    ) + 1;

    const invoice = await invoicesService.createManual(companyId, {
      propertyId: booth.propertyId,
      tenantId: booth.tenantId,
      invoiceDate: new Date().toISOString(),
      dueDate: new Date(Date.now() + 30 * 86400000).toISOString(),
      periodFrom: booth.startDate.toISOString(),
      periodTo: booth.endDate.toISOString(),
      notes: `Booth ${booth.boothNumber} rental for "${booth.event.title}" (${days} days)`,
      lines: [{
        chargeTypeId: chargeType.id,
        description: `Booth ${booth.boothNumber} — ${booth.event.title} (${booth.startDate.toISOString().split('T')[0]} to ${booth.endDate.toISOString().split('T')[0]})`,
        quantity: days,
        unitPrice: Number(booth.dailyRate || 0),
        taxRate: 0,
      }],
    }, userId);

    // Link invoice to booth and update status
    await prisma.boothRental.update({
      where: { id: boothId },
      data: { invoiceId: invoice.id, status: 'invoiced' },
    });

    return { booth: { ...booth, invoiceId: invoice.id, status: 'invoiced' }, invoice };
  }

  // ═══════════════════════════════════════
  //  FOOTFALL SENSORS
  // ═══════════════════════════════════════

  async listSensors(companyId: string, propertyId: string) {
    return prisma.footfallSensor.findMany({
      where: { companyId, propertyId },
      orderBy: { name: 'asc' },
    });
  }

  async createSensor(companyId: string, data: any) {
    return prisma.footfallSensor.create({
      data: {
        companyId,
        propertyId: data.propertyId,
        sensorId: data.sensorId,
        name: data.name,
        location: data.location,
        zone: data.zone,
        floor: data.floor,
        sensorType: data.sensorType || 'stereo',
        vendor: data.vendor,
        apiEndpoint: data.apiEndpoint,
        apiKeyEnc: data.apiKey, // In production, encrypt this
      },
    });
  }

  async updateSensor(id: string, companyId: string, data: any) {
    const sensor = await prisma.footfallSensor.findFirst({ where: { id, companyId } });
    if (!sensor) throw AppError.notFound('Sensor');
    return prisma.footfallSensor.update({
      where: { id },
      data,
      include: { _count: { select: { counts: true } } },
    });
  }

  async deleteSensor(id: string, companyId: string) {
    const sensor = await prisma.footfallSensor.findFirst({
      where: { id, companyId },
      include: { _count: { select: { counts: true } } },
    });
    if (!sensor) throw AppError.notFound('Sensor');

    // If sensor has count data, soft-delete by deactivating
    if (sensor._count.counts > 0) {
      await prisma.footfallSensor.update({
        where: { id },
        data: { isActive: false },
      });
      return { deleted: false, deactivated: true, reason: `Sensor has ${sensor._count.counts} count records — deactivated instead of deleted` };
    }

    await prisma.footfallSensor.delete({ where: { id } });
    return { deleted: true, deactivated: false };
  }

  async toggleSensorActive(id: string, companyId: string) {
    const sensor = await prisma.footfallSensor.findFirst({ where: { id, companyId } });
    if (!sensor) throw AppError.notFound('Sensor');
    return prisma.footfallSensor.update({
      where: { id },
      data: { isActive: !sensor.isActive },
    });
  }

  async syncFootfallSensor(sensorId: string, companyId: string) {
    const sensor = await prisma.footfallSensor.findFirst({
      where: { id: sensorId, companyId },
    });
    if (!sensor) throw AppError.notFound('Sensor');
    if (!sensor.isActive) throw AppError.badRequest('Sensor is inactive — activate it first');

    // ── STUB: In production, call sensor.apiEndpoint with sensor.apiKeyEnc ──
    // For now, generate a simulated count for the current hour
    const now = new Date();
    const hourStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours());

    // Check if already synced this hour
    const existing = await prisma.footfallCount.findFirst({
      where: { sensorId, countedAt: hourStart, periodType: 'hourly' },
    });

    if (existing) {
      return {
        synced: false,
        message: `Already synced for ${hourStart.toISOString()} — next sync available at next hour`,
        lastCount: existing,
      };
    }

    // Stub: simulate realistic-ish counts
    const baseEntries = Math.floor(Math.random() * 200) + 50;
    const baseExits = Math.floor(baseEntries * (0.8 + Math.random() * 0.3));

    const count = await prisma.footfallCount.create({
      data: {
        companyId,
        sensorId,
        propertyId: sensor.propertyId,
        countedAt: hourStart,
        periodType: 'hourly',
        entries: baseEntries,
        exits: baseExits,
        zone: sensor.zone,
      },
    });

    logger.info(`Footfall sync: sensor ${sensor.name} (${sensor.sensorId}) — ${baseEntries} entries, ${baseExits} exits`);

    return {
      synced: true,
      sensorName: sensor.name,
      hour: hourStart.toISOString(),
      entries: baseEntries,
      exits: baseExits,
      count,
    };
  }

  async syncAllFootfallSensors(companyId: string, propertyId: string) {
    const sensors = await prisma.footfallSensor.findMany({
      where: { companyId, propertyId, isActive: true },
    });

    const results: any[] = [];
    let synced = 0;
    let skipped = 0;

    for (const sensor of sensors) {
      try {
        const result = await this.syncFootfallSensor(sensor.id, companyId);
        results.push({ sensorId: sensor.id, name: sensor.name, ...result });
        if (result.synced) synced++;
        else skipped++;
      } catch (err: unknown) {
        results.push({ sensorId: sensor.id, name: sensor.name, synced: false, error: err instanceof Error ? err.message : String(err) });
        skipped++;
      }
    }

    return {
      totalSensors: sensors.length,
      synced,
      skipped,
      results,
    };
  }

  // ═══════════════════════════════════════
  //  FOOTFALL DATA QUERIES
  // ═══════════════════════════════════════

  async getFootfallDaily(companyId: string, propertyId: string, date: string) {
    const dayStart = new Date(date + 'T00:00:00Z');
    const dayEnd = new Date(date + 'T23:59:59Z');

    const counts = await prisma.footfallCount.findMany({
      where: { companyId, propertyId, countedAt: { gte: dayStart, lte: dayEnd }, periodType: 'hourly' },
      orderBy: { countedAt: 'asc' },
      include: { sensor: { select: { name: true, zone: true } } },
    });

    // By hour
    const byHour: { hour: string; entries: number; exits: number }[] = [];
    const hourMap = new Map<number, { entries: number; exits: number }>();
    for (const c of counts) {
      const h = c.countedAt.getUTCHours();
      const existing = hourMap.get(h) || { entries: 0, exits: 0 };
      existing.entries += c.entries;
      existing.exits += c.exits;
      hourMap.set(h, existing);
    }
    for (let h = 0; h < 24; h++) {
      const data = hourMap.get(h) || { entries: 0, exits: 0 };
      byHour.push({ hour: `${String(h).padStart(2, '0')}:00`, ...data });
    }

    // By zone
    const zoneMap = new Map<string, { entries: number; exits: number }>();
    for (const c of counts) {
      const z = c.zone || c.sensor?.zone || 'unknown';
      const existing = zoneMap.get(z) || { entries: 0, exits: 0 };
      existing.entries += c.entries;
      existing.exits += c.exits;
      zoneMap.set(z, existing);
    }
    const byZone = Array.from(zoneMap.entries()).map(([zone, data]) => ({ zone, ...data }));

    const totalEntries = counts.reduce((s, c) => s + c.entries, 0);
    const totalExits = counts.reduce((s, c) => s + c.exits, 0);

    // Peak hour
    let peakHour = '00:00';
    let peakHourCount = 0;
    for (const h of byHour) {
      if (h.entries > peakHourCount) { peakHour = h.hour; peakHourCount = h.entries; }
    }

    return { date, totalEntries, totalExits, peakHour, peakHourCount, byHour, byZone };
  }

  async getFootfallTrend(companyId: string, propertyId: string, from: string, to: string) {
    const startDate = new Date(from + 'T00:00:00Z');
    const endDate = new Date(to + 'T23:59:59Z');

    const counts = await prisma.footfallCount.findMany({
      where: { companyId, propertyId, countedAt: { gte: startDate, lte: endDate }, periodType: 'hourly' },
      orderBy: { countedAt: 'asc' },
    });

    // Group by date
    const dayMap = new Map<string, { entries: number; exits: number }>();
    for (const c of counts) {
      const dateKey = c.countedAt.toISOString().split('T')[0];
      const existing = dayMap.get(dateKey) || { entries: 0, exits: 0 };
      existing.entries += c.entries;
      existing.exits += c.exits;
      dayMap.set(dateKey, existing);
    }

    const daily = Array.from(dayMap.entries())
      .map(([date, data]) => ({ date, ...data, net: data.entries - data.exits }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const totalEntries = daily.reduce((s, d) => s + d.entries, 0);
    const totalExits = daily.reduce((s, d) => s + d.exits, 0);
    const avgDaily = daily.length ? Math.round(totalEntries / daily.length) : 0;

    return { from, to, days: daily.length, totalEntries, totalExits, avgDaily, daily };
  }

  async getFootfallHeatmap(companyId: string, propertyId: string, date: string, hour: number) {
    const hourStart = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
    const hourEnd = new Date(`${date}T${String(hour).padStart(2, '0')}:59:59Z`);

    const counts = await prisma.footfallCount.findMany({
      where: { companyId, propertyId, countedAt: { gte: hourStart, lte: hourEnd } },
      include: { sensor: { select: { zone: true, floor: true, name: true, location: true } } },
    });

    const zoneMap = new Map<string, { entries: number; exits: number; floor: string; sensors: string[] }>();
    for (const c of counts) {
      const z = c.zone || c.sensor?.zone || 'unknown';
      const existing = zoneMap.get(z) || { entries: 0, exits: 0, floor: c.sensor?.floor || '', sensors: [] };
      existing.entries += c.entries;
      existing.exits += c.exits;
      if (c.sensor?.name && !existing.sensors.includes(c.sensor.name)) existing.sensors.push(c.sensor.name);
      zoneMap.set(z, existing);
    }

    const maxEntries = Math.max(...Array.from(zoneMap.values()).map(v => v.entries), 1);
    const zones = Array.from(zoneMap.entries()).map(([zone, data]) => ({
      zone, ...data, intensity: Math.round((data.entries / maxEntries) * 100),
    }));

    return { date, hour, zones };
  }

  // ═══════════════════════════════════════
  //  MALL DASHBOARD STATS
  // ═══════════════════════════════════════

  async getDashboardStats(companyId: string, propertyId: string) {
    const now = new Date();
    const thisMonth = now.getMonth() + 1;
    const thisYear = now.getFullYear();

    const [
      mallProp, tenantMix, gtoSummary, activePools, upcomingEvents, totalSensors,
    ] = await Promise.all([
      this.getMallProperty(propertyId, companyId),
      this.getTenantMix(propertyId, companyId),
      this.getGtoSummary(propertyId, companyId, thisMonth, thisYear),
      prisma.camCostPool.count({ where: { propertyId, companyId, year: thisYear, isActive: true } }),
      prisma.mallEvent.findMany({
        where: { propertyId, companyId, startDate: { gte: now }, status: { in: ['planned', 'active'] } },
        take: 5, orderBy: { startDate: 'asc' },
      }),
      prisma.footfallSensor.count({ where: { propertyId, companyId, isActive: true } }),
    ]);

    return {
      mallProperty: mallProp,
      tenantMix,
      gtoSummary,
      activeCamPools: activePools,
      upcomingEvents,
      activeSensors: totalSensors,
    };
  }

  // ═══════════════════════════════════════
  //  HELPERS
  // ═══════════════════════════════════════

  /**
   * Find or create a system-level ChargeType by code.
   * Used by CAM billing and reconciliation to auto-create invoices.
   */
  private async getOrCreateChargeType(code: string, name: string, category: string) {
    let chargeType = await prisma.chargeType.findFirst({ where: { code } });
    if (!chargeType) {
      chargeType = await prisma.chargeType.create({
        data: { code, name, category, glAccountCode: '4100', isTaxable: false, isSystem: true, companyId: null },
      });
      logger.info(`Created system charge type: ${code} (${name})`);
    }
    return chargeType;
  }

  // ═══════════════════════════════════════
  //  POS INTEGRATION
  // ═══════════════════════════════════════

  async getPosConfig(companyId: string, propertyId: string) {
    const shops = await prisma.shopProfile.findMany({
      where: { companyId, propertyId, posSystem: { not: null } },
      include: {
        unit: {
          select: {
            unitNumber: true,
            leases: {
              where: { status: 'active' },
              select: { id: true, leaseNumber: true, tenant: { select: { companyName: true } } },
              take: 1,
            },
          },
        },
      },
      orderBy: { unit: { unitNumber: 'asc' } },
    });

    return shops.map(s => ({
      id: s.unitId, unitId: s.unitId, unitNumber: s.unit.unitNumber,
      brandName: s.brandName, tenant: s.unit.leases[0]?.tenant?.companyName || null,
      leaseId: s.unit.leases[0]?.id || null, leaseNumber: s.unit.leases[0]?.leaseNumber || null,
      posSystem: s.posSystem, posStoreId: s.posStoreId, tradeCategory: s.tradeCategory,
    }));
  }

  async ingestPosSales(companyId: string, data: {
    propertyId: string; unitId: string; posSystem: string; salesDate: string;
    cashSales: number; cardSales: number; onlineSales: number; otherSales: number;
  }) {
    const shop = await prisma.shopProfile.findFirst({
      where: { companyId, unitId: data.unitId, posSystem: data.posSystem },
    });
    if (!shop) throw AppError.notFound('Shop with matching POS system');

    const date = new Date(data.salesDate);
    const totalSales = (data.cashSales || 0) + (data.cardSales || 0) + (data.onlineSales || 0) + (data.otherSales || 0);
    const month = date.getMonth() + 1;
    const year = date.getFullYear();

    const lease = await prisma.lease.findFirst({
      where: { companyId, unitId: data.unitId, status: 'active' },
      include: { tenant: { select: { id: true } } },
    });
    if (!lease) throw AppError.badRequest('No active lease for this unit');

    let gto = await prisma.gtoSubmission.findFirst({
      where: { companyId, unitId: data.unitId, leaseId: lease.id, submissionMonth: month, submissionYear: year },
    });

    if (gto && gto.submissionMethod !== 'pos_sync') {
      const posTotal = totalSales;
      const gtoTotal = Number(gto.grossTurnover);
      const variance = gtoTotal > 0 ? Math.abs((posTotal - gtoTotal) / gtoTotal) : 0;
      return {
        action: 'variance_check', posTotal, gtoTotal, variancePct: variance,
        withinThreshold: variance <= 0.05,
        message: `GTO already submitted manually. POS: $${posTotal.toLocaleString()}, GTO: $${gtoTotal.toLocaleString()}, variance: ${(variance * 100).toFixed(1)}%`,
      };
    }

    if (gto && gto.submissionMethod === 'pos_sync') {
      const updated = await prisma.gtoSubmission.update({
        where: { id: gto.id },
        data: {
          cashSales: { increment: data.cashSales || 0 },
          cardSales: { increment: data.cardSales || 0 },
          onlineSales: { increment: data.onlineSales || 0 },
          otherSales: { increment: data.otherSales || 0 },
          grossTurnover: { increment: totalSales },
          notes: `POS sync — last updated ${new Date().toISOString()} (${data.salesDate})`,
        },
      });
      logger.info(`POS ingested: unit ${data.unitId} $${totalSales} on ${data.salesDate}`);
      return { action: 'accumulated', gtoId: updated.id, dailySales: totalSales, newGrossTotal: Number(updated.grossTurnover), date: data.salesDate };
    }

    // Create new POS-synced GTO
    const commLease = await prisma.commercialLease.findFirst({ where: { leaseId: lease.id } });
    const baseRent = Number(lease.rentAmount) || 0;
    const percentageRate = commLease ? Number(commLease.percentageRentRate) : 0;
    const naturalBreakpoint = commLease ? Number(commLease.baseRentPctThreshold) : 0;
    const gtoAboveBreakpoint = Math.max(0, totalSales - naturalBreakpoint);
    const percentageRent = gtoAboveBreakpoint * (percentageRate / 100);
    const totalRentDue = Math.max(baseRent, baseRent + percentageRent);

    const newGto = await prisma.gtoSubmission.create({
      data: {
        companyId, propertyId: data.propertyId, unitId: data.unitId,
        leaseId: lease.id, tenantId: lease.tenant.id,
        submissionMonth: month, submissionYear: year,
        grossTurnover: totalSales, cashSales: data.cashSales || 0,
        cardSales: data.cardSales || 0, onlineSales: data.onlineSales || 0,
        otherSales: data.otherSales || 0, submissionMethod: 'pos_sync',
        submittedBy: lease.tenant.id, baseRent, naturalBreakpoint: naturalBreakpoint || null,
        gtoAboveBreakpoint, percentageRent, totalRentDue,
        posValidated: true,
        notes: `Auto-submitted via POS sync (${data.posSystem}) on ${new Date().toISOString()}`,
      },
    });
    logger.info(`POS auto-created GTO: unit ${data.unitId}, ${month}/${year}: $${totalSales}`);
    return { action: 'created', gtoId: newGto.id, dailySales: totalSales, grossTurnover: totalSales, month, year };
  }

  async getPosSalesHistory(companyId: string, propertyId: string, month: number, year: number) {
    const submissions = await prisma.gtoSubmission.findMany({
      where: { companyId, propertyId, submissionMonth: month, submissionYear: year },
      include: {
        unit: { select: { unitNumber: true, shopProfile: { select: { posSystem: true, posStoreId: true, brandName: true } } } },
        tenant: { select: { companyName: true } },
      },
      orderBy: { unit: { unitNumber: 'asc' } },
    });

    return submissions.map(s => ({
      id: s.id, unitNumber: s.unit.unitNumber,
      brandName: s.unit.shopProfile?.brandName || null,
      tenant: s.tenant?.companyName || null,
      posSystem: s.unit.shopProfile?.posSystem || null,
      posStoreId: s.unit.shopProfile?.posStoreId || null,
      submissionMethod: s.submissionMethod,
      grossTurnover: Number(s.grossTurnover),
      cashSales: Number(s.cashSales || 0), cardSales: Number(s.cardSales || 0),
      onlineSales: Number(s.onlineSales || 0), otherSales: Number(s.otherSales || 0),
      posValidated: s.posValidated,
      variancePct: s.variancePct ? Number(s.variancePct) : null,
      verified: s.verified,
    }));
  }

  // ═══════════════════════════════════════
  //  PUBLIC DIRECTORY & INDOOR NAVIGATION
  // ═══════════════════════════════════════

  async getPublicDirectory(propertyId: string) {
    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: {
        id: true,
        companyId: true,
        name: true,
        code: true,
        addressLine1: true,
        city: true,
        coverImageUrl: true,
        imageUrl: true,
        photos: {
          orderBy: [{ isCover: 'desc' }, { sortOrder: 'asc' }],
          take: 1,
          select: { url: true },
        },
        contacts: {
          where: { role: { notIn: ['security', 'maintenance', 'emergency'] } },
          orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
          take: 5,
          select: { name: true, role: true, phone: true, mobile: true, email: true, channels: true },
        },
      },
    });
    if (!property) {
      throw AppError.notFound('Property not found');
    }

    const shops = await prisma.shopProfile.findMany({
      where: { companyId: property.companyId, propertyId },
      orderBy: { shopNumber: 'asc' },
      select: {
        unitId: true,
        shopNumber: true,
        brandName: true,
        tradeCategory: true,
        tradeSubcategory: true,
        franchiseGroup: true,
        description: true,
        openingHours: true,
        contactPhone: true,
        viberNumber: true,
        facebookUrl: true,
        isAnchor: true,
        shopZone: true,
        logoUrl: true,
        shopfrontUrl: true,
        unit: {
          select: {
            id: true,
            unitNumber: true,
            status: true,
            areaSqft: true,
            floorLabel: true,
            floorNumber: true,
            floorPlanUrl: true,
          },
        },
      },
    });

    // Units that have a tile on a floor plan; the public page only advertises units visitors can find on the map.
    const placedTiles = await prisma.mallFloorPlanItem.findMany({
      where: { companyId: property.companyId, propertyId, unitId: { not: null } },
      select: { unitId: true },
      distinct: ['unitId'],
    });
    const placedUnitIds = new Set(placedTiles.map((t) => t.unitId));

    // Units that are not occupied/reserved are "Available": never expose stale shop identity publicly.
    const publicShops = shops.map((shop) => {
      const s = { ...shop, placedOnMap: placedUnitIds.has(shop.unitId) };
      const status = String(s.unit?.status ?? '').toLowerCase();
      if (status === 'occupied' || status === 'reserved') return s;
      return {
        ...s,
        brandName: null,
        tradeCategory: null,
        tradeSubcategory: null,
        franchiseGroup: null,
        description: null,
        openingHours: null,
        contactPhone: null,
        viberNumber: null,
        facebookUrl: null,
        isAnchor: false,
        logoUrl: null,
        shopfrontUrl: null,
        unit: s.unit ? { ...s.unit, floorPlanUrl: null } : s.unit,
      };
    });

    const propertyContact = property.contacts.find((c) => hasReachableChannel(c)) ?? null;
    let leasingContact: {
      name: string;
      phones: string[];
      email: string | null;
      /** Explicit channels (Viber, Telegram, ...) when the contact has them; otherwise the page derives buttons from phones / email. */
      channels?: ContactChannel[];
    } | null = propertyContact
      ? {
          name: propertyContact.name,
          phones: Array.from(
            new Set([propertyContact.mobile, propertyContact.phone].map((p) => p?.trim()).filter(Boolean)),
          ) as string[],
          email: propertyContact.email || null,
        }
      : null;
    if (leasingContact && propertyContact) {
      const channels = parseContactChannels(propertyContact.channels).filter((ch) => ch.type !== 'other');
      if (channels.length > 0) leasingContact.channels = channels;
    }
    if (!leasingContact) {
      // No usable property contact: fall back to the company's own public phone / email.
      const company = await prisma.company.findUnique({
        where: { id: property.companyId },
        select: { name: true, phone: true, email: true },
      });
      const phones = [company?.phone?.trim()].filter(Boolean) as string[];
      if (company && (phones.length > 0 || company.email)) {
        leasingContact = { name: company.name, phones, email: company.email || null };
      }
    }

    return {
      property: {
        id: property.id,
        name: property.name,
        code: property.code,
        address: [property.addressLine1, property.city].filter(Boolean).join(', '),
        coverImageUrl: property.coverImageUrl ?? property.photos[0]?.url ?? property.imageUrl ?? null,
        imageUrl: property.photos[0]?.url ?? property.imageUrl ?? null,
        leasingContact,
      },
      shops: publicShops,
    };
  }

  /**
   * Public enquiry ("Enquire" on an available unit, or the general "I'm interested") -> CRM lead.
   * Bots (honeypot) and blacklisted emails are acknowledged but dropped; a repeat of the same enquiry within 24 hours
   * only adds an activity to the existing lead.
   */
  async createPublicEnquiry(
    propertyId: string,
    dto: {
      name: string;
      phone?: string;
      email?: string;
      companyName?: string;
      businessType?: string;
      message?: string;
      unitId?: string;
      website?: string;
    },
  ): Promise<{ received: true }> {
    if (dto.website?.trim()) return { received: true };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(propertyId)) {
      throw AppError.notFound('Property not found');
    }

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: { id: true, companyId: true, name: true },
    });
    if (!property) throw AppError.notFound('Property not found');
    const { companyId } = property;

    const email = dto.email?.trim().toLowerCase() || undefined;
    const phone = dto.phone?.trim() || undefined;
    if (!email && !phone) throw AppError.validation('Phone or email is required');

    // Only units that are still advertised (Available and placed on the map) can be enquired about.
    let unit: { id: string; unitNumber: string; floor: string; areaSqft: number | null } | null = null;
    if (dto.unitId) {
      const shop = await prisma.shopProfile.findFirst({
        where: { companyId, propertyId, unitId: dto.unitId },
        select: {
          unit: { select: { id: true, unitNumber: true, status: true, areaSqft: true, floorLabel: true, floorNumber: true } },
        },
      });
      const placed = shop
        ? await prisma.mallFloorPlanItem.count({ where: { companyId, propertyId, unitId: dto.unitId } })
        : 0;
      const u = shop?.unit;
      if (!u || String(u.status ?? '').toLowerCase() !== 'available' || placed === 0) {
        throw AppError.validation('This unit is no longer available. Please contact the leasing team directly.');
      }
      unit = {
        id: u.id,
        unitNumber: u.unitNumber,
        floor: (u.floorLabel ?? '').trim() || (u.floorNumber != null ? `Floor ${u.floorNumber}` : ''),
        areaSqft: u.areaSqft != null && Number(u.areaSqft) > 0 ? Number(u.areaSqft) : null,
      };
    }

    if (email && (await leadsService.checkEmailBlacklist(email, companyId)).blacklisted) {
      return { received: true };
    }

    const unitTag = unit ? `unit:${unit.unitNumber}` : null;
    const unitText = unit
      ? `unit ${unit.unitNumber}${unit.floor ? ` (${unit.floor}${unit.areaSqft ? `, ${Math.round(unit.areaSqft)} sqft` : ''})` : ''}`
      : null;
    const activityMeta = {
      channel: 'public-map',
      unitId: unit?.id ?? null,
      unitNumber: unit?.unitNumber ?? null,
      floor: unit?.floor ?? null,
      areaSqft: unit?.areaSqft ?? null,
    };

    // Same visitor asking again about the same unit: keep one lead.
    const contactMatch = [...(email ? [{ email }] : []), ...(phone ? [{ mobile: phone }] : [])];
    const existing = await prisma.lead.findFirst({
      where: {
        companyId,
        propertyId,
        deletedAt: null,
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        stage: { notIn: ['lost', 'duplicate', 'lease_signed'] },
        OR: contactMatch,
        ...(unitTag ? { tags: { has: unitTag } } : {}),
      },
      select: { id: true, assignedTo: true },
    });
    if (existing) {
      await prisma.leadActivity.create({
        data: {
          leadId: existing.id,
          activityType: 'note',
          description: `The visitor sent the enquiry again from the public map${unitText ? ` (${unitText})` : ''}${dto.message ? `: ${dto.message}` : ''}`,
          metadata: activityMeta,
        },
      });
      await this.notifyNewEnquiry({
        companyId,
        leadId: existing.id,
        assignedTo: existing.assignedTo,
        title: unit ? `Repeat enquiry: unit ${unit.unitNumber}` : 'Repeat leasing enquiry',
        body: `${[dto.name.trim(), phone ?? email].filter(Boolean).join(' - ')} asked again about ${unitText ?? 'a space'} at ${property.name}.`,
      });
      return { received: true };
    }

    const fullName = dto.name.trim();
    const notes = [
      dto.message?.trim(),
      unitText ? `Enquiry about ${unitText} at ${property.name}.` : null,
      dto.businessType ? `Business type: ${dto.businessType}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    const lead = await leadsService.create(
      companyId,
      {
        propertyId,
        lastName: fullName,
        companyName: dto.companyName || undefined,
        email,
        phone,
        mobile: phone,
        unitTypePreference: dto.businessType || undefined,
        minAreaSqft: unit?.areaSqft ?? undefined,
        source: 'website',
        priority: 'medium',
        tags: ['public-map', ...(unitTag ? [unitTag] : [])],
        notes: notes || undefined,
      },
      null,
    );

    await prisma.leadActivity.create({
      data: {
        leadId: lead.id,
        activityType: 'note',
        description: unitText
          ? `Enquiry from the public map for ${unitText}`
          : 'General leasing enquiry from the public map',
        metadata: activityMeta,
      },
    });

    // Bell notification for the assigned agent and the company admins (best effort - the enquiry is already saved).
    const who = [dto.name.trim(), phone ?? email].filter(Boolean).join(' - ');
    await this.notifyNewEnquiry({
      companyId,
      leadId: lead.id,
      assignedTo: lead.assignedTo,
      title: unit ? `New enquiry: unit ${unit.unitNumber}` : 'New leasing enquiry',
      body: `${who} asked about ${unitText ?? 'a space'} at ${property.name}.`,
    });

    return { received: true };
  }

  /** Puts a new-enquiry item in the bell of the lead's agent and every active Super Admin / Admin of the company. */
  private async notifyNewEnquiry(p: {
    companyId: string;
    leadId: string;
    assignedTo?: string | null;
    title: string;
    body: string;
  }): Promise<void> {
    try {
      const admins = await prisma.user.findMany({
        where: {
          companyId: p.companyId,
          isActive: true,
          deletedAt: null,
          userRoles: { some: { role: { name: { in: ['Super Admin', 'Admin'] } } } },
        },
        select: { id: true },
      });
      const recipients = new Set<string>(admins.map((a) => a.id));
      if (p.assignedTo) recipients.add(p.assignedTo);

      for (const userId of recipients) {
        const notif = await prisma.inAppNotification.create({
          data: {
            companyId: p.companyId,
            userId,
            title: p.title,
            body: p.body,
            icon: 'bell',
            actionType: 'navigate',
            actionUrl: `/admin/crm/leads/${p.leadId}`,
            entityType: 'lead',
            entityId: p.leadId,
          },
        });
        emitNotification(userId, {
          id: notif.id,
          title: notif.title,
          body: notif.body,
          icon: notif.icon,
          actionUrl: notif.actionUrl,
        });
      }
    } catch (err: unknown) {
      logger.warn('Could not send the enquiry notification', { err });
    }
  }

  async getPublicFloorPlan(propertyId: string, floorKey: string) {
    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: { id: true, companyId: true },
    });
    if (!property) {
      throw AppError.notFound('Property not found');
    }
    return this.getFloorPlan(property.companyId, propertyId, floorKey);
  }
}

export const mallService = new MallService();

