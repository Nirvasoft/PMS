import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { prisma } from '../src/common/database';
import { AppError } from '../src/common/errors';
import { round2, toNum } from '../src/common/money';
import { param, isUuid, isSuperAdminRoles } from '../src/common/http/requestHelpers';
import { OUTSTANDING_INVOICE_STATUSES, CLOSED_TICKET_STATUSES } from '../src/common/constants/statuses';
import { ticketsService } from '../src/modules/maintenance/tickets.service';
import { apInvoicesService } from '../src/modules/ap/apInvoices.service';
import { glService } from '../src/modules/gl/gl.service';
import { tenantContextMiddleware, errorHandler } from '../src/middleware';
import { MODULE_GUARDS } from '../src/modules/auth/guards/moduleAccessGuards';

function createMockRes() {
  const state: { statusCode: number; body: unknown; headersSent: boolean } = {
    statusCode: 200,
    body: undefined,
    headersSent: false,
  };
  const res = {
    get headersSent() {
      return state.headersSent;
    },
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      state.headersSent = true;
      return this;
    },
  } as unknown as Response;
  return { res, state };
}

function runMiddlewareChain(
  req: Partial<Request>,
  middlewares: Array<(req: Request, res: Response, next: (err?: unknown) => void) => void>,
) {
  const { res, state } = createMockRes();
  let reachedHandler = false;

  const dispatch = (index: number, err?: unknown): void => {
    if (err) {
      errorHandler(err as Error, req as Request, res, () => {});
      return;
    }
    if (index >= middlewares.length) {
      reachedHandler = true;
      return;
    }
    try {
      middlewares[index](req as Request, res, (nextErr?: unknown) => dispatch(index + 1, nextErr));
    } catch (thrown) {
      errorHandler(thrown as Error, req as Request, res, () => {});
    }
  };

  dispatch(0);
  return { state, reachedHandler };
}

