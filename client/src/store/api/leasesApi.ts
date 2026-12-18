import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQuery';
import { unitsApi } from './unitsApi';
import { billingApi } from './billingApi';
import { tenantsApi } from './tenantsApi';
import { sequenceApi } from './sequenceApi';


// ─── Types ───────────────────────────────────

export interface LeaseListItem {
  id: string;
  leaseNumber: string;
  status: string;
  startDate: string;
  endDate: string;
  leaseTermMonths: number;
  rentAmount: string;
  currency: string;
  paymentType?: 'fully' | 'partially' | string;
  esignStatus: string;
  daysUntilExpiry: number;
  paymentDueDays?: number | null;
  createdAt: string;
  /** Shop name from the rental agreement, falling back to the unit's shop profile (list endpoint). */
  shopName?: string | null;
  unit:     { id: string; unitNumber: string; unitType: string; areaSqft?: number | null; floorNumber?: number | null; floorLabel?: string | null; status?: string | null; shopProfile?: { brandName: string | null } | null };
  property: { id: string; name: string; addressLine1?: string | null; addressLine2?: string | null; city?: string | null; state?: string | null; postalCode?: string | null; country?: string | null };
  tenant:   { id: string; displayName: string; tenantType: string; firstName: string | null; lastName: string | null; companyName: string | null };
}

export interface LeaseDetail extends LeaseListItem {
  handoverDate: string | null;
  predefinedType: string | null;
  billingCycle: string;
  billingDay: number;
  paymentDueDays: number;
  paymentType?: 'fully' | 'partially' | string;
  partialAmount?: number | null;
  securityDeposit: string;
  depositPaid: boolean;
  depositPaidAt: string | null;
  depositRefunded: boolean;
  depositRefundedAt: string | null;
  escalationType: string | null;
  escalationValue: string | null;
  escalationFrequency: string | null;
  escalationMonth: number | null;
  isRenewed: boolean;
  parentLeaseId: string | null;
  terminationDate: string | null;
  terminationReason: string | null;
  terminationType: string | null;
  earlyTerminationPenalty: string | null;
  esignEnvelopeId: string | null;
  esignCompletedAt: string | null;
  leaseDocumentUrl: string | null;
  workflowInstanceId: string | null;
  notes: string | null;
  specialConditions: string | null;
  clauses: unknown[];
  approvedAt: string | null;
  activatedAt: string | null;
  unit:     { id: string; unitNumber: string; unitType: string; areaSqft: number | null; floorNumber: number | null; floorLabel: string | null; currency: string | null };
  property: {
    id: string;
    name: string;
    currency: string;
    coverImageUrl?: string | null;
    imageUrl?: string | null;
    addressLine1?: string | null;
    addressLine2?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
    phone?: string | null;
    contacts?: Array<{ phone?: string | null; mobile?: string | null; name?: string | null; role?: string | null }>;
  };
  company?: {
    id: string;
    name: string;
    legalName?: string | null;
    phone?: string | null;
    email?: string | null;
    addressLine1?: string | null;
    addressLine2?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
  } | null;
  tenant:   { id: string; displayName: string; firstName: string | null; lastName: string | null; companyName: string | null; tenantType: string; email: string | null; mobile: string | null };
  creator:  { id: string; email: string; profile: { firstName: string; lastName: string } | null } | null;
  approver: { id: string; email: string; profile: { firstName: string; lastName: string } | null } | null;
  amendments: LeaseAmendment[];
  escalationSchedule: EscalationEntry[];
  esignRecipients: EsignRecipient[];
  renewalLeases: { id: string; leaseNumber: string; status: string; startDate: string; endDate: string }[];
  parentLease: { id: string; leaseNumber: string; status: string } | null;
  leaseCharges: {
    id: string;
    amount: string;
    chargeType: { id: string; code: string; name: string; category: string };
  }[];
  contractStartDate?: string | null;
  contractEndDate?: string | null;
  shopName?: string | null;
  companyName?: string | null;
  renterName?: string | null;
  renterAddress?: string | null;
  renterSignedName?: string | null;
  renterNirc?: string | null;
  renterDate?: string | null;
  customerAddress?: string | null;
  customerSignedName?: string | null;
  customerNirc?: string | null;
  customerDate?: string | null;
}

export interface RentalAgreement {
  renterName?: string;
  renterAddress?: string;
  renterSignedName?: string;
  renterNirc?: string;
  renterDate?: string;
  companyName?: string;
  customerAddress?: string;
  customerSignedName?: string;
  customerNirc?: string;
  customerDate?: string;
  contractStartDate?: string;
  contractEndDate?: string;
  shopName?: string;
}

