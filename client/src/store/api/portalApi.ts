import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQuery';

// ── Types ────────────────────────────────────

export interface PortalResident {
  id: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  residentType: string;
}

export interface PortalUnit {
  id: string;
  unitNumber: string;
  unitType: string;
  floorNumber: number | null;
}

export interface PortalProperty {
  id: string;
  name: string;
  address: string;
  coverImageUrl: string | null;
  contacts: { role: string; name: string; phone: string }[];
}

export interface PortalLease {
  id: string;
  leaseNumber: string;
  startDate: string;
  endDate: string;
  rentAmount: number;
  currency: string;
  daysUntilExpiry: number | null;
  status: string;
}

export interface InvoiceSummary {
  outstanding: number;
  overdueCount: number;
  paidThisMonth: number;
  nextDueDate: string | null;
}

export interface PortalTicket {
  id: string;
  ticketNumber: string;
  title: string;
  status: string;
  priority: string;
  createdAt: string;
}

export interface PortalUnitOption {
  unitId: string;
  unitNumber: string;
  unitType: string;
  floorNumber: number | null;
  propertyId: string;
  propertyName: string;
  leaseId: string | null;
  leaseNumber: string | null;
  leaseStatus: string | null;
}

export interface PortalDashboardBranding {
  portalTitle?: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  welcomeMessage: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
  showOnlinePayment: boolean;
  showMaintenance: boolean;
  showShop?: boolean;
  showVisitors?: boolean;
  showCommunity: boolean;
  showBookings: boolean;
  showMoveRequests?: boolean;
  showResidents?: boolean;
  showKyc?: boolean;
}

export interface PortalDashboardData {
  resident: PortalResident;
  unit: PortalUnit;
  units?: PortalUnitOption[];
  property: PortalProperty;
  lease: PortalLease | null;
  invoiceSummary: InvoiceSummary;
  openTickets: PortalTicket[];
  recentAnnouncements: any[];
  quickActions: QuickAction[];
  branding?: PortalDashboardBranding;
}

export interface QuickAction {
  id: string;
  label: string;
  icon?: string;
  actionType: string;
  actionUrl?: string;
  sortOrder: number;
  isActive?: boolean;
  propertyId?: string;
  property?: { id: string; name: string };
}

export interface PortalInvoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  description: string;
  totalAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  currency: string;
  status: string;
  lines: { description: string; amount: number }[];
}

export interface PortalReceipt {
  id: string;
  receiptNumber: string;
  receiptDate: string;
  amount: number;
  currency: string;
  paymentMethod: string;
  allocations: { invoiceNumber: string; amount: number }[];
}

export interface PortalResidentFull {
  id: string;
  firstName: string;
  lastName: string;
  residentType: string;
  relationship: string | null;
  mobile: string | null;
  email: string | null;
  avatarUrl: string | null;
  hasPortalAccess: boolean;
  moveInDate: string | null;
  vehiclePlate: string | null;
  dateOfBirth: string | null;
  idType: string | null;
  notes: string | null;
  createdAt: string;
}

export interface PortalLeaseDetail {
  id: string;
  leaseNumber: string;
  status: string;
  startDate: string;
  endDate: string;
  rentAmount: number;
  currency: string;
  billingCycle: string;
  securityDeposit: number;
  depositPaid: boolean;
  escalationType: string | null;
  escalationValue: number | null;
  escalationFrequency: string | null;
  esignStatus: string;
  specialConditions: string | null;
  clauses: any;
  escalationSchedule: any[];
  property: { name: string; code: string | null };
  unit: { unitNumber: string };
}

export interface PortalProfile {
  resident: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    mobile: string | null;
    avatarUrl: string | null;
    vehiclePlate: string | null;
    residentType: string;
  };
  profile: {
    timezone: string;
    locale: string;
  } | null;
}

