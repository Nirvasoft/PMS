import { Prisma } from '@prisma/client';
import { prisma } from '../../common/database';
import { sequenceService } from '../../common/sequence.service';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { invalidateCacheByPrefix } from '../../common/redis';
import { glService } from '../gl/gl.service';
import { webhookPaymentReceived, webhookRefundProcessed } from '../../common/webhookHooks';
import { isV6ErpActive, isAccountingIntegrationActive } from '../integrations/v6Status.helper';
import { integrationsService } from '../integrations/integrations.service';

export class ReceiptsService {
  // ── Currency Conversion ─────────────────────

  // A receipt is recorded in its own currency, but what it pays off (invoice.paidAmount,
  // and thus Outstanding) must stay in that invoice's own currency — otherwise a USD
  // payment gets added straight onto an MMK balance as if 1 USD == 1 MMK. Converts via
  // the property's own Currency Setup rates (each rate is that currency vs the property's
  // base currency), the same two-hop method the client uses to derive "Base Amount".
  private async convertToInvoiceCurrency(
    client: Pick<typeof prisma, 'currencyRate'>,
    companyId: string,
    propertyId: string | null,
    amount: number,
    fromCurrency: string,
    toCurrency: string,
  ): Promise<number> {
    if (!propertyId || fromCurrency === toCurrency) return amount;

    const rows = await client.currencyRate.findMany({
      where: { companyId, propertyId, currency: { in: [fromCurrency, toCurrency] }, isActive: true },
      orderBy: { effectiveDate: 'desc' },
    });
    const fromRow = rows.find((r) => r.currency === fromCurrency);
    const toRow = rows.find((r) => r.currency === toCurrency);

    const toBase = (amt: number, row?: typeof fromRow) =>
      !row || row.isBaseCurrency ? amt : (row.operator === 'divide' ? amt / Number(row.rate) : amt * Number(row.rate));
    const fromBase = (amt: number, row?: typeof toRow) =>
      !row || row.isBaseCurrency ? amt : (row.operator === 'divide' ? amt * Number(row.rate) : amt / Number(row.rate));

    return fromBase(toBase(amount, fromRow), toRow);
  }

  // ── Receipt Number ──────────────────────────

  async generateReceiptNumber(companyId: string, propertyId?: string | null): Promise<string> {
    return sequenceService.next(companyId, 'receipt', { propertyId });
  }

  // ── Create Receipt ──────────────────────────

