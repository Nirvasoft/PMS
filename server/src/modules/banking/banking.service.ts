import { prisma } from '../../common/database';
import { logger } from '../../common/logger';
import { AppError } from '../../common/errors';

class BankingService {
  // ── Bank Accounts ───────────────────────────

  async getBankAccounts(companyId: string, propertyId?: string) {
    const where: any = { companyId };
    if (propertyId) {
      where.OR = [
        { propertyId },
        { propertyId: null },
      ];
    }

    const [accounts, properties] = await Promise.all([
      prisma.bankAccount.findMany({
        where,
        orderBy: [
          { propertyId: { sort: 'desc', nulls: 'last' } },
          { bankName: 'asc' },
        ],
      }),
      prisma.property.findMany({
        where: { companyId },
        select: { id: true, name: true },
      }),
    ]);

    const propertyMap = new Map(properties.map(p => [p.id, p.name]));

    return accounts.map(a => ({
      ...a,
      propertyName: a.propertyId ? (propertyMap.get(a.propertyId) || 'Unknown Property') : 'Company-Wide',
    }));
  }

  async createBankAccount(companyId: string, data: any) {
    return prisma.bankAccount.create({
      data: {
        companyId,
        propertyId: data.propertyId || null,
        bankName: data.bankName,
        accountName: data.accountName,
        accountNumber: data.accountNumber,
        accountType: data.accountType || 'current',
        currency: data.currency || 'USD',
        openingBalance: data.openingBalance || 0,
        currentBalance: data.openingBalance || 0,
        swiftCode: data.swiftCode || null,
        iban: data.iban || null,
        branchName: data.branchName || null,
        branchCode: data.branchCode || null,
        glAccountId: data.glAccountId || null,
      },
    });
  }

  async updateBankAccount(id: string, companyId: string, data: any) {
    await prisma.bankAccount.findFirstOrThrow({ where: { id, companyId } });
    return prisma.bankAccount.update({
      where: { id },
      data: {
        bankName: data.bankName,
        accountName: data.accountName,
        accountType: data.accountType,
        branchName: data.branchName,
        branchCode: data.branchCode,
        swiftCode: data.swiftCode,
        iban: data.iban,
        glAccountId: data.glAccountId,
        isActive: data.isActive,
        ...(data.propertyId !== undefined ? { propertyId: data.propertyId || null } : {}),
      },
    });
  }

  async getBalance(id: string, companyId: string) {
    const acct = await prisma.bankAccount.findFirstOrThrow({ where: { id, companyId } });
    const imports = await prisma.bankStatementImport.findMany({
      where: { bankAccountId: id },
      orderBy: { importDate: 'desc' },
      take: 1,
    });
    return {
      bankName: acct.bankName,
      accountName: acct.accountName,
      currentBalance: acct.currentBalance,
      currency: acct.currency,
      lastReconciled: imports[0]?.importDate || null,
    };
  }

  // ── Statement Import ────────────────────────

  async importStatement(companyId: string, userId: string, bankAccountId: string, data: {
    format: string; fromDate: string; toDate: string; filename: string; lines: any[];
  }) {
    await prisma.bankAccount.findFirstOrThrow({ where: { id: bankAccountId, companyId } });

    const totalCredits = data.lines.filter(l => l.creditAmount > 0).reduce((s, l) => s + Number(l.creditAmount), 0);
    const totalDebits = data.lines.filter(l => l.debitAmount > 0).reduce((s, l) => s + Number(l.debitAmount), 0);

    const importRecord = await prisma.bankStatementImport.create({
      data: {
        bankAccountId,
        companyId,
        format: data.format,
        fromDate: new Date(data.fromDate),
        toDate: new Date(data.toDate),
        filename: data.filename || null,
        totalCredits,
        totalDebits,
        transactionCount: data.lines.length,
        importedBy: userId,
      },
    });

    // Bulk-create statement lines (replaces N sequential INSERTs)
    if (data.lines.length > 0) {
      await prisma.bankStatementLine.createMany({
        data: data.lines.map((line) => ({
          importId: importRecord.id,
          bankAccountId,
          transactionDate: new Date(line.transactionDate),
          valueDate: line.valueDate ? new Date(line.valueDate) : null,
          description: line.description || null,
          reference: line.reference || null,
          creditAmount: line.creditAmount || 0,
          debitAmount: line.debitAmount || 0,
          balance: line.balance ?? null,
        })),
      });
    }

    // Auto-match
    await this.autoMatchImport(importRecord.id, companyId);

    // Update bank account current balance
    await prisma.bankAccount.update({
      where: { id: bankAccountId },
      data: {
        currentBalance: { increment: totalCredits - totalDebits },
      },
    });

    logger.info(`Statement imported: ${data.lines.length} lines for bank account ${bankAccountId}, balance updated (+${totalCredits} / -${totalDebits})`);
    return importRecord;
  }

  // ── Statement Lines ─────────────────────────