export interface PortalUtilityMonth {
  month: string;
  label: string;
  electricityUnits: number;
  electricityCost: number;
  waterUnits: number;
  waterCost: number;
  otherUnits: number;
  otherCost: number;
  totalCost: number;
}

export interface PortalUtilityUsageData {
  unitNumber: string;
  currency: string;
  monthly: PortalUtilityMonth[];
  summary: {
    latestMonth: string | null;
    electricity: { currentUnits: number; prevUnits: number; pctChange: number | null; currentCost: number };
    water: { currentUnits: number; prevUnits: number; pctChange: number | null; currentCost: number };
    totalCurrentCost: number;
    totalPrevCost: number;
    totalPctChange: number | null;
  };
  meters: Array<{ meterNo: string; bucket: string; category: string; lastReading: number | null; rate: number | null }>;
  recentReadings: Array<{
    id: string;
    meterNo: string;
    bucket: 'electricity' | 'water' | 'other';
    category: string;
    period: string;
    startUnit: number;
    endUnit: number;
    usage: number;
    rate: number;
    cost: number;
  }>;
}

export interface PortalPaymentProof {
  id: string;
  invoiceId: string;
  invoiceNumber?: string;
  currency?: string;
  invoiceTotal?: number;
  tenantId?: string;
  tenantName?: string;
  paymentMethod: string;
  amount: number;
  referenceNo?: string | null;
  notes?: string | null;
  slipUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface PortalAppMonitorItem {
  residentId: string;
  tenantId: string | null;
  userId: string | null;
  tenantName: string;
  email: string;
  propertyName: string;
  unitNumber: string;
  floorNumber?: number | null;
  isInstalled: boolean;
  installedAt: string | null;
  platform: 'android' | 'ios' | 'desktop' | 'web' | string;
  lastSeenAt: string | null;
  activeMinutes: number;
  sessionCount: number;
  isOnline: boolean;
  pushEnabled: boolean;
  pushDeviceCount: number;
}

export interface PortalAppMonitorData {
  summary: {
    totalPortalUsers: number;
    installedCount: number;
    onlineNowCount: number;
    pushEnabledCount: number;
    totalActiveMinutes: number;
  };
  items: PortalAppMonitorItem[];
}

export interface PortalShopProfileData {
  shopNumber: string | null;
  brandName: string | null;
  tradeCategory: string | null;
  tradeSubcategory: string | null;
  description: string | null;
  openingHours: string | null;
  contactPhone: string | null;
  viberNumber: string | null;
  facebookUrl: string | null;
  isAnchor: boolean;
  updatedAt: string | null;
}

export interface PortalShopProfileRequest {
  id: string;
  unitId: string;
  propertyId: string;
  brandName: string | null;
  tradeCategory: string | null;
  tradeSubcategory: string | null;
  description: string | null;
  openingHours: string | null;
  contactPhone: string | null;
  viberNumber: string | null;
  facebookUrl: string | null;
  photoDataUrl: string | null;
  photoFilename: string | null;
  removePhoto: boolean;
  status: 'pending' | 'approved' | 'rejected' | string;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PortalShopUnitItem {
  unitId: string;
  unitNumber: string;
  floorLabel: string | null;
  floorNumber: number | null;
  areaSqft: number | null;
  unitStatus: string;
  propertyId: string;
  propertyName: string;
  leaseId: string | null;
  leaseNumber: string | null;
  placedOnMap?: boolean;
  photoUrl: string | null;
  profile: PortalShopProfileData | null;
  pendingRequest: PortalShopProfileRequest | null;
  latestRequest: PortalShopProfileRequest | null;
}

export interface PortalShopProfilesResponse {
  totalUnits: number;
  units: PortalShopUnitItem[];
}

// ── API ──────────────────────────────────────

export const portalApi = createApi({
  reducerPath: 'portalApi',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['PortalDashboard', 'PortalInvoices', 'PortalMaintenance', 'PortalResidents', 'PortalLease', 'PortalProfile', 'PortalKyc', 'QuickActions', 'AccessCards', 'Branding', 'PortalPaymentProofs', 'PortalShopProfiles'],
  endpoints: (builder) => ({
    // ── Portal Phone Push Notifications (PWA Web Push) ──
    getPortalPushVapidKey: builder.query<{ publicKey: string; enabled: boolean }, void>({
      query: () => '/portal/push/vapid-key',
      transformResponse: (r: any) => r.data,
    }),

    subscribePortalPush: builder.mutation<{ subscribed: boolean }, { endpoint: string; keys: { p256dh: string; auth: string } }>({
      query: (body) => ({ url: '/portal/push/subscribe', method: 'POST', body }),
      transformResponse: (r: any) => r.data,
    }),

    // Dashboard
    getPortalDashboard: builder.query<PortalDashboardData, { unitId?: string } | void>({
      query: (arg) => ({
        url: '/portal/dashboard',
        params: arg?.unitId ? { unitId: arg.unitId } : undefined,
      }),
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalDashboard'],
    }),

    // Tenant Self-Service Shop Profiles
    getPortalShopProfiles: builder.query<PortalShopProfilesResponse, { unitId?: string } | void>({
      query: (arg) => ({
        url: '/portal/shop-profiles',
        params: arg?.unitId ? { unitId: arg.unitId } : undefined,
      }),
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalShopProfiles'],
    }),

    submitPortalShopProfileRequest: builder.mutation<
      PortalShopProfileRequest,
      { unitId: string; formData: FormData }
    >({
      query: ({ unitId, formData }) => ({
        url: `/portal/shop-profiles/${unitId}/request`,
        method: 'POST',
        body: formData,
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['PortalShopProfiles'],
    }),

    cancelPortalShopProfileRequest: builder.mutation<{ deleted: boolean; id: string }, string>({
      query: (requestId) => ({
        url: `/portal/shop-profiles/requests/${requestId}`,
        method: 'DELETE',
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['PortalShopProfiles'],
    }),

    // #1 Monthly Utility Meter Usage Chart
    getPortalUtilityUsage: builder.query<PortalUtilityUsageData, void>({
      query: () => '/portal/utilities/usage',
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalDashboard'],
    }),

    // #2 Payment Slip Proofs (KBZPay / WavePay / Bank Transfer)
    getPortalPaymentProofs: builder.query<PortalPaymentProof[], void>({
      query: () => '/portal/payment-proofs',
      transformResponse: (r: any) => r.data ?? [],
      providesTags: ['PortalPaymentProofs'],
    }),

    submitPortalPaymentProof: builder.mutation<
      PortalPaymentProof,
      { invoiceId: string; formData: FormData }
    >({
      query: ({ invoiceId, formData }) => ({
        url: `/portal/invoices/${invoiceId}/payment-proof`,
        method: 'POST',
        body: formData,
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['PortalPaymentProofs', 'PortalInvoices'],
    }),

    getAdminPaymentProofs: builder.query<PortalPaymentProof[], { status?: string } | void>({
      query: (params) => ({ url: '/admin/portal/payment-proofs', params: params || {} }),
      transformResponse: (r: any) => r.data ?? [],
      providesTags: ['PortalPaymentProofs'],
    }),

    reviewAdminPaymentProof: builder.mutation<
      { id: string; status: string; reviewNote: string | null },
      { id: string; action: 'approve' | 'reject'; reviewNote?: string }
    >({
      query: ({ id, ...body }) => ({
        url: `/admin/portal/payment-proofs/${id}/review`,
        method: 'POST',
        body,
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['PortalPaymentProofs'],
    }),

    // Tenant Portal App Install & Activity Heartbeat + Admin Monitor
    sendPortalAppHeartbeat: builder.mutation<
      { recorded: boolean },
      { isInstalled: boolean; platform: string; deltaSeconds: number; isNewSession?: boolean }
    >({
      query: (body) => ({ url: '/portal/app/heartbeat', method: 'POST', body }),
      transformResponse: (r: any) => r.data,
    }),

    getAdminPortalAppMonitor: builder.query<PortalAppMonitorData, { propertyId?: string } | void>({
      query: (params) => ({ url: '/admin/portal/analytics/app-monitor', params: params || {} }),
      transformResponse: (r: any) => r.data,
    }),

    sendAdminPortalPush: builder.mutation<
      {
        targetCount: number;
        deviceCount?: number;
        pushSentCount: number;
        pushFailedCount?: number;
        lastPushError?: string | null;
      },
      {
        targetType: 'all' | 'floor' | 'tenant';
        propertyId?: string;
        floorNumber?: number;
        tenantId?: string;
        userId?: string;
        userIds?: string[];
        title: string;
        body: string;
      }
    >({
      query: (body) => ({ url: '/admin/portal/analytics/send-push', method: 'POST', body }),
      transformResponse: (r: any) => r.data,
    }),

    // Invoices
    getPortalInvoices: builder.query<{ data: PortalInvoice[]; meta: any }, { status?: string; page?: number; limit?: number; unitId?: string }>({
      query: (params) => ({ url: '/portal/invoices', params }),
      transformResponse: (r: any) => ({ data: r.data, meta: r.meta }),
      providesTags: ['PortalInvoices'],
    }),

    getPortalInvoicePdf: builder.query<string, string>({
      query: (id) => ({
        url: `/portal/invoices/${id}/pdf`,
        responseHandler: async (response) => {
          if (!response.ok) {
            const ct = response.headers.get('content-type') || '';
            return ct.includes('application/json') ? response.json() : response.text();
          }
          const blob = await response.blob();
          return URL.createObjectURL(blob);
        },
      }),
    }),

    // Payment History
    getPortalPaymentHistory: builder.query<PortalReceipt[], void>({
      query: () => '/portal/payments/history',
      transformResponse: (r: any) => r.data,
    }),

    // Pay Invoice (Stripe Checkout)
    payPortalInvoice: builder.mutation<
      { checkoutUrl: string; sessionId: string; amount: number; currency: string },
      { invoiceId: string; returnUrl: string }
    >({
      query: ({ invoiceId, returnUrl }) => ({
        url: `/portal/invoices/${invoiceId}/pay`,
        method: 'POST',
        body: { returnUrl },
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['PortalInvoices', 'PortalDashboard'],
    }),

    // Lease
    getPortalLease: builder.query<PortalLeaseDetail, { unitId?: string } | void>({
      query: (arg) => ({
        url: '/portal/lease',
        params: arg?.unitId ? { unitId: arg.unitId } : undefined,
      }),
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalLease'],
    }),

    // Lease Documents
    getPortalLeaseDocuments: builder.query<any[], { unitId?: string } | void>({
      query: (arg) => ({
        url: '/portal/lease/documents',
        params: arg?.unitId ? { unitId: arg.unitId } : undefined,
      }),
      transformResponse: (r: any) => r.data,
    }),

    // Maintenance
    getPortalMaintenanceTickets: builder.query<any[], { unitId?: string } | void>({
      query: (arg) => ({
        url: '/portal/maintenance',
        params: arg?.unitId ? { unitId: arg.unitId } : undefined,
      }),
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalMaintenance'],
    }),

    getPortalMaintenanceTicket: builder.query<any, string>({
      query: (id) => `/portal/maintenance/${id}`,
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalMaintenance'],
    }),

    submitPortalMaintenance: builder.mutation<any, {
      title: string; description: string; categoryId?: string; priority?: string;
      locationDetail?: string; requiresAccess?: boolean; unitId?: string;
    }>({
      query: (body) => ({ url: '/portal/maintenance', method: 'POST', body }),
      invalidatesTags: ['PortalDashboard', 'PortalMaintenance'],
    }),

    ratePortalTicket: builder.mutation<any, { id: string; rating: number; comment?: string }>({
      query: ({ id, ...body }) => ({ url: `/portal/maintenance/${id}/rate`, method: 'POST', body }),
      invalidatesTags: ['PortalMaintenance'],
    }),

    // Residents
    getPortalResidents: builder.query<PortalResidentFull[], void>({
      query: () => '/portal/residents',
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalResidents'],
    }),

    addPortalResident: builder.mutation<any, {
      firstName: string; lastName: string; residentType?: string; relationship?: string;
      dateOfBirth?: string; idType?: string; idNumber?: string; mobile?: string;
      email?: string; vehiclePlate?: string; moveInDate?: string; notes?: string;
    }>({
      query: (body) => ({ url: '/portal/residents', method: 'POST', body }),
      invalidatesTags: ['PortalResidents'],
    }),

    updatePortalResident: builder.mutation<any, { id: string; [key: string]: any }>({
      query: ({ id, ...body }) => ({ url: `/portal/residents/${id}`, method: 'PUT', body }),
      invalidatesTags: ['PortalResidents'],
    }),

    removePortalResident: builder.mutation<any, string>({
      query: (id) => ({ url: `/portal/residents/${id}`, method: 'DELETE' }),
      invalidatesTags: ['PortalResidents'],
    }),

    // Invite Resident to Portal
    inviteResidentToPortal: builder.mutation<
      { inviteUrl: string; email: string; expiresAt: string; residentName: string },
      { residentId: string; email: string }
    >({
      query: ({ residentId, email }) => ({
        url: `/portal/residents/${residentId}/invite-portal`,
        method: 'POST',
        body: { email },
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['PortalResidents'],
    }),

    // Profile
    getPortalProfile: builder.query<PortalProfile, void>({
      query: () => '/portal/profile',
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalProfile'],
    }),

    updatePortalProfile: builder.mutation<PortalProfile, { mobile?: string; avatarUrl?: string; timezone?: string; locale?: string }>({
      query: (body) => ({ url: '/portal/profile', method: 'PUT', body }),
      invalidatesTags: ['PortalProfile'],
    }),

    // ── KYC Self-Upload ─────────────────────────
    getPortalKyc: builder.query<{
      status: string;
      verifiedAt?: string;
      expiryDate?: string;
      documents: {
        id: string;
        requirementId: string;
        documentId?: string;
        docType: string;
        name: string;
        isRequired: boolean;
        status: string;
        submittedAt: string;
        reviewedAt?: string;
        rejectionReason?: string;
        expiryDate?: string;
        requirement: { name: string; description?: string; docType: string };
      }[];
    }, void>({
      query: () => '/portal/kyc',
      transformResponse: (r: any) => r.data,
      providesTags: ['PortalKyc'],
    }),

    submitPortalKycDocument: builder.mutation<any, { requirementId: string; documentId: string }>({
      query: (body) => ({ url: '/portal/kyc/documents', method: 'POST', body }),
      invalidatesTags: ['PortalKyc'],
    }),

    // ── Admin Quick Actions CRUD ────────────────
    getQuickActions: builder.query<QuickAction[], { propertyId?: string } | void>({
      query: (params) => ({ url: '/admin/portal/quick-actions', params: params || {} }),
      transformResponse: (r: any) => r.data,
      providesTags: ['QuickActions'],
    }),
    createQuickAction: builder.mutation<QuickAction, {
      propertyId: string; label: string; icon?: string;
      actionType: string; actionUrl?: string; sortOrder?: number;
    }>({
      query: (body) => ({ url: '/admin/portal/quick-actions', method: 'POST', body }),
      invalidatesTags: ['QuickActions', 'PortalDashboard'],
    }),
    updateQuickAction: builder.mutation<QuickAction, {
      id: string; label?: string; icon?: string; actionType?: string;
      actionUrl?: string; isActive?: boolean; sortOrder?: number;
    }>({
      query: ({ id, ...body }) => ({ url: `/admin/portal/quick-actions/${id}`, method: 'PUT', body }),
      invalidatesTags: ['QuickActions', 'PortalDashboard'],
    }),
    deleteQuickAction: builder.mutation<void, string>({
      query: (id) => ({ url: `/admin/portal/quick-actions/${id}`, method: 'DELETE' }),
      invalidatesTags: ['QuickActions', 'PortalDashboard'],
    }),

    // ── Portal Session Tracking ─────────────────
    startPortalSession: builder.mutation<{ sessionId: string }, void>({
      query: () => ({ url: '/portal/session/start', method: 'POST' }),
      transformResponse: (r: any) => r.data,
    }),
    heartbeatSession: builder.mutation<void, string>({
      query: (id) => ({ url: `/portal/session/${id}/heartbeat`, method: 'POST' }),
    }),
    endPortalSession: builder.mutation<void, string>({
      query: (id) => ({ url: `/portal/session/${id}/end`, method: 'POST' }),
    }),

    // ── Admin Portal Analytics ──────────────────
    getPortalAnalytics: builder.query<PortalAnalyticsData, { startDate?: string; endDate?: string; propertyId?: string } | void>({
      query: (params) => ({ url: '/admin/portal/analytics', params: params || {} }),
      transformResponse: (r: any) => r.data,
    }),

    // ── Admin Access Cards ───────────────────────
    getAccessCards: builder.query<
      { data: AccessCard[]; meta: { total: number; page: number; limit: number } },
      { propertyId?: string; status?: string; cardType?: string; search?: string; page?: number; limit?: number } | void
    >({
      query: (params) => ({ url: '/admin/access-cards', params: params || {} }),
      providesTags: ['AccessCards'],
    }),
    getAccessCardStats: builder.query<AccessCardStats, void>({
      query: () => '/admin/access-cards/stats',
      transformResponse: (r: any) => r.data,
      providesTags: ['AccessCards'],
    }),
    issueAccessCard: builder.mutation<AccessCard, {
      residentId: string; propertyId: string; cardNumber: string;
      cardType?: string; issuedAt?: string; expiresAt?: string; notes?: string;
    }>({
      query: (body) => ({ url: '/admin/access-cards', method: 'POST', body }),
      invalidatesTags: ['AccessCards'],
    }),
    updateAccessCard: builder.mutation<AccessCard, {
      id: string; status?: string; notes?: string; expiresAt?: string;
    }>({
      query: ({ id, ...body }) => ({ url: `/admin/access-cards/${id}`, method: 'PUT', body }),
      invalidatesTags: ['AccessCards'],
    }),
    getResidentsByProperty: builder.query<Array<{
      id: string;
      firstName: string;
      lastName: string;
      residentType?: string;
      unit?: { unitNumber?: string };
      leaseEndDate?: string | null;
    }>, { propertyId?: string; limit?: number }>({
      query: ({ propertyId, limit = 200 }) => ({
        url: '/admin/access-cards/residents',
        params: { ...(propertyId ? { propertyId } : {}), limit },
      }),
      transformResponse: (r: any) => r?.data || [],
    }),

    // ── Portal Branding ──────────────────────────
    getPortalBranding: builder.query<PortalBranding, string>({
      query: (propertyId) => ({ url: '/admin/portal/branding', params: { propertyId } }),
      transformResponse: (r: any) => r.data,
      providesTags: ['Branding'],
    }),
    updatePortalBranding: builder.mutation<PortalBranding, { propertyId: string; data: Partial<PortalBranding> }>({
      query: ({ propertyId, data }) => ({ url: '/admin/portal/branding', method: 'PUT', params: { propertyId }, body: data }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['Branding', 'PortalDashboard'],
    }),
    uploadPortalBrandingLogo: builder.mutation<{ logoUrl: string }, FormData>({
      query: (formData) => ({ url: '/admin/portal/branding/logo', method: 'POST', body: formData }),
      transformResponse: (r: any) => r.data,
    }),
  }),
});

export interface PortalAnalyticsData {
  period: { start: string; end: string };
  summary: {
    totalSessions: number;
    uniqueUsers: number;
    avgDurationMinutes: number;
    avgPages: number;
  };
  activeNow: number;
  dailyCounts: { date: string; count: number }[];
  topUsers: { userId: string; email: string; name: string; sessionCount: number; totalPages: number }[];
  peakHours: { hour: number; count: number }[];
}

export const {
  useGetPortalDashboardQuery,
  useGetPortalShopProfilesQuery,
  useSubmitPortalShopProfileRequestMutation,
  useCancelPortalShopProfileRequestMutation,
  useGetPortalUtilityUsageQuery,
  useGetPortalPaymentProofsQuery,
  useSubmitPortalPaymentProofMutation,
  useGetAdminPaymentProofsQuery,
  useReviewAdminPaymentProofMutation,
  useSendPortalAppHeartbeatMutation,
  useGetAdminPortalAppMonitorQuery,
  useSendAdminPortalPushMutation,
  useGetPortalPushVapidKeyQuery,
  useSubscribePortalPushMutation,
  useGetPortalInvoicesQuery,
  useLazyGetPortalInvoicePdfQuery,
  useGetPortalPaymentHistoryQuery,
  usePayPortalInvoiceMutation,
  useGetPortalLeaseQuery,
  useGetPortalLeaseDocumentsQuery,
  useGetPortalMaintenanceTicketsQuery,
  useGetPortalMaintenanceTicketQuery,
  useSubmitPortalMaintenanceMutation,
  useRatePortalTicketMutation,
  useGetPortalResidentsQuery,
  useAddPortalResidentMutation,
  useUpdatePortalResidentMutation,
  useRemovePortalResidentMutation,
  useInviteResidentToPortalMutation,
  useGetPortalProfileQuery,
  useUpdatePortalProfileMutation,
  useGetPortalKycQuery,
  useSubmitPortalKycDocumentMutation,
  useGetQuickActionsQuery,
  useCreateQuickActionMutation,
  useUpdateQuickActionMutation,
  useDeleteQuickActionMutation,
  useStartPortalSessionMutation,
  useHeartbeatSessionMutation,
  useEndPortalSessionMutation,
  useGetPortalAnalyticsQuery,
  useGetAccessCardsQuery,
  useGetAccessCardStatsQuery,
  useIssueAccessCardMutation,
  useUpdateAccessCardMutation,
  useGetResidentsByPropertyQuery,
  useGetPortalBrandingQuery,
  useUpdatePortalBrandingMutation,
  useUploadPortalBrandingLogoMutation,
} = portalApi;

export interface PortalBranding {
  propertyId: string;
  propertyName: string;
  portalTitle?: string | null;
  logoUrl: string | null;
  propertyCoverImageUrl?: string | null;
  companyLogoUrl?: string | null;
  primaryColor: string;
  accentColor: string;
  welcomeMessage: string;
  supportEmail: string | null;
  supportPhone: string | null;
  showOnlinePayment: boolean;
  showMaintenance: boolean;
  showShop?: boolean;
  showVisitors?: boolean;
  showCommunity: boolean;
  showBookings: boolean;
  showMoveRequests?: boolean;
  showResidents?: boolean;
  showKyc?: boolean;
  customCss: string | null;
}

export interface AccessCard {
  id: string;
  cardNumber: string;
  cardType: string;
  issuedAt: string;
  expiresAt?: string;
  status: string;
  notes?: string;
  createdAt: string;
  resident?: { id: string; firstName: string; lastName: string; residentType: string };
  property?: { id: string; name: string };
  issuedBy?: { email: string; profile?: { firstName: string; lastName: string } };
}

export interface AccessCardStats {
  byStatus: { status: string; count: number }[];
  byType: { type: string; count: number }[];
  expiringSoon: number;
  total: number;
}