export interface LeaseAmendment {
  id: string;
  leaseId: string;
  amendmentNumber: number;
  amendmentType: string;
  description: string;
  effectiveDate: string;
  newRentAmount: string | null;
  newEndDate: string | null;
  status: string;
  approvedAt: string | null;
  createdAt: string;
  approver: { id: string; email: string; profile: { firstName: string; lastName: string } | null } | null;
}

export interface EscalationEntry {
  id: string;
  effectiveDate: string;
  newRent: string;
  applied: boolean;
  appliedAt: string | null;
}

export interface EsignRecipient {
  id: string;
  recipientType: string;
  name: string;
  email: string;
  status: string;
  signedAt: string | null;
}

export interface LeaseTemplate {
  id: string;
  name: string;
  propertyType: string | null;
  description: string | null;
  defaultTerms: Record<string, unknown>;
  clauses: unknown[];
  isActive: boolean;
  createdAt: string;
}

export interface LeaseClause {
  id: string;
  title: string;
  content: string;
  category: string | null;
  isStandard: boolean;
  isActive: boolean;
  createdAt: string;
}

interface ApiResponse<T> { success: boolean; data: T; }
interface PaginatedResponse<T> {
  success: boolean; data: T[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

// ─── Helpers ─────────────────────────────────

// Lease create/activate/cancel/terminate all change the linked unit's status
// server-side; unitsApi is a separate RTK Query slice, so its cache needs an
// explicit cross-api invalidation to reflect that without a manual refresh.
async function invalidateUnitTagsOnSuccess(
  _arg: unknown,
  { dispatch, queryFulfilled }: { dispatch: (action: unknown) => void; queryFulfilled: Promise<unknown> }
) {
  try {
    await queryFulfilled;
    dispatch(unitsApi.util.invalidateTags(['Units', 'FloorPlan', 'UnitStats']));
    dispatch(billingApi.util.invalidateTags(['BillingSchedules', 'Invoices']));
    dispatch(tenantsApi.util.invalidateTags(['Tenants']));
  } catch {
    // request failed — nothing to invalidate
  }
}

// Activation additionally creates Invoices and updates BillingSchedules server-side.
// Invalidate those caches cross-API so the billing schedule list and invoice list
// reflect the new records immediately without requiring a page reload.
async function invalidateOnActivate(
  _arg: unknown,
  { dispatch, queryFulfilled }: { dispatch: (action: unknown) => void; queryFulfilled: Promise<unknown> }
) {
  try {
    await queryFulfilled;
    dispatch(unitsApi.util.invalidateTags(['Units', 'FloorPlan', 'UnitStats']));
    dispatch(billingApi.util.invalidateTags(['Invoices', 'BillingSchedules']));
    dispatch(tenantsApi.util.invalidateTags(['Tenants']));
    dispatch(sequenceApi.util.invalidateTags([{ type: 'Sequence', id: 'LIST' }]));
  } catch {
    // request failed — nothing to invalidate
  }
}

// ─── API ─────────────────────────────────────


export const leasesApi = createApi({
  reducerPath: 'leasesApi',
  baseQuery: baseQueryWithReauth,
  keepUnusedDataFor: 300,
  tagTypes: ['Leases', 'LeaseAmendments', 'EsignStatus', 'LeaseTemplates', 'LeaseClauses'],
  endpoints: (builder) => ({

    getLeases: builder.query<PaginatedResponse<LeaseListItem>, {
      search?: string; propertyId?: string; unitId?: string; tenantId?: string;
      status?: string; floorNumber?: number; expiringWithinDays?: number;
      page?: number; limit?: number; sort?: string; order?: 'asc' | 'desc';
    }>({
      query: (params) => ({ url: '/leases', params }),
      providesTags: ['Leases'],
    }),

    getLease: builder.query<ApiResponse<LeaseDetail>, string>({
      query: (id) => `/leases/${id}`,
      providesTags: (_, __, id) => [{ type: 'Leases', id }],
    }),

    createLease: builder.mutation<ApiResponse<LeaseDetail>, Record<string, unknown>>({
      query: (body) => ({ url: '/leases', method: 'POST', body }),
      invalidatesTags: ['Leases'],
      onQueryStarted: invalidateOnActivate,
    }),


    updateLease: builder.mutation<ApiResponse<LeaseDetail>, { id: string; data: Record<string, unknown> }>({
      query: ({ id, data }) => ({ url: `/leases/${id}`, method: 'PUT', body: data }),
      invalidatesTags: (_, __, { id }) => [{ type: 'Leases', id }, 'Leases'],
    }),

    deleteLease: builder.mutation<void, string>({
      query: (id) => ({ url: `/leases/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Leases'],
    }),

    submitLease: builder.mutation<ApiResponse<{ leaseId: string; status: string }>, string>({
      query: (id) => ({ url: `/leases/${id}/submit`, method: 'POST' }),
      invalidatesTags: (_, __, id) => [{ type: 'Leases', id }, 'Leases'],
    }),

    activateLease: builder.mutation<ApiResponse<LeaseDetail>, string>({
      query: (id) => ({ url: `/leases/${id}/activate`, method: 'POST' }),
      invalidatesTags: (_, __, id) => [{ type: 'Leases', id }, 'Leases'],
      onQueryStarted: invalidateOnActivate,
    }),

    cancelLease: builder.mutation<ApiResponse<{ leaseId: string; status: string }>, { id: string; reason?: string }>({
      query: ({ id, ...body }) => ({ url: `/leases/${id}/cancel`, method: 'POST', body }),
      invalidatesTags: (_, __, { id }) => [{ type: 'Leases', id }, 'Leases'],
      onQueryStarted: invalidateUnitTagsOnSuccess,
    }),

    getTerminationPreview: builder.query<ApiResponse<{
      isEarly: boolean;
      remainingMonths: number;
      penalty: number;
      breakdown: string;
      policy: {
        enabled: boolean;
        mode: 'formula' | 'fixed' | 'percent';
        maxMonths: number;
        remainingPercent: number;
        fixedAmount: number;
      };
      canAdjust: boolean;
    }>, { id: string; terminationDate: string }>({
      query: ({ id, terminationDate }) => ({
        url: `/leases/${id}/termination-preview`,
        params: { terminationDate },
      }),
      keepUnusedDataFor: 0,
    }),

    terminateLease: builder.mutation<ApiResponse<{ earlyTerminationPenalty: number; penaltyBreakdown: string }>, {
      id: string;
      terminationDate: string;
      reason: string;
      terminateSchedules?: boolean;
      waivePenalty?: boolean;
      penaltyOverride?: number;
      penaltyAdjustReason?: string;
    }>({
      query: ({ id, ...data }) => ({ url: `/leases/${id}/terminate`, method: 'POST', body: data }),
      invalidatesTags: (_, __, { id }) => [{ type: 'Leases', id }, 'Leases'],
      onQueryStarted: invalidateUnitTagsOnSuccess,
    }),

    createRenewal: builder.mutation<ApiResponse<LeaseDetail>, { id: string; startDate: string; endDate: string; billingCycle?: string; rentAmount?: number; securityDeposit?: number; offerExpiresAt?: string }>({
      query: ({ id, ...data }) => ({ url: `/leases/${id}/renewal`, method: 'POST', body: data }),
      invalidatesTags: ['Leases'],
    }),

    acceptRenewal: builder.mutation<ApiResponse<LeaseDetail>, string>({
      query: (id) => ({ url: `/leases/${id}/renewal/accept`, method: 'POST' }),
      invalidatesTags: (_, __, id) => [{ type: 'Leases', id }, 'Leases'],
    }),

    declineRenewal: builder.mutation<ApiResponse<LeaseDetail>, string>({
      query: (id) => ({ url: `/leases/${id}/renewal/decline`, method: 'POST' }),
      invalidatesTags: (_, __, id) => [{ type: 'Leases', id }, 'Leases'],
    }),

    getAmendments: builder.query<ApiResponse<LeaseAmendment[]>, string>({
      query: (leaseId) => `/leases/${leaseId}/amendments`,
      providesTags: (_, __, id) => [{ type: 'LeaseAmendments', id }],
    }),

    createAmendment: builder.mutation<ApiResponse<LeaseAmendment>, { leaseId: string } & Record<string, unknown>>({
      query: ({ leaseId, ...data }) => ({ url: `/leases/${leaseId}/amendments`, method: 'POST', body: data }),
      invalidatesTags: (_, __, { leaseId }) => [{ type: 'LeaseAmendments', id: leaseId }, { type: 'Leases', id: leaseId }],
    }),

    approveAmendment: builder.mutation<ApiResponse<LeaseAmendment>, { leaseId: string; amendmentId: string }>({
      query: ({ leaseId, amendmentId }) => ({ url: `/leases/${leaseId}/amendments/${amendmentId}/approve`, method: 'POST' }),
      invalidatesTags: (_, __, { leaseId }) => [{ type: 'LeaseAmendments', id: leaseId }, { type: 'Leases', id: leaseId }],
    }),

    sendForSigning: builder.mutation<ApiResponse<{ envelopeId: string; status: string }>, { id: string; recipients: { recipientType: string; name: string; email: string }[]; emailSubject?: string }>({
      query: ({ id, ...data }) => ({ url: `/leases/${id}/esign/send`, method: 'POST', body: data }),
      invalidatesTags: (_, __, { id }) => [{ type: 'EsignStatus', id }, { type: 'Leases', id }],
    }),

    getEsignStatus: builder.query<ApiResponse<{ status: string; recipients: EsignRecipient[] }>, string>({
      query: (id) => `/leases/${id}/esign/status`,
      providesTags: (_, __, id) => [{ type: 'EsignStatus', id }],
    }),

    getLeaseTemplates: builder.query<ApiResponse<LeaseTemplate[]>, void>({
      query: () => '/lease-templates',
      providesTags: ['LeaseTemplates'],
    }),

    createLeaseTemplate: builder.mutation<ApiResponse<LeaseTemplate>, Record<string, unknown>>({
      query: (body) => ({ url: '/lease-templates', method: 'POST', body }),
      invalidatesTags: ['LeaseTemplates'],
    }),

    getLeaseFormPrintTemplate: builder.query<
      ApiResponse<{ id?: string; html: string | null; updatedAt: string | null; isCustom: boolean; scope: string }>,
      { propertyId?: string | null } | void
    >({
      query: (arg) => {
        const pid = arg && arg.propertyId ? `?propertyId=${encodeURIComponent(arg.propertyId)}` : '';
        return `/lease-templates/print-form${pid}`;
      },
      providesTags: ['LeaseTemplates'],
    }),

    saveLeaseFormPrintTemplate: builder.mutation<
      ApiResponse<{ id: string; html: string; updatedAt: string; isCustom: boolean; scope: string }>,
      { propertyId?: string | null; html: string }
    >({
      query: (body) => ({ url: '/lease-templates/print-form', method: 'PUT', body }),
      invalidatesTags: ['LeaseTemplates'],
    }),

    resetLeaseFormPrintTemplate: builder.mutation<
      ApiResponse<{ reset: boolean }>,
      { propertyId?: string | null } | void
    >({
      query: (arg) => {
        const pid = arg && arg.propertyId ? `?propertyId=${encodeURIComponent(arg.propertyId)}` : '';
        return { url: `/lease-templates/print-form${pid}`, method: 'DELETE' };
      },
      invalidatesTags: ['LeaseTemplates'],
    }),

    getLeaseClauses: builder.query<ApiResponse<LeaseClause[]>, void>({
      query: () => '/lease-clauses',
      providesTags: ['LeaseClauses'],
    }),

    createLeaseClause: builder.mutation<ApiResponse<LeaseClause>, Record<string, unknown>>({
      query: (body) => ({ url: '/lease-clauses', method: 'POST', body }),
      invalidatesTags: ['LeaseClauses'],
    }),

    deleteLeaseClause: builder.mutation<void, string>({
      query: (id) => ({ url: `/lease-clauses/${id}`, method: 'DELETE' }),
      invalidatesTags: ['LeaseClauses'],
    }),
  }),
});

export const {
  useGetLeasesQuery,
  useLazyGetLeasesQuery,
  useGetLeaseQuery,
  useLazyGetLeaseQuery,
  useCreateLeaseMutation,
  useUpdateLeaseMutation,
  useDeleteLeaseMutation,
  useSubmitLeaseMutation,
  useActivateLeaseMutation,
  useCancelLeaseMutation,
  useGetTerminationPreviewQuery,
  useTerminateLeaseMutation,
  useCreateRenewalMutation,
  useAcceptRenewalMutation,
  useDeclineRenewalMutation,
  useGetAmendmentsQuery,
  useCreateAmendmentMutation,
  useApproveAmendmentMutation,
  useSendForSigningMutation,
  useGetEsignStatusQuery,
  useGetLeaseTemplatesQuery,
  useCreateLeaseTemplateMutation,
  useGetLeaseFormPrintTemplateQuery,
  useLazyGetLeaseFormPrintTemplateQuery,
  useSaveLeaseFormPrintTemplateMutation,
  useResetLeaseFormPrintTemplateMutation,
  useGetLeaseClausesQuery,
  useCreateLeaseClauseMutation,
  useDeleteLeaseClauseMutation,
} = leasesApi;
