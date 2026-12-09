import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { RootState } from '../index';

interface Facility {
  id: string;
  name: string | null;
  description: string | null;
  capacity: number | null;
  operatingHours: any;
  isBookable: boolean;
  facilityType: { name: string; icon: string | null; category: string };
  bookingRule: any | null;
}

interface AvailabilitySlot {
  startTime: string;
  endTime: string;
  available: boolean;
}

interface FacilityBooking {
  id: string;
  facilityId: string;
  bookingDate: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  paxCount: number;
  purpose?: string;
  status: string;
  isPaidBooking: boolean;
  chargeAmount?: number;
  currency?: string;
  createdAt: string;
  facility?: { name: string | null };
}

interface AdminBooking {
  id: string;
  facilityId: string;
  bookingDate: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  paxCount: number;
  purpose?: string;
  status: string;
  isPaidBooking: boolean;
  chargeAmount?: number;
  currency?: string;
  requiresApproval: boolean;
  createdAt: string;
  facility?: { id: string; name: string | null };
  resident?: { id: string; firstName: string; lastName: string };
  unit?: { id: string; unitNumber: string };
}
export const bookingsApi = createApi({
  reducerPath: 'bookingsApi',
  baseQuery: fetchBaseQuery({
    baseUrl: '/api/v1',
    credentials: 'include',
    prepareHeaders: (headers, { getState }) => {
      const token = (getState() as RootState).auth.accessToken;
      if (token) headers.set('Authorization', `Bearer ${token}`);
      headers.set('X-Requested-With', 'XMLHttpRequest');
      return headers;
    },
  }),
  tagTypes: ['Bookings', 'Availability', 'Facilities', 'AdminBookings'],
  endpoints: (builder) => ({
    getBookableFacilities: builder.query<Facility[], void>({
      query: () => '/portal/bookings/facilities',
      transformResponse: (res: any) => res.data,
      providesTags: ['Facilities'],
    }),
    getAvailability: builder.query<
      { facilityName: string; date: string; operatingHours: string; rules: any; slots: AvailabilitySlot[] },
      { facilityId: string; date: string }
    >({
      query: ({ facilityId, date }) => ({
        url: `/facilities/${facilityId}/availability`,
        params: { date },
      }),
      transformResponse: (res: any) => res.data,
      providesTags: (_, __, { facilityId, date }) => [{ type: 'Availability', id: `${facilityId}-${date}` }],
    }),
    createBooking: builder.mutation<FacilityBooking, {
      facilityId: string;
      bookingDate: string;
      startTime: string;
      endTime: string;
      paxCount?: number;
      purpose?: string;
    }>({
      query: (body) => ({ url: '/portal/bookings', method: 'POST', body }),
      invalidatesTags: ['Bookings', 'Availability'],
    }),
    getMyBookings: builder.query<
      { data: FacilityBooking[]; meta: { total: number; page: number; limit: number } },
      { upcoming?: boolean; page?: number } | void
    >({
      query: (params) => ({ url: '/portal/bookings', params: params || {} }),
      providesTags: ['Bookings'],
    }),
    cancelBooking: builder.mutation<void, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/portal/bookings/${id}/cancel`, method: 'POST', body: { reason } }),
      invalidatesTags: ['Bookings', 'Availability'],
    }),

    // ── Admin Facility Bookings ────────────────
    getAdminBookings: builder.query<
      { data: AdminBooking[]; meta: { total: number; page: number; limit: number } },
      { propertyId?: string; facilityId?: string; status?: string; startDate?: string; endDate?: string; page?: number; limit?: number } | void
    >({
      query: (params) => ({ url: '/admin/facility-bookings', params: params || {} }),
      providesTags: ['AdminBookings'],
    }),
    approveBooking: builder.mutation<any, string>({
      query: (id) => ({ url: `/admin/facility-bookings/${id}/approve`, method: 'POST' }),
      invalidatesTags: ['AdminBookings'],
    }),
    rejectBooking: builder.mutation<any, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/admin/facility-bookings/${id}/reject`, method: 'POST', body: { reason } }),
      invalidatesTags: ['AdminBookings'],
    }),
  }),
});

export const {
  useGetBookableFacilitiesQuery,
  useGetAvailabilityQuery,
  useCreateBookingMutation,
  useGetMyBookingsQuery,
  useCancelBookingMutation,
  useGetAdminBookingsQuery,
  useApproveBookingMutation,
  useRejectBookingMutation,
} = bookingsApi;
