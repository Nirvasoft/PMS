import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQuery';

interface ApiResponse<T> {
  success: boolean;
  data: T;
}

export interface ImportMeterRecordsResult {
  imported: number;
  updated?: number;
  billingSchedulesCreated: number;
  billingSchedulesUpdated: number;
  skipped: number;
  zeroUsageSkipped?: number;
  duplicatesSkipped: number;
  unbilledSkipped?: number;
  unbilledWarnings?: string[];
}

export interface MeterRecordFloorOption {
  floorNumber: number;
  floorLabel: string;
}

export interface MeterRecordFloorsResponse {
  floors: MeterRecordFloorOption[];
  restricted: boolean;
}

export interface MeterRecordPreviewRow {
  meterNo: string;
  unitCode: string;
  floor?: string;
  floorNumber?: number | null;
  meterType: string;
  category: string;
  rate: number;
  maintenanceFee?: number;
  startUnit: number;
  endUnit: number;
  quantity: number;
  startDate: string;
  endDate: string;
  billDate: string;
  tenant: string;
  willBill: boolean;
  zeroUsage?: boolean;
  unbilledConflict?: string | null;
}

export interface MeterRecordReportRow {
  id: string;
  propertyId: string;
  propertyName: string;
  propertyCode: string;
  currency: string;
  unitId: string | null;
  unitNumber: string;
  floor: string;
  tenantCode: string;
  tenantName: string;
  meterNo: string;
  meterType: string;
  category: string;
  rate: number;
  startUnit: number;
  endUnit: number;
  totalUnit: number;
  amount: number;
  startDate: string;
  endDate: string;
  billDate: string;
}

export interface MeterRecordReportFilters {
  floors: string[];
  units: Array<{ unitNumber: string; floor: string }>;
  tenants: Array<{ code: string; name: string }>;
  meterTypes: string[];
  categories: string[];
}

export interface MeterRecordReportQueryParams {
  propertyId?: string;
  billDateFrom?: string;
  billDateTo?: string;
  startDateFrom?: string;
  endDateTo?: string;
  floor?: string;
  unitNumber?: string;
  tenantCode?: string;
  meterType?: string;
  category?: string;
  meterNo?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

interface MeterRecordsReportResponse {
  success: boolean;
  data: MeterRecordReportRow[];
  total: number;
}

// ─── API ───────────────────────────────────────────

export const meterRecordsApi = createApi({
  reducerPath: 'meterRecordsApi',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['MeterRecord'],
  endpoints: (builder) => ({
    getMeterRecordFloors: builder.query<ApiResponse<MeterRecordFloorsResponse>, string>({
      query: (propertyId) => `/properties/${propertyId}/meter-records/floors`,
    }),
    exportMeterRecords: builder.mutation<
      { blob: Blob; filename: string },
      { propertyId: string; billDate: string; occupiedOnly: boolean; floorNumber?: number }
    >({
      query: ({ propertyId, billDate, occupiedOnly, floorNumber }) => ({
        url: `/properties/${propertyId}/meter-records/export`,
        params: {
          billDate,
          occupiedOnly: String(occupiedOnly),
          ...(floorNumber !== undefined ? { floorNumber } : {}),
        },
        responseHandler: async (response) => {
          if (!response.ok) {
            const ct = response.headers.get('content-type') || '';
            return ct.includes('application/json') ? response.json() : response.text();
          }
          const cd = response.headers.get('Content-Disposition') || '';
          const match = cd.match(/filename\*?=([^;]+)/i);
          const rawName = match ? match[1].replace(/^UTF-8''/i, '').replace(/"/g, '').trim() : '';
          const blob = await response.blob();
          return { blob, filename: rawName || 'meter-records.xlsx' };
        },
      }),
    }),
    previewMeterRecords: builder.mutation<ApiResponse<MeterRecordPreviewRow[]>, { propertyId: string; formData: FormData; floorNumber?: number }>({
      query: ({ propertyId, formData, floorNumber }) => ({
        url: `/properties/${propertyId}/meter-records/preview`,
        method: 'POST',
        params: floorNumber !== undefined ? { floorNumber } : undefined,
        body: formData,
      }),
    }),
    importMeterRecords: builder.mutation<ApiResponse<ImportMeterRecordsResult>, { propertyId: string; formData: FormData; floorNumber?: number }>({
      query: ({ propertyId, formData, floorNumber }) => ({
        url: `/properties/${propertyId}/meter-records/import`,
        method: 'POST',
        params: floorNumber !== undefined ? { floorNumber } : undefined,
        body: formData,
      }),
      invalidatesTags: ['MeterRecord'],
    }),
    getMeterRecordReportFilters: builder.query<ApiResponse<MeterRecordReportFilters>, { propertyId?: string } | void>({
      query: (params) => ({
        url: '/meter-records/filters',
        params: params?.propertyId ? { propertyId: params.propertyId } : undefined,
      }),
      providesTags: ['MeterRecord'],
    }),
    getMeterRecordsReport: builder.query<MeterRecordsReportResponse, MeterRecordReportQueryParams | void>({
      query: (params) => {
        const clean: Record<string, string> = {};
        if (params) {
          Object.entries(params).forEach(([k, v]) => {
            if (v !== undefined && v !== null && String(v).trim() !== '') {
              clean[k] = String(v).trim();
            }
          });
        }
        return {
          url: '/meter-records',
          params: clean,
        };
      },
      providesTags: ['MeterRecord'],
    }),
  }),
});

export const {
  useGetMeterRecordFloorsQuery,
  useExportMeterRecordsMutation,
  usePreviewMeterRecordsMutation,
  useImportMeterRecordsMutation,
  useGetMeterRecordReportFiltersQuery,
  useLazyGetMeterRecordsReportQuery,
} = meterRecordsApi;
