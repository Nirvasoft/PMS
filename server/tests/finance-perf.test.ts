import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { glService } from '../src/modules/gl/gl.service';
import { receiptsService } from '../src/modules/ar/receipts.service';
import { biService } from '../src/modules/bi/bi.service';
import { getNextCronDate } from '../src/modules/notifications/cron/scheduledNotification.job';
import { prisma } from '../src/common/database';

describe('Financial Reporting, Performance & Cron Scheduling', () => {
  it('computes GL Trial Balance via SQL groupBy without hydrating individual journal lines', async () => {
    const origAcc = prisma.glAccount.findMany;
    const origGroup = prisma.journalEntryLine.groupBy;
    const origFind = prisma.journalEntryLine.findMany;
    try {
      let hydrated = false;
      (prisma.glAccount as any).findMany = async () => [
        { id: 'a1', code: '1200', name: 'Cash', accountType: 'asset', accountSubtype: 'current', normalBalance: 'debit' },
        { id: 'a2', code: '4100', name: 'Revenue', accountType: 'income', accountSubtype: 'revenue', normalBalance: 'credit' },
      ];
      (prisma.journalEntryLine as any).groupBy = async () => [
        { accountId: 'a1', _sum: { debit: 2000, credit: 0 } },
        { accountId: 'a2', _sum: { debit: 0, credit: 2000 } },
      ];
      (prisma.journalEntryLine as any).findMany = async () => {
        hydrated = true;
        return [];
      };

      const tb = await glService.getTrialBalance('c-1', {});
      assert.equal(hydrated, false);
      assert.equal(tb.summary.isBalanced, true);
      assert.equal(tb.summary.totalDebit, 2000);
      assert.equal(tb.summary.totalCredit, 2000);
    } finally {
      prisma.glAccount.findMany = origAcc;
      prisma.journalEntryLine.groupBy = origGroup;
      prisma.journalEntryLine.findMany = origFind;
    }
  });

  it('computes AR Collection Summary via SQL aggregate without findMany hydration', async () => {
    const origAgg = prisma.invoice.aggregate;
    const origFind = prisma.invoice.findMany;
    try {
      let call = 0;
      let hydrated = false;
      (prisma.invoice as any).aggregate = async () => {
        call++;
        return call === 1
          ? { _sum: { totalAmount: 5000, paidAmount: 4000 } }
          : { _sum: { totalAmount: 1000, paidAmount: 200 }, _count: { _all: 2 } };
      };
      (prisma.invoice as any).findMany = async () => {
        hydrated = true;
        return [];
      };

      const res = await receiptsService.getCollectionSummary('c-1', {});
      assert.equal(hydrated, false);
      assert.equal(res.totalOutstanding, 1000);
      assert.equal(res.collectionRate, 80);
      assert.equal(res.overdueCount, 2);
      assert.equal(res.overdueAmount, 800);
    } finally {
      prisma.invoice.aggregate = origAgg;
      prisma.invoice.findMany = origFind;
    }
  });

  it('batches BI Executive Summary queries in O(1) across 10 properties', async () => {
    const origProp = prisma.property.findMany;
    const origUnitCount = prisma.unit.count;
    const origUnitGroup = prisma.unit.groupBy;
    const origInvAgg = prisma.invoice.aggregate;
    const origInvGroup = prisma.invoice.groupBy;
    const origInvFind = prisma.invoice.findMany;
    const origTickCount = prisma.maintenanceTicket.count;
    const origTickGroup = prisma.maintenanceTicket.groupBy;
    const origLeaseCount = prisma.lease.count;

    try {
      const props = Array.from({ length: 10 }, (_, i) => ({ id: `p-${i}`, name: `P${i}`, propertyType: 'office' }));
      let groupCalls = 0;
      (prisma.property as any).findMany = async () => props;
      (prisma.unit as any).count = async () => 10;
      (prisma.unit as any).groupBy = async () => { groupCalls++; return []; };
      (prisma.invoice as any).aggregate = async () => ({ _sum: { totalAmount: 0 }, _count: 0 });
      (prisma.invoice as any).groupBy = async () => { groupCalls++; return []; };
      (prisma.invoice as any).findMany = async () => [];
      (prisma.maintenanceTicket as any).count = async () => 0;
      (prisma.maintenanceTicket as any).groupBy = async () => { groupCalls++; return []; };
      (prisma.lease as any).count = async () => 0;

      const summary = await biService.getExecutiveSummary('c-1', {});
      assert.equal(summary.properties.length, 10);
      assert.equal(groupCalls, 5);
    } finally {
      prisma.property.findMany = origProp;
      prisma.unit.count = origUnitCount;
      prisma.unit.groupBy = origUnitGroup;
      prisma.invoice.aggregate = origInvAgg;
      prisma.invoice.groupBy = origInvGroup;
      prisma.invoice.findMany = origInvFind;
      prisma.maintenanceTicket.count = origTickCount;
      prisma.maintenanceTicket.groupBy = origTickGroup;
      prisma.lease.count = origLeaseCount;
    }
  });

  it('calculates exact next cron occurrence for non-zero minutes beyond 24h', () => {
    const tuesday = new Date(2026, 5, 2, 10, 0, 0, 0);
    const next = getNextCronDate('30 9 * * 1', tuesday);
    assert.ok(next);
    assert.equal(next!.getDate(), 8);
    assert.equal(next!.getHours(), 9);
    assert.equal(next!.getMinutes(), 30);
  });
});
