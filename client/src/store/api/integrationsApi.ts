import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQuery';
import { glApi } from './glApi';
import { propertiesApi } from './propertiesApi';
import { billingApi } from './billingApi';

export interface BackupJobItem {
  id: string;
  filename: string;
  format: 'sql.gz' | 'json.gz' | string;
  engine: string;
  sizeBytes: number;
  tableCount: number;
  rowCount: number;
  triggerType: 'manual' | 'scheduled' | string;
  status: 'completed' | 'failed' | string;
  errorMessage: string | null;
  notes: string | null;
  createdAt: string;
  createdByEmail: string;
  fileExists: boolean;
}

export interface BackupScheduleItem {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  runHour: number;
  runMinute: number;
  dayOfWeek: number;
  retentionCount: number;
  lastRunAt: string | null;
}

export interface BackupsListResponse {
  backups: BackupJobItem[];
  schedule: BackupScheduleItem;
  summary: {
    totalBackups: number;
    totalSizeBytes: number;
    lastBackupAt: string | null;
    pgDumpAvailable: boolean;
    psqlAvailable: boolean;
  };
}

export type PurgeScope = 'property' | 'all';

export interface PurgeCountItem {
  key: string;
  label: string;
  count: number;
}

export interface PurgeCountGroup {
  id: string;
  title: string;
  total: number;
  items: PurgeCountItem[];
}

export interface PurgeHistoryItem {
  id: string;
  scope: PurgeScope;
  propertyId: string | null;
  propertyName: string | null;
  backupJobId: string | null;
  backupFilename: string | null;
  totalDeleted: number;
  unitsReset: number;
  sequencesReset: number;
  executedBy: string | null;
  executedByName: string | null;
  executedAt: string;
}

export interface PurgePreviewResponse {
  scope: PurgeScope;
  property: { id: string; name: string; code: string | null } | null;
  totalTransactionRows: number;
  unitsToResetCount: number;
  metersToResetCount: number;
  sequencesToResetCount: number;
  groups: PurgeCountGroup[];
  preservedSummary: {
    properties: number;
    units: number;
    tenants: number;
    unitCharges: number;
    utilityMeters: number;
    meterSetups: number;
    chargeTypes: number;
    glAccounts: number;
    users: number;
  };
  recentPurges: PurgeHistoryItem[];
}

export interface PurgeTransactionsResult {
  id: string;
  scope: PurgeScope;
  property: { id: string; name: string; code: string | null } | null;
  backupJob: { id: string; filename: string } | null;
  totalDeleted: number;
  unitsReset: number;
  metersReset: number;
  sequencesReset: number;
  deletedCounts: Record<string, number>;
  executedAt: string;
}

