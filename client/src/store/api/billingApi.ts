import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQuery';
import { unitsApi } from './unitsApi';
import { sequenceApi } from './sequenceApi';
import { tenantsApi } from './tenantsApi';

// ─── Types ───────────────────────────────────

export interface ChargeCategory {
  id: string;
  propertyId?: string | null;
  code: string;
  description: string | null;
  monthly: boolean;
  isActive: boolean;
  isSystem: boolean;
  chargeTypeCount: number;
}

export interface ChargeType {
  id: string;
  propertyId?: string | null;
  code: string;
  name: string;
  category: string;
  glAccountCode: string | null;
  departmentCenterId?: string | null;
  costCenterId?: string | null;
  departmentCenter?: { id: string; code: string; name: string } | null;
  costCenter?: { id: string; code: string; name: string } | null;
  isTaxable: boolean;
  taxRate: string;
  isSystem: boolean;
  isActive: boolean;
}

export interface ChargeTypeReportRow {
  propertyId: string | null;
  propertyName: string;
  floorNumber: number | null;
  floorLabel: string;
  chargeTypeId: string;
  code: string;
  name: string;
  category: string;
  glAccountCode: string | null;
  departmentCode: string | null;
  costCenterCode: string | null;
  isTaxable: boolean;
  taxRate: number;
  isSystem: boolean;
  isActive: boolean;
  unitCount: number;
  scheduleCount: number;
  meterCount: number;
  totalCount: number;
}

export interface CurrencyRate {
  id: string;
  propertyId: string;
  baseCurrency: string;
  currency: string;
  description: string | null;
  symbol: string | null;
  isBaseCurrency: boolean;
  operator: 'multiply' | 'divide';
  rate: string;
  effectiveDate: string;
  remarks: string | null;
  isActive: boolean;
}

export interface CurrencyRateHistory {
  id: string;
  companyId: string;
  propertyId: string | null;
  currencyRateId: string | null;
  currency: string;
  baseCurrency: string;
  operator: 'multiply' | 'divide';
  oldRate: string | null;
  newRate: string | null;
  action: 'create' | 'update' | 'delete';
  remarks: string | null;
  changedBy: string | null;
  changedAt: string;
  changedByUser: {
    id: string;
    email: string;
    profile: { firstName: string; lastName: string } | null;
  } | null;
}

export interface MeterSetup {
  id: string;
  propertyId: string;
  floorId: string | null;
  meterType: string;
  meterNo: string;
  mainMeterId: string | null;
  horsePower: string | null;
  unitLostPct: string | null;
  category: string;
  chargeTypeId: string | null;
  factor: string | null;
  maintenanceFee: string | null;
  usageType: string | null;
  rate: string | null;
  calculationType: string;
  isActive: boolean;
  property: { id: string; name: string; code: string | null };
  floor: { id: string; floorNumber: number; floorLabel: string } | null;
  chargeType: { id: string; code: string; name: string; category: string } | null;
  mainMeter: { id: string; meterNo: string; meterType: string } | null;
}

export interface MeterSetupHistory {
  id: string;
  meterSetupId: string;
  companyId: string;
  oldRate: string | null;
  newRate: string | null;
  action: string; // "update" | "delete" — not rendered in UI
  changedBy: string;
  changedAt: string;
  changedByUser: {
    id: string;
    email: string;
    profile: { firstName: string; lastName: string } | null;
  };
}