  async create(companyId: string, dto: Record<string, unknown>, userId: string) {
    const isCash = Boolean(dto.isCash);
    let allocations = (isCash ? [] : (dto.allocations || [])) as Array<{ invoiceId: string; amount: number }>;

    // Cash receipt: the payer picks Charges directly (like Invoice line items) instead of
    // an Invoice, so the receipt amount is derived from the lines.
    const cashLines = (isCash ? (dto.lines || []) : []) as Array<{
      chargeTypeId?: string | null;
      description: string;
      quantity: number;
      unitPrice: number;
      taxRate?: number;
      glAccountCode?: string;
    }>;
    if (isCash && cashLines.length === 0) {
      throw AppError.validation('At least one line item is required for Cash receipts');
    }
    let cashSubtotal = 0;
    let cashTotalTax = 0;
    const computedCashLines = cashLines.map((line) => {
      const lineAmount = Math.round(line.quantity * line.unitPrice * 100) / 100;
      const lineTax = Math.round(lineAmount * (line.taxRate || 0) * 100) / 100;
      cashSubtotal += lineAmount;
      cashTotalTax += lineTax;
      return { ...line, amount: lineAmount, lineTax };
    });
    const cashGrandTotal = Math.round((cashSubtotal + cashTotalTax) * 100) / 100;

    const amount = isCash ? cashGrandTotal : (dto.amount as number);
    if (!(amount > 0)) throw AppError.validation('Amount must be positive');
    // A Cash receipt is never tied to a tenant / invoice.
    if (isCash) dto = { ...dto, tenantId: null };

    // Validate manual allocations don't exceed receipt amount
    const manualAllocated = allocations.reduce((s, a) => s + a.amount, 0);
    if (manualAllocated > amount + 0.01) {
      throw AppError.validation('Total allocations exceed receipt amount');
    }

    const accountingActive = await isAccountingIntegrationActive(
      companyId,
      (dto.propertyId as string) || null,
    );
    if (accountingActive) {
      const pmCheck = await glService.resolvePaymentMethodConfig(
        companyId,
        dto.paymentMethod as string,
        (dto.propertyId as string) || undefined,
      );
      if (
        !pmCheck?.glAccountCode?.trim() ||
        !pmCheck?.departmentCenterId ||
        !pmCheck?.costCenterId
      ) {
        throw AppError.validation(
          'Selected payment method must have GL Account, Department, and Cost Center configured',
        );
      }
      if (isCash) {
        if (computedCashLines.some((l) => !l.chargeTypeId)) {
          throw AppError.validation('Each line item requires a Charge Type');
        }
        const ctIds = Array.from(
          new Set(computedCashLines.map((l) => l.chargeTypeId).filter((id): id is string => Boolean(id))),
        );
        const cts = await prisma.chargeType.findMany({
          where: { id: { in: ctIds }, companyId },
          select: { id: true, name: true, glAccountCode: true, departmentCenterId: true, costCenterId: true },
        });
        const ctMap = new Map(cts.map((ct) => [ct.id, ct]));
        for (const l of computedCashLines) {
          const ct = l.chargeTypeId ? ctMap.get(l.chargeTypeId) : undefined;
          if (!ct?.glAccountCode?.trim() || !ct?.departmentCenterId || !ct?.costCenterId) {
            throw AppError.validation(
              `Charge "${ct?.name || 'selected'}" must have GL Account, Department, and Cost Center configured`,
            );
          }
        }
      }
    }

    const receiptNumber = (dto.receiptNumber as string) || (await this.generateReceiptNumber(companyId, dto.propertyId as string | undefined));

    // Create receipt in transaction (auto-allocation runs inside tx to prevent race conditions)
    const receipt = await prisma.$transaction(async (tx) => {
      let txAllocations = allocations;

      // Auto-allocate if no manual allocations provided
      if (!isCash && txAllocations.length === 0 && dto.tenantId) {
        const tenantId = dto.tenantId as string;
        // Lock tenant's open invoices in deterministic order so concurrent auto-allocating
        // receipts serialize cleanly instead of racing on the same invoice.
        await tx.$queryRaw`
          SELECT id FROM invoices
          WHERE company_id = ${companyId}::uuid
            AND tenant_id = ${tenantId}::uuid
            AND invoice_type = 'invoice'
            AND status IN ('issued', 'sent', 'partially_paid', 'overdue')
          ORDER BY id
          FOR UPDATE
        `;
        const outstanding = await tx.invoice.findMany({
          where: {
            companyId,
            tenantId,
            invoiceType: 'invoice',
            status: { in: ['issued', 'sent', 'partially_paid', 'overdue'] },
          },
          select: { id: true, totalAmount: true, paidAmount: true },
          orderBy: { dueDate: 'asc' },
        });

        let remaining = amount;
        const autoAllocs: Array<{ invoiceId: string; amount: number }> = [];
        for (const inv of outstanding) {
          if (remaining <= 0.01) break;
          const owed = Number(inv.totalAmount) - Number(inv.paidAmount);
          if (owed <= 0) continue;
          const allocAmt = Math.min(remaining, owed);
          autoAllocs.push({ invoiceId: inv.id, amount: Math.round(allocAmt * 100) / 100 });
          remaining -= allocAmt;
        }
        txAllocations = autoAllocs;
      }

      const totalAllocated = txAllocations.reduce((s, a) => s + a.amount, 0);
      if (totalAllocated > amount + 0.01) {
        throw AppError.validation('Total allocations exceed receipt amount');
      }

      const rct = await tx.receipt.create({
        data: {
          companyId,
          tenantId: ((dto.tenantId as string) || null) as any,
          propertyId: (dto.propertyId as string) || null,
          receiptNumber,
          receiptDate: dto.receiptDate ? new Date(dto.receiptDate as string) : new Date(),
          paymentMethod: dto.paymentMethod as string,
          paymentReference: (dto.paymentReference as string) || null,
          bankAccountId: (dto.bankAccountId as string) || null,
          amount,
          currency: (dto.currency as string) || 'USD',
          exchangeRate: (dto.exchangeRate as number) || 1,
          baseCurrencyAmount: amount * ((dto.exchangeRate as number) || 1),
          status: 'confirmed',
          notes: (dto.notes as string) || null,
          createdBy: userId,
        },
        include: {
          tenant: { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true } },
          property: { select: { id: true, name: true } },
        },
      });

      // Apply allocations in deterministic invoiceId order to prevent deadlocks
      const orderedAllocations = [...txAllocations].sort((a, b) =>
        a.invoiceId.localeCompare(b.invoiceId),
      );
      let actualTotalAllocated = 0;

      for (const alloc of orderedAllocations) {
        if (!Number.isFinite(alloc.amount) || alloc.amount <= 0) {
          throw AppError.validation('Allocation amount must be positive');
        }

        // Row-lock the invoice (tenant-scoped) so two concurrent receipts or a concurrent void
        // cannot read stale paidAmount/status and overwrite each other.
        await tx.$queryRaw`
          SELECT id FROM invoices
          WHERE id = ${alloc.invoiceId}::uuid AND company_id = ${companyId}::uuid
          FOR UPDATE
        `;
        const invoice = await tx.invoice.findFirst({
          where: { id: alloc.invoiceId, companyId },
        });
        if (!invoice) {
          throw AppError.notFound('Invoice');
        }
        if (['draft', 'void'].includes(invoice.status) || invoice.invoiceType !== 'invoice') {
          throw AppError.validation(
            `Cannot allocate receipt to invoice ${invoice.invoiceNumber} (status: ${invoice.status})`,
          );
        }

        const liveOutstanding = Math.round((Number(invoice.totalAmount) - Number(invoice.paidAmount)) * 100) / 100;
        if (liveOutstanding <= 0) {
          throw AppError.validation(`Invoice ${invoice.invoiceNumber} is already fully paid`);
        }

        // The user entered/allocated this amount in the receipt's own currency — convert
        // it into the invoice's currency before it touches paidAmount, so a payment in a
        // different currency doesn't get added to the balance 1:1.
        const convertedAmount = Math.round(
          (await this.convertToInvoiceCurrency(
            tx, companyId, invoice.propertyId, alloc.amount, rct.currency, invoice.currency,
          )) * 100,
        ) / 100;

        if (convertedAmount > liveOutstanding + 0.01) {
          throw AppError.validation(
            `Allocation for invoice ${invoice.invoiceNumber} (${convertedAmount.toFixed(2)} ${invoice.currency}) exceeds outstanding balance (${liveOutstanding.toFixed(2)} ${invoice.currency})`,
          );
        }

        const appliedAmount = Math.min(convertedAmount, liveOutstanding);
        actualTotalAllocated += alloc.amount;

        await tx.receiptAllocation.create({
          data: { receiptId: rct.id, invoiceId: alloc.invoiceId, amount: appliedAmount },
        });

        // Update invoice paidAmount and status
        const newPaidAmount = Math.round((Number(invoice.paidAmount) + appliedAmount) * 100) / 100;
        const newStatus = newPaidAmount >= Number(invoice.totalAmount) ? 'paid'
          : newPaidAmount > 0 ? 'partially_paid'
          : invoice.status;

        await tx.invoice.update({
          where: { id: alloc.invoiceId },
          data: { paidAmount: newPaidAmount, status: newStatus },
        });
      }

      // Handle overpayment → create tenant credit
      const overpayment = Math.round((amount - actualTotalAllocated) * 100) / 100;
      if (overpayment > 0.01 && dto.tenantId) {
        await tx.tenantCredit.create({
          data: {
            companyId,
            tenantId: ((dto.tenantId as string) || null) as any,
            amount: overpayment,
            currency: (dto.currency as string) || 'USD',
            sourceType: 'overpayment',
            sourceId: rct.id,
            description: `Overpayment from receipt ${receiptNumber}`,
          },
        });
      }

      return rct;
    });