export const integrationsApi = createApi({
  reducerPath: 'integrationsApi',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['Integrations', 'SyncLogs', 'Webhooks', 'Deliveries', 'ApiKeys', 'BmsDevices', 'EntityMap', 'CronJobs', 'CronJobLogs', 'Backups', 'DataMaintenance'],
  endpoints: (builder) => ({

    // ── Integrations ──
    getIntegrations: builder.query<any, { propertyId?: string } | void>({
      query: (params) => ({
        url: '/integrations',
        params: params?.propertyId ? { propertyId: params.propertyId } : undefined,
      }),
      providesTags: ['Integrations'],
    }),
    createIntegration: builder.mutation<any, any>({
      query: (body) => ({ url: '/integrations', method: 'POST', body }),
      invalidatesTags: ['Integrations'],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(glApi.util.invalidateTags(['GlAccounts', 'DepartmentCenters', 'CostCenters']));
          dispatch(propertiesApi.util.invalidateTags(['Properties']));
        } catch { /* ignore */ }
      },
    }),
    updateIntegration: builder.mutation<any, { id: string; data: any }>({
      query: ({ id, data }) => ({ url: `/integrations/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['Integrations', 'SyncLogs', 'EntityMap'],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(glApi.util.invalidateTags(['GlAccounts', 'DepartmentCenters', 'CostCenters']));
          dispatch(propertiesApi.util.invalidateTags(['Properties']));
        } catch { /* ignore */ }
      },
    }),
    deleteIntegration: builder.mutation<any, string>({
      query: (id) => ({ url: `/integrations/${id}`, method: 'DELETE', body: {} }),
      invalidatesTags: ['Integrations', 'EntityMap'],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(glApi.util.invalidateTags(['GlAccounts', 'DepartmentCenters', 'CostCenters']));
          dispatch(propertiesApi.util.invalidateTags(['Properties']));
        } catch { /* ignore */ }
      },
    }),
    testIntegration: builder.mutation<any, string | { id: string; propertyId?: string }>({
      query: (arg) => {
        const id = typeof arg === 'string' ? arg : arg.id;
        const body = typeof arg === 'string' ? {} : { propertyId: arg.propertyId };
        return { url: `/integrations/${id}/test`, method: 'POST', body };
      },
      invalidatesTags: ['Integrations', 'SyncLogs', 'EntityMap'],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(glApi.util.invalidateTags(['GlAccounts', 'DepartmentCenters', 'CostCenters']));
          dispatch(propertiesApi.util.invalidateTags(['Properties']));
        } catch { /* ignore */ }
      },
    }),
    triggerSync: builder.mutation<any, { id: string; data?: any }>({
      query: ({ id, data = {} }) => ({ url: `/integrations/${id}/sync`, method: 'POST', body: data }),
      invalidatesTags: ['Integrations', 'SyncLogs', 'EntityMap'],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(glApi.util.invalidateTags(['GlAccounts', 'DepartmentCenters', 'CostCenters']));
        } catch { /* ignore */ }
      },
    }),
    getSyncLogs: builder.query<any, { integrationId: string; page?: number }>({
      query: ({ integrationId, page = 1 }) => `/integrations/${integrationId}/sync-logs?page=${page}`,
      providesTags: ['SyncLogs'],
    }),
    getEntityMap: builder.query<any, { integrationId?: string; entityType?: string }>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params?.integrationId) qs.set('integrationId', params.integrationId);
        if (params?.entityType) qs.set('entityType', params.entityType);
        return `/integrations/entity-map?${qs.toString()}`;
      },
      providesTags: ['EntityMap'],
    }),
    deleteEntityMap: builder.mutation<any, string>({
      query: (id) => ({ url: `/integrations/entity-map/${id}`, method: 'DELETE' }),
      invalidatesTags: ['EntityMap'],
    }),

    // ── Webhooks ──
    getWebhookEvents: builder.query<any, void>({
      query: () => '/developer/webhook-events',
    }),
    getWebhooks: builder.query<any, void>({
      query: () => '/developer/webhooks',
      providesTags: ['Webhooks'],
    }),
    createWebhook: builder.mutation<any, any>({
      query: (body) => ({ url: '/developer/webhooks', method: 'POST', body }),
      invalidatesTags: ['Webhooks'],
    }),
    updateWebhook: builder.mutation<any, { id: string; data: any }>({
      query: ({ id, data }) => ({ url: `/developer/webhooks/${id}`, method: 'PUT', body: data }),
      invalidatesTags: ['Webhooks'],
    }),
    deleteWebhook: builder.mutation<any, string>({
      query: (id) => ({ url: `/developer/webhooks/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Webhooks'],
    }),
    testWebhook: builder.mutation<any, string>({
      query: (id) => ({ url: `/developer/webhooks/${id}/test`, method: 'POST' }),
    }),
    getDeliveries: builder.query<any, { endpointId: string; page?: number }>({
      query: ({ endpointId, page = 1 }) => `/developer/webhooks/${endpointId}/deliveries?page=${page}`,
      providesTags: ['Deliveries'],
    }),
    retryDelivery: builder.mutation<any, string>({
      query: (id) => ({ url: `/developer/webhooks/deliveries/${id}/retry`, method: 'POST' }),
      invalidatesTags: ['Deliveries'],
    }),

    // ── API Keys ──
    getApiKeyScopes: builder.query<any, void>({
      query: () => '/developer/api-key-scopes',
    }),
    getApiKeys: builder.query<any, void>({
      query: () => '/developer/api-keys',
      providesTags: ['ApiKeys'],
    }),
    createApiKey: builder.mutation<any, any>({
      query: (body) => ({ url: '/developer/api-keys', method: 'POST', body }),
      invalidatesTags: ['ApiKeys'],
    }),
    deleteApiKey: builder.mutation<any, string>({
      query: (id) => ({ url: `/developer/api-keys/${id}`, method: 'DELETE' }),
      invalidatesTags: ['ApiKeys'],
    }),
    revokeApiKey: builder.mutation<any, string>({
      query: (id) => ({ url: `/developer/api-keys/${id}/revoke`, method: 'POST' }),
      invalidatesTags: ['ApiKeys'],
    }),

    // ── V6 ERP Push & Customer Sync ──
    pushInvoicesToV6Erp: builder.mutation<any, { invoiceIds?: string[]; propertyId?: string } | void>({
      query: (body) => ({
        url: '/developer/v6erp/push-invoices',
        method: 'POST',
        body: body ?? {},
      }),
      invalidatesTags: ['Integrations', 'SyncLogs', 'EntityMap'],
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          const tags: any[] = ['Invoices'];
          if (arg && Array.isArray(arg.invoiceIds)) {
            for (const id of arg.invoiceIds) {
              tags.push({ type: 'Invoices', id });
            }
          }
          dispatch(billingApi.util.invalidateTags(tags));
        } catch { /* ignore */ }
      },
    }),
    pushReceiptsToV6Erp: builder.mutation<any, { receiptIds?: string[]; propertyId?: string } | void>({
      query: (body) => ({
        url: '/developer/v6erp/push-receipts',
        method: 'POST',
        body: body ?? {},
      }),
    }),
    pushCustomerToV6Erp: builder.mutation<any, { tenantId: string; propertyId?: string }>({
      query: (body) => ({
        url: '/developer/v6erp/push-customer',
        method: 'POST',
        body,
      }),
    }),

    // ── BMS (Building Management System) ──
    getBmsSummary: builder.query<any, void>({
      query: () => '/bms/summary',
      providesTags: ['BmsDevices'],
    }),
    getBmsMeta: builder.query<any, void>({
      query: () => '/bms/meta',
    }),
    getBmsDevices: builder.query<any, { propertyId?: string; deviceType?: string }>({
      query: (params) => {
        const qs = new URLSearchParams();
        if (params?.propertyId) qs.set('propertyId', params.propertyId);
        if (params?.deviceType) qs.set('deviceType', params.deviceType);
        return `/bms/devices?${qs.toString()}`;
      },
      providesTags: ['BmsDevices'],
    }),
    createBmsDevice: builder.mutation<any, any>({
      query: (body) => ({ url: '/bms/devices', method: 'POST', body }),
      invalidatesTags: ['BmsDevices'],
    }),
    deleteBmsDevice: builder.mutation<any, string>({
      query: (id) => ({ url: `/bms/devices/${id}`, method: 'DELETE' }),
      invalidatesTags: ['BmsDevices'],
    }),
    getBmsReadings: builder.query<any, { deviceId: string; pointName?: string; from?: string; to?: string; limit?: number }>({
      query: ({ deviceId, ...params }) => {
        const qs = new URLSearchParams();
        if (params.pointName) qs.set('pointName', params.pointName);
        if (params.from) qs.set('from', params.from);
        if (params.to) qs.set('to', params.to);
        if (params.limit) qs.set('limit', String(params.limit));
        return `/bms/devices/${deviceId}/readings?${qs.toString()}`;
      },
    }),
    getBmsFaults: builder.query<any, string>({
      query: (deviceId) => `/bms/devices/${deviceId}/faults`,
    }),
    pollBmsDevice: builder.mutation<any, string>({
      query: (id) => ({ url: `/bms/devices/${id}/poll`, method: 'POST' }),
      invalidatesTags: ['BmsDevices'],
    }),

    // ── Cron Jobs Management ──
    getCronJobs: builder.query<any, void>({
      query: () => '/developer/cron-jobs',
      providesTags: ['CronJobs'],
    }),
    updateCronJob: builder.mutation<any, { jobKey: string; data: { cronExpression?: string; timezone?: string; isEnabled?: boolean } }>({
      query: ({ jobKey, data }) => ({
        url: `/developer/cron-jobs/${jobKey}`,
        method: 'PATCH',
        body: data,
      }),
      invalidatesTags: ['CronJobs'],
    }),
    runCronJobNow: builder.mutation<any, string>({
      query: (jobKey) => ({
        url: `/developer/cron-jobs/${jobKey}/run-now`,
        method: 'POST',
      }),
      invalidatesTags: ['CronJobs', 'CronJobLogs'],
    }),
    getCronJobLogs: builder.query<any, { jobKey: string; page?: number; limit?: number }>({
      query: ({ jobKey, page = 1, limit = 20 }) => `/developer/cron-jobs/${jobKey}/logs?page=${page}&limit=${limit}`,
      providesTags: ['CronJobLogs'],
    }),

    // ── Data Backups ──
    getBackups: builder.query<BackupsListResponse, void>({
      query: () => '/admin/backups',
      transformResponse: (r: any) => r.data,
      providesTags: ['Backups'],
    }),
    createBackup: builder.mutation<any, { notes?: string; customName?: string } | void>({
      query: (body) => ({ url: '/admin/backups', method: 'POST', body: body || {} }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['Backups'],
    }),
    updateBackupSchedule: builder.mutation<BackupScheduleItem, Partial<BackupScheduleItem>>({
      query: (body) => ({ url: '/admin/backups/schedule', method: 'PUT', body }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['Backups'],
    }),
    restoreBackup: builder.mutation<any, { id: string; confirmText: string }>({
      query: ({ id, confirmText }) => ({
        url: `/admin/backups/${id}/restore`,
        method: 'POST',
        body: { confirmText },
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['Backups'],
    }),
    restoreBackupFromFile: builder.mutation<any, FormData>({
      query: (formData) => ({
        url: '/admin/backups/restore-upload',
        method: 'POST',
        body: formData,
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['Backups'],
    }),
    deleteBackup: builder.mutation<any, string>({
      query: (id) => ({ url: `/admin/backups/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Backups'],
    }),
    downloadBackup: builder.query<string, string>({
      query: (id) => ({
        url: `/admin/backups/${id}/download`,
        responseHandler: async (response) => {
          if (!response.ok) throw new Error('Download failed');
          const blob = await response.blob();
          return URL.createObjectURL(blob);
        },
      }),
    }),

    // ── Data Maintenance (Transaction Purge — Super Admin Only) ──
    getDataMaintenancePreview: builder.query<PurgePreviewResponse, { scope: PurgeScope; propertyId?: string }>({
      query: ({ scope, propertyId }) => ({
        url: '/admin/data-maintenance/preview',
        params: scope === 'property' && propertyId ? { scope, propertyId } : { scope },
      }),
      transformResponse: (r: any) => r.data,
      providesTags: ['DataMaintenance'],
    }),
    purgeTransactions: builder.mutation<
      PurgeTransactionsResult,
      { scope: PurgeScope; propertyId?: string; confirmText: string; autoBackup?: boolean }
    >({
      query: (body) => ({
        url: '/admin/data-maintenance/purge-transactions',
        method: 'POST',
        body,
      }),
      transformResponse: (r: any) => r.data,
      invalidatesTags: ['DataMaintenance', 'Backups', 'SyncLogs', 'EntityMap', 'CronJobLogs'],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled;
          dispatch(billingApi.util.invalidateTags(['Invoices', 'Schedules', 'Receipts', 'CreditNotes'] as any));
          dispatch(propertiesApi.util.invalidateTags(['Properties']));
          dispatch(glApi.util.invalidateTags(['JournalEntries'] as any));
        } catch { /* ignore */ }
      },
    }),
  }),
});

export const {
  useGetIntegrationsQuery,
  useCreateIntegrationMutation,
  useUpdateIntegrationMutation,
  useDeleteIntegrationMutation,
  useTestIntegrationMutation,
  useTriggerSyncMutation,
  useGetSyncLogsQuery,
  useGetEntityMapQuery,
  useDeleteEntityMapMutation,
  useGetWebhookEventsQuery,
  useGetWebhooksQuery,
  useCreateWebhookMutation,
  useUpdateWebhookMutation,
  useDeleteWebhookMutation,
  useTestWebhookMutation,
  useGetDeliveriesQuery,
  useRetryDeliveryMutation,
  useGetApiKeyScopesQuery,
  useGetApiKeysQuery,
  useCreateApiKeyMutation,
  useDeleteApiKeyMutation,
  useRevokeApiKeyMutation,
  // V6 ERP
  usePushInvoicesToV6ErpMutation,
  usePushReceiptsToV6ErpMutation,
  usePushCustomerToV6ErpMutation,
  // BMS
  useGetBmsSummaryQuery,
  useGetBmsMetaQuery,
  useGetBmsDevicesQuery,
  useCreateBmsDeviceMutation,
  useDeleteBmsDeviceMutation,
  useGetBmsReadingsQuery,
  useGetBmsFaultsQuery,
  usePollBmsDeviceMutation,
  // Cron Jobs
  useGetCronJobsQuery,
  useUpdateCronJobMutation,
  useRunCronJobNowMutation,
  useGetCronJobLogsQuery,
  // Data Backups
  useGetBackupsQuery,
  useCreateBackupMutation,
  useUpdateBackupScheduleMutation,
  useRestoreBackupMutation,
  useRestoreBackupFromFileMutation,
  useDeleteBackupMutation,
  useLazyDownloadBackupQuery,
  // Data Maintenance (Transaction Purge)
  useGetDataMaintenancePreviewQuery,
  usePurgeTransactionsMutation,
} = integrationsApi;