export interface BillingSchedule {
  id: string;
  description: string | null;
  amount: string;
  quantity: string;
  currency: string;
  billingCycle: string;
  billingDay: number;
  paymentDueDays: number;
  startDate: string;
  endDate: string | null;
  nextBillingDate: string | null;
  currentBillStartDate?: string | null;
  currentBillEndDate?: string | null;
  preBillStartDate?: string | null;
  preBillEndDate?: string | null;
  status: string;
  invoiceCount: number;
  isTemporary?: boolean;
  departmentCenterId?: string | null;
  costCenterId?: string | null;
  departmentCenter?: { id: string; code: string; name: string } | null;
  costCenter?: { id: string; code: string; name: string } | null;
  chargeType: {
    id: string;
    code: string;
    name: string;
    category: string;
    glAccountCode?: string | null;
    departmentCenterId?: string | null;
    costCenterId?: string | null;
    departmentCenter?: { id: string; code: string; name: string } | null;
    costCenter?: { id: string; code: string; name: string } | null;
  };
  tenant: { id: string; firstName: string | null; lastName: string | null; companyName: string | null; tenantType: string };
  unit: { id: string; unitNumber: string; floorNumber?: number | null; floorLabel?: string | null } | null;
  property: { id: string; name: string };
  leaseId: string | null;
  lease: { id: string; leaseNumber: string; leaseTermMonths?: number | null; paymentType?: string | null } | null;
}

export interface BillingScheduleReviewRow {
  id: string;
  status: string;
  description: string | null;
  amount: string;
  quantity: string;
  maintenanceFee?: number;
  lineTotal: number;
  currency: string;
  billingCycle: string;
  nextBillingDate: string | null;
  currentBillStartDate?: string | null;
  currentBillEndDate?: string | null;
  preBillStartDate?: string | null;
  preBillEndDate?: string | null;
  isProrated: boolean;
  chargeType: { id: string; code: string; name: string; category: string };
  tenant: { id: string; firstName: string | null; lastName: string | null; companyName: string | null; tenantType: string };
  unit: { id: string; unitNumber: string; floorNumber?: number | null; floorLabel?: string | null } | null;
  property: { id: string; name: string };
  lease: { id: string; leaseNumber: string } | null;
  alreadyInvoicedNumber: string | null;
}

export interface BillingScheduleReviewCategory {
  categoryCode: string;
  categoryName: string;
  activeCount: number;
  confirmedCount: number;
  totalsByCurrency: Record<string, number>;
  schedules: BillingScheduleReviewRow[];
}

export interface BillingScheduleReview {
  asOfDate: string;
  totalSchedules: number;
  activeCount: number;
  confirmedCount: number;
  categories: BillingScheduleReviewCategory[];
}

export interface PendingScheduleCategorySummary {
  categoryCode: string;
  categoryName: string;
  pendingCount: number;
}

export interface PendingScheduleSummary {
  asOfDate: string;
  totalPending: number;
  categories: PendingScheduleCategorySummary[];
}

export interface InvoiceLine {
  id: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  maintenanceFee?: string;
  amount: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
  periodFrom: string | null;
  periodTo: string | null;
  chargeType: {
    id: string;
    code: string;
    name: string;
    category: string;
    glAccountCode?: string | null;
    departmentCenterId?: string | null;
    costCenterId?: string | null;
    departmentCenter?: { id: string; code: string; name: string } | null;
    costCenter?: { id: string; code: string; name: string } | null;
  };
}

export type InvoiceBillType = 'monthly' | 'rental' | 'deposit' | 'other';

export const INVOICE_BILL_TYPE_OPTIONS: Array<{ id: InvoiceBillType; label: string }> = [
  { id: 'monthly', label: 'Monthly Invoice' },
  { id: 'rental', label: 'Rental Invoice' },
  { id: 'deposit', label: 'Deposit Invoice' },
  { id: 'other', label: 'Other' },
];

export const INVOICE_BILL_TYPE_LABELS: Record<string, string> = {
  monthly: 'Monthly Invoice',
  rental: 'Rental Invoice',
  deposit: 'Deposit Invoice',
  other: 'Other',
};

