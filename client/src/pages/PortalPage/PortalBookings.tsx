import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  useGetBookableFacilitiesQuery,
  useGetAvailabilityQuery,
  useCreateBookingMutation,
  useGetMyBookingsQuery,
  useCancelBookingMutation,
} from '../../store/api/bookingsApi';
import { TableSkeletonRows } from '../../components/common/SkeletonLoaders';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import toast from 'react-hot-toast';
import {
  CalendarDays,
  Clock,
  Users,
  ChevronLeft,
  ChevronRight,
  X,
  DollarSign,
  Dumbbell,
} from 'lucide-react';
import '../admin/BillingPage/BillingPage.css';
import { formatLocalIsoDate } from '../../utils/formatDate';

function mapBookingStatusClass(status: string): string {
  switch (status) {
    case 'confirmed':
      return 'paid';
    case 'pending':
      return 'partially_paid';
    case 'cancelled':
      return 'overdue';
    default:
      return 'draft';
  }
}

export default function PortalBookings() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'facilities' | 'my_bookings'>('facilities');
  const [selectedFacility, setSelectedFacility] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState(formatLocalIsoDate());
  const [selectedSlot, setSelectedSlot] = useState<{ start: string; end: string } | null>(null);
  const [showBookingForm, setShowBookingForm] = useState(false);
  const [cancelModal, setCancelModal] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [bookingForm, setBookingForm] = useState({ paxCount: 1, purpose: '' });

  const { data: facilities, isLoading: loadingFacilities } = useGetBookableFacilitiesQuery();
  const { data: availability, isLoading: loadingSlots } = useGetAvailabilityQuery(
    { facilityId: selectedFacility!, date: selectedDate },
    { skip: !selectedFacility },
  );
  const { data: bookingsResult, isFetching: fetchingBookings } = useGetMyBookingsQuery({ upcoming: true });
  const [createBooking, { isLoading: isCreating }] = useCreateBookingMutation();
  const [cancelBooking] = useCancelBookingMutation();

  const myBookings = (bookingsResult?.data ?? []) as Array<Record<string, any>>;

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFacility || !selectedSlot) return;
    try {
      await createBooking({
        facilityId: selectedFacility,
        bookingDate: selectedDate,
        startTime: selectedSlot.start,
        endTime: selectedSlot.end,
        paxCount: bookingForm.paxCount,
        purpose: bookingForm.purpose || undefined,
      }).unwrap();
      toast.success('Booking confirmed');
      setShowBookingForm(false);
      setSelectedSlot(null);
      setBookingForm({ paxCount: 1, purpose: '' });
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Booking failed');
    }
  };

  const handleCancel = async () => {
    if (!cancelModal || !cancelReason.trim()) return;
    try {
      await cancelBooking({ id: cancelModal, reason: cancelReason.trim() }).unwrap();
      toast.success('Booking cancelled');
      setCancelModal(null);
      setCancelReason('');
    } catch {
      toast.error('Failed to cancel');
    }
  };

  return (
    <div className="billing-page">
      {/* Header — identical to Main PMS */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <CalendarDays size={22} />
          </div>
          <div>
            <h1>Facility Bookings</h1>
            <p>
              {tab === 'facilities'
                ? `${(facilities ?? []).length} facilities`
                : `${myBookings.length} total`}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/portal')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Segmented Tab Bar (Facilities | My Bookings) — matches Invoices mobile/desktop standard */}
      <div className="portal-segmented-tabs" role="tablist" aria-label="Facility booking sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'facilities'}
          className={`portal-seg-tab${tab === 'facilities' ? ' active' : ''}`}
          onClick={() => setTab('facilities')}
        >
          Facilities
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'my_bookings'}
          className={`portal-seg-tab${tab === 'my_bookings' ? ' active' : ''}`}
          onClick={() => setTab('my_bookings')}
        >
          My Bookings ({myBookings.length})
        </button>
      </div>

      {/* Facilities Tab */}
      {tab === 'facilities' && (
        <>
          {!selectedFacility ? (
            loadingFacilities ? (
              <div className="billing-table-wrap">
                <div className="billing-empty">Loading facilities…</div>
              </div>
            ) : (facilities ?? []).length === 0 ? (
              <div className="billing-table-wrap">
                <div className="billing-empty">No bookable facilities available.</div>
              </div>
            ) : (
              <div className="portal-kpi-grid">
                {(facilities ?? []).map((f: any) => (
                  <button
                    key={f.id}
                    type="button"
                    className="portal-kpi-card is-clickable"
                    onClick={() => setSelectedFacility(f.id)}
                  >
                    <div className="portal-kpi-top">
                      <span className="portal-kpi-label">{f.facilityType?.category || 'Facility'}</span>
                      <span className="portal-kpi-icon is-accent">
                        <Dumbbell size={15} />
                      </span>
                    </div>
                    <div className="portal-kpi-value" style={{ fontSize: '1.02rem' }}>
                      {f.name || f.facilityType?.name}
                    </div>
                    <div className="portal-kpi-foot" style={{ justifyContent: 'space-between', width: '100%' }}>
                      <div style={{ display: 'flex', gap: 10, fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        {f.capacity && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Users size={12} /> {f.capacity}
                          </span>
                        )}
                        {f.bookingRule?.isPaid && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <DollarSign size={12} />
                            {f.bookingRule.flatRate
                              ? `${f.bookingRule.currency} ${f.bookingRule.flatRate}`
                              : `${f.bookingRule.currency} ${f.bookingRule.hourlyRate}/hr`}
                          </span>
                        )}
                      </div>
                      <ChevronRight size={15} style={{ color: 'var(--text-muted)' }} />
                    </div>
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className="portal-dash-card">
              <div className="portal-dash-card-head">
                <div className="portal-dash-card-title">
                  <CalendarDays size={15} />
                  <h3>{availability?.facilityName || 'Facility Availability'}</h3>
                </div>
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--outline"
                  style={{ height: 28, padding: '0 10px', fontSize: '0.76rem' }}
                  onClick={() => {
                    setSelectedFacility(null);
                    setSelectedSlot(null);
                    setShowBookingForm(false);
                  }}
                >
                  <ChevronLeft size={14} /> Back
                </button>
              </div>
              <div className="portal-dash-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
                  <div className="portal-modal-field" style={{ width: 200 }}>
                    <label>Select Date</label>
                    <input
                      type="date"
                      value={selectedDate}
                      min={formatLocalIsoDate()}
                      onChange={(e) => {
                        setSelectedDate(e.target.value);
                        setSelectedSlot(null);
                      }}
                    />
                  </div>
                  {availability?.operatingHours && (
                    <span className="portal-kpi-meta" style={{ paddingBottom: 10 }}>
                      Operating Hours: {availability.operatingHours}
                    </span>
                  )}
                </div>

                {loadingSlots ? (
                  <div className="portal-kpi-meta">Loading available slots…</div>
                ) : (availability?.slots ?? []).length === 0 ? (
                  <div className="portal-kpi-meta">No time slots available for this date.</div>
                ) : (
                  <div className="portal-chip-group">
                    {(availability?.slots ?? []).map((s: any, i: number) => {
                      const active = selectedSlot?.start === s.startTime;
                      return (
                        <button
                          key={i}
                          type="button"
                          disabled={!s.available}
                          className={`portal-chip${active ? ' is-active' : ''}`}
                          style={{
                            opacity: s.available ? 1 : 0.4,
                            cursor: s.available ? 'pointer' : 'not-allowed',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                          onClick={() =>
                            setSelectedSlot(active ? null : { start: s.startTime, end: s.endTime })
                          }
                        >
                          <Clock size={12} />
                          {s.startTime}–{s.endTime}
                        </button>
                      );
                    })}
                  </div>
                )}

                {selectedSlot && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                    <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                      Selected: <strong style={{ color: 'var(--text-primary)' }}>{selectedDate} · {selectedSlot.start}–{selectedSlot.end}</strong>
                    </span>
                    <button
                      type="button"
                      className="pms-act-btn pms-act-btn--primary"
                      onClick={() => setShowBookingForm(true)}
                    >
                      Book Slot
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* My Bookings Tab — Standard PMS Table */}
      {tab === 'my_bookings' && (
        <div className="billing-table-wrap">
          <TableScrollWrapper>
            <table className="billing-table portal-mobile-cards">
              <thead>
                <tr>
                  <th>Facility</th>
                  <th style={{ width: 130 }}>Date</th>
                  <th style={{ width: 150 }}>Time</th>
                  <th style={{ width: 90 }} className="text-right">Guests</th>
                  <th className="text-center" style={{ width: 120 }}>Status</th>
                  <th className="text-right" style={{ width: 120 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {fetchingBookings && myBookings.length === 0 ? (
                  <TableSkeletonRows columns={6} />
                ) : myBookings.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="billing-empty">No upcoming bookings.</div>
                    </td>
                  </tr>
                ) : (
                  myBookings.map((b) => (
                    <tr key={b.id}>
                      <td className="pmc-primary">
                        <div className="cell-primary">{b.facility?.name || 'Facility'}</div>
                        {b.purpose && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{b.purpose}</div>}
                      </td>
                      <td data-label="Date">
                        <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                          {b.bookingDate ? format(new Date(b.bookingDate), 'dd MMM yyyy') : '—'}
                        </div>
                      </td>
                      <td data-label="Time">
                        <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                          {b.startTime}–{b.endTime}
                        </div>
                      </td>
                      <td className="text-right" data-label="Guests">{b.paxCount || 1}</td>
                      <td className="text-center pmc-status">
                        <span className={`inv-status inv-status--${mapBookingStatusClass(b.status)}`}>
                          {b.status}
                        </span>
                      </td>
                      <td className="text-right pmc-actions">
                        {['confirmed', 'pending'].includes(b.status) ? (
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--danger"
                            style={{ height: 26, padding: '0 9px', fontSize: '0.74rem' }}
                            onClick={() => setCancelModal(b.id)}
                          >
                            Cancel
                          </button>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableScrollWrapper>
        </div>
      )}

      {/* Confirm Booking Modal */}
      {showBookingForm && selectedSlot && (
        <div className="portal-inv-overlay" onClick={() => setShowBookingForm(false)}>
          <div className="portal-inv-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <CalendarDays size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Confirm Booking</h2>
                  </div>
                  <p className="portal-inv-modal-sub">
                    {selectedDate} · {selectedSlot.start}–{selectedSlot.end}
                  </p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={() => setShowBookingForm(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleBook}>
              <div className="portal-inv-modal-body">
                <div className="portal-modal-field">
                  <label>Number of Guests</label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={bookingForm.paxCount}
                    onChange={(e) => setBookingForm((f) => ({ ...f, paxCount: parseInt(e.target.value, 10) || 1 }))}
                  />
                </div>
                <div className="portal-modal-field">
                  <label>Purpose (optional)</label>
                  <input
                    type="text"
                    value={bookingForm.purpose}
                    maxLength={255}
                    placeholder="e.g. Family gathering"
                    onChange={(e) => setBookingForm((f) => ({ ...f, purpose: e.target.value }))}
                  />
                </div>
              </div>
              <div className="portal-inv-modal-foot">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowBookingForm(false)}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={isCreating}>
                  {isCreating ? 'Booking…' : 'Confirm Booking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel Booking Modal */}
      {cancelModal && (
        <div className="portal-inv-overlay" onClick={() => setCancelModal(null)}>
          <div className="portal-inv-modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <CalendarDays size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Cancel Booking</h2>
                  </div>
                  <p className="portal-inv-modal-sub">Provide a reason for cancellation</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={() => setCancelModal(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="portal-inv-modal-body">
              <div className="portal-modal-field">
                <label>Reason <span style={{ color: '#ef4444' }}>*</span></label>
                <textarea
                  rows={3}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Why are you cancelling?"
                />
              </div>
            </div>
            <div className="portal-inv-modal-foot">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setCancelModal(null)}>
                Keep Booking
              </button>
              <button
                type="button"
                className="pms-act-btn pms-act-btn--danger"
                disabled={!cancelReason.trim()}
                onClick={handleCancel}
              >
                Cancel Booking
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
