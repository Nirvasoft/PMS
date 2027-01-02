import { prisma } from '../../common/database';
import { ensurePropertySetupScope } from '../../common/propertySetupScope';

export class GlReportsService {

  async getTrialBalance(companyId: string, params: { fromDate?: string; toDate?: string; propertyId?: string }) {
    await ensurePropertySetupScope();
    const accounts = await prisma.glAccount.findMany({
      where: { companyId, isActive: true },
      orderBy: { code: 'asc' },
    });

    const where: any = {
      journalEntry: { companyId, status: { in: ['posted', 'reversed'] } },
    };
    if (params.fromDate || params.toDate) {
      where.journalEntry.entryDate = {};
      if (params.fromDate) where.journalEntry.entryDate.gte = new Date(params.fromDate);
      if (params.toDate) where.journalEntry.entryDate.lte = new Date(params.toDate);
    }
    if (params.propertyId) where.propertyId = params.propertyId;

    // Aggregate debit & credit in PostgreSQL instead of loading all historical rows into RAM
    const grouped = await prisma.journalEntryLine.groupBy({
      by: ['accountId'],
      where,
      _sum: { debit: true, credit: true },
    });

    const balances: Record<string, { debit: number; credit: number }> = {};
    for (const g of grouped) {
      balances[g.accountId] = {
        debit: Number(g._sum.debit || 0),
        credit: Number(g._sum.credit || 0),
      };
    }

    let totalDebit = 0, totalCredit = 0;
    const rows = accounts.map(a => {
      const b = balances[a.id] || { debit: 0, credit: 0 };
      const netBalance = a.normalBalance === 'debit'
        ? b.debit - b.credit
        : b.credit - b.debit;
      totalDebit += b.debit;
      totalCredit += b.credit;
      return {
        accountId: a.id,
        code: a.code,
        name: a.name,
        accountType: a.accountType,
        accountSubtype: a.accountSubtype,
        normalBalance: a.normalBalance,
        totalDebit: b.debit,
        totalCredit: b.credit,
        netBalance,
      };
    }).filter(r => r.totalDebit !== 0 || r.totalCredit !== 0);

    return {
      rows,
      summary: { totalDebit, totalCredit, isBalanced: Math.abs(totalDebit - totalCredit) < 0.01 },
      generatedAt: new Date().toISOString(),
    };
  }

  async getDetailedTrialBalance(
    companyId: string,
    params: {
      mode?: 'period' | 'date';
      fiscalYear?: number;
      periodFrom?: string;
      periodTo?: string;
      fromDate?: string;
      toDate?: string;
      category?: string;
      includeZero?: boolean;
      allAccounts?: boolean;
      accountFrom?: string;
      accountTo?: string;
      costCenterId?: string;
      departmentCenterId?: string;
      propertyId?: string;
    },
  ) {
    await ensurePropertySetupScope();

    const mode = params.mode === 'date' ? 'date' : 'period';
    const now = new Date();
    const year = params.fiscalYear || now.getFullYear();

    let effectiveFromDate: Date;
    let effectiveToDate: Date;
    let isOpeningOnly = false;
    let periodLabel = '';

    if (mode === 'period') {
      const pFrom = (params.periodFrom || 'OPENING').toUpperCase();
      const pTo = (params.periodTo || 'OPENING').toUpperCase();

      const fiscalPeriods = await prisma.fiscalPeriod.findMany({
        where: { companyId, fiscalYear: year },
        orderBy: { periodNumber: 'asc' },
      });

      const resolvePeriodBounds = (pVal: string) => {
        if (pVal === 'OPENING') {
          const firstStart = fiscalPeriods[0]?.startDate
            ? new Date(fiscalPeriods[0].startDate)
            : new Date(Date.UTC(year, 0, 1, 0, 0, 0));
          return { start: firstStart, end: firstStart, label: 'Opening' };
        }
        const pNum = Math.max(1, Math.min(12, parseInt(pVal, 10) || 1));
        const found = fiscalPeriods.find(fp => fp.periodNumber === pNum);
        if (found) {
          return {
            start: new Date(found.startDate),
            end: new Date(found.endDate),
            label: found.name,
          };
        }
        const start = new Date(Date.UTC(year, pNum - 1, 1, 0, 0, 0));
        const end = new Date(Date.UTC(year, pNum, 0, 23, 59, 59, 999));
        const label = start.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
        return { start, end, label };
      };

      const fromBounds = resolvePeriodBounds(pFrom);
      const toBounds = resolvePeriodBounds(pTo);

      if (pFrom === 'OPENING' && pTo === 'OPENING') {
        isOpeningOnly = true;
        effectiveFromDate = fromBounds.start;
        effectiveToDate = fromBounds.start;
        periodLabel = 'Opening - Opening';
      } else {
        effectiveFromDate = fromBounds.start <= toBounds.start ? fromBounds.start : toBounds.start;
        effectiveToDate = toBounds.end >= fromBounds.end ? toBounds.end : fromBounds.end;
        effectiveToDate.setUTCHours(23, 59, 59, 999);
        periodLabel = `${fromBounds.label} - ${toBounds.label}`;
      }
    } else {
      const rawFrom = params.fromDate || `${year}-01-01`;
      const rawTo = params.toDate || now.toISOString().split('T')[0];
      effectiveFromDate = new Date(`${rawFrom}T00:00:00.000Z`);
      effectiveToDate = new Date(`${rawTo}T23:59:59.999Z`);
      periodLabel = `${rawFrom} - ${rawTo}`;
    }

    const allAccounts = await prisma.glAccount.findMany({
      where: {
        companyId,
        isActive: true,
        ...(params.propertyId ? { propertyId: params.propertyId } : {}),
      },
      include: {
        departmentCenter: { select: { id: true, code: true, name: true } },
        costCenter: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ code: 'asc' }, { createdAt: 'asc' }],
    });