export interface InvoiceListItem {
  id: string;
  invoiceNumber: string;
  secondRef?: string | null;
  invoiceType: string;
  billType?: InvoiceBillType | null;
  status: string;
  invoiceDate: string;
  dueDate: string;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  paidAmount: string;
  penaltyAmount: string;
  currency: string;
  currencyRate?: string | number | null;
  departmentCenterId?: string | null;
  costCenterId?: string | null;
  departmentCenter?: { id: string; code: string; name: string } | null;
  costCenter?: { id: string; code: string; name: string } | null;
  tenant: {
    id: string;
    code?: string | null;
    firstName: string | null;
    lastName: string | null;
    companyName: string | null;
    tenantType: string;
    currency: string | null;
    glAccountCode?: string | null;
  };
  unit: {
    id: string;
    unitNumber: string;
    floorNumber?: number | null;
    floorLabel?: string | null;
    areaSqft?: string | number | null;
  } | null;
  lease?: {
    id: string;
    leaseNumber: string;
    startDate: string;
    endDate: string;
    leaseTermMonths?: number | null;
    rentAmount?: string | number | null;
  } | null;
  property: { id: string; name: string; coverImageUrl?: string | null; imageUrl?: string | null };
  discountAmount?: string;
  periodFrom?: string | null;
  periodTo?: string | null;
  lines?: InvoiceLine[];
  outstandingAmount: number;
  _count: { lines: number };
}

export interface InvoiceDetail extends InvoiceListItem {
  periodFrom: string | null;
  periodTo: string | null;
  discountAmount: string;
  gracePeriodDays: number;
  penaltyAppliedAt: string | null;
  originalInvoiceId: string | null;
  creditReason: string | null;
  notes: string | null;
  voidReason: string | null;
  lines: InvoiceLine[];
  creditNotes: { id: string; invoiceNumber: string; totalAmount: string; status: string }[];
  receiptAllocations: {
    id: string;
    amount: string;
    allocatedAt: string;
    receipt: {
      id: string;
      receiptNumber: string;
      receiptDate: string;
      paymentMethod: string;
      paymentReference: string | null;
      amount: string;
      currency: string;
      status: string;
    };
  }[];
}

export interface BillingDashboardSummary {
  issuedToday: number;
  overdueCount: number;
  totalOverdue: number;
  dueThisWeek: number;
  mtdRevenue: number;
  mtdGrowthPct?: number | null;
  totalInvoices?: number;
  totalOutstanding?: number;
  collectionRate?: number;
  currency: string;
  monthlyTrend?: Array<{ month: string; billed: number; collected: number }>;
  statusBreakdown?: Array<{ status: string; count: number; amount: number }>;
  agingBuckets?: Array<{ bucket: string; count: number; amount: number }>;
  revenueByChargeType?: Array<{ name: string; amount: number; pct: number }>;
  topOverdueTenants?: Array<{
    tenantId: string;
    tenantName: string;
    overdueAmount: number;
    invoiceCount: number;
    maxDaysOverdue: number;
  }>;
  meterSummary?: {
    totalMeters: number;
    activeMeters: number;
    inactiveMeters: number;
    recordedThisMonth: number;
    readingCoveragePct: number;
    totalUtilityUnits: number;
    totalUtilityAmount: number;
    byType: Array<{ key: string; count: number; pct: number }>;
    byCategory: Array<{ key: string; count: number; pct: number }>;
    byUsage: Array<{ key: string; count: number; pct: number }>;
    monthlyUtilityTrend: Array<{ month: string; units: number; amount: number }>;
  };
}