    logger.info(`Created receipt ${receiptNumber} for amount ${amount}`);

    // GL auto-posting: Dr Bank / Cr Accounts Receivable
    if (await isAccountingIntegrationActive(companyId, receipt.propertyId)) {
    try {
      const pmConfig = await glService.resolvePaymentMethodConfig(
        companyId,
        dto.paymentMethod as string,
        receipt.propertyId || undefined,
      );
      const debitAccountCode = pmConfig?.glAccountCode || '1210';

      if (isCash) {
        // Cash receipt (no invoice): Dr Payment Method's GL account (Cash/Bank) /
        // Cr each Charge's GL account (fallback 4100) / Cr Tax Payable (2200).
        const chargeTypeIds = Array.from(
          new Set(computedCashLines.map((l) => l.chargeTypeId).filter((id): id is string => Boolean(id))),
        );
        const chargeTypeMap = new Map<string, {
          glAccountCode: string | null;
          departmentCenterId: string | null;
          costCenterId: string | null;
        }>();
        if (chargeTypeIds.length > 0) {
          const cts = await prisma.chargeType.findMany({
            where: { id: { in: chargeTypeIds } },
            select: { id: true, glAccountCode: true, departmentCenterId: true, costCenterId: true },
          });
          for (const ct of cts) chargeTypeMap.set(ct.id, ct);
        }

        const glLines: Array<{
          accountCode: string;
          debit: number;
          credit: number;
          description?: string;
          departmentCenterId?: string | null;
          costCenterId?: string | null;
        }> = [
          {
            accountCode: debitAccountCode,
            debit: amount,
            credit: 0,
            description: `Cash receipt — ${receiptNumber}`,
            departmentCenterId: pmConfig?.departmentCenterId || undefined,
            costCenterId: pmConfig?.costCenterId || undefined,
          },
        ];
        for (const line of computedCashLines) {
          const ct = line.chargeTypeId ? chargeTypeMap.get(line.chargeTypeId) : undefined;
          glLines.push({
            accountCode: ct?.glAccountCode?.trim() || line.glAccountCode?.trim() || '4100',
            debit: 0,
            credit: line.amount,
            description: `${line.description} — ${receiptNumber}`,
            departmentCenterId: ct?.departmentCenterId || null,
            costCenterId: ct?.costCenterId || null,
          });
        }
        if (cashTotalTax > 0) {
          glLines.push({
            accountCode: '2200',
            debit: 0,
            credit: Math.round(cashTotalTax * 100) / 100,
            description: `Tax Payable — ${receiptNumber}`,
          });
        }

        const journal = await glService.postAutoJournal({
          companyId,
          entryDate: dto.receiptDate as string || new Date().toISOString().split('T')[0],
          entryType: 'ar_receipt',
          description: `Cash Receipt ${receiptNumber}`,
          referenceType: 'receipt',
          referenceId: receipt.id,
          propertyId: receipt.propertyId || undefined,
          lines: glLines,
        });
        if (journal) {
          await prisma.receipt.update({
            where: { id: receipt.id },
            data: { glPosted: true, glJournalId: (journal as any).id },
          });
        }
      } else {
        const journal = await glService.postAutoJournal({
          companyId,
          entryDate: (dto.receiptDate as string) || new Date().toISOString().split('T')[0],
          entryType: 'ar_receipt',
          description: `AR Receipt ${receiptNumber}`,
          referenceType: 'receipt',
          referenceId: receipt.id,
          propertyId: receipt.propertyId || undefined,
          lines: [
            {
              accountCode: debitAccountCode,
              debit: amount,
              credit: 0,
              description: `Bank deposit — ${receiptNumber}`,
              departmentCenterId: pmConfig?.departmentCenterId || undefined,
              costCenterId: pmConfig?.costCenterId || undefined,
            },
            { accountCode: '1-2210', debit: 0, credit: amount, description: `AR cleared — ${receiptNumber}` },
          ],
        });
        if (journal) {
          await prisma.receipt.update({
            where: { id: receipt.id },
            data: { glPosted: true, glJournalId: (journal as any).id },
          });
        }
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      logger.warn(`GL auto-post for receipt ${receiptNumber} failed: ${_errObj.message}`);
    }
    }

    webhookPaymentReceived(receipt);
    if (await isV6ErpActive(companyId, receipt.propertyId)) {
      integrationsService
        .pushReceiptsToV6Erp(companyId, [receipt.id], false, receipt.propertyId || undefined)
        .catch((err) =>
          logger.warn('Failed to push newly created receipt to V6 ERP', {
            err: err instanceof Error ? err.message : String(err),
            receiptId: receipt.id,
          }),
        );
    }
    await invalidateCacheByPrefix(`invoices:${companyId}:`);
    return receipt;
  }