  async getStatementLines(companyId: string, bankAccountId: string, params: any) {
    const account = await prisma.bankAccount.findFirst({
      where: { id: bankAccountId, companyId },
      select: { id: true },
    });
    if (!account) throw AppError.notFound('Bank Account');

    const where: any = { bankAccountId };
    if (params.importId) where.importId = params.importId;
    if (params.matchStatus) where.matchStatus = params.matchStatus;

    const page = parseInt(params.page) || 1;
    const limit = Math.min(parseInt(params.limit) || 50, 200);

    const [data, total] = await Promise.all([
      prisma.bankStatementLine.findMany({
        where,
        orderBy: { transactionDate: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.bankStatementLine.count({ where }),
    ]);

    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async getImports(companyId: string, bankAccountId: string) {
    return prisma.bankStatementImport.findMany({
      where: { bankAccountId, companyId },
      orderBy: { importDate: 'desc' },
      include: { _count: { select: { lines: true } } },
    });
  }

  // ── Matching ────────────────────────────────

  async matchLine(
    companyId: string,
    lineId: string,
    userId: string,
    data: { entityType: string; entityId: string },
  ) {
    const existing = await prisma.bankStatementLine.findFirst({
      where: { id: lineId, bankAccount: { companyId } },
      select: { id: true },
    });
    if (!existing) throw AppError.notFound('Bank Statement Line');

    return prisma.bankStatementLine.update({
      where: { id: lineId },
      data: {
        matchStatus: 'manually_matched',
        matchedEntityType: data.entityType,
        matchedEntityId: data.entityId,
        matchConfidence: 100,
        matchedBy: userId,
        matchedAt: new Date(),
      },
    });
  }

  async excludeLine(companyId: string, lineId: string, userId: string) {
    const existing = await prisma.bankStatementLine.findFirst({
      where: { id: lineId, bankAccount: { companyId } },
      select: { id: true },
    });
    if (!existing) throw AppError.notFound('Bank Statement Line');

    return prisma.bankStatementLine.update({
      where: { id: lineId },
      data: { matchStatus: 'excluded', matchedBy: userId, matchedAt: new Date() },
    });
  }

  async unmatchLine(companyId: string, lineId: string) {
    const existing = await prisma.bankStatementLine.findFirst({
      where: { id: lineId, bankAccount: { companyId } },
      select: { id: true },
    });
    if (!existing) throw AppError.notFound('Bank Statement Line');

    return prisma.bankStatementLine.update({
      where: { id: lineId },
      data: {
        matchStatus: 'unmatched',
        matchedEntityType: null,
        matchedEntityId: null,
        matchConfidence: null,
        matchedBy: null,
        matchedAt: null,
      },
    });
  }

  // ── Auto-match Algorithm ────────────────────

  private async autoMatchImport(importId: string, companyId: string) {
    const lines = await prisma.bankStatementLine.findMany({ where: { importId } });
    const creditLines = lines.filter((l) => Number(l.creditAmount) > 0);
    if (creditLines.length === 0) return;

    // Fetch all candidate receipts across the full statement date range (±3 days) in ONE query
    let minMs = Infinity;
    let maxMs = -Infinity;
    for (const l of creditLines) {
      const t = new Date(l.transactionDate).getTime();
      if (t < minMs) minMs = t;
      if (t > maxMs) maxMs = t;
    }
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
    const candidateReceipts = await prisma.receipt.findMany({
      where: {
        companyId,
        receiptDate: {
          gte: new Date(minMs - threeDaysMs),
          lte: new Date(maxMs + threeDaysMs),
        },
        status: { in: ['confirmed', 'posted', 'approved'] },
      },
      select: {
        id: true,
        amount: true,
        receiptDate: true,
        paymentReference: true,
        receiptNumber: true,
      },
    });

    // Index candidate receipts by exact 2-decimal amount for O(1) lookup
    const receiptsByAmount = new Map<string, typeof candidateReceipts>();
    for (const r of candidateReceipts) {
      const key = Number(r.amount).toFixed(2);
      const bucket = receiptsByAmount.get(key);
      if (bucket) bucket.push(r);
      else receiptsByAmount.set(key, [r]);
    }

    const updates: Array<ReturnType<typeof prisma.bankStatementLine.update>> = [];
    const now = new Date();

    for (const line of creditLines) {
      const amountKey = Number(line.creditAmount).toFixed(2);
      const bucket = receiptsByAmount.get(amountKey);
      if (!bucket || bucket.length === 0) continue;

      const txMs = new Date(line.transactionDate).getTime();
      const matching = bucket.filter((r) => {
        const rMs = new Date(r.receiptDate).getTime();
        return rMs >= txMs - threeDaysMs && rMs <= txMs + threeDaysMs;
      });

      if (matching.length === 1) {
        const rec = matching[0];
        const refMatch =
          (rec.paymentReference && line.description?.includes(rec.paymentReference)) ||
          (rec.receiptNumber && line.reference?.includes(rec.receiptNumber));
        const confidence = refMatch ? 95 : 70;

        updates.push(
          prisma.bankStatementLine.update({
            where: { id: line.id },
            data: {
              matchStatus: 'auto_matched',
              matchedEntityType: 'receipt',
              matchedEntityId: rec.id,
              matchConfidence: confidence,
              matchedAt: now,
            },
          }),
        );
      }
    }

    if (updates.length > 0) {
      await prisma.$transaction(updates);
    }
  }

  // ── Reconciliation Summary ──────────────────

  async getReconciliationSummary(companyId: string, bankAccountId: string) {
    const account = await prisma.bankAccount.findFirst({
      where: { id: bankAccountId, companyId },
      select: { id: true },
    });
    if (!account) throw AppError.notFound('Bank Account');

    const [total, matched, autoMatched, excluded, unmatched] = await Promise.all([
      prisma.bankStatementLine.count({ where: { bankAccountId } }),
      prisma.bankStatementLine.count({ where: { bankAccountId, matchStatus: 'manually_matched' } }),
      prisma.bankStatementLine.count({ where: { bankAccountId, matchStatus: 'auto_matched' } }),
      prisma.bankStatementLine.count({ where: { bankAccountId, matchStatus: 'excluded' } }),
      prisma.bankStatementLine.count({ where: { bankAccountId, matchStatus: 'unmatched' } }),
    ]);

    return { total, matched, autoMatched, excluded, unmatched };
  }
}

export const bankingService = new BankingService();