interface ApiResponse<T> { success: boolean; data: T; }
interface PaginatedResponse<T> {
  success: boolean; data: T[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

// ─── API ─────────────────────────────────────

export const billingApi = createApi({
  reducerPath: 'billingApi',
  baseQuery: baseQueryWithReauth,
  keepUnusedDataFor: 300,
  tagTypes: ['Invoices', 'BillingSchedules', 'ChargeCategories', 'ChargeTypes', 'PenaltyConfigs', 'TaxConfigs', 'MeterSetups', 'CurrencyRates'],
  endpoints: (builder) => ({

    // ── Charge Categories ─────────────────
    getChargeCategories: builder.query<ApiResponse<ChargeCategory[]>, { propertyId?: string } | void>({
      query: (params) => ({ url: '/billing/charge-categories', params: params || {} }),
      providesTags: ['ChargeCategories'],
    }),

    createChargeCategory: builder.mutation<ApiResponse<ChargeCategory>, Record<string, unknown>>({
      query: (body) => ({ url: '/billing/charge-categories', method: 'POST', body }),
      invalidatesTags: ['ChargeCategories'],
    }),

    updateChargeCategory: builder.mutation<ApiResponse<ChargeCategory>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/billing/charge-categories/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['ChargeCategories'],
    }),

    deleteChargeCategory: builder.mutation<void, string>({
      query: (id) => ({ url: `/billing/charge-categories/${id}`, method: 'DELETE' }),
      invalidatesTags: ['ChargeCategories'],
    }),

    // ── Charge Types ──────────────────────
    getChargeTypes: builder.query<ApiResponse<ChargeType[]>, { propertyId?: string; floorNumber?: number } | void>({
      query: (params) => ({ url: '/billing/charge-types', params: params || {} }),
      providesTags: ['ChargeTypes'],
    }),

    getChargeTypesReport: builder.query<
      ApiResponse<ChargeTypeReportRow[]>,
      {
        propertyId?: string;
        floorNumber?: number;
        category?: string;
        chargeTypeId?: string;
        taxStatus?: string;
        status?: string;
      } | void
    >({
      query: (params) => ({ url: '/billing/charge-types/report', params: params || {} }),
      providesTags: ['ChargeTypes'],
    }),

    createChargeType: builder.mutation<ApiResponse<ChargeType>, Record<string, unknown>>({
      query: (body) => ({ url: '/billing/charge-types', method: 'POST', body }),
      invalidatesTags: ['ChargeTypes'],
    }),

    updateChargeType: builder.mutation<ApiResponse<ChargeType>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/billing/charge-types/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['ChargeTypes'],
    }),

    // ── Currency Rates ─────────────────────
    getCurrencyRates: builder.query<ApiResponse<CurrencyRate[]>, { propertyId?: string } | void>({
      query: (params) => ({ url: '/billing/currency-rates', params: params || {} }),
      providesTags: ['CurrencyRates'],
    }),

    getCurrencyRateHistory: builder.query<ApiResponse<CurrencyRateHistory[]>, { propertyId?: string; currencyRateId?: string; currency?: string } | void>({
      query: (params) => ({ url: '/billing/currency-rates/history', params: params || {} }),
      providesTags: ['CurrencyRates'],
    }),

    createCurrencyRate: builder.mutation<ApiResponse<CurrencyRate>, Record<string, unknown>>({
      query: (body) => ({ url: '/billing/currency-rates', method: 'POST', body }),
      invalidatesTags: ['CurrencyRates'],
    }),

    updateCurrencyRate: builder.mutation<ApiResponse<CurrencyRate>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/billing/currency-rates/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['CurrencyRates'],
    }),

    deleteCurrencyRate: builder.mutation<void, string>({
      query: (id) => ({ url: `/billing/currency-rates/${id}`, method: 'DELETE' }),
      invalidatesTags: ['CurrencyRates'],
    }),

    // ── Meter Setup ───────────────────────
    getMeterSetups: builder.query<ApiResponse<MeterSetup[]>, { propertyId?: string } | void>({
      query: (params) => ({ url: '/billing/meter-setup', params: params || {} }),
      providesTags: ['MeterSetups'],
    }),

    createMeterSetup: builder.mutation<ApiResponse<MeterSetup>, Record<string, unknown>>({
      query: (body) => ({ url: '/billing/meter-setup', method: 'POST', body }),
      invalidatesTags: ['MeterSetups'],
    }),

    updateMeterSetup: builder.mutation<ApiResponse<MeterSetup>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/billing/meter-setup/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['MeterSetups'],
    }),

    deleteMeterSetup: builder.mutation<void, string>({
      query: (id) => ({ url: `/billing/meter-setup/${id}`, method: 'DELETE' }),
      invalidatesTags: ['MeterSetups'],
    }),

    getMeterSetupHistory: builder.query<ApiResponse<MeterSetupHistory[]>, string>({
      query: (id) => ({ url: `/billing/meter-setup/${id}/history` }),
      providesTags: ['MeterSetups'],
    }),

    // ── Billing Schedules ─────────────────
    getBillingSchedules: builder.query<PaginatedResponse<BillingSchedule>, {
      leaseId?: string; tenantId?: string; propertyId?: string; unitId?: string; floorNumber?: number; status?: string; currency?: string; billingCycle?: string; search?: string; dueAsOf?: string; sortBy?: string; sortOrder?: 'asc' | 'desc'; page?: number; limit?: number;
    }>({
      query: (params) => ({ url: '/billing/schedules', params }),
      providesTags: ['BillingSchedules'],
    }),

    getBillingScheduleReview: builder.query<ApiResponse<BillingScheduleReview>, { asOfDate: string; propertyId?: string; currency?: string; floorNumber?: number }>({
      query: (params) => ({ url: '/billing/schedules/review', params }),
      providesTags: ['BillingSchedules'],
    }),

    getPendingScheduleSummary: builder.query<ApiResponse<PendingScheduleSummary>, { asOfDate: string; propertyId?: string }>({
      query: (params) => ({ url: '/billing/schedules/pending-summary', params }),
      providesTags: ['BillingSchedules'],
    }),

    setBillingScheduleConfirmation: builder.mutation<ApiResponse<{ updatedCount: number; status: string }>, {
      asOfDate: string; action: 'confirm' | 'unconfirm'; propertyId?: string; currency?: string; floorNumber?: number; category?: string; scheduleIds?: string[]; currentBillStartDate?: string; currentBillEndDate?: string;
    }>({
      query: (body) => ({ url: '/billing/schedules/confirm', method: 'POST', body }),
      invalidatesTags: ['BillingSchedules'],
    }),

    createBillingSchedule: builder.mutation<ApiResponse<BillingSchedule>, Record<string, unknown>>({
      query: (body) => ({ url: '/billing/schedules', method: 'POST', body }),
      invalidatesTags: ['BillingSchedules'],
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(unitsApi.util.invalidateTags(['Units', 'UnitStats', 'FloorPlan']));
        } catch {}
      },
    }),

    pauseSchedule: builder.mutation<ApiResponse<BillingSchedule>, string>({
      query: (id) => ({ url: `/billing/schedules/${id}/pause`, method: 'POST' }),
      invalidatesTags: ['BillingSchedules'],
    }),

    resumeSchedule: builder.mutation<ApiResponse<BillingSchedule>, string>({
      query: (id) => ({ url: `/billing/schedules/${id}/resume`, method: 'POST' }),
      invalidatesTags: ['BillingSchedules'],
    }),

    cancelSchedule: builder.mutation<ApiResponse<BillingSchedule>, string>({
      query: (id) => ({ url: `/billing/schedules/${id}/cancel`, method: 'POST' }),
      invalidatesTags: ['BillingSchedules'],
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(unitsApi.util.invalidateTags(['Units', 'UnitStats', 'FloorPlan']));
        } catch {}
      },
    }),

    updateSchedule: builder.mutation<ApiResponse<BillingSchedule>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/billing/schedules/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['BillingSchedules'],
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(unitsApi.util.invalidateTags(['Units', 'UnitStats', 'FloorPlan']));
        } catch {}
      },
    }),

    // ── Invoices ──────────────────────────
    getInvoices: builder.query<PaginatedResponse<InvoiceListItem> & {
      meta: PaginatedResponse<InvoiceListItem>['meta'] & {
        totalsByCurrency?: Record<string, { subtotal: number; tax: number; total: number; paid: number; outstanding: number }>;
      };
    }, {
      tenantId?: string; leaseId?: string; propertyId?: string; status?: string;
      currency?: string; billType?: string;
      startInvoice?: string; endInvoice?: string;
      search?: string; from?: string; to?: string; floor?: string; floorNumber?: number; unitNumber?: string;
      includeLines?: boolean; includeTotals?: boolean;
      sortBy?: string; sortOrder?: 'asc' | 'desc';
      page?: number; limit?: number; all?: boolean;
    }>({
      query: (params) => ({ url: '/invoices', params }),
      providesTags: ['Invoices'],
    }),

    getInvoiceReportFilters: builder.query<ApiResponse<{
      floors: string[];
      units: Array<{
        id?: string;
        unitNumber: string;
        floor: string;
        unitType?: string | null;
        areaSqft?: number | null;
        status?: string | null;
        baseRent?: number | null;
        currency?: string | null;
        propertyName?: string | null;
        shopName?: string | null;
      }>;
      tenantItems: Array<{ id: string; firstName: string; lastName: string }>;
      statuses: string[];
    }>, { propertyId?: string } | void>({
      query: (params) => ({ url: '/invoices/report-filters', params: params || {} }),
      providesTags: ['Invoices'],
    }),

    getInvoice: builder.query<ApiResponse<InvoiceDetail>, string>({
      query: (id) => `/invoices/${id}`,
      providesTags: (_, __, id) => [{ type: 'Invoices', id }],
    }),

    createInvoice: builder.mutation<ApiResponse<InvoiceDetail>, Record<string, unknown>>({
      query: (body) => ({ url: '/invoices', method: 'POST', body }),
      invalidatesTags: ['Invoices', 'BillingSchedules'],
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(sequenceApi.util.invalidateTags([{ type: 'Sequence', id: 'LIST' }]));
          dispatch(tenantsApi.util.invalidateTags(['Tenants']));
        } catch {}
      },
    }),

    updateDraftInvoice: builder.mutation<ApiResponse<InvoiceDetail>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/invoices/${id}`, method: 'PUT', body: data }),
      invalidatesTags: (_, __, { id }) => [{ type: 'Invoices', id }, 'Invoices'],
    }),

    issueInvoice: builder.mutation<ApiResponse<InvoiceDetail>, string>({
      query: (id) => ({ url: `/invoices/${id}/issue`, method: 'POST' }),
      invalidatesTags: (_, __, id) => [{ type: 'Invoices', id }, 'Invoices', 'BillingSchedules'],
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(tenantsApi.util.invalidateTags(['Tenants']));
        } catch {}
      },
    }),

    bulkIssueInvoices: builder.mutation<
      ApiResponse<{ issued: number; issuedIds: string[]; failed: Array<{ id: string; message: string }> }>,
      { invoiceIds: string[] }
    >({
      query: (body) => ({ url: '/invoices/bulk-issue', method: 'POST', body }),
      invalidatesTags: ['Invoices', 'BillingSchedules'],
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(tenantsApi.util.invalidateTags(['Tenants']));
        } catch {}
      },
    }),

    voidInvoice: builder.mutation<ApiResponse<InvoiceDetail>, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/invoices/${id}/void`, method: 'POST', body: { reason } }),
      invalidatesTags: (_, __, { id }) => [{ type: 'Invoices', id }, 'Invoices', 'BillingSchedules'],
    }),

    createCreditNote: builder.mutation<ApiResponse<InvoiceDetail>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/invoices/${id}/credit-note`, method: 'POST', body: data }),
      invalidatesTags: ['Invoices'],
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(sequenceApi.util.invalidateTags([{ type: 'Sequence', id: 'LIST' }]));
        } catch {}
      },
    }),

    getInvoicePdf: builder.query<string, string>({
      query: (id) => ({
        url: `/invoices/${id}/pdf`,
        responseHandler: async (response) => {
          if (!response.ok) {
            const ct = response.headers.get('content-type') || '';
            return ct.includes('application/json') ? response.json() : response.text();
          }
          const blob = await response.blob();
          return URL.createObjectURL(blob);
        },
        cache: 'no-cache',
      }),
    }),

    sendInvoice: builder.mutation<ApiResponse<{ invoiceId: string; status: string; sentTo: string; pdfUrl: string }>, string>({
      query: (id) => ({ url: `/invoices/${id}/send`, method: 'POST' }),
      invalidatesTags: (_, __, id) => [{ type: 'Invoices', id }, 'Invoices'],
    }),

    getBillingDashboardSummary: builder.query<ApiResponse<BillingDashboardSummary>, { propertyId?: string; months?: number } | void>({
      query: (params) => ({ url: '/invoices/dashboard-summary', params: params || {} }),
      providesTags: ['Invoices'],
    }),

    // ── Manual Billing Run ────────────────
    runBilling: builder.mutation<ApiResponse<{ processed: number; generated: number; errors: string[] }>, { propertyId?: string; asOfDate?: string; allowPending?: boolean } | void>({
      query: (body) => ({ url: '/billing/run', method: 'POST', body: body || {} }),
      invalidatesTags: ['Invoices', 'BillingSchedules'],
      async onQueryStarted(_, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(sequenceApi.util.invalidateTags([{ type: 'Sequence', id: 'LIST' }]));
        } catch {}
      },
    }),

    // ── Penalty Configs ───────────────────
    getPenaltyConfigs: builder.query<ApiResponse<any[]>, { propertyId?: string } | void>({
      query: (params) => ({
        url: '/billing/penalty-configs',
        params: params?.propertyId ? { propertyId: params.propertyId } : undefined,
      }),
      providesTags: ['PenaltyConfigs'],
    }),

    createPenaltyConfig: builder.mutation<ApiResponse<any>, Record<string, unknown>>({
      query: (body) => ({ url: '/billing/penalty-configs', method: 'POST', body }),
      invalidatesTags: ['PenaltyConfigs'],
    }),

    // ── Tax Configs ───────────────────────
    getTaxConfigs: builder.query<ApiResponse<any[]>, void>({
      query: () => '/billing/tax-configs',
      providesTags: ['TaxConfigs'],
    }),

    createTaxConfig: builder.mutation<ApiResponse<any>, Record<string, unknown>>({
      query: (body) => ({ url: '/billing/tax-configs', method: 'POST', body }),
      invalidatesTags: ['TaxConfigs'],
    }),
  }),
});

export const {
  useGetChargeCategoriesQuery,
  useCreateChargeCategoryMutation,
  useUpdateChargeCategoryMutation,
  useDeleteChargeCategoryMutation,
  useGetChargeTypesQuery,
  useLazyGetChargeTypesReportQuery,
  useCreateChargeTypeMutation,
  useUpdateChargeTypeMutation,
  useGetCurrencyRatesQuery,
  useGetCurrencyRateHistoryQuery,
  useCreateCurrencyRateMutation,
  useUpdateCurrencyRateMutation,
  useDeleteCurrencyRateMutation,
  useGetBillingSchedulesQuery,
  useGetBillingScheduleReviewQuery,
  useGetPendingScheduleSummaryQuery,
  useSetBillingScheduleConfirmationMutation,
  useCreateBillingScheduleMutation,
  usePauseScheduleMutation,
  useResumeScheduleMutation,
  useCancelScheduleMutation,
  useUpdateScheduleMutation,
  useGetInvoicesQuery,
  useLazyGetInvoicesQuery,
  useGetInvoiceReportFiltersQuery,
  useGetBillingDashboardSummaryQuery,
  useGetInvoiceQuery,
  useCreateInvoiceMutation,
  useUpdateDraftInvoiceMutation,
  useIssueInvoiceMutation,
  useBulkIssueInvoicesMutation,
  useVoidInvoiceMutation,
  useCreateCreditNoteMutation,
  useLazyGetInvoicePdfQuery,
  useSendInvoiceMutation,
  useRunBillingMutation,
  useGetPenaltyConfigsQuery,
  useCreatePenaltyConfigMutation,
  useGetTaxConfigsQuery,
  useCreateTaxConfigMutation,
  useGetMeterSetupsQuery,
  useCreateMeterSetupMutation,
  useUpdateMeterSetupMutation,
  useDeleteMeterSetupMutation,
  useGetMeterSetupHistoryQuery,
} = billingApi;