describe('P3 Shared Utilities, Photo Upload Consolidation & Middleware Pipeline', () => {
  it('rounds monetary values accurately and coerces edge-case inputs safely', () => {
    assert.equal(round2(1.005), 1.01);
    assert.equal(round2(123.456), 123.46);
    assert.equal(round2('10.234'), 10.23);
    assert.equal(round2(-12.346), -12.35);
    assert.equal(round2(null), 0);
    assert.equal(round2(undefined), 0);
    assert.equal(round2(Number.NaN), 0);

    assert.equal(toNum('42.5'), 42.5);
    assert.equal(toNum('', 99), 99);
    assert.equal(toNum(null, 5), 5);
    assert.equal(toNum('not-a-number', 7), 7);
    assert.equal(toNum(Number.POSITIVE_INFINITY, 0), 0);
  });

  it('validates route params, UUIDs, Super Admin roles, and shared domain statuses consistently', () => {
    const fakeReq = { params: { id: 'abc-123', list: ['first', 'second'] } } as unknown as Request;
    assert.equal(param(fakeReq, 'id'), 'abc-123');
    assert.equal(param(fakeReq, 'list'), 'first');
    assert.equal(param(fakeReq, 'missing'), '');

    assert.equal(isUuid('11111111-2222-3333-4444-555555555555'), true);
    assert.equal(isUuid('not-a-uuid'), false);
    assert.equal(isUuid(null), false);

    assert.equal(isSuperAdminRoles(['Super Admin']), true);
    assert.equal(isSuperAdminRoles(['super_admin']), true);
    assert.equal(isSuperAdminRoles(['  SUPER   ADMIN  ']), true);
    assert.equal(isSuperAdminRoles(['Admin', 'Property Manager']), false);
    assert.equal(isSuperAdminRoles([]), false);
    assert.equal(isSuperAdminRoles(undefined), false);

    assert.deepEqual([...OUTSTANDING_INVOICE_STATUSES], ['issued', 'sent', 'partially_paid', 'overdue']);
    assert.deepEqual([...CLOSED_TICKET_STATUSES], ['completed', 'closed', 'cancelled']);
  });

  it('handles shared ticketsService.uploadPhotos validation, persistence, and company scoping', async () => {
    const origTicketFind = prisma.maintenanceTicket.findFirst;
    const origPhotoCreateMany = prisma.ticketPhoto.createMany;
    const origPhotoFindMany = prisma.ticketPhoto.findMany;
    try {
      // 1. Missing ticket throws 404 when skipTicketCheck is false
      (prisma.maintenanceTicket as any).findFirst = async () => null;
      await assert.rejects(
        () =>
          ticketsService.uploadPhotos({
            companyId: 'co-1',
            ticketId: 't-missing',
            uploadedById: 'u-1',
            files: [{ filename: 'a.jpg' }],
            storagePrefix: 'maintenance',
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 404,
      );

      // 2. Empty file list throws 422 even when skipTicketCheck is true
      await assert.rejects(
        () =>
          ticketsService.uploadPhotos({
            companyId: 'co-1',
            ticketId: 't-1',
            uploadedById: 'u-1',
            files: [],
            storagePrefix: 'portal',
            skipTicketCheck: true,
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 422,
      );

      // 3. Valid upload persists with expected storagePrefix and queries scoped by companyId
      let createdRows: Array<Record<string, unknown>> = [];
      let queriedWhere: Record<string, unknown> | undefined;
      (prisma.maintenanceTicket as any).findFirst = async () => ({ id: 't-1' });
      (prisma.ticketPhoto as any).createMany = async ({ data }: any) => {
        createdRows = data;
        return { count: data.length };
      };
      (prisma.ticketPhoto as any).findMany = async ({ where }: any) => {
        queriedWhere = where;
        return createdRows.map((r, i) => ({ id: `ph-${i}`, ...r }));
      };

      const signed = await ticketsService.uploadPhotos({
        companyId: 'co-1',
        ticketId: 't-1',
        uploadedById: 'u-1',
        files: [{ filename: 'leak.jpg' }],
        storagePrefix: 'portal',
        photoType: 'before',
        caption: 'Pipe leak',
      });

      assert.equal(createdRows.length, 1);
      assert.equal(createdRows[0].storageKey, 'portal/leak.jpg');
      assert.equal(createdRows[0].url, '/storage/portal/leak.jpg');
      assert.equal(createdRows[0].caption, 'Pipe leak');
      assert.deepEqual(queriedWhere, { ticketId: 't-1', companyId: 'co-1' });
      assert.equal(signed.length, 1);
      assert.match(String(signed[0].url), /^\/api\/v1\/private-files\?ft=/);
    } finally {
      prisma.maintenanceTicket.findFirst = origTicketFind;
      prisma.ticketPhoto.createMany = origPhotoCreateMany;
      prisma.ticketPhoto.findMany = origPhotoFindMany;
    }
  });

  it('persists glPosted/glJournalId on AP approval and surfaces glPostingWarning when GL skips posting', async () => {
    const origFindFirst = prisma.apInvoice.findFirst;
    const origUpdateMany = prisma.apInvoice.updateMany;
    const origFindUniqueOrThrow = prisma.apInvoice.findUniqueOrThrow;
    const origUpdate = prisma.apInvoice.update;
    const origIntegrationFind = prisma.integrationConfig.findFirst;
    const origPropFind = prisma.property.findFirst;
    const origPostAutoJournal = glService.postAutoJournal;

    const baseInvoice = {
      id: 'ap-1',
      companyId: 'co-1',
      propertyId: 'prop-1',
      apInvoiceNumber: 'API-2027-00001',
      vendorName: 'Acme Electric',
      invoiceDate: new Date('2027-01-02'),
      subtotal: 1000,
      taxAmount: 50,
      totalAmount: 1050,
      status: 'pending',
      lines: [
        {
          description: 'Generator maintenance',
          amount: 1000,
          glAccountCode: '5100',
          chargeType: null,
        },
      ],
    };

    try {
      (prisma.apInvoice as any).findFirst = async () => baseInvoice;
      (prisma.apInvoice as any).updateMany = async () => ({ count: 1 });
      (prisma.apInvoice as any).findUniqueOrThrow = async () => ({ ...baseInvoice, status: 'approved' });
      (prisma.integrationConfig as any).findFirst = async () => null;
      (prisma.property as any).findFirst = async () => ({
        settings: { useAccountAndJournalEntry: true },
      });

      // Case 1: GL posting succeeds -> persists glPosted + glJournalId
      let savedGlPatch: Record<string, unknown> | undefined;
      (prisma.apInvoice as any).update = async ({ data }: any) => {
        savedGlPatch = data;
        return { ...baseInvoice, ...data };
      };
      (glService as any).postAutoJournal = async () => ({ id: 'je-999' });

      const okRes = (await apInvoicesService.approve('ap-1', 'co-1', 'u-1')) as any;
      assert.equal(okRes.glPosted, true);
      assert.equal(okRes.glJournalId, 'je-999');
      assert.equal(okRes.glPostingWarning, undefined);
      assert.deepEqual(savedGlPatch, { glPosted: true, glJournalId: 'je-999' });

      // Case 2: GL posting skipped (null) -> surfaces glPostingWarning
      (glService as any).postAutoJournal = async () => null;
      const warnRes = (await apInvoicesService.approve('ap-1', 'co-1', 'u-1')) as any;
      assert.match(String(warnRes.glPostingWarning), /automatic GL journal posting was skipped/i);

      // Case 3: Concurrent approval loses atomic claim -> throws 422
      (prisma.apInvoice as any).updateMany = async () => ({ count: 0 });
      await assert.rejects(
        () => apInvoicesService.approve('ap-1', 'co-1', 'u-2'),
        (err: unknown) => err instanceof AppError && err.statusCode === 422,
      );
    } finally {
      prisma.apInvoice.findFirst = origFindFirst;
      prisma.apInvoice.updateMany = origUpdateMany;
      prisma.apInvoice.findUniqueOrThrow = origFindUniqueOrThrow;
      prisma.apInvoice.update = origUpdate;
      prisma.integrationConfig.findFirst = origIntegrationFind;
      prisma.property.findFirst = origPropFind;
      (glService as any).postAutoJournal = origPostAutoJournal;
    }
  });

  it('enforces tenantContextMiddleware + MODULE_GUARDS.gl + errorHandler pipeline end-to-end', () => {
    const pipeline = [tenantContextMiddleware, MODULE_GUARDS.gl];

    // 1. Malformed companyId UUID -> 401 TOKEN_INVALID
    const badTenant = runMiddlewareChain(
      {
        method: 'GET',
        originalUrl: '/api/v1/gl/accounts',
        user: {
          sub: 'u-1',
          email: 'staff@pms.test',
          companyId: 'not-a-valid-uuid',
          roles: ['Accountant'],
          permissions: ['finance-coa.read'],
          sessionId: 's-1',
          jti: 'j-1',
        },
      },
      pipeline,
    );
    assert.equal(badTenant.reachedHandler, false);
    assert.equal(badTenant.state.statusCode, 401);
    assert.equal((badTenant.state.body as any)?.errors?.[0]?.code, 'TOKEN_INVALID');

    // 2. Portal-only Tenant role accessing staff GL endpoint -> 403 FORBIDDEN
    const portalUser = runMiddlewareChain(
      {
        method: 'GET',
        originalUrl: '/api/v1/gl/accounts',
        user: {
          sub: 'u-tenant',
          email: 'tenant@pms.test',
          companyId: '11111111-2222-3333-4444-555555555555',
          roles: ['Tenant'],
          permissions: ['finance-coa.read'],
          sessionId: 's-2',
          jti: 'j-2',
        },
      },
      pipeline,
    );
    assert.equal(portalUser.reachedHandler, false);
    assert.equal(portalUser.state.statusCode, 403);
    assert.equal((portalUser.state.body as any)?.errors?.[0]?.code, 'FORBIDDEN');

    // 3. Valid staff user with read permission on GET passes the guard chain
    const validStaff = runMiddlewareChain(
      {
        method: 'GET',
        originalUrl: '/api/v1/gl/accounts',
        user: {
          sub: 'u-staff',
          email: 'acc@pms.test',
          companyId: '11111111-2222-3333-4444-555555555555',
          roles: ['Accountant'],
          permissions: ['finance-coa.read'],
          sessionId: 's-3',
          jti: 'j-3',
        },
      },
      pipeline,
    );
    assert.equal(validStaff.reachedHandler, true);
    assert.equal(validStaff.state.statusCode, 200);
  });
});