    const categoryFilter = (params.category || '').trim().toLowerCase();
    const useAllAccounts = params.allAccounts !== false;
    const accFrom = (params.accountFrom || '').trim();
    const accTo = (params.accountTo || '').trim();

    const filteredAccounts = allAccounts.filter(a => {
      if (categoryFilter && categoryFilter !== 'all') {
        const typeMatch = (a.accountType || '').toLowerCase() === categoryFilter;
        const subMatch = (a.accountSubtype || '').toLowerCase() === categoryFilter;
        const nameMatch = (a.name || '').toLowerCase() === categoryFilter;
        if (!typeMatch && !subMatch && !nameMatch) return false;
      }
      if (!useAllAccounts) {
        if (accFrom && a.code.localeCompare(accFrom, undefined, { numeric: true, sensitivity: 'base' }) < 0) {
          return false;
        }
        if (accTo && a.code.localeCompare(accTo, undefined, { numeric: true, sensitivity: 'base' }) > 0) {
          return false;
        }
      }
      return true;
    });

    const accountIds = filteredAccounts.map(a => a.id);

    const lineWhereBase: any = {
      accountId: { in: accountIds.length > 0 ? accountIds : ['00000000-0000-0000-0000-000000000000'] },
      journalEntry: {
        companyId,
        status: { in: ['posted', 'reversed'] },
        entryDate: { lte: effectiveToDate },
      },
    };

    if (params.propertyId) {
      lineWhereBase.propertyId = params.propertyId;
    }
    if (params.departmentCenterId) {
      lineWhereBase.OR = [
        { departmentCenterId: params.departmentCenterId },
        { departmentCenterId: null, account: { departmentCenterId: params.departmentCenterId } },
      ];
    }
    if (params.costCenterId) {
      const ccCond = [
        { costCenterId: params.costCenterId },
        { costCenterId: null, account: { costCenterId: params.costCenterId } },
      ];
      if (lineWhereBase.OR) {
        lineWhereBase.AND = [{ OR: lineWhereBase.OR }, { OR: ccCond }];
        delete lineWhereBase.OR;
      } else {
        lineWhereBase.OR = ccCond;
      }
    }

    // Split historical opening balances (aggregated in PostgreSQL via groupBy) from
    // in-period transaction lines (fetched only for the requested date range) to prevent RAM OOM.
    const openingWhere: any = {
      ...lineWhereBase,
      journalEntry: {
        companyId,
        status: { in: ['posted', 'reversed'] },
        entryDate: isOpeningOnly ? { lte: effectiveToDate } : { lt: effectiveFromDate },
      },
    };
    const periodWhere: any = {
      ...lineWhereBase,
      journalEntry: {
        companyId,
        status: { in: ['posted', 'reversed'] },
        entryDate: { gte: effectiveFromDate, lte: effectiveToDate },
      },
    };

