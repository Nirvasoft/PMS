import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { prisma } from '../src/common/database';
import { config } from '../src/common/config';
import { branchesService } from '../src/modules/organization/services/branches.service';
import { companiesService } from '../src/modules/organization/services/companies.service';
import { rolesService } from '../src/modules/users/services/roles.service';
import { workflowEngine } from '../src/modules/workflow/services/engine.service';
import { templateService } from '../src/modules/notifications/services/template.service';
import { apInvoicesService } from '../src/modules/ap/apInvoices.service';
import { amendmentsService } from '../src/modules/leases/services/amendments.service';
import { sequenceService } from '../src/common/sequence.service';
import { tokenService } from '../src/modules/auth/services/token.service';
import { MODULE_GUARDS } from '../src/modules/auth/guards/moduleAccessGuards';
import { errorHandler } from '../src/middleware/index';
import { stripServerKeys } from '../src/common/http/dtoSanitizer';

describe('Multi-Tenant Isolation, Mass-Assignment & Reliability Hardening', () => {
  it('strips server-controlled keys and blocks cross-company branch update', async () => {
    const cleaned = stripServerKeys(
      { id: 'forged', companyId: 'evil-co', deletedAt: '2026-01-01', name: 'Main Branch' },
      ['propertyId'],
    );
    assert.deepEqual(cleaned, { name: 'Main Branch' });

    const origFind = prisma.branch.findFirst;
    const origUpdate = prisma.branch.update;
    const origCreate = prisma.branch.create;
    try {
      let updateCalled = false;
      (prisma.branch as any).findFirst = async ({ where }: any) =>
        where.companyId === 'co-A' ? { id: 'b-1' } : null;
      (prisma.branch as any).update = async () => {
        updateCalled = true;
        return {};
      };
      let createdData: any = null;
      (prisma.branch as any).create = async ({ data }: any) => {
        createdData = data;
        return data;
      };

      await assert.rejects(
        () => branchesService.update('b-1', { name: 'Hijacked', companyId: 'co-B' }, 'co-B'),
        { statusCode: 404 },
      );
      assert.equal(updateCalled, false);

      await branchesService.create({ name: 'HQ', companyId: 'co-EVIL' } as any, 'co-A');
      assert.equal(createdData.companyId, 'co-A');
    } finally {
      prisma.branch.findFirst = origFind;
      prisma.branch.update = origUpdate;
      prisma.branch.create = origCreate;
    }
  });

  it('prevents self-service overwrite of plan limits and company parentId/isActive', async () => {
    const origFind = prisma.company.findUnique;
    const origUpdate = prisma.company.update;
    try {
      let savedCompanyData: any = null;
      let savedSettings: any = null;
      (prisma.company as any).findUnique = async () => ({ settings: { maxProperties: 3, billingEnabled: true } });
      (prisma.company as any).update = async ({ data }: any) => {
        if (data.settings) savedSettings = data.settings;
        else savedCompanyData = data;
        return { id: 'co-A', settings: data.settings ?? {} };
      };

      await companiesService.update('co-A', { name: 'Acme', isActive: false, parentId: 'other-co', code: 'HACK' });
      assert.equal(savedCompanyData.name, 'Acme');
      assert.equal('isActive' in savedCompanyData, false);
      assert.equal('parentId' in savedCompanyData, false);
      assert.equal('code' in savedCompanyData, false);

      await companiesService.updateSettings('co-A', {
        maxProperties: 9999,
        subscriptionPlan: 'enterprise',
        aiConfig: { geminiApiKeyEncrypted: 'x' },
        crmEnabled: true,
      });
      assert.equal(savedSettings.maxProperties, 3);
      assert.equal('subscriptionPlan' in savedSettings, false);
      assert.equal('aiConfig' in savedSettings, false);
      assert.equal(savedSettings.crmEnabled, true);
    } finally {
      prisma.company.findUnique = origFind;
      prisma.company.update = origUpdate;
    }
  });

  it('blocks cross-company role modification', async () => {
    const origFind = prisma.role.findFirst;
    try {
      (prisma.role as any).findFirst = async ({ where }: any) =>
        where.companyId === 'co-A' ? { id: 'r-1', companyId: 'co-A', isSystem: false, rolePermissions: [] } : null;

      await assert.rejects(
        () => rolesService.update('r-1', { name: 'Hijacked' }, 'u-B', { userId: 'u-B', isSuperAdmin: true }, 'co-B'),
        { statusCode: 404 },
      );
    } finally {
      prisma.role.findFirst = origFind;
    }
  });

  it('enforces company scoping and assignee authorization on workflow task delegation', async () => {
    const origTaskFind = prisma.workflowTask.findUnique;
    const origTaskUpdate = prisma.workflowTask.update;
    try {
      let updated = false;
      (prisma.workflowTask as any).findUnique = async () => ({
        id: 't-1',
        status: 'pending',
        assignedTo: 'u-owner',
        delegatedTo: null,
        instanceId: 'inst-1',
        nodeId: 'n-1',
        instance: { companyId: 'co-A' },
      });
      (prisma.workflowTask as any).update = async () => {
        updated = true;
        return {};
      };

      // Cross-company caller -> 404
      await assert.rejects(
        () => workflowEngine.delegateTask('t-1', 'u-attacker', 'hijack', 'u-attacker', 'co-B', true),
        { statusCode: 404 },
      );
      // Same-company non-assignee without canManage -> 403
      await assert.rejects(
        () => workflowEngine.delegateTask('t-1', 'u-other', 'hijack', 'u-other', 'co-A', false),
        { statusCode: 403 },
      );
      assert.equal(updated, false);
    } finally {
      prisma.workflowTask.findUnique = origTaskFind;
      prisma.workflowTask.update = origTaskUpdate;
    }
  });

  it('blocks editing global or another company notification templates', async () => {
    const origFind = prisma.notificationTemplate.findFirst;
    try {
      (prisma.notificationTemplate as any).findFirst = async () => null;
      await assert.rejects(
        () => templateService.update('tmpl-global', 'co-A', { bodyText: 'tampered', companyId: 'co-A' }),
        { statusCode: 404 },
      );
    } finally {
      prisma.notificationTemplate.findFirst = origFind;
    }
  });

  it('prevents concurrent AP invoice double-approval via atomic updateMany guard', async () => {
    const origFind = prisma.apInvoice.findFirst;
    const origUpdateMany = prisma.apInvoice.updateMany;
    try {
      (prisma.apInvoice as any).findFirst = async () => ({
        id: 'ap-1',
        companyId: 'co-A',
        propertyId: null,
        status: 'pending',
        lines: [],
      });
      // Simulate losing the race: a concurrent approval already flipped status
      (prisma.apInvoice as any).updateMany = async () => ({ count: 0 });

      await assert.rejects(
        () => apInvoicesService.approve('ap-1', 'co-A', 'u-1'),
        { statusCode: 422 },
      );
    } finally {
      prisma.apInvoice.findFirst = origFind;
      prisma.apInvoice.updateMany = origUpdateMany;
    }
  });

  it('approves pending_approval lease amendments atomically inside a transaction', async () => {
    const origLeaseFind = prisma.lease.findFirst;
    const origAmendFind = prisma.leaseAmendment.findFirst;
    const origAmendUnique = prisma.leaseAmendment.findUniqueOrThrow;
    const origTx = prisma.$transaction;
    try {
      let atomicWhere: any = null;
      (prisma.lease as any).findFirst = async () => ({ id: 'l-1', companyId: 'co-A', deletedAt: null });
      (prisma.leaseAmendment as any).findFirst = async () => ({
        id: 'a-1',
        leaseId: 'l-1',
        status: 'pending_approval',
        newRentAmount: null,
        newEndDate: null,
      });
      (prisma as any).$transaction = async (fn: any) =>
        fn({
          leaseAmendment: {
            updateMany: async ({ where }: any) => {
              atomicWhere = where;
              return { count: 1 };
            },
          },
          lease: { update: async () => ({}) },
        });
      (prisma.leaseAmendment as any).findUniqueOrThrow = async () => ({ id: 'a-1', status: 'approved' });

      const result = await amendmentsService.approve('l-1', 'a-1', 'co-A', 'u-1');
      assert.equal(result.status, 'approved');
      assert.ok(atomicWhere.status.in.includes('pending_approval'));
    } finally {
      prisma.lease.findFirst = origLeaseFind;
      prisma.leaseAmendment.findFirst = origAmendFind;
      prisma.leaseAmendment.findUniqueOrThrow = origAmendUnique;
      prisma.$transaction = origTx;
    }
  });

  it('resets only the location-scoped sequence without wiping the company-wide counter', async () => {
    const origUpdateMany = prisma.companySequence.updateMany;
    try {
      let capturedWhere: any = null;
      (prisma.companySequence as any).updateMany = async ({ where }: any) => {
        capturedWhere = where;
        return { count: 1 };
      };

      await sequenceService.reset('co-A', 'invoice', 0, 'prop-1');
      assert.deepEqual(capturedWhere, { companyId: 'co-A', sequenceKey: 'invoice:prop-1' });
    } finally {
      prisma.companySequence.updateMany = origUpdateMany;
    }
  });

  it('rejects pre-MFA challenge tokens presented as access tokens', () => {
    const mfaLikeToken = jwt.sign(
      { sub: 'u-1', email: 'a@b.com', companyId: 'co-A', type: 'mfa' },
      config.jwt.secret,
      { expiresIn: 300 },
    );
    assert.throws(() => tokenService.verifyAccessToken(mfaLikeToken), { code: 'TOKEN_INVALID' });
  });

  it('blocks tenant portal users from GL, Mall, and Dashboard mounts', () => {
    const portalReq: any = {
      method: 'POST',
      user: { sub: 'u-p', companyId: 'co-A', roles: ['Tenant'], permissions: [] },
    };
    assert.throws(() => MODULE_GUARDS.gl(portalReq, {} as any, () => {}), { statusCode: 403 });
    assert.throws(() => MODULE_GUARDS.mall(portalReq, {} as any, () => {}), { statusCode: 403 });
    assert.throws(() => MODULE_GUARDS.dashboard({ ...portalReq, method: 'GET' }, {} as any, () => {}), { statusCode: 403 });

    const accountantReq: any = {
      method: 'POST',
      user: { sub: 'u-s', companyId: 'co-A', roles: ['Accountant'], permissions: ['finance-journal.write'] },
    };
    let passed = false;
    MODULE_GUARDS.gl(accountantReq, {} as any, () => { passed = true; });
    assert.equal(passed, true);
  });

  it('maps body-parser 413 and Prisma P2023/P2034/P2024 to proper HTTP status codes', () => {
    const runErr = (err: any) => {
      let statusCode = 0;
      let body: any = null;
      const res: any = {
        headersSent: false,
        status(code: number) { statusCode = code; return this; },
        json(payload: any) { body = payload; return this; },
      };
      errorHandler(err, { method: 'POST', originalUrl: '/api/v1/test' } as any, res, () => {});
      return { statusCode, body };
    };

    const tooLarge = Object.assign(new Error('request entity too large'), { status: 413 });
    assert.equal(runErr(tooLarge).statusCode, 413);
    assert.equal(runErr(Object.assign(new Error('bad uuid'), { code: 'P2023' })).statusCode, 400);
    assert.equal(runErr(Object.assign(new Error('write conflict'), { code: 'P2034' })).statusCode, 409);
    assert.equal(runErr(Object.assign(new Error('pool timeout'), { code: 'P2024' })).statusCode, 503);
  });
});
