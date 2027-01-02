import { prisma } from '../../common/database';
import { logger } from '../../common/logger';
import { AppError } from '../../common/errors';
import { sequenceService, extractTrailingSequenceNumber } from '../../common/sequence.service';
import { ensurePropertySetupScope } from '../../common/propertySetupScope';
import { glSetupService } from './glSetup.service';
import { glReportsService } from './glReports.service';

class GlService {
  // ── Setup & COA (delegated to glSetupService) ──────────────────────
  getDepartmentCenters = glSetupService.getDepartmentCenters.bind(glSetupService);
  createDepartmentCenter = glSetupService.createDepartmentCenter.bind(glSetupService);
  updateDepartmentCenter = glSetupService.updateDepartmentCenter.bind(glSetupService);
  deleteDepartmentCenter = glSetupService.deleteDepartmentCenter.bind(glSetupService);

  getCostCenters = glSetupService.getCostCenters.bind(glSetupService);
  createCostCenter = glSetupService.createCostCenter.bind(glSetupService);
  updateCostCenter = glSetupService.updateCostCenter.bind(glSetupService);
  deleteCostCenter = glSetupService.deleteCostCenter.bind(glSetupService);

  getPaymentMethods = glSetupService.getPaymentMethods.bind(glSetupService);
  resolvePaymentMethodConfig = glSetupService.resolvePaymentMethodConfig.bind(glSetupService);
  createPaymentMethod = glSetupService.createPaymentMethod.bind(glSetupService);
  updatePaymentMethod = glSetupService.updatePaymentMethod.bind(glSetupService);
  deletePaymentMethod = glSetupService.deletePaymentMethod.bind(glSetupService);

  getAccounts = glSetupService.getAccounts.bind(glSetupService);
  createAccount = glSetupService.createAccount.bind(glSetupService);
  updateAccount = glSetupService.updateAccount.bind(glSetupService);

  // ── Fiscal Periods & Journal Entries ───────────────────────────────
  async getFiscalPeriods(companyId: string) {
    return prisma.fiscalPeriod.findMany({
      where: { companyId },
      orderBy: [{ fiscalYear: 'desc' }, { periodNumber: 'asc' }],
    });
  }

  async createFiscalPeriod(companyId: string, data: any) {
    return prisma.fiscalPeriod.create({
      data: {
        companyId,
        fiscalYear: data.fiscalYear,
        periodNumber: data.periodNumber,
        name: data.name,
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
      },
    });
  }

  async generateFiscalYear(companyId: string, year: number) {
    const months = [];
    for (let m = 0; m < 12; m++) {
      const start = new Date(year, m, 1);
      const end = new Date(year, m + 1, 0);
      const name = start.toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
      months.push({
        companyId,
        fiscalYear: year,
        periodNumber: m + 1,
        name,
        startDate: start,
        endDate: end,
      });
    }
    const result = await prisma.fiscalPeriod.createMany({ data: months, skipDuplicates: true });
    return { created: result.count };
  }