    const [openingGrouped, periodLinesAll] = await Promise.all([
      prisma.journalEntryLine.groupBy({
        by: ['accountId'],
        where: openingWhere,
        _sum: { debit: true, credit: true },
      }),
      isOpeningOnly
        ? Promise.resolve([] as Array<any>)
        : prisma.journalEntryLine.findMany({
            where: periodWhere,
            include: {
              journalEntry: {
                select: {
                  id: true,
                  journalNumber: true,
                  entryDate: true,
                  entryType: true,
                  description: true,
                  referenceType: true,
                  referenceId: true,
                },
              },
              departmentCenter: { select: { id: true, code: true, name: true } },
              costCenter: { select: { id: true, code: true, name: true } },
            },
            orderBy: [
              { journalEntry: { entryDate: 'asc' } },
              { journalEntry: { journalNumber: 'asc' } },
              { sortOrder: 'asc' },
            ],
          }),
    ]);

    const openingByAccount = new Map<string, { debit: number; credit: number }>();
    for (const row of openingGrouped) {
      openingByAccount.set(row.accountId, {
        debit: Number(row._sum.debit || 0),
        credit: Number(row._sum.credit || 0),
      });
    }

    const linesByAccount: Record<string, typeof periodLinesAll> = {};
    for (const line of periodLinesAll) {
      if (!linesByAccount[line.accountId]) linesByAccount[line.accountId] = [];
      linesByAccount[line.accountId].push(line);
    }

    let grandOpeningDebit = 0;
    let grandOpeningCredit = 0;
    let grandPeriodDebit = 0;
    let grandPeriodCredit = 0;
    let grandClosingBalance = 0;

    const accountsResult = [];

