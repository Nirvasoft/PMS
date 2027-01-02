import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQuery';

interface DepartmentCenter {
  id: string;
  companyId: string;
  propertyId?: string | null;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
  _count?: { costCenters: number; glAccounts: number };
}

interface CostCenter {
  id: string;
  companyId: string;
  propertyId?: string | null;
  departmentCenterId: string | null;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
  departmentCenter?: { id: string; code: string; name: string } | null;
  _count?: { glAccounts: number };
}

interface GlAccount {
  id: string; companyId: string; propertyId?: string | null; parentId: string | null;
  departmentCenterId?: string | null;
  costCenterId?: string | null;
  code: string; name: string; accountType: string; accountSubtype: string | null;
  normalBalance: string; isControl: boolean; isActive: boolean;
  description: string | null; sortOrder: number;
  departmentCenter?: { id: string; code: string; name: string } | null;
  costCenter?: { id: string; code: string; name: string } | null;
  children?: GlAccount[];
  hasJournal?: boolean;
  hasInvoice?: boolean;
  isLockedByTransaction?: boolean;
  _count?: { journalLines?: number };
}

interface FiscalPeriod {
  id: string; companyId: string; fiscalYear: number; periodNumber: number;
  name: string; startDate: string; endDate: string; status: string;
  closedAt: string | null; closedBy: string | null;
}

interface JournalEntryLine {
  id: string; accountId: string; description: string;
  debit: number; credit: number; sortOrder: number;
  departmentCenterId?: string | null;
  costCenterId?: string | null;
  departmentCenter?: { id: string; code: string; name: string } | null;
  costCenter?: { id: string; code: string; name: string } | null;
  account: {
    id?: string;
    code: string;
    name: string;
    accountType?: string;
    departmentCenterId?: string | null;
    costCenterId?: string | null;
    departmentCenter?: { id: string; code: string; name: string } | null;
    costCenter?: { id: string; code: string; name: string } | null;
  };
}

interface JournalEntry {
  id: string; companyId: string; journalNumber: string;
  entryDate: string; fiscalPeriodId: string; entryType: string;
  description: string; status: string; totalDebit: number; totalCredit: number;
  isReversal: boolean; reversalOfId: string | null; reversedById: string | null;
  createdBy: string; createdAt: string;
  lines: JournalEntryLine[];
  fiscalPeriod?: { name: string } | FiscalPeriod;
}

interface TrialBalanceRow {
  accountId: string; code: string; name: string;
  accountType: string; accountSubtype: string | null; normalBalance: string;
  totalDebit: number; totalCredit: number; netBalance: number;
}

interface TrialBalance {
  rows: TrialBalanceRow[];
  summary: { totalDebit: number; totalCredit: number; isBalanced: boolean };
  generatedAt: string;
}

interface DetailedTrialTransaction {
  id: string;
  journalId: string;
  entryDate: string;
  journalNumber: string;
  entryType: string;
  description: string;
  department: { code: string; name: string } | null;
  costCenter: { code: string; name: string } | null;
  debit: number;
  credit: number;
  runningBalance: number;
}

interface DetailedTrialAccount {
  accountId: string;
  code: string;
  name: string;
  accountType: string;
  accountSubtype: string | null;
  normalBalance: string;
  department: { code: string; name: string } | null;
  costCenter: { code: string; name: string } | null;
  openingDebit: number;
  openingCredit: number;
  openingBalance: number;
  periodDebit: number;
  periodCredit: number;
  closingBalance: number;
  transactions: DetailedTrialTransaction[];
}

interface DetailedTrialBalance {
  accounts: DetailedTrialAccount[];
  periodLabel: string;
  effectiveFromDate: string;
  effectiveToDate: string;
  summary: {
    openingDebit: number;
    openingCredit: number;
    periodDebit: number;
    periodCredit: number;
    totalDebit: number;
    totalCredit: number;
    isBalanced: boolean;
  };
  generatedAt: string;
}