  async closeFiscalPeriod(id: string, companyId: string, userId: string) {
    const period = await prisma.fiscalPeriod.findFirst({ where: { id, companyId } });
    if (!period) throw AppError.notFound('Fiscal Period');
    if (period.status === 'closed') throw AppError.conflict('Period is already closed');

    // 1. Check no draft journals remain
    const draftCount = await prisma.journalEntry.count({
      where: { fiscalPeriodId: id, status: 'draft' },
    });
    if (draftCount > 0) {
      throw AppError.conflict(`Cannot close period: ${draftCount} draft journal entries remain`);
    }

    // 2. Create auto-closing entries (Income/Expense → Retained Earnings)
    //    Debit all income accounts, credit all expense accounts, net to Retained Earnings
    const periodLines = await prisma.journalEntryLine.findMany({
      where: {
        journalEntry: { fiscalPeriodId: id, status: { in: ['posted', 'reversed'] }, companyId: period.companyId },
      },
      include: { account: { select: { id: true, code: true, name: true, accountType: true, normalBalance: true } } },
    });

    // Aggregate net balance per account for income/expense only
    const accountBalances: Record<string, { accountId: string; code: string; name: string; type: string; net: number }> = {};
    for (const line of periodLines) {
      const a = line.account;
      if (a.accountType !== 'income' && a.accountType !== 'expense') continue;
      if (!accountBalances[a.id]) {
        accountBalances[a.id] = { accountId: a.id, code: a.code, name: a.name, type: a.accountType, net: 0 };
      }
      accountBalances[a.id].net += Number(line.credit) - Number(line.debit);
    }

    const entries = Object.values(accountBalances).filter(b => Math.abs(b.net) > 0.01);
    const netIncome = entries.reduce((s, b) => s + b.net, 0);

    if (Math.abs(netIncome) > 0.01 && entries.length > 0) {
      // Post closing journal: zero out income/expense → retained earnings
      const closingLines: Array<{ accountCode: string; debit: number; credit: number; description?: string }> = [];

      for (const b of entries) {
        if (b.type === 'income') {
          // Income accounts have credit normal balance → debit to close
          closingLines.push({ accountCode: b.code, debit: Math.abs(b.net), credit: 0, description: `Close ${b.name}` });
        } else {
          // Expense accounts have debit normal balance → credit to close
          closingLines.push({ accountCode: b.code, debit: 0, credit: Math.abs(b.net), description: `Close ${b.name}` });
        }
      }

      // Net to Retained Earnings (3200)
      if (netIncome > 0) {
        closingLines.push({ accountCode: '3200', debit: 0, credit: netIncome, description: `Net income → Retained Earnings` });
      } else {
        closingLines.push({ accountCode: '3200', debit: Math.abs(netIncome), credit: 0, description: `Net loss → Retained Earnings` });
      }

      await this.postAutoJournal({
        companyId: period.companyId,
        entryDate: period.endDate,
        entryType: 'adjustment',
        description: `Period closing — ${period.name}`,
        referenceType: 'fiscal_period_close',
        referenceId: period.id,
        lines: closingLines,
      });

      logger.info(`Fiscal period ${period.name}: closing entries posted, net income = ${netIncome}`);
    }

    // 3. Close the period
    return prisma.fiscalPeriod.update({
      where: { id },
      data: { status: 'closed', closedAt: new Date(), closedBy: userId },
    });
  }

  async reopenFiscalPeriod(id: string, companyId: string) {
    const period = await prisma.fiscalPeriod.findFirst({ where: { id, companyId } });
    if (!period) throw AppError.notFound('Fiscal Period');
    return prisma.fiscalPeriod.update({
      where: { id },
      data: { status: 'open', closedAt: null, closedBy: null },
    });
  }

  // ── Journal Entries ─────────────────────────

