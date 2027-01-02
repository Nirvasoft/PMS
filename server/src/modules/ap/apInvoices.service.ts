import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { sequenceService, extractTrailingSequenceNumber } from '../../common/sequence.service';
import { glService } from '../gl/gl.service';
import { isAccountingIntegrationActive } from '../integrations/v6Status.helper';

export class ApInvoicesService {
  // ── Number Generation ────────────────────────
  async generateApNumber(companyId: string): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `API-${year}-`;
    return sequenceService.nextFormatted(companyId, `ap_invoice:${year}`, {
      prefix,
      padLength: 5,
      seedFloor: async () => {
        const [lastByNum, lastByCreated] = await Promise.all([
          prisma.apInvoice.findFirst({
            where: { companyId, apInvoiceNumber: { startsWith: prefix } },
            orderBy: { apInvoiceNumber: 'desc' },
            select: { apInvoiceNumber: true },
          }),
          prisma.apInvoice.findFirst({
            where: { companyId, apInvoiceNumber: { startsWith: prefix } },
            orderBy: { createdAt: 'desc' },
            select: { apInvoiceNumber: true },
          }),
        ]);
        return Math.max(
          extractTrailingSequenceNumber(lastByNum?.apInvoiceNumber, prefix),
          extractTrailingSequenceNumber(lastByCreated?.apInvoiceNumber, prefix),
        );
      },
    });
  }

  // ── Create ───────────────────────────────────
  async create(companyId: string, dto: Record<string, unknown>, userId: string) {
    const lines = dto.lines as Array<{
      chargeTypeId?: string; description: string; quantity: number;
      unitPrice: number; taxRate: number; glAccountCode?: string;
    }>;

    // Resolve chargeTypes if any line has chargeTypeId
    const chargeTypeIds = Array.from(
      new Set(lines.map((l) => l.chargeTypeId).filter((id): id is string => Boolean(id)))
    );
    const chargeTypeMap = new Map<string, { glAccountCode: string | null }>();
    if (chargeTypeIds.length > 0) {
      const cts = await prisma.chargeType.findMany({
        where: { id: { in: chargeTypeIds } },
        select: { id: true, glAccountCode: true },
      });
      for (const ct of cts) chargeTypeMap.set(ct.id, ct);
    }

    // Calculate totals
    let subtotal = 0;
    let totalTax = 0;
    const lineData = lines.map((line, idx) => {
      const amount = Math.round(line.quantity * line.unitPrice * 100) / 100;
      const lineTax = Math.round(amount * (line.taxRate || 0) * 100) / 100;
      const lineTotal = Math.round((amount + lineTax) * 100) / 100;
      subtotal += amount;
      totalTax += lineTax;
      const ctGlCode = line.chargeTypeId ? chargeTypeMap.get(line.chargeTypeId)?.glAccountCode?.trim() : null;
      return {
        chargeTypeId: line.chargeTypeId || null,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        amount,
        taxRate: line.taxRate || 0,
        taxAmount: lineTax,
        lineTotal,
        glAccountCode: line.glAccountCode?.trim() || ctGlCode || null,
        sortOrder: idx,
      };
    });

    const totalAmount = Math.round((subtotal + totalTax) * 100) / 100;
    const apInvoiceNumber = await this.generateApNumber(companyId);

    const invoice = await prisma.apInvoice.create({
      data: {
        companyId,
        propertyId: dto.propertyId as string,
        vendorName: dto.vendorName as string,
        vendorInvoiceNo: (dto.vendorInvoiceNo as string) || null,
        apInvoiceNumber,
        invoiceDate: new Date(dto.invoiceDate as string),
        dueDate: new Date(dto.dueDate as string),
        description: (dto.description as string) || null,
        subtotal,
        taxAmount: totalTax,
        totalAmount,
        currency: (dto.currency as string) || 'USD',
        status: 'pending',
        departmentId: (dto.departmentId as string) || null,
        costCenter: (dto.costCenter as string) || null,
        poReference: (dto.poReference as string) || null,
        attachmentUrl: (dto.attachmentUrl as string) || null,
        notes: (dto.notes as string) || null,
        createdBy: userId,
        lines: { create: lineData },
      },
      include: {
        lines: { include: { chargeType: true }, orderBy: { sortOrder: 'asc' } },
        property: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        creator: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
      },
    });

    logger.info(`Created AP invoice ${apInvoiceNumber} from ${dto.vendorName} (${totalAmount} ${invoice.currency})`);
    return invoice;
  }

  // ── Find All ─────────────────────────────────
  async findAll(companyId: string, filters: {
    vendorName?: string; status?: string; propertyId?: string;
    from?: string; to?: string; page?: number; limit?: number;
  }) {
    const { vendorName, status, propertyId, from, to, page = 1, limit = 20 } = filters;
    const where: any = { companyId };
    if (vendorName) where.vendorName = { contains: vendorName, mode: 'insensitive' };
    if (status) where.status = status;
    if (propertyId) where.propertyId = propertyId;
    if (from || to) {
      where.invoiceDate = {};
      if (from) where.invoiceDate.gte = new Date(from);
      if (to) where.invoiceDate.lte = new Date(to);
    }

    const [data, total] = await Promise.all([
      prisma.apInvoice.findMany({
        where,
        include: {
          property: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
          creator: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
          _count: { select: { pvAllocations: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.apInvoice.count({ where }),
    ]);

    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  // ── Find By ID ───────────────────────────────
  async findById(id: string, companyId: string) {
    const invoice = await prisma.apInvoice.findFirst({
      where: { id, companyId },
      include: {
        lines: { include: { chargeType: true }, orderBy: { sortOrder: 'asc' } },
        property: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        creator: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
        approver: { select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } } },
        pvAllocations: {
          include: {
            voucher: { select: { id: true, voucherNumber: true, status: true, totalAmount: true, paidAt: true } },
          },
        },
      },
    });
    if (!invoice) throw AppError.notFound('AP Invoice');
    return invoice;
  }

  // ── Approve ──────────────────────────────────
  async approve(id: string, companyId: string, userId: string) {
    const invoice = await prisma.apInvoice.findFirst({
      where: { id, companyId },
      include: { lines: true },
    });
    if (!invoice) throw AppError.notFound('AP Invoice');
    if (invoice.status !== 'pending') throw AppError.validation('Only pending AP invoices can be approved');

    // Atomic status transition: concurrent approvals must not both pass and double-post the GL.
    const claimed = await prisma.apInvoice.updateMany({
      where: { id, companyId, status: 'pending' },
      data: { status: 'approved', approvedBy: userId, approvedAt: new Date() },
    });
    if (claimed.count !== 1) throw AppError.validation('Only pending AP invoices can be approved');

    const updated = await prisma.apInvoice.findUniqueOrThrow({
      where: { id },
      include: {
        lines: { include: { chargeType: true }, orderBy: { sortOrder: 'asc' } },
        property: { select: { id: true, name: true } },
      },
    });

    // ── GL Auto-Post: Dr Expense accounts / Cr Accounts Payable ──
    if (await isAccountingIntegrationActive(companyId, invoice.propertyId)) {
    try {
      const glLines: Array<{
        accountCode: string;
        debit: number;
        credit: number;
        description?: string;
        departmentCenterId?: string | null;
        costCenterId?: string | null;
      }> = [];

      // Debit each line's expense account (use ChargeType's glAccountCode or line's glAccountCode, default 5000)
      for (const line of updated.lines) {
        const expenseCode =
          line.chargeType?.glAccountCode?.trim() ||
          line.glAccountCode?.trim() ||
          '5000';
        glLines.push({
          accountCode: expenseCode,
          debit: Number(line.amount),
          credit: 0,
          description: `${line.description} — ${invoice.vendorName}`,
          departmentCenterId: line.chargeType?.departmentCenterId || null,
          costCenterId: line.chargeType?.costCenterId || null,
        });
      }

      // Debit tax to Tax Expense/Payable if tax exists
      if (Number(invoice.taxAmount) > 0) {
        glLines.push({
          accountCode: '2200', // Tax Payable — Input Tax
          debit: Number(invoice.taxAmount),
          credit: 0,
          description: `Input Tax — ${invoice.apInvoiceNumber}`,
        });
      }

      // Credit Accounts Payable for the total
      glLines.push({
        accountCode: '2100', // Accounts Payable
        debit: 0,
        credit: Number(invoice.totalAmount),
        description: `AP — ${invoice.apInvoiceNumber} (${invoice.vendorName})`,
      });

      const journal = await glService.postAutoJournal({
        companyId,
        entryDate: invoice.invoiceDate,
        entryType: 'ap_invoice',
        description: `AP Invoice ${invoice.apInvoiceNumber} — ${invoice.vendorName}`,
        referenceType: 'ap_invoice',
        referenceId: invoice.id,
        propertyId: invoice.propertyId || undefined,
        lines: glLines,
      });
      if (journal) {
        await prisma.apInvoice.update({
          where: { id: invoice.id },
          data: { glPosted: true, glJournalId: journal.id },
        });
        (updated as any).glPosted = true;
        (updated as any).glJournalId = journal.id;
      } else {
        const msg = `AP Invoice ${invoice.apInvoiceNumber} was approved, but automatic GL journal posting was skipped (verify open fiscal period and GL accounts).`;
        logger.error(msg, { companyId, apInvoiceId: invoice.id });
        (updated as any).glPostingWarning = msg;
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      const msg = `AP Invoice ${invoice.apInvoiceNumber} was approved, but GL auto-posting failed: ${_errObj.message || 'unknown error'}`;
      logger.error(msg, { companyId, apInvoiceId: invoice.id });
      (updated as any).glPostingWarning = msg;
    }
    }

    logger.info(`Approved AP invoice ${invoice.apInvoiceNumber}`);
    return updated;
  }

  // ── Reject ───────────────────────────────────
  async reject(id: string, companyId: string, reason: string) {
    const invoice = await prisma.apInvoice.findFirst({ where: { id, companyId } });
    if (!invoice) throw AppError.notFound('AP Invoice');
    if (invoice.status !== 'pending') throw AppError.validation('Only pending AP invoices can be rejected');

    const updated = await prisma.apInvoice.update({
      where: { id },
      data: { status: 'rejected', rejectionReason: reason },
    });

    logger.info(`Rejected AP invoice ${invoice.apInvoiceNumber}: ${reason}`);
    return updated;
  }

  // ── Due Payments Report ──────────────────────
  async getDuePayments(companyId: string, filters: { dueBefore?: string; propertyId?: string }) {
    const where: any = {
      companyId,
      status: { in: ['approved', 'scheduled'] },
    };
    if (filters.dueBefore) {
      where.dueDate = { lte: new Date(filters.dueBefore) };
    }
    if (filters.propertyId) {
      where.propertyId = filters.propertyId;
    }

    const invoices = await prisma.apInvoice.findMany({
      where,
      select: {
        id: true, apInvoiceNumber: true, vendorName: true,
        dueDate: true, totalAmount: true, paidAmount: true, currency: true,
      },
      orderBy: { dueDate: 'asc' },
    });

    const today = new Date();
    const result = invoices.map(inv => ({
      ...inv,
      outstanding: Number(inv.totalAmount) - Number(inv.paidAmount),
      daysUntilDue: Math.ceil((new Date(inv.dueDate).getTime() - today.getTime()) / (1000 * 60 * 60 * 24)),
    })).filter(inv => inv.outstanding > 0);

    return {
      totalDue: result.reduce((s, i) => s + i.outstanding, 0),
      invoices: result,
    };
  }
}

export const apInvoicesService = new ApInvoicesService();