interface DetailedTrialParams {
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
}

interface PnL {
  income: TrialBalanceRow[]; expense: TrialBalanceRow[];
  totalIncome: number; totalExpense: number; netProfit: number;
  period: { fromDate: string; toDate: string }; generatedAt: string;
}

interface BalanceSheet {
  assets: TrialBalanceRow[]; liabilities: TrialBalanceRow[]; equity: TrialBalanceRow[];
  retainedEarnings: number; totalAssets: number; totalLiabilities: number;
  totalEquity: number; totalLiabilitiesAndEquity: number; isBalanced: boolean;
  asOfDate: string; generatedAt: string;
}

interface CashFlowSection {
  items: Array<{ description: string; amount: number }>;
  cashIn: number; cashOut: number; net: number;
}

interface CashFlow {
  period: { fromDate: string; toDate: string };
  netIncome: number;
  operating: CashFlowSection;
  investing: CashFlowSection;
  financing: CashFlowSection;
  netCashChange: number;
  generatedAt: string;
}

interface PaymentMethod {
  id: string;
  companyId: string;
  propertyId?: string | null;
  code: string;
  name: string;
  glAccountCode: string | null;
  externalRef?: string;
  departmentCenterId?: string | null;
  costCenterId?: string | null;
  departmentCenter?: { id: string; code: string; name: string } | null;
  costCenter?: { id: string; code: string; name: string } | null;
  isActive: boolean;
  isSystem: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export const glApi = createApi({
  reducerPath: 'glApi',
  baseQuery: baseQueryWithReauth,
  keepUnusedDataFor: 300,
  tagTypes: ['GlAccounts', 'DepartmentCenters', 'CostCenters', 'PaymentMethods', 'FiscalPeriods', 'JournalEntries', 'TrialBalance', 'PnL', 'BalanceSheet', 'CashFlow'],
  endpoints: (b) => ({
    // ── Department Centers ─────────
    getDepartmentCenters: b.query<DepartmentCenter[], { propertyId?: string; isActive?: boolean; search?: string } | void>({
      query: (params) => ({ url: '/gl/department-centers', params: (params || {}) as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['DepartmentCenters'],
    }),
    createDepartmentCenter: b.mutation<DepartmentCenter, Partial<DepartmentCenter>>({
      query: (body) => ({ url: '/gl/department-centers', method: 'POST', body }),
      invalidatesTags: ['DepartmentCenters', 'CostCenters', 'GlAccounts'],
    }),
    updateDepartmentCenter: b.mutation<DepartmentCenter, { id: string; data: Partial<DepartmentCenter> }>({
      query: ({ id, data }) => ({ url: `/gl/department-centers/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['DepartmentCenters', 'CostCenters', 'GlAccounts'],
    }),
    deleteDepartmentCenter: b.mutation<{ deleted: boolean }, string>({
      query: (id) => ({ url: `/gl/department-centers/${id}`, method: 'DELETE' }),
      invalidatesTags: ['DepartmentCenters', 'CostCenters', 'GlAccounts'],
    }),

    // ── Cost Centers ───────────────
    getCostCenters: b.query<CostCenter[], { propertyId?: string; isActive?: boolean; departmentCenterId?: string; search?: string } | void>({
      query: (params) => ({ url: '/gl/cost-centers', params: (params || {}) as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['CostCenters'],
    }),
    createCostCenter: b.mutation<CostCenter, Partial<CostCenter>>({
      query: (body) => ({ url: '/gl/cost-centers', method: 'POST', body }),
      invalidatesTags: ['CostCenters', 'DepartmentCenters', 'GlAccounts'],
    }),
    updateCostCenter: b.mutation<CostCenter, { id: string; data: Partial<CostCenter> }>({
      query: ({ id, data }) => ({ url: `/gl/cost-centers/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['CostCenters', 'DepartmentCenters', 'GlAccounts'],
    }),
    deleteCostCenter: b.mutation<{ deleted: boolean }, string>({
      query: (id) => ({ url: `/gl/cost-centers/${id}`, method: 'DELETE' }),
      invalidatesTags: ['CostCenters', 'DepartmentCenters', 'GlAccounts'],
    }),

    // ── Payment Methods ────────────
    getPaymentMethods: b.query<PaymentMethod[], { propertyId?: string; isActive?: boolean; search?: string } | void>({
      query: (params) => ({ url: '/gl/payment-methods', params: (params || {}) as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['PaymentMethods'],
    }),
    createPaymentMethod: b.mutation<PaymentMethod, Record<string, unknown>>({
      query: (body) => ({ url: '/gl/payment-methods', method: 'POST', body }),
      invalidatesTags: ['PaymentMethods'],
    }),
    updatePaymentMethod: b.mutation<PaymentMethod, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/gl/payment-methods/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['PaymentMethods'],
    }),
    deletePaymentMethod: b.mutation<{ deleted: boolean }, string>({
      query: (id) => ({ url: `/gl/payment-methods/${id}`, method: 'DELETE' }),
      invalidatesTags: ['PaymentMethods'],
    }),

    // ── Chart of Accounts ──────────
    getGlAccounts: b.query<GlAccount[], { propertyId?: string; accountType?: string; tree?: boolean } | void>({
      query: (params) => ({ url: '/gl/accounts', params: (params || {}) as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['GlAccounts'],
    }),
    createGlAccount: b.mutation<GlAccount, Partial<GlAccount>>({
      query: (body) => ({ url: '/gl/accounts', method: 'POST', body }),
      invalidatesTags: ['GlAccounts', 'DepartmentCenters', 'CostCenters'],
    }),
    updateGlAccount: b.mutation<GlAccount, { id: string; data: Partial<GlAccount> }>({
      query: ({ id, data }) => ({ url: `/gl/accounts/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['GlAccounts', 'DepartmentCenters', 'CostCenters'],
    }),

    // ── Fiscal Periods ─────────────
    getFiscalPeriods: b.query<FiscalPeriod[], void>({
      query: () => '/gl/fiscal-periods',
      transformResponse: (r: any) => r.data,
      providesTags: ['FiscalPeriods'],
    }),
    createFiscalPeriod: b.mutation<FiscalPeriod, any>({
      query: (body) => ({ url: '/gl/fiscal-periods', method: 'POST', body }),
      invalidatesTags: ['FiscalPeriods'],
    }),
    generateFiscalYear: b.mutation<{ created: number }, number>({
      query: (year) => ({ url: '/gl/fiscal-periods/generate', method: 'POST', body: { year } }),
      invalidatesTags: ['FiscalPeriods'],
    }),
    closeFiscalPeriod: b.mutation<FiscalPeriod, string>({
      query: (id) => ({ url: `/gl/fiscal-periods/${id}/close`, method: 'POST' }),
      invalidatesTags: ['FiscalPeriods'],
    }),
    reopenFiscalPeriod: b.mutation<FiscalPeriod, string>({
      query: (id) => ({ url: `/gl/fiscal-periods/${id}/reopen`, method: 'POST' }),
      invalidatesTags: ['FiscalPeriods'],
    }),

    // ── Journal Entries ────────────
    getJournalEntries: b.query<{ data: JournalEntry[]; meta: any }, Record<string, any>>({
      query: (params) => ({ url: '/gl/journal-entries', params }),
      transformResponse: (r: any) => ({ data: r.data, meta: r.meta }),
      providesTags: ['JournalEntries'],
    }),
    getJournalEntry: b.query<JournalEntry, string>({
      query: (id) => `/gl/journal-entries/${id}`,
      transformResponse: (r: any) => r.data,
    }),
    createJournalEntry: b.mutation<JournalEntry, any>({
      query: (body) => ({ url: '/gl/journal-entries', method: 'POST', body }),
      invalidatesTags: ['JournalEntries'],
    }),
    postJournalEntry: b.mutation<JournalEntry, string>({
      query: (id) => ({ url: `/gl/journal-entries/${id}/post`, method: 'POST' }),
      invalidatesTags: ['JournalEntries', 'TrialBalance', 'PnL', 'BalanceSheet'],
    }),
    reverseJournalEntry: b.mutation<JournalEntry, string>({
      query: (id) => ({ url: `/gl/journal-entries/${id}/reverse`, method: 'POST' }),
      invalidatesTags: ['JournalEntries', 'TrialBalance', 'PnL', 'BalanceSheet'],
    }),

    // ── Reports ────────────────────
    getTrialBalance: b.query<TrialBalance, { fromDate?: string; toDate?: string; propertyId?: string }>({
      query: (params) => ({ url: '/gl/trial-balance', params: params as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['TrialBalance'],
    }),
    getDetailedTrialBalance: b.query<DetailedTrialBalance, DetailedTrialParams>({
      query: (params) => ({ url: '/gl/detailed-trial-balance', params: params as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['TrialBalance'],
    }),
    getPnL: b.query<PnL, { fromDate?: string; toDate?: string; propertyId?: string; compareFromDate?: string; compareToDate?: string }>({
      query: (params) => ({ url: '/gl/reports/pnl', params: params as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['PnL'],
    }),
    getBalanceSheet: b.query<BalanceSheet, { asOfDate?: string; propertyId?: string }>({
      query: (params) => ({ url: '/gl/reports/balance-sheet', params: params as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['BalanceSheet'],
    }),
    getCashFlow: b.query<CashFlow, { fromDate?: string; toDate?: string; propertyId?: string }>({
      query: (params) => ({ url: '/gl/reports/cash-flow', params: params as any }),
      transformResponse: (r: any) => r.data,
      providesTags: ['CashFlow'],
    }),
    exportGlExcel: b.mutation<Blob, string>({
      query: (rawUrl) => ({
        url: rawUrl.replace(/^\/api\/v1/, ''),
        responseHandler: async (response) => {
          if (!response.ok) {
            const ct = response.headers.get('content-type') || '';
            return ct.includes('application/json') ? response.json() : response.text();
          }
          return response.blob();
        },
      }),
    }),
  }),
});

export const {
  useGetDepartmentCentersQuery, useCreateDepartmentCenterMutation, useUpdateDepartmentCenterMutation, useDeleteDepartmentCenterMutation,
  useGetCostCentersQuery, useCreateCostCenterMutation, useUpdateCostCenterMutation, useDeleteCostCenterMutation,
  useGetPaymentMethodsQuery, useCreatePaymentMethodMutation, useUpdatePaymentMethodMutation, useDeletePaymentMethodMutation,
  useGetGlAccountsQuery, useCreateGlAccountMutation, useUpdateGlAccountMutation,
  useGetFiscalPeriodsQuery, useCreateFiscalPeriodMutation, useGenerateFiscalYearMutation,
  useCloseFiscalPeriodMutation, useReopenFiscalPeriodMutation,
  useGetJournalEntriesQuery, useGetJournalEntryQuery,
  useCreateJournalEntryMutation, usePostJournalEntryMutation, useReverseJournalEntryMutation,
  useGetTrialBalanceQuery, useGetDetailedTrialBalanceQuery, useLazyGetDetailedTrialBalanceQuery,
  useGetPnLQuery, useGetBalanceSheetQuery, useGetCashFlowQuery, useExportGlExcelMutation,
} = glApi;

export type {
  DepartmentCenter, CostCenter, PaymentMethod, GlAccount, FiscalPeriod, JournalEntry, JournalEntryLine,
  TrialBalanceRow, TrialBalance, DetailedTrialTransaction, DetailedTrialAccount, DetailedTrialBalance, DetailedTrialParams,
  PnL, BalanceSheet, CashFlow,
};