  async getJournalEntries(companyId: string, params: any) {
    const where: any = { companyId };
    const andConditions: any[] = [];
    if (params.entryType) where.entryType = params.entryType;
    if (params.status) where.status = params.status;
    if (params.fiscalPeriodId) where.fiscalPeriodId = params.fiscalPeriodId;
    if (params.propertyId) {
      andConditions.push({ lines: { some: { propertyId: params.propertyId } } });
    }
    if (params.from || params.to) {
      where.entryDate = {};
      if (params.from) where.entryDate.gte = new Date(params.from);
      if (params.to) where.entryDate.lte = new Date(params.to);
    }
    const q = typeof params.search === 'string' ? params.search.trim() : '';
    if (q) {
      andConditions.push({
        OR: [
          { journalNumber: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
          { entryType: { contains: q, mode: 'insensitive' } },
          {
            lines: {
              some: {
                OR: [
                  { description: { contains: q, mode: 'insensitive' } },
                  {
                    departmentCenter: {
                      OR: [
                        { code: { contains: q, mode: 'insensitive' } },
                        { name: { contains: q, mode: 'insensitive' } },
                      ],
                    },
                  },
                  {
                    costCenter: {
                      OR: [
                        { code: { contains: q, mode: 'insensitive' } },
                        { name: { contains: q, mode: 'insensitive' } },
                      ],
                    },
                  },
                  {
                    account: {
                      OR: [
                        { code: { contains: q, mode: 'insensitive' } },
                        { name: { contains: q, mode: 'insensitive' } },
                        {
                          departmentCenter: {
                            OR: [
                              { code: { contains: q, mode: 'insensitive' } },
                              { name: { contains: q, mode: 'insensitive' } },
                            ],
                          },
                        },
                        {
                          costCenter: {
                            OR: [
                              { code: { contains: q, mode: 'insensitive' } },
                              { name: { contains: q, mode: 'insensitive' } },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        ],
      });
    }
    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const page = parseInt(params.page) || 1;
    const limit = Math.min(parseInt(params.limit) || 20, 100);
    const journalLineInclude = {
      departmentCenter: { select: { id: true, code: true, name: true } },
      costCenter: { select: { id: true, code: true, name: true } },
      account: {
        select: {
          id: true,
          code: true,
          name: true,
          accountType: true,
          departmentCenterId: true,
          costCenterId: true,
          departmentCenter: { select: { id: true, code: true, name: true } },
          costCenter: { select: { id: true, code: true, name: true } },
        },
      },
    };
    const [data, total] = await Promise.all([
      prisma.journalEntry.findMany({
        where,
        include: {
          lines: { include: journalLineInclude, orderBy: { sortOrder: 'asc' } },
          fiscalPeriod: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.journalEntry.count({ where }),
    ]);
    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async getJournalEntry(id: string, companyId: string) {
    return prisma.journalEntry.findFirstOrThrow({
      where: { id, companyId },
      include: {
        lines: {
          include: {
            departmentCenter: { select: { id: true, code: true, name: true } },
            costCenter: { select: { id: true, code: true, name: true } },
            account: {
              select: {
                id: true,
                code: true,
                name: true,
                accountType: true,
                departmentCenterId: true,
                costCenterId: true,
                departmentCenter: { select: { id: true, code: true, name: true } },
                costCenter: { select: { id: true, code: true, name: true } },
              },
            },
          },
          orderBy: { sortOrder: 'asc' },
        },
        fiscalPeriod: true,
      },
    });
  }

  /**
   * Resolves a GL Account matching the requested accountId / accountCode and
   * Department / Cost Center. For AR Invoice Debit lines (`isArDebit = true`),
   * prioritizes an AR Account linked to the Invoice's Department and Cost Center.
   */
  async resolveGlAccount(params: {
    companyId: string;
    propertyId?: string | null;
    accountId?: string | null;
    accountCode: string;
    departmentCenterId?: string | null;
    costCenterId?: string | null;
    isArDebit?: boolean;
    prefetchedAccounts?: Array<any>;
  }) {
    if (!params.prefetchedAccounts) {
      await ensurePropertySetupScope();
    }
    const { companyId, propertyId, accountId, accountCode, departmentCenterId, costCenterId, isArDebit } = params;
    const normalizedCode = (accountCode || '').trim();

    const allAccounts = params.prefetchedAccounts ?? await prisma.glAccount.findMany({
      where: { companyId, isActive: true },
      orderBy: [{ code: 'asc' }, { createdAt: 'asc' }],
    });

    if (accountId) {
      const byId = allAccounts.find((a) => a.id === accountId);
      if (byId) return byId;
    }

    const isCodeMatch = (a: any) =>
      (a.code || '').trim().toLowerCase() === normalizedCode.toLowerCase();

    const isArCandidate = (a: any) => {
      if (a.accountType !== 'asset') return false;
      if (isCodeMatch(a)) return true;
      const code = (a.code || '').trim();
      const name = (a.name || '').toLowerCase();
      const subtype = (a.accountSubtype || '').toLowerCase();
      if (name.includes('receivable') || /\ba\/?r\b/i.test(a.name || '')) return true;
      if (subtype.includes('receivable')) return true;
      if (a.isControl) return true;
      if (code.startsWith('11')) return true;
      return false;
    };

    const deptId = departmentCenterId || null;
    const ccId = costCenterId || null;

    const findFromPool = (activeAccounts: typeof allAccounts) => {
      if (isArDebit) {
        // 1. Exact Department + Cost Center match on AR account
        if (deptId && ccId) {
          const exactCodeAndDeptCc = activeAccounts.find(
            (a) => isCodeMatch(a) && a.departmentCenterId === deptId && a.costCenterId === ccId,
          );
          if (exactCodeAndDeptCc) return exactCodeAndDeptCc;

          const arByDeptCc = activeAccounts.find(
            (a) => isArCandidate(a) && a.departmentCenterId === deptId && a.costCenterId === ccId,
          );
          if (arByDeptCc) return arByDeptCc;
        }

        // 2. Department match
        if (deptId) {
          const codeDeptNullCc = activeAccounts.find(
            (a) => isCodeMatch(a) && a.departmentCenterId === deptId && !a.costCenterId,
          );
          if (codeDeptNullCc) return codeDeptNullCc;

          const arDeptNullCc = activeAccounts.find(
            (a) => isArCandidate(a) && a.departmentCenterId === deptId && !a.costCenterId,
          );
          if (arDeptNullCc) return arDeptNullCc;

          const codeDeptAny = activeAccounts.find(
            (a) => isCodeMatch(a) && a.departmentCenterId === deptId,
          );
          if (codeDeptAny) return codeDeptAny;

          const arDeptAny = activeAccounts.find(
            (a) => isArCandidate(a) && a.departmentCenterId === deptId,
          );
          if (arDeptAny) return arDeptAny;
        }

        // 3. Cost Center match (when department wasn't specified)
        if (ccId && !deptId) {
          const codeCcNullDept = activeAccounts.find(
            (a) => isCodeMatch(a) && a.costCenterId === ccId && !a.departmentCenterId,
          );
          if (codeCcNullDept) return codeCcNullDept;

          const arCcNullDept = activeAccounts.find(
            (a) => isArCandidate(a) && a.costCenterId === ccId && !a.departmentCenterId,
          );
          if (arCcNullDept) return arCcNullDept;

          const codeCcAny = activeAccounts.find(
            (a) => isCodeMatch(a) && a.costCenterId === ccId,
          );
          if (codeCcAny) return codeCcAny;

          const arCcAny = activeAccounts.find(
            (a) => isArCandidate(a) && a.costCenterId === ccId,
          );
          if (arCcAny) return arCcAny;
        }

        // 4. Fallback: unlinked AR account with matching code, then any matching code, then any AR candidate
        return (
          activeAccounts.find((a) => isCodeMatch(a) && !a.departmentCenterId && !a.costCenterId) ||
          activeAccounts.find((a) => isCodeMatch(a)) ||
          activeAccounts.find((a) => isArCandidate(a) && !a.departmentCenterId && !a.costCenterId) ||
          activeAccounts.find((a) => isArCandidate(a)) ||
          null
        );
      }

      // Standard account resolution: match code + dept/cc first
      if (deptId && ccId) {
        const exact = activeAccounts.find(
          (a) => isCodeMatch(a) && a.departmentCenterId === deptId && a.costCenterId === ccId,
        );
        if (exact) return exact;
      }
      if (deptId) {
        const byDeptNullCc = activeAccounts.find(
          (a) => isCodeMatch(a) && a.departmentCenterId === deptId && !a.costCenterId,
        );
        if (byDeptNullCc) return byDeptNullCc;

        const byDeptAny = activeAccounts.find(
          (a) => isCodeMatch(a) && a.departmentCenterId === deptId,
        );
        if (byDeptAny) return byDeptAny;
      }
      if (ccId && !deptId) {
        const byCcNullDept = activeAccounts.find(
          (a) => isCodeMatch(a) && a.costCenterId === ccId && !a.departmentCenterId,
        );
        if (byCcNullDept) return byCcNullDept;

        const byCcAny = activeAccounts.find(
          (a) => isCodeMatch(a) && a.costCenterId === ccId,
        );
        if (byCcAny) return byCcAny;
      }

      return (
        activeAccounts.find((a) => isCodeMatch(a) && !a.departmentCenterId && !a.costCenterId) ||
        activeAccounts.find((a) => isCodeMatch(a)) ||
        null
      );
    };

    if (propertyId) {
      const propertyPool = allAccounts.filter((a) => a.propertyId === propertyId);
      const fromProperty = findFromPool(propertyPool);
      if (fromProperty) return fromProperty;
    }

    return findFromPool(allAccounts);
  }

  async createJournalEntry(companyId: string, userId: string, data: any) {
    const entryDate = new Date(data.entryDate);

    // Find fiscal period
    const period = await prisma.fiscalPeriod.findFirst({
      where: {
        companyId,
        startDate: { lte: entryDate },
        endDate: { gte: entryDate },
        status: 'open',
      },
    });
    if (!period) throw AppError.validation('No open fiscal period found for the entry date');

    // Preload active Chart of Accounts once for this journal entry (eliminates N+1 per line)
    await ensurePropertySetupScope();
    const companyAccounts = await prisma.glAccount.findMany({
      where: { companyId, isActive: true },
      orderBy: [{ code: 'asc' }, { createdAt: 'asc' }],
    });

    // Resolve account codes to IDs
    const lines: any[] = [];
    let totalDebit = 0, totalCredit = 0;

    for (const line of data.lines) {
      const account = await this.resolveGlAccount({
        companyId,
        propertyId: line.propertyId || data.propertyId || null,
        accountId: line.accountId,
        accountCode: line.accountCode,
        departmentCenterId: line.departmentCenterId,
        costCenterId: line.costCenterId,
        prefetchedAccounts: companyAccounts,
      });
      if (!account) throw AppError.validation(`Account code ${line.accountCode} not found`);
      if (account.isControl && data.entryType !== 'manual') {
        // Allow control accounts for auto-posted entries
      } else if (account.isControl) {
        throw AppError.validation(`Account ${line.accountCode} is a control account and cannot be used in manual entries`);
      }

      totalDebit += Number(line.debit) || 0;
      totalCredit += Number(line.credit) || 0;

      lines.push({
        accountId: account.id,
        departmentCenterId: account.departmentCenterId ?? line.departmentCenterId ?? null,
        costCenterId: account.costCenterId ?? line.costCenterId ?? null,
        description: line.description || '',
        debit: line.debit || 0,
        credit: line.credit || 0,
        propertyId: line.propertyId || data.propertyId || null,
        departmentId: line.departmentId || null,
        sortOrder: lines.length,
      });
    }

    // Generate journal number
    const journalNumber = await this.generateJournalNumber(companyId, new Date().getFullYear());

    return prisma.journalEntry.create({
      data: {
        companyId,
        journalNumber,
        entryDate,
        fiscalPeriodId: period.id,
        entryType: data.entryType || 'manual',
        description: data.description,
        referenceType: data.referenceType || null,
        referenceId: data.referenceId || null,
        totalDebit,
        totalCredit,
        createdBy: userId,
        lines: { create: lines },
      },
      include: {
        lines: {
          include: {
            departmentCenter: { select: { id: true, code: true, name: true } },
            costCenter: { select: { id: true, code: true, name: true } },
            account: {
              select: {
                id: true,
                code: true,
                name: true,
                accountType: true,
                departmentCenterId: true,
                costCenterId: true,
                departmentCenter: { select: { id: true, code: true, name: true } },
                costCenter: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
      },
    });
  }

  async postJournalEntry(id: string, companyId: string, userId: string) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM journal_entries
        WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid
        FOR UPDATE
      `;
      const je = await tx.journalEntry.findFirstOrThrow({
        where: { id, companyId },
        include: { lines: true, fiscalPeriod: true },
      });

      if (je.status !== 'draft') throw AppError.validation('Only draft entries can be posted');
      if (je.fiscalPeriod.status !== 'open') throw AppError.validation('Fiscal period is not open');

      const totalDebit = je.lines.reduce((s, l) => s + Number(l.debit), 0);
      const totalCredit = je.lines.reduce((s, l) => s + Number(l.credit), 0);
      if (Math.abs(totalDebit - totalCredit) > 0.01) {
        throw AppError.validation(`Journal is not balanced: Debit ${totalDebit} ≠ Credit ${totalCredit}`);
      }

      return tx.journalEntry.update({
        where: { id },
        data: { status: 'posted', postedBy: userId, postedAt: new Date(), totalDebit, totalCredit },
      });
    });
  }

  async reverseJournalEntry(id: string, companyId: string, userId: string) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM journal_entries
        WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid
        FOR UPDATE
      `;
      const original = await tx.journalEntry.findFirstOrThrow({
        where: { id, companyId, status: 'posted' },
        include: { lines: { include: { account: true }, orderBy: { sortOrder: 'asc' } } },
      });
      if (original.isReversal) {
        throw AppError.validation('Cannot reverse a reversal journal entry');
      }

      // Create reversal entry directly (using accountId, not accountCode)
      const todayDate = new Date(new Date().toISOString().split('T')[0]);
      let entryDate = todayDate;
      let period = await tx.fiscalPeriod.findFirst({
        where: { companyId, startDate: { lte: todayDate }, endDate: { gte: todayDate }, status: 'open' },
      });
      if (!period) {
        period = await tx.fiscalPeriod.findFirst({
          where: { companyId, startDate: { lte: original.entryDate }, endDate: { gte: original.entryDate }, status: 'open' },
        });
        if (period) entryDate = original.entryDate;
      }
      if (!period) {
        period = await tx.fiscalPeriod.findFirst({
          where: { id: original.fiscalPeriodId, companyId, status: 'open' },
        });
        if (period) entryDate = original.entryDate;
      }
      if (!period) throw AppError.validation('No open fiscal period for reversal date');

      const journalNumber = await this.generateJournalNumber(companyId, entryDate.getFullYear(), tx);

      const reversalEntry = await tx.journalEntry.create({
        data: {
          companyId,
          journalNumber,
          entryDate,
          fiscalPeriodId: period.id,
          entryType: 'adjustment',
          description: `Reversal of ${original.journalNumber} — ${original.description}`,
          status: 'posted',
          referenceType: original.referenceType,
          referenceId: original.referenceId,
          isReversal: true,
          reversalOfId: original.id,
          totalDebit: Number(original.totalCredit),
          totalCredit: Number(original.totalDebit),
          postedBy: userId,
          postedAt: new Date(),
          createdBy: userId,
          lines: {
            create: original.lines.map((l, i) => ({
              accountId: l.accountId,
              departmentCenterId: l.departmentCenterId ?? l.account?.departmentCenterId ?? null,
              costCenterId: l.costCenterId ?? l.account?.costCenterId ?? null,
              description: `Reversal: ${l.description || ''}`,
              debit: Number(l.credit),
              credit: Number(l.debit),
              propertyId: l.propertyId,
              departmentId: l.departmentId,
              sortOrder: i,
            })),
          },
        },
        include: {
          lines: {
            include: {
              departmentCenter: { select: { id: true, code: true, name: true } },
              costCenter: { select: { id: true, code: true, name: true } },
              account: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  accountType: true,
                  departmentCenterId: true,
                  costCenterId: true,
                  departmentCenter: { select: { id: true, code: true, name: true } },
                  costCenter: { select: { id: true, code: true, name: true } },
                },
              },
            },
          },
        },
      });

      // Mark original as reversed atomically
      const marked = await tx.journalEntry.updateMany({
        where: { id, companyId, status: 'posted' },
        data: { status: 'reversed', reversedById: reversalEntry.id },
      });
      if (marked.count === 0) {
        throw AppError.conflict('Journal entry was already reversed');
      }

      return reversalEntry;
    });
  }

  private async generateJournalNumber(
    companyId: string,
    year: number,
    db: Pick<typeof prisma, 'companySequence' | '$queryRaw' | 'journalEntry'> = prisma,
  ): Promise<string> {
    const prefix = `JE-${year}-`;
    return sequenceService.nextFormatted(companyId, `journal_entry:${year}`, {
      prefix,
      padLength: 5,
      db,
      seedFloor: async () => {
        const [count, latestByNum, latestByCreated] = await Promise.all([
          db.journalEntry.count({ where: { companyId, journalNumber: { startsWith: prefix } } }),
          db.journalEntry.findFirst({
            where: { companyId, journalNumber: { startsWith: prefix } },
            orderBy: { journalNumber: 'desc' },
            select: { journalNumber: true },
          }),
          db.journalEntry.findFirst({
            where: { companyId, journalNumber: { startsWith: prefix } },
            orderBy: { createdAt: 'desc' },
            select: { journalNumber: true },
          }),
        ]);
        return Math.max(
          count,
          extractTrailingSequenceNumber(latestByNum?.journalNumber, prefix),
          extractTrailingSequenceNumber(latestByCreated?.journalNumber, prefix),
        );
      },
    });
  }

  // ── Auto-Posting (for cross-module integration) ──

  /**
   * Creates and immediately posts a journal entry from another module.
   * Lines use accountCode (or accountId) and optional departmentCenterId/costCenterId — resolved internally.
   * Control-account restrictions are bypassed for auto-postings.
   * Silently returns null if no open fiscal period exists (graceful degradation).
   */
  async postAutoJournal(params: {
    companyId: string;
    entryDate: string | Date;
    entryType: string;  // 'ar_invoice' | 'ar_receipt' | 'depreciation' | etc.
    description: string;
    referenceType?: string;
    referenceId?: string;
    propertyId?: string;
    departmentCenterId?: string | null;
    costCenterId?: string | null;
    tx?: Pick<typeof prisma, 'fiscalPeriod' | 'journalEntry' | 'companySequence' | '$queryRaw'>;
    lines: Array<{
      accountId?: string | null;
      accountCode: string;
      debit: number;
      credit: number;
      description?: string;
      departmentCenterId?: string | null;
      costCenterId?: string | null;
    }>;
  }) {
    const db = params.tx ?? prisma;
    try {
      const entryDate = new Date(params.entryDate);

      // Find open fiscal period
      const period = await db.fiscalPeriod.findFirst({
        where: {
          companyId: params.companyId,
          startDate: { lte: entryDate },
          endDate: { gte: entryDate },
          status: 'open',
        },
      });
      if (!period) {
        logger.warn(`GL auto-post skipped: no open fiscal period for ${entryDate.toISOString().split('T')[0]} (${params.entryType})`);
        return null;
      }

      // Preload active Chart of Accounts once for this journal entry (eliminates N+1 per line)
      await ensurePropertySetupScope();
      const companyAccounts = await prisma.glAccount.findMany({
        where: { companyId: params.companyId, isActive: true },
        orderBy: [{ code: 'asc' }, { createdAt: 'asc' }],
      });

      // Resolve account codes to IDs
      const resolvedLines: any[] = [];
      let totalDebit = 0, totalCredit = 0;

      for (const line of params.lines) {
        const lineDeptId = line.departmentCenterId ?? params.departmentCenterId ?? null;
        const lineCcId = line.costCenterId ?? params.costCenterId ?? null;
        const isArDebit = params.entryType === 'ar_invoice' && line.debit > 0;

        let account = await this.resolveGlAccount({
          companyId: params.companyId,
          propertyId: params.propertyId || null,
          accountId: line.accountId,
          accountCode: line.accountCode,
          departmentCenterId: lineDeptId,
          costCenterId: lineCcId,
          isArDebit,
          prefetchedAccounts: companyAccounts,
        });
        if (!account && params.entryType === 'ar_invoice' && line.credit > 0 && line.accountCode !== '4100') {
          logger.warn(`GL auto-post: account code ${line.accountCode} not found, falling back to 4100`);
          account = await this.resolveGlAccount({
            companyId: params.companyId,
            propertyId: params.propertyId || null,
            accountCode: '4100',
            departmentCenterId: lineDeptId,
            costCenterId: lineCcId,
            prefetchedAccounts: companyAccounts,
          });
        }
        if (!account) {
          logger.warn(`GL auto-post: account code ${line.accountCode} not found, skipping journal`);
          return null;
        }
        totalDebit += line.debit;
        totalCredit += line.credit;
        resolvedLines.push({
          accountId: account.id,
          departmentCenterId: account.departmentCenterId ?? lineDeptId ?? null,
          costCenterId: account.costCenterId ?? lineCcId ?? null,
          description: line.description || '',
          debit: line.debit,
          credit: line.credit,
          propertyId: params.propertyId || null,
          sortOrder: resolvedLines.length,
        });
      }

      // Validate balanced
      if (Math.abs(totalDebit - totalCredit) > 0.01) {
        logger.error(`GL auto-post: unbalanced journal (${totalDebit} vs ${totalCredit}) for ${params.description}`);
        return null;
      }

      // Generate journal number
      const journalNumber = await this.generateJournalNumber(params.companyId, entryDate.getFullYear(), db);

      const journal = await db.journalEntry.create({
        data: {
          companyId: params.companyId,
          journalNumber,
          entryDate,
          fiscalPeriodId: period.id,
          entryType: params.entryType,
          description: params.description,
          status: 'posted',
          referenceType: params.referenceType || null,
          referenceId: params.referenceId || null,
          totalDebit,
          totalCredit,
          postedAt: new Date(),
          createdBy: '00000000-0000-0000-0000-000000000000',
          lines: { create: resolvedLines },
        },
      });

      logger.info(`GL auto-posted: ${journalNumber} (${params.entryType}) — ${params.description}`);
      return journal;
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      logger.error(`GL auto-post failed for ${params.entryType}: ${_errObj.message}`);
      if (params.tx) throw err;
      return null;
    }
  }


  // ── Financial Reports (delegated to glReportsService) ──────────────
  getTrialBalance = glReportsService.getTrialBalance.bind(glReportsService);
  getDetailedTrialBalance = glReportsService.getDetailedTrialBalance.bind(glReportsService);
  getProfitAndLoss = glReportsService.getProfitAndLoss.bind(glReportsService);
  getBalanceSheet = glReportsService.getBalanceSheet.bind(glReportsService);
  getCashFlow = glReportsService.getCashFlow.bind(glReportsService);
}

export const glService = new GlService();