  // ── Query ───────────────────────────────────

  async findAll(companyId: string, filters: {
    tenantId?: string; propertyId?: string; status?: string;
    from?: string; to?: string; page?: number; limit?: number;
  }) {
    const { tenantId, propertyId, status, from, to, page = 1, limit = 20 } = filters;
    const where: any = { companyId };
    if (tenantId) where.tenantId = tenantId;
    if (propertyId) where.propertyId = propertyId;
    if (status) where.status = status;
    if (from || to) {
      where.receiptDate = {};
      if (from) where.receiptDate.gte = new Date(from);
      if (to) where.receiptDate.lte = new Date(to);
    }

    const [data, total] = await Promise.all([
      prisma.receipt.findMany({
        where,
        include: {
          tenant: { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true } },
          property: { select: { id: true, name: true } },
          _count: { select: { allocations: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.receipt.count({ where }),
    ]);

    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async findById(id: string, companyId: string) {
    const receipt = await prisma.receipt.findFirst({
      where: { id, companyId },
      include: {
        tenant: { select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true } },
        property: { select: { id: true, name: true } },
        allocations: {
          include: {
            invoice: { select: { id: true, invoiceNumber: true, totalAmount: true, paidAmount: true, status: true, currency: true } },
          },
        },
      },
    });
    if (!receipt) throw AppError.notFound('Receipt');
    return receipt;
  }

  // ── Reverse Receipt ─────────────────────────

  async reverse(id: string, companyId: string, reason: string, userId: string) {
    const receipt = await prisma.$transaction(async (tx) => {
      // Row-lock receipt so two concurrent reversals cannot double-reverse balances/GL
      await tx.$queryRaw`
        SELECT id FROM receipts
        WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid
        FOR UPDATE
      `;

      const lockedReceipt = await tx.receipt.findFirst({
        where: { id, companyId },
        include: { allocations: true },
      });
      if (!lockedReceipt) throw AppError.notFound('Receipt');
      if (lockedReceipt.status !== 'confirmed') {
        throw AppError.validation('Only confirmed receipts can be reversed');
      }

      // Cancel any overpayment TenantCredit generated by this receipt (reject if already spent)
      const overpaymentCredits = await tx.tenantCredit.findMany({
        where: { companyId, sourceType: 'overpayment', sourceId: id },
        orderBy: { id: 'asc' },
      });
      for (const credit of overpaymentCredits) {
        await tx.$queryRaw`
          SELECT id FROM tenant_credits
          WHERE id = ${credit.id}::uuid AND company_id = ${companyId}::uuid
          FOR UPDATE
        `;
        const freshCredit = await tx.tenantCredit.findFirst({
          where: { id: credit.id, companyId },
        });
        if (!freshCredit) continue;
        if (Number(freshCredit.usedAmount) > 0) {
          throw AppError.validation(
            'Cannot reverse receipt because its overpayment credit has already been applied to another invoice',
          );
        }
        await tx.tenantCredit.delete({ where: { id: freshCredit.id } });
      }

      // Undo allocations in deterministic invoiceId order under FOR UPDATE row locks
      const orderedAllocs = [...lockedReceipt.allocations].sort((a, b) =>
        a.invoiceId.localeCompare(b.invoiceId),
      );
      for (const alloc of orderedAllocs) {
        await tx.$queryRaw`
          SELECT id FROM invoices
          WHERE id = ${alloc.invoiceId}::uuid AND company_id = ${companyId}::uuid
          FOR UPDATE
        `;
        const invoice = await tx.invoice.findFirst({
          where: { id: alloc.invoiceId, companyId },
        });
        if (!invoice) continue;

        const newPaidAmount = Math.max(
          0,
          Math.round((Number(invoice.paidAmount) - Number(alloc.amount)) * 100) / 100,
        );
        const newStatus = newPaidAmount <= 0 ? 'issued'
          : newPaidAmount < Number(invoice.totalAmount) ? 'partially_paid'
          : 'paid';

        await tx.invoice.update({
          where: { id: alloc.invoiceId },
          data: { paidAmount: newPaidAmount, status: newStatus },
        });
      }

      // Delete allocations
      await tx.receiptAllocation.deleteMany({ where: { receiptId: id } });

      // Mark receipt as reversed atomically
      await tx.receipt.update({
        where: { id },
        data: { status: 'reversed', notes: `${lockedReceipt.notes || ''}\n[REVERSED] ${reason}`.trim() },
      });

      return lockedReceipt;
    });

    // Reverse posted GL journal entry(s) linked to this receipt (glService.reverseJournalEntry is row-locked & atomic)
    try {
      const candidateJournalIds = new Set<string>();
      if (receipt.glJournalId) candidateJournalIds.add(receipt.glJournalId);

      const postedJournals = await prisma.journalEntry.findMany({
        where: {
          companyId,
          status: 'posted',
          isReversal: false,
          OR: [
            ...(receipt.glJournalId ? [{ id: receipt.glJournalId }] : []),
            { referenceType: 'receipt', referenceId: receipt.id },
          ],
        },
        select: { id: true, journalNumber: true },
      });

      for (const je of postedJournals) {
        await glService.reverseJournalEntry(je.id, companyId, userId);
        logger.info(`Reversed GL journal ${je.journalNumber} for reversed receipt ${receipt.receiptNumber}`);
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      logger.error(`Failed to reverse GL journal for reversed receipt ${receipt.receiptNumber}: ${_errObj.message}`);
    }

    logger.info(`Reversed receipt ${receipt.receiptNumber}: ${reason}`);
    webhookRefundProcessed(receipt);
    await invalidateCacheByPrefix(`invoices:${companyId}:`);
    return { id, status: 'reversed' };
  }

  // ── Aging Report ────────────────────────────

  async getAgingReport(
    companyId: string,
    params: { propertyId?: string; propertyIds?: string[]; asOfDate?: string; currency?: string },
  ) {
    const today = params.asOfDate ? new Date(params.asOfDate) : new Date();
    const d30 = new Date(today); d30.setDate(d30.getDate() - 30);
    const d60 = new Date(today); d60.setDate(d60.getDate() - 60);
    const d90 = new Date(today); d90.setDate(d90.getDate() - 90);

    const requestedCurrency =
      params.currency && params.currency.toUpperCase() !== 'ALL'
        ? params.currency.trim().toUpperCase()
        : undefined;

    const where: any = {
      companyId,
      status: { in: ['issued', 'sent', 'partially_paid', 'overdue'] },
      invoiceType: 'invoice',
    };
    if (params.propertyId) {
      where.propertyId = params.propertyId;
    } else if (params.propertyIds && params.propertyIds.length > 0) {
      where.propertyId = { in: params.propertyIds };
    }
    if (requestedCurrency) {
      where.currency = requestedCurrency;
    }

    // Push aging bucket summation into SQL GROUP BY (tenant_id, currency) so tens of thousands
    // of open invoices never hydrate into Node.js memory.
    const propertyFilterSql = params.propertyId
      ? Prisma.sql`AND i.property_id = ${params.propertyId}::uuid`
      : params.propertyIds && params.propertyIds.length > 0
        ? Prisma.sql`AND i.property_id IN (${Prisma.join(params.propertyIds.map((pid) => Prisma.sql`${pid}::uuid`))})`
        : Prisma.empty;
    const currencyFilterSql = requestedCurrency
      ? Prisma.sql`AND i.currency = ${requestedCurrency}`
      : Prisma.empty;

    const [bucketRows, currencyRates] = await Promise.all([
      prisma.$queryRaw<Array<{
        tenant_id: string;
        currency: string;
        first_name: string | null;
        last_name: string | null;
        company_name: string | null;
        tenant_type: string;
        current_amt: number;
        days1to30: number;
        days31to60: number;
        days61to90: number;
        over90: number;
      }>>`
        SELECT
          i.tenant_id,
          i.currency,
          t.first_name,
          t.last_name,
          t.company_name,
          t.tenant_type,
          COALESCE(SUM(CASE WHEN i.due_date >= ${today} THEN GREATEST(i.total_amount - i.paid_amount, 0) ELSE 0 END), 0)::float8 AS current_amt,
          COALESCE(SUM(CASE WHEN i.due_date < ${today} AND i.due_date >= ${d30} THEN GREATEST(i.total_amount - i.paid_amount, 0) ELSE 0 END), 0)::float8 AS days1to30,
          COALESCE(SUM(CASE WHEN i.due_date < ${d30} AND i.due_date >= ${d60} THEN GREATEST(i.total_amount - i.paid_amount, 0) ELSE 0 END), 0)::float8 AS days31to60,
          COALESCE(SUM(CASE WHEN i.due_date < ${d60} AND i.due_date >= ${d90} THEN GREATEST(i.total_amount - i.paid_amount, 0) ELSE 0 END), 0)::float8 AS days61to90,
          COALESCE(SUM(CASE WHEN i.due_date < ${d90} THEN GREATEST(i.total_amount - i.paid_amount, 0) ELSE 0 END), 0)::float8 AS over90
        FROM invoices i
        INNER JOIN tenants t ON t.id = i.tenant_id
        WHERE i.company_id = ${companyId}::uuid
          AND i.status IN ('issued', 'sent', 'partially_paid', 'overdue')
          AND i.invoice_type = 'invoice'
          AND (i.total_amount - i.paid_amount) > 0
          ${propertyFilterSql}
          ${currencyFilterSql}
        GROUP BY i.tenant_id, i.currency, t.first_name, t.last_name, t.company_name, t.tenant_type
      `,
      prisma.currencyRate.findMany({
        where: {
          companyId,
          ...(params.propertyId
            ? { propertyId: params.propertyId }
            : params.propertyIds && params.propertyIds.length > 0
            ? { propertyId: { in: params.propertyIds } }
            : {}),
        },
        orderBy: { effectiveDate: 'desc' },
      }),
    ]);

    const baseCurrency =
      currencyRates.find((r) => r.isBaseCurrency)?.currency || 'MMK';
    const displayCurrency = requestedCurrency || baseCurrency;

    const rateMap = new Map<string, { operator: string; rate: number }>();
    for (const r of currencyRates) {
      if (!rateMap.has(r.currency)) {
        rateMap.set(r.currency, { operator: r.operator || 'multiply', rate: Number(r.rate) });
      }
    }

    const toDisplayAmount = (amount: number, invCurrency: string): number => {
      if (requestedCurrency) return amount;
      const code = (invCurrency || '').toUpperCase();
      if (!code || code === baseCurrency) return amount;
      const entry = rateMap.get(code);
      if (!entry || !entry.rate || entry.rate <= 0) return amount;
      return entry.operator === 'divide' ? amount / entry.rate : amount * entry.rate;
    };

    // Combine multi-currency SQL bucket rows per tenant into displayCurrency
    const tenantMap = new Map<string, {
      tenantId: string; tenantName: string;
      current: number; days1to30: number; days31to60: number; days61to90: number; over90: number; total: number;
    }>();

    for (const b of bucketRows) {
      const c0 = toDisplayAmount(Number(b.current_amt || 0), b.currency);
      const c1 = toDisplayAmount(Number(b.days1to30 || 0), b.currency);
      const c2 = toDisplayAmount(Number(b.days31to60 || 0), b.currency);
      const c3 = toDisplayAmount(Number(b.days61to90 || 0), b.currency);
      const c4 = toDisplayAmount(Number(b.over90 || 0), b.currency);
      const subTotal = c0 + c1 + c2 + c3 + c4;
      if (subTotal <= 0) continue;

      const fullName = `${b.first_name || ''} ${b.last_name || ''}`.trim();
      const tenantName =
        b.tenant_type === 'corporate' || b.tenant_type === 'company'
          ? b.company_name || fullName
          : fullName || b.company_name || '';

      if (!tenantMap.has(b.tenant_id)) {
        tenantMap.set(b.tenant_id, {
          tenantId: b.tenant_id, tenantName,
          current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0, total: 0,
        });
      }
      const row = tenantMap.get(b.tenant_id)!;
      row.current += c0;
      row.days1to30 += c1;
      row.days31to60 += c2;
      row.days61to90 += c3;
      row.over90 += c4;
      row.total += subTotal;
    }

    const rows = Array.from(tenantMap.values()).sort((a, b) => b.total - a.total);

    const summary = rows.reduce(
      (s, r) => ({
        current: s.current + r.current,
        days1to30: s.days1to30 + r.days1to30,
        days31to60: s.days31to60 + r.days31to60,
        days61to90: s.days61to90 + r.days61to90,
        over90: s.over90 + r.over90,
        total: s.total + r.total,
      }),
      { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0, total: 0 },
    );

    return { summary, rows, currency: displayCurrency, baseCurrency, generatedAt: today.toISOString() };
  }

  // ── Collection Summary ──────────────────────

  async getCollectionSummary(companyId: string, params: { propertyId?: string }) {
    const baseWhere: any = { companyId, invoiceType: 'invoice', status: { not: 'void' } };
    if (params.propertyId) baseWhere.propertyId = params.propertyId;
    const today = new Date();

    // Aggregate in PostgreSQL instead of loading all historical invoices into Node.js RAM
    const [totalsAgg, overdueAgg] = await Promise.all([
      prisma.invoice.aggregate({
        where: baseWhere,
        _sum: { totalAmount: true, paidAmount: true },
      }),
      prisma.invoice.aggregate({
        where: {
          ...baseWhere,
          status: { in: ['overdue', 'issued', 'sent', 'partially_paid'] },
          dueDate: { lt: today },
        },
        _sum: { totalAmount: true, paidAmount: true },
        _count: { _all: true },
      }),
    ]);

    const totalInvoiced = Number(totalsAgg._sum.totalAmount || 0);
    const totalCollected = Number(totalsAgg._sum.paidAmount || 0);
    const totalOutstanding = totalInvoiced - totalCollected;
    const collectionRate = totalInvoiced > 0 ? Math.round((totalCollected / totalInvoiced) * 1000) / 10 : 0;

    const overdueCount = overdueAgg._count._all;
    const overdueAmount = Number(overdueAgg._sum.totalAmount || 0) - Number(overdueAgg._sum.paidAmount || 0);

    return { totalInvoiced, totalCollected, totalOutstanding, collectionRate, overdueCount, overdueAmount };
  }

  // ── Tenant Statement ────────────────────────

  async getStatement(companyId: string, tenantId: string, from: string, to: string) {
    const tenant = await prisma.tenant.findFirst({
      where: { id: tenantId, companyId },
      select: { id: true, firstName: true, lastName: true, companyName: true, tenantType: true },
    });
    if (!tenant) throw AppError.notFound('Tenant');

    const displayName = tenant.tenantType === 'corporate'
      ? tenant.companyName || ''
      : `${tenant.firstName || ''} ${tenant.lastName || ''}`.trim();

    const fromDate = new Date(from);
    const toDate = new Date(to);

    // Get opening balance (outstanding before 'from' date) via SQL aggregate
    const priorAgg = await prisma.invoice.aggregate({
      where: {
        companyId, tenantId, invoiceType: 'invoice', status: { not: 'void' },
        invoiceDate: { lt: fromDate },
      },
      _sum: { totalAmount: true, paidAmount: true },
    });
    const openingBalance = Number(priorAgg._sum.totalAmount || 0) - Number(priorAgg._sum.paidAmount || 0);

    // Invoices in period
    const invoices = await prisma.invoice.findMany({
      where: { companyId, tenantId, invoiceDate: { gte: fromDate, lte: toDate }, status: { not: 'void' } },
      select: { id: true, invoiceNumber: true, invoiceDate: true, totalAmount: true, invoiceType: true, notes: true },
      orderBy: { invoiceDate: 'asc' },
    });

    // Receipts in period
    const receipts = await prisma.receipt.findMany({
      where: { companyId, tenantId, receiptDate: { gte: fromDate, lte: toDate }, status: 'confirmed' },
      select: { id: true, receiptNumber: true, receiptDate: true, amount: true, paymentMethod: true, notes: true },
      orderBy: { receiptDate: 'asc' },
    });

    // Merge & sort by date
    type TxnRow = {
      date: string; type: string; reference: string; description: string;
      debit: number; credit: number; balance: number;
    };

    const transactions: TxnRow[] = [];

    const allItems: { date: Date; type: 'invoice' | 'credit_note' | 'receipt'; item: any }[] = [];

    for (const inv of invoices) {
      allItems.push({
        date: new Date(inv.invoiceDate),
        type: inv.invoiceType === 'credit_note' ? 'credit_note' : 'invoice',
        item: inv,
      });
    }
    for (const rct of receipts) {
      allItems.push({ date: new Date(rct.receiptDate), type: 'receipt', item: rct });
    }

    allItems.sort((a, b) => a.date.getTime() - b.date.getTime());

    let runningBalance = openingBalance;

    for (const entry of allItems) {
      if (entry.type === 'invoice') {
        const debit = Number(entry.item.totalAmount);
        runningBalance += debit;
        transactions.push({
          date: entry.date.toISOString().split('T')[0],
          type: 'invoice',
          reference: entry.item.invoiceNumber,
          description: entry.item.notes || `Invoice ${entry.item.invoiceNumber}`,
          debit,
          credit: 0,
          balance: runningBalance,
        });
      } else if (entry.type === 'credit_note') {
        const credit = Number(entry.item.totalAmount);
        runningBalance -= credit;
        transactions.push({
          date: entry.date.toISOString().split('T')[0],
          type: 'credit_note',
          reference: entry.item.invoiceNumber,
          description: entry.item.notes || `Credit Note ${entry.item.invoiceNumber}`,
          debit: 0,
          credit,
          balance: runningBalance,
        });
      } else {
        const credit = Number(entry.item.amount);
        runningBalance -= credit;
        transactions.push({
          date: entry.date.toISOString().split('T')[0],
          type: 'receipt',
          reference: entry.item.receiptNumber,
          description: `Payment received${entry.item.paymentMethod ? ` (${entry.item.paymentMethod.replace('_', ' ')})` : ''}`,
          debit: 0,
          credit,
          balance: runningBalance,
        });
      }
    }

    return {
      tenant: { id: tenant.id, displayName },
      period: { from, to },
      openingBalance,
      closingBalance: runningBalance,
      transactions,
    };
  }

  // ── Outstanding by Property ──────────────────

  async getOutstandingByProperty(companyId: string) {
    const grouped = await prisma.invoice.groupBy({
      by: ['propertyId'],
      where: {
        companyId,
        invoiceType: 'invoice',
        status: { in: ['issued', 'sent', 'partially_paid', 'overdue'] },
      },
      _sum: { totalAmount: true, paidAmount: true },
      _count: { _all: true },
    });

    const propIds = grouped.map((g) => g.propertyId).filter((id): id is string => Boolean(id));
    const properties = propIds.length > 0
      ? await prisma.property.findMany({
          where: { id: { in: propIds }, companyId },
          select: { id: true, name: true },
        })
      : [];
    const propNameMap = new Map(properties.map((p) => [p.id, p.name]));

    return grouped
      .map((g) => ({
        propertyId: g.propertyId || '',
        propertyName: (g.propertyId && propNameMap.get(g.propertyId)) || 'Unassigned',
        outstanding: Number(g._sum.totalAmount || 0) - Number(g._sum.paidAmount || 0),
        invoiceCount: g._count._all,
      }))
      .filter((r) => r.outstanding > 0)
      .sort((a, b) => b.outstanding - a.outstanding);
  }

  // ── Aging Report CSV ─────────────────────────

  generateAgingCsv(report: { summary: any; rows: any[]; currency?: string; generatedAt: string }): string {
    const lines: string[] = [];
    lines.push(`AR Aging Report${report.currency ? ` (${report.currency})` : ''} — Generated ${report.generatedAt}`);
    lines.push('');
    lines.push('Tenant,Current,1-30 Days,31-60 Days,61-90 Days,Over 90 Days,Total');

    for (const row of report.rows) {
      const name = `"${(row.tenantName || '').replace(/"/g, '""')}"`;
      lines.push(`${name},${row.current.toFixed(2)},${row.days1to30.toFixed(2)},${row.days31to60.toFixed(2)},${row.days61to90.toFixed(2)},${row.over90.toFixed(2)},${row.total.toFixed(2)}`);
    }

    const s = report.summary;
    lines.push('');
    lines.push(`"TOTAL",${s.current.toFixed(2)},${s.days1to30.toFixed(2)},${s.days31to60.toFixed(2)},${s.days61to90.toFixed(2)},${s.over90.toFixed(2)},${s.total.toFixed(2)}`);

    return lines.join('\n');
  }

  // ── Overdue Trend (6 months) ─────────────────

  async getOverdueTrend(companyId: string) {
    // Generate 6 monthly data points using parallel SQL aggregates instead of hydrating full history × 6
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, idx) => {
      const i = 5 - idx;
      const asOf = new Date(now.getFullYear(), now.getMonth() - i + 1, 0); // end of month
      const monthLabel = asOf.toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
      return { asOf, monthLabel };
    });

    const points = await Promise.all(
      months.map(async ({ asOf, monthLabel }) => {
        const agg = await prisma.invoice.aggregate({
          where: {
            companyId,
            invoiceType: 'invoice',
            status: { in: ['issued', 'sent', 'partially_paid', 'overdue'] },
            dueDate: { lt: asOf },
            invoiceDate: { lte: asOf },
          },
          _sum: { totalAmount: true, paidAmount: true },
          _count: { _all: true },
        });
        const overdueAmount = Math.max(
          0,
          Number(agg._sum.totalAmount || 0) - Number(agg._sum.paidAmount || 0),
        );
        return {
          month: monthLabel,
          overdueAmount,
          overdueCount: overdueAmount > 0 ? agg._count._all : 0,
        };
      }),
    );

    return points;
  }

  // ── Statement HTML (printable) ────────────────

  async generateStatementHtml(companyId: string, tenantId: string, from: string, to: string): Promise<string> {
    const statement = await this.getStatement(companyId, tenantId, from, to);
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });

    const escapeHtml = (val: unknown): string =>
      String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    const safeCompanyName = escapeHtml(company?.name || '');
    const safeTenantName = escapeHtml(statement.tenant.displayName);

    const fmtCur = (amount: number) =>
      new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);
    const fmtDate = (d: string) =>
      new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

    const txRows = statement.transactions.map(t => {
      const safeTypeClass = String(t.type).replace(/[^a-zA-Z0-9_-]/g, '');
      return `<tr>
        <td>${escapeHtml(fmtDate(t.date))}</td>
        <td><span class="type-badge type-${safeTypeClass}">${escapeHtml(t.type.replace('_', ' '))}</span></td>
        <td style="font-weight:600">${escapeHtml(t.reference)}</td>
        <td>${escapeHtml(t.description)}</td>
        <td class="text-right">${t.debit > 0 ? escapeHtml(fmtCur(t.debit)) : ''}</td>
        <td class="text-right">${t.credit > 0 ? escapeHtml(fmtCur(t.credit)) : ''}</td>
        <td class="text-right" style="font-weight:600">${escapeHtml(fmtCur(t.balance))}</td>
      </tr>`;
    }).join('\n');

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Statement — ${safeTenantName}</title>
  <style>
    @media print { .no-print { display: none !important; } @page { size: A4 landscape; margin: 12mm; } }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', Tahoma, sans-serif; font-size: 12px; color: #1a1a2e; padding: 40px; background: #fff; }
    .no-print { position: fixed; top: 16px; right: 16px; z-index: 999; }
    .no-print button { padding: 10px 24px; background: #6366f1; color: white; border: none; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; }
    .no-print button:hover { background: #4f46e5; }
    .header { display: flex; justify-content: space-between; margin-bottom: 24px; border-bottom: 3px solid #6366f1; padding-bottom: 16px; }
    .company-name { font-size: 22px; font-weight: 700; }
    .title { font-size: 24px; font-weight: 700; color: #6366f1; text-align: right; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 24px; }
    .meta-box { background: #f8fafc; border-radius: 8px; padding: 14px; }
    .meta-label { font-size: 10px; text-transform: uppercase; color: #94a3b8; font-weight: 600; letter-spacing: 0.5px; margin-bottom: 4px; }
    .meta-value { font-size: 14px; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    thead th { background: #6366f1; color: white; padding: 8px 10px; text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; }
    thead th:first-child { border-radius: 6px 0 0 0; }
    thead th:last-child { border-radius: 0 6px 0 0; }
    tbody td { padding: 7px 10px; border-bottom: 1px solid #e2e8f0; font-size: 11px; }
    .text-right { text-align: right; }
    .type-badge { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 9px; font-weight: 600; text-transform: uppercase; }
    .type-invoice { background: #dbeafe; color: #2563eb; }
    .type-receipt { background: #dcfce7; color: #16a34a; }
    .type-credit_note, .type-credit { background: #fef3c7; color: #d97706; }
    .summary-row { display: flex; justify-content: space-between; padding: 8px 16px; }
    .summary-row.closing { border-top: 2px solid #1a1a2e; font-size: 15px; font-weight: 700; margin-top: 4px; padding: 12px 16px; }
    .summary-row .label { color: #64748b; }
    .summary-row .amount { font-weight: 600; }
    .footer { margin-top: 30px; text-align: center; color: #94a3b8; font-size: 10px; border-top: 1px solid #e2e8f0; padding-top: 16px; }
  </style>
</head>
<body>
  <div class="no-print"><button onclick="window.print()">Print / Save as PDF</button></div>
  <div class="header">
    <div><div class="company-name">${safeCompanyName}</div></div>
    <div><div class="title">STATEMENT OF ACCOUNT</div></div>
  </div>
  <div class="meta-grid">
    <div class="meta-box">
      <div class="meta-label">Tenant</div>
      <div class="meta-value">${safeTenantName}</div>
    </div>
    <div class="meta-box">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div><div class="meta-label">From</div><div class="meta-value">${escapeHtml(fmtDate(from))}</div></div>
        <div><div class="meta-label">To</div><div class="meta-value">${escapeHtml(fmtDate(to))}</div></div>
      </div>
    </div>
  </div>
  <div style="margin-bottom:20px;width:320px;margin-left:auto;">
    <div class="summary-row"><span class="label">Opening Balance</span><span class="amount">${escapeHtml(fmtCur(statement.openingBalance))}</span></div>
  </div>
  <table>
    <thead><tr>
      <th style="width:85px">Date</th><th style="width:80px">Type</th><th style="width:120px">Reference</th>
      <th>Description</th><th class="text-right" style="width:90px">Debit</th>
      <th class="text-right" style="width:90px">Credit</th><th class="text-right" style="width:100px">Balance</th>
    </tr></thead>
    <tbody>
      ${txRows || '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:20px">No transactions in this period</td></tr>'}
    </tbody>
  </table>
  <div style="width:320px;margin-left:auto;">
    <div class="summary-row closing"><span class="label">Closing Balance</span><span class="amount" style="color:${statement.closingBalance > 0 ? '#dc2626' : '#16a34a'}">${escapeHtml(fmtCur(statement.closingBalance))}</span></div>
  </div>
  <div class="footer">Generated on ${escapeHtml(fmtDate(new Date().toISOString()))} &bull; ${safeCompanyName}</div>
</body>
</html>`;
  }
}

export const receiptsService = new ReceiptsService();