    for (const acc of filteredAccounts) {
      const openingAgg = openingByAccount.get(acc.id);
      const periodLines = linesByAccount[acc.id] || [];
      const hasAnyLines = Boolean(openingAgg) || periodLines.length > 0;

      if (params.departmentCenterId && !hasAnyLines) {
        if (acc.departmentCenterId !== params.departmentCenterId) continue;
      }
      if (params.costCenterId && !hasAnyLines) {
        if (acc.costCenterId !== params.costCenterId) continue;
      }

      const isDebitNormal = acc.normalBalance === 'debit';
      const openingDebit = openingAgg?.debit || 0;
      const openingCredit = openingAgg?.credit || 0;

      let periodDebit = 0;
      let periodCredit = 0;
      for (const l of periodLines) {
        periodDebit += Number(l.debit || 0);
        periodCredit += Number(l.credit || 0);
      }

      const openingBalance = isDebitNormal
        ? openingDebit - openingCredit
        : openingCredit - openingDebit;

      let runningBalance = openingBalance;
      const transactions = periodLines.map(l => {
        const d = Number(l.debit || 0);
        const c = Number(l.credit || 0);
        runningBalance += isDebitNormal ? d - c : c - d;
        const dept = l.departmentCenter || acc.departmentCenter || null;
        const cc = l.costCenter || acc.costCenter || null;

        return {
          id: l.id,
          journalId: l.journalEntry.id,
          entryDate: l.journalEntry.entryDate.toISOString(),
          journalNumber: l.journalEntry.journalNumber,
          entryType: l.journalEntry.entryType,
          description: l.description || l.journalEntry.description || '',
          department: dept ? { code: dept.code, name: dept.name } : null,
          costCenter: cc ? { code: cc.code, name: cc.name } : null,
          debit: d,
          credit: c,
          runningBalance,
        };
      });

      const closingBalance = runningBalance;
      const hasActivity =
        Math.abs(openingBalance) >= 0.005 ||
        Math.abs(periodDebit) >= 0.005 ||
        Math.abs(periodCredit) >= 0.005 ||
        transactions.length > 0;

      if (!params.includeZero && !hasActivity) {
        continue;
      }

      grandOpeningDebit += openingDebit;
      grandOpeningCredit += openingCredit;
      grandPeriodDebit += periodDebit;
      grandPeriodCredit += periodCredit;
      grandClosingBalance += isDebitNormal ? closingBalance : -closingBalance;

      accountsResult.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        accountType: acc.accountType,
        accountSubtype: acc.accountSubtype,
        normalBalance: acc.normalBalance,
        department: acc.departmentCenter ? { code: acc.departmentCenter.code, name: acc.departmentCenter.name } : null,
        costCenter: acc.costCenter ? { code: acc.costCenter.code, name: acc.costCenter.name } : null,
        openingDebit,
        openingCredit,
        openingBalance,
        periodDebit,
        periodCredit,
        closingBalance,
        transactions,
      });
    }

    const totalDebit = grandOpeningDebit + grandPeriodDebit;
    const totalCredit = grandOpeningCredit + grandPeriodCredit;

    return {
      accounts: accountsResult,
      periodLabel,
      effectiveFromDate: effectiveFromDate.toISOString().split('T')[0],
      effectiveToDate: effectiveToDate.toISOString().split('T')[0],
      summary: {
        openingDebit: grandOpeningDebit,
        openingCredit: grandOpeningCredit,
        periodDebit: grandPeriodDebit,
        periodCredit: grandPeriodCredit,
        totalDebit,
        totalCredit,
        isBalanced: Math.abs(totalDebit - totalCredit) < 0.01,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async getProfitAndLoss(companyId: string, params: {
    fromDate: string; toDate: string; propertyId?: string;
    compareFromDate?: string; compareToDate?: string;
  }) {
    const tb = await this.getTrialBalance(companyId, params);
    const income = tb.rows.filter(r => r.accountType === 'income');
    const expense = tb.rows.filter(r => r.accountType === 'expense');
    const totalIncome = income.reduce((s, r) => s + r.netBalance, 0);
    const totalExpense = expense.reduce((s, r) => s + r.netBalance, 0);

    let comparison: any = null;
    if (params.compareFromDate && params.compareToDate) {
      const prevTb = await this.getTrialBalance(companyId, {
        fromDate: params.compareFromDate,
        toDate: params.compareToDate,
        propertyId: params.propertyId,
      });

      const prevBalances: Record<string, number> = {};
      for (const r of prevTb.rows) {
        prevBalances[r.accountId] = r.netBalance;
        prevBalances[r.code] = (prevBalances[r.code] || 0) + r.netBalance;
      }

      const prevIncome = prevTb.rows.filter(r => r.accountType === 'income');
      const prevExpense = prevTb.rows.filter(r => r.accountType === 'expense');
      const prevTotalIncome = prevIncome.reduce((s, r) => s + r.netBalance, 0);
      const prevTotalExpense = prevExpense.reduce((s, r) => s + r.netBalance, 0);

      const withVariance = (rows: typeof income) => rows.map(r => {
        const prevBal = prevBalances[r.accountId] ?? prevBalances[r.code] ?? 0;
        return {
          ...r,
          previousBalance: prevBal,
          variance: r.netBalance - prevBal,
          variancePct: prevBal !== 0
            ? ((r.netBalance - prevBal) / Math.abs(prevBal)) * 100
            : 0,
        };
      });

      comparison = {
        period: { fromDate: params.compareFromDate, toDate: params.compareToDate },
        income: withVariance(income),
        expense: withVariance(expense),
        prevTotalIncome,
        prevTotalExpense,
        prevNetProfit: prevTotalIncome - prevTotalExpense,
      };
    }

    return {
      income,
      expense,
      totalIncome,
      totalExpense,
      netProfit: totalIncome - totalExpense,
      period: { fromDate: params.fromDate, toDate: params.toDate },
      comparison,
      generatedAt: new Date().toISOString(),
    };
  }

  async getBalanceSheet(companyId: string, params: { asOfDate: string; propertyId?: string }) {
    const tb = await this.getTrialBalance(companyId, { toDate: params.asOfDate, propertyId: params.propertyId });
    const assets = tb.rows.filter(r => r.accountType === 'asset');
    const liabilities = tb.rows.filter(r => r.accountType === 'liability');
    const equity = tb.rows.filter(r => r.accountType === 'equity');

    // Add retained earnings from P&L
    const incomeExpenseRows = tb.rows.filter(r => r.accountType === 'income' || r.accountType === 'expense');
    const retainedEarnings = incomeExpenseRows.reduce((s, r) => {
      return s + (r.accountType === 'income' ? r.netBalance : -r.netBalance);
    }, 0);

    const totalAssets = assets.reduce((s, r) => s + r.netBalance, 0);
    const totalLiabilities = liabilities.reduce((s, r) => s + r.netBalance, 0);
    const totalEquity = equity.reduce((s, r) => s + r.netBalance, 0) + retainedEarnings;

    return {
      assets,
      liabilities,
      equity,
      retainedEarnings,
      totalAssets,
      totalLiabilities,
      totalEquity,
      totalLiabilitiesAndEquity: totalLiabilities + totalEquity,
      isBalanced: Math.abs(totalAssets - (totalLiabilities + totalEquity)) < 0.01,
      asOfDate: params.asOfDate,
      generatedAt: new Date().toISOString(),
    };
  }

  async getCashFlow(companyId: string, params: { fromDate: string; toDate: string; propertyId?: string }) {
    // Cash flow using indirect method
    // 1. Net income from P&L
    const pnl = await this.getProfitAndLoss(companyId, params);

    // 2. Fetch ONLY posted journal entries touching cash/bank accounts in the period
    // (avoids hydrating all non-cash invoices, accruals, and depreciation journals into RAM)
    const cashAccountCodes = ['1200', '1210'];  // Cash & Bank accounts
    const where: any = {
      companyId,
      status: { in: ['posted', 'reversed'] },
      entryDate: { gte: new Date(params.fromDate), lte: new Date(params.toDate) },
      lines: {
        some: {
          account: { code: { in: cashAccountCodes } },
          ...(params.propertyId ? { propertyId: params.propertyId } : {}),
        },
      },
    };

    const journals = await prisma.journalEntry.findMany({
      where,
      include: {
        lines: {
          include: { account: { select: { code: true, name: true, accountType: true, accountSubtype: true } } },
        },
      },
    });

    // Operating activities: AR receipts, AR invoices (non-cash AR changes)
    let operatingCashIn = 0;
    let operatingCashOut = 0;
    const operatingItems: Array<{ description: string; amount: number }> = [];

    // Investing activities: fixed asset purchases, disposals
    let investingCashIn = 0;
    let investingCashOut = 0;
    const investingItems: Array<{ description: string; amount: number }> = [];

    // Financing: equity contributions, loan proceeds
    let financingCashIn = 0;
    let financingCashOut = 0;
    const financingItems: Array<{ description: string; amount: number }> = [];

    for (const je of journals) {
      // Find cash lines in this journal (debit to cash = inflow, credit to cash = outflow)
      const cashLines = je.lines.filter(
        l => cashAccountCodes.includes(l.account.code) && (!params.propertyId || l.propertyId === params.propertyId)
      );
      if (cashLines.length === 0) continue;

      const cashInflow = cashLines.reduce((s, l) => s + Number(l.debit), 0);
      const cashOutflow = cashLines.reduce((s, l) => s + Number(l.credit), 0);
      const netCash = cashInflow - cashOutflow;

      const item = { description: je.description, amount: netCash };

      switch (je.entryType) {
        case 'ar_receipt':
        case 'ar_invoice':
        case 'ap_payment':
        case 'ap_invoice':
        case 'manual':
        case 'adjustment':
          if (netCash > 0) operatingCashIn += netCash;
          else operatingCashOut += Math.abs(netCash);
          operatingItems.push(item);
          break;
        case 'depreciation':
          // Depreciation is non-cash, skip
          break;
        case 'bank_recon':
          if (netCash > 0) operatingCashIn += netCash;
          else operatingCashOut += Math.abs(netCash);
          operatingItems.push(item);
          break;
        default:
          // Check if related to fixed assets (investing) or equity (financing)
          const hasFixedAssetLines = je.lines.some(
            l => l.account.accountSubtype === 'fixed_asset' || l.account.accountSubtype === 'Non-Current Assets'
          );
          const hasEquityLines = je.lines.some(l => l.account.accountType === 'equity');

          if (hasFixedAssetLines) {
            if (netCash > 0) investingCashIn += netCash;
            else investingCashOut += Math.abs(netCash);
            investingItems.push(item);
          } else if (hasEquityLines) {
            if (netCash > 0) financingCashIn += netCash;
            else financingCashOut += Math.abs(netCash);
            financingItems.push(item);
          } else {
            if (netCash > 0) operatingCashIn += netCash;
            else operatingCashOut += Math.abs(netCash);
            operatingItems.push(item);
          }
      }
    }

    const netOperating = operatingCashIn - operatingCashOut;
    const netInvesting = investingCashIn - investingCashOut;
    const netFinancing = financingCashIn - financingCashOut;
    const netCashChange = netOperating + netInvesting + netFinancing;

    return {
      period: params,
      netIncome: pnl.netProfit,
      operating: {
        items: operatingItems,
        cashIn: operatingCashIn,
        cashOut: operatingCashOut,
        net: netOperating,
      },
      investing: {
        items: investingItems,
        cashIn: investingCashIn,
        cashOut: investingCashOut,
        net: netInvesting,
      },
      financing: {
        items: financingItems,
        cashIn: financingCashIn,
        cashOut: financingCashOut,
        net: netFinancing,
      },
      netCashChange,
      generatedAt: new Date().toISOString(),
    };
  }
}

export const glReportsService = new GlReportsService();
