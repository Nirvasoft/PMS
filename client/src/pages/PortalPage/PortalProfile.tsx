import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { TableSkeleton } from '../../components/common/SkeletonLoaders';
import {
  useGetPortalProfileQuery,
  useUpdatePortalProfileMutation,
} from '../../store/api/portalApi';
import toast from 'react-hot-toast';
import { User, Shield } from 'lucide-react';
import '../admin/BillingPage/BillingPage.css';

const TIMEZONES = [
  'UTC',
  'Asia/Yangon',
  'Asia/Singapore',
  'Asia/Bangkok',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Sydney',
  'Pacific/Auckland',
];

function formatName(firstName?: string | null, lastName?: string | null): string {
  const l = (lastName || '').trim();
  const f = (firstName || '').trim();
  return l || f || 'Tenant';
}

export default function PortalProfile() {
  const navigate = useNavigate();
  const { data: profile, isLoading } = useGetPortalProfileQuery();
  const [updateProfile, { isLoading: saving }] = useUpdatePortalProfileMutation();

  const [mobile, setMobile] = useState('');
  const [timezone, setTimezone] = useState('Asia/Yangon');
  const [locale, setLocale] = useState('en');

  useEffect(() => {
    if (profile) {
      setMobile(profile.resident.mobile || '');
      setTimezone(profile.profile?.timezone || 'Asia/Yangon');
      setLocale(profile.profile?.locale || 'en');
    }
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateProfile({ mobile, timezone, locale }).unwrap();
      toast.success('Profile updated');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to update profile');
    }
  };

  if (isLoading) {
    return (
      <div className="billing-page">
        <TableSkeleton columns={4} rows={4} />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="billing-page">
        <div className="page-header">
          <div className="page-title-row">
            <div className="page-icon-lg">
              <User size={22} />
            </div>
            <div>
              <h1>My Profile</h1>
              <p>Unavailable</p>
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
        <div className="billing-table-wrap">
          <div className="billing-empty">Profile not available.</div>
        </div>
      </div>
    );
  }

  const { resident } = profile;
  const fullName = formatName(resident.firstName, resident.lastName);
  const roleLabel =
    resident.residentType === 'primary_tenant'
      ? 'Primary Tenant'
      : resident.residentType.replace(/_/g, ' ');

  return (
    <div className="billing-page">
      {/* Header — identical to Main PMS */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <User size={22} />
          </div>
          <div>
            <h1>My Profile</h1>
            <p>{roleLabel}</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--primary"
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/portal')}
          >
            Close
          </button>
        </div>
      </div>

      {/* 2-Column Balanced Profile Layout */}
      <div className="portal-dash-grid">
        {/* Account Overview */}
        <div className="portal-dash-card" id="portal-profile-card">
          <div className="portal-dash-card-head">
            <div className="portal-dash-card-title">
              <User size={15} />
              <h3>Account Summary</h3>
            </div>
            <span className="inv-status inv-status--paid">{roleLabel}</span>
          </div>
          <div className="portal-dash-card-body">
            <div className="portal-kv-list">
              <div className="portal-kv-row">
                <span className="portal-kv-label">Full Name</span>
                <span className="portal-kv-val">{fullName}</span>
              </div>
              <div className="portal-kv-row">
                <span className="portal-kv-label">Email</span>
                <span className="portal-kv-val">{resident.email || '—'}</span>
              </div>
              <div className="portal-kv-row">
                <span className="portal-kv-label">Mobile</span>
                <span className="portal-kv-val">{resident.mobile || '—'}</span>
              </div>
              {resident.vehiclePlate && (
                <div className="portal-kv-row">
                  <span className="portal-kv-label">Vehicle Plate</span>
                  <span className="portal-kv-val">{resident.vehiclePlate}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Contact & Preferences Form */}
        <div className="portal-dash-card" id="portal-profile-form">
          <div className="portal-dash-card-head">
            <div className="portal-dash-card-title">
              <Shield size={15} />
              <h3>Contact &amp; Preferences</h3>
            </div>
          </div>
          <form onSubmit={handleSave}>
            <div className="portal-dash-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="portal-modal-field">
                <label>Mobile Number</label>
                <input
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="+95-9xxx-xxxx"
                />
              </div>
              <div className="portal-modal-row">
                <div className="portal-modal-field">
                  <label>Timezone</label>
                  <select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="portal-modal-field">
                  <label>Language / Locale</label>
                  <select value={locale} onChange={(e) => setLocale(e.target.value)}>
                    <option value="en">English</option>
                    <option value="my">Myanmar</option>
                    <option value="th">Thai</option>
                    <option value="en-SG">English (Singapore)</option>
                    <option value="zh">Chinese</option>
                  </select>
                </div>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
