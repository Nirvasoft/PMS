import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/common/database';
import { redis } from '../src/common/redis';
import { tokenService } from '../src/modules/auth/services/token.service';
import { registerCronTask, stopAllRegisteredCrons, getRegisteredCronCount } from '../src/common/cronRegistry';
import { techniciansService } from '../src/modules/maintenance/technicians.service';
import { receiptsService } from '../src/modules/ar/receipts.service';
import { isPortalOnlyRoles } from '../src/common/socket';
import { taxService } from '../src/modules/billing/tax.service';
import { budgetsService } from '../src/modules/assets/budgets.service';
import { AppError } from '../src/common/errors';

describe('P1 & P2 Performance, Reliability & Cleanliness Hardening', () => {
  it('validates and revokes refresh tokens in O(1) without calling redis.keys()', async () => {
    const origKeys = redis.keys;
    const origCreate = prisma.refreshToken.create;
    const origUpdateMany = prisma.refreshToken.updateMany;
    try {
      let keysCalled = false;
      (redis as any).keys = async () => {
        keysCalled = true;
        throw new Error('redis.keys() must not be called on hot refresh path');
      };
      (prisma.refreshToken as any).create = async ({ data }: any) => data;
      (prisma.refreshToken as any).updateMany = async () => ({ count: 1 });

      const tokens = await tokenService.issueTokens(
        { id: 'u-fast-1', email: 'fast@pms.test', companyId: 'co-1' },
        { rememberMe: true, deviceId: 'dev-1' },
      );

      const validated = await tokenService.validateRefreshToken(tokens.refreshToken, 'u-fast-1');
      assert.equal(validated.deviceId, 'dev-1');
      assert.equal(validated.rememberMe, true);
      assert.equal(keysCalled, false);

      await tokenService.revokeRefreshToken(tokens.refreshToken, 'u-fast-1', 'logout');
      assert.equal(keysCalled, false);
    } finally {
      (redis as any).keys = origKeys;
      prisma.refreshToken.create = origCreate;
      prisma.refreshToken.updateMany = origUpdateMany;
    }
  });

  it('tracks and cleanly stops all registered standalone cron tasks during shutdown', () => {
    let stoppedCount = 0;
    const fakeTask = { stop: () => { stoppedCount++; } } as any;
    const before = getRegisteredCronCount();
    registerCronTask(fakeTask);
    registerCronTask(fakeTask);
    assert.equal(getRegisteredCronCount(), before + 2);

    stopAllRegisteredCrons();
    assert.equal(stoppedCount, 2);
    assert.equal(getRegisteredCronCount(), 0);
  });

  it('batches Maintenance technicians open-job counts and schedules in O(1) queries', async () => {
    const origProf = prisma.technicianProfile.findMany;
    const origGroup = prisma.workOrder.groupBy;
    const origFind = prisma.workOrder.findMany;
    const origCount = prisma.workOrder.count;
    try {
      let groupCalls = 0;
      let findCalls = 0;
      let countCalls = 0;
      (prisma.technicianProfile as any).findMany = async () =>
        Array.from({ length: 5 }, (_, i) => ({
          userId: `tech-${i}`,
          skills: ['plumbing'],
          certifications: [],
          hourlyRate: 50,
          isAvailable: true,
          maxConcurrentJobs: 5,
          workingHours: {},
          propertyId: null,
          user: { id: `tech-${i}`, email: `t${i}@pms.test`, profile: { firstName: 'Tech', lastName: `${i}`, phone: null, avatarUrl: null } },
        }));
      (prisma.workOrder as any).groupBy = async () => {
        groupCalls++;
        return [{ assignedToId: 'tech-0', _count: { _all: 3 } }];
      };
      (prisma.workOrder as any).findMany = async () => {
        findCalls++;
        return [];
      };
      (prisma.workOrder as any).count = async () => {
        countCalls++;
        return 0;
      };

      const res = await techniciansService.findAll('co-1', {});
      assert.equal(res.length, 5);
      assert.equal(res[0].openJobs, 3);
      assert.equal(res[1].openJobs, 0);
      assert.equal(groupCalls, 1);
      assert.equal(findCalls, 1);
      assert.equal(countCalls, 0);
    } finally {
      prisma.technicianProfile.findMany = origProf;
      prisma.workOrder.groupBy = origGroup;
      prisma.workOrder.findMany = origFind;
      prisma.workOrder.count = origCount;
    }
  });

  it('aggregates AR Aging Report in SQL GROUP BY without hydrating individual invoices', async () => {
    const origRaw = prisma.$queryRaw;
    const origRates = prisma.currencyRate.findMany;
    const origInvFind = prisma.invoice.findMany;
    try {
      let hydratedInvoices = false;
      (prisma as any).$queryRaw = async () => [
        {
          tenant_id: 't-1',
          currency: 'USD',
          first_name: 'Aye',
          last_name: 'Chan',
          company_name: null,
          tenant_type: 'individual',
          current_amt: 100,
          days1to30: 50,
          days31to60: 0,
          days61to90: 0,
          over90: 25,
        },
      ];
      (prisma.currencyRate as any).findMany = async () => [
        { currency: 'USD', isBaseCurrency: true, operator: 'multiply', rate: 1 },
      ];
      (prisma.invoice as any).findMany = async () => {
        hydratedInvoices = true;
        return [];
      };

      const report = await receiptsService.getAgingReport('co-1', {});
      assert.equal(hydratedInvoices, false);
      assert.equal(report.rows.length, 1);
      assert.equal(report.rows[0].total, 175);
      assert.equal(report.summary.over90, 25);
    } finally {
      (prisma as any).$queryRaw = origRaw;
      prisma.currencyRate.findMany = origRates;
      prisma.invoice.findMany = origInvFind;
    }
  });

  it('distinguishes portal-only roles from staff roles for Socket.IO staff room isolation', () => {
    assert.equal(isPortalOnlyRoles(['Tenant']), true);
    assert.equal(isPortalOnlyRoles(['Resident', 'portal_user']), true);
    assert.equal(isPortalOnlyRoles([]), true);
    assert.equal(isPortalOnlyRoles(['Technician']), false);
    assert.equal(isPortalOnlyRoles(['Super Admin']), false);
    assert.equal(isPortalOnlyRoles(['Tenant', 'Property Manager']), false);
  });

  it('throws structured 4xx AppError instead of 500 plain Error on domain validation violations', async () => {
    await assert.rejects(
      () => taxService.create('co-1', {
        taxName: 'VAT',
        taxRate: 0.05,
        effectiveFrom: '2026-06-01',
        effectiveTo: '2026-05-01',
      }),
      (err: unknown) => err instanceof AppError && err.statusCode === 422,
    );

    const origFind = prisma.budget.findFirstOrThrow;
    try {
      (prisma.budget as any).findFirstOrThrow = async () => ({ id: 'b-1', status: 'locked' });
      await assert.rejects(
        () => budgetsService.delete('b-1', 'co-1'),
        (err: unknown) => err instanceof AppError && err.statusCode === 409,
      );
    } finally {
      prisma.budget.findFirstOrThrow = origFind;
    }
  });
});
