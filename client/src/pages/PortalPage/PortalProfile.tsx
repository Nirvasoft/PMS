import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { TableSkeleton } from '../../components/common/SkeletonLoaders';
import {
  useGetPortalProfileQuery,
  useUpdatePortalProfileMutation,
  useGetPortalPushVapidKeyQuery,
  useSubscribePortalPushMutation,
  useUnsubscribePortalPushMutation,
  useSendPortalTestPushMutation,
} from '../../store/api/portalApi';
import {
  isPushSupported,
  isIosDevice,
  isStandalonePwa,
  getExistingPushSubscription,
  subscribeBrowserPush,
  unsubscribeBrowserPush,
} from '../../utils/portalPush';
import toast from 'react-hot-toast';
import { User, Shield, BellRing, BellOff, Send } from 'lucide-react';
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
  const f = (firstName || '').trim();
  const l = (lastName || '').trim();
  if (f && l && /^\d+$/.test(f)) return l;
  return [f, l].filter(Boolean).join(' ') || 'Tenant';
}

export default function PortalProfile() {
  const navigate = useNavigate();
  const { data: profile, isLoading } = useGetPortalProfileQuery();
  const [updateProfile, { isLoading: saving }] = useUpdatePortalProfileMutation();

  const [mobile, setMobile] = useState('');
  const [timezone, setTimezone] = useState('Asia/Yangon');
  const [locale, setLocale] = useState('en');

  // Phone Push Notifications state (Tenant Portal only)
  const { data: vapidData } = useGetPortalPushVapidKeyQuery();
  const [subscribePush, { isLoading: subscribingPush }] = useSubscribePortalPushMutation();
  const [unsubscribePush, { isLoading: unsubscribingPush }] = useUnsubscribePortalPushMutation();
  const [sendTestPush, { isLoading: testingPush }] = useSendPortalTestPushMutation();
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [checkingPush, setCheckingPush] = useState(true);

  const pushSupported = isPushSupported();
  const isInsecureHttp = typeof window !== 'undefined' && !window.isSecureContext;
  const permissionDenied = typeof Notification !== 'undefined' && Notification.permission === 'denied';
  const needsIosInstall = isIosDevice() && !isStandalonePwa();

  useEffect(() => {
    let active = true;
    getExistingPushSubscription()
      .then((sub) => {
        if (!active) return;
        setPushSubscribed(Boolean(sub));
        // Re-sync existing browser subscription with server in case DB was reset
        const json = sub?.toJSON();
        if (json?.endpoint && json?.keys?.p256dh && json?.keys?.auth) {
          subscribePush({
            endpoint: json.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          }).catch(() => {});
        }
      })
      .finally(() => {
        if (active) setCheckingPush(false);
      });
    return () => {
      active = false;
    };
  }, [subscribePush]);

  const handleEnablePush = async () => {
    if (!vapidData?.publicKey) {
      toast.error('Push notifications are not configured on the server.');
      return;
    }
    try {
      const sub = await subscribeBrowserPush(vapidData.publicKey);
      await subscribePush(sub).unwrap();
      setPushSubscribed(true);
      toast.success('Phone notifications enabled!');
    } catch (err: any) {
      toast.error(err?.message || err?.data?.errors?.[0]?.message || 'Failed to enable notifications');
    }
  };

  const handleDisablePush = async () => {
    try {
      const endpoint = await unsubscribeBrowserPush();
      await unsubscribePush({ endpoint: endpoint || undefined }).unwrap();
      setPushSubscribed(false);
      toast.success('Phone notifications disabled');
    } catch {
      toast.error('Failed to disable notifications');
    }
  };

  const handleTestPush = async () => {
    try {
      const res = await sendTestPush().unwrap();
      if (res.sent > 0) {
        toast.success('Test notification sent to your device');
      } else {
        toast.error('No active push subscription found. Please re-enable notifications.');
      }
    } catch {
      toast.error('Failed to send test notification');
    }
  };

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
    } catch (err: any) {
      toast.error(err?.data?.errors?.[0]?.message || 'Failed to update profile');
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

      {/* Phone Push Notifications Card (Tenant Portal Only) */}
      <div className="portal-dash-card" style={{ marginTop: 16 }} id="portal-phone-push-card">
        <div className="portal-dash-card-head">
          <div className="portal-dash-card-title">
            <BellRing size={15} />
            <h3>Phone Push Notifications</h3>
          </div>
          <span className={`inv-status inv-status--${pushSubscribed ? 'paid' : 'draft'}`}>
            {checkingPush ? 'Checking…' : pushSubscribed ? 'Enabled' : 'Disabled'}
          </span>
        </div>
        <div className="portal-dash-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            Receive real-time alerts on your phone screen for new invoices, maintenance updates, and announcements — even when Tenant Portal is closed.
          </p>

          {needsIosInstall ? (
            <div className="portal-inv-desc-box">
              On iPhone, tap <strong>Share → Add to Home Screen</strong> first, then open Tenant Portal from your Home Screen icon to enable phone notifications.
            </div>
          ) : isInsecureHttp ? (
            <div className="portal-inv-desc-box">
              Phone push notifications require <strong>HTTPS</strong>. You are currently viewing an insecure HTTP link — open Tenant Portal via HTTPS to enable lock-screen notifications.
            </div>
          ) : !pushSupported ? (
            <div className="portal-inv-desc-box">
              Push notifications are not supported by this browser. Please use Chrome (Android) or Safari (iOS 16.4+ Add to Home Screen).
            </div>
          ) : permissionDenied ? (
            <div className="portal-inv-desc-box">
              Notifications are blocked for this site. Please allow notifications in your phone browser&apos;s Site Settings, then refresh.
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {pushSubscribed ? (
                <>
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--primary"
                    disabled={testingPush}
                    onClick={handleTestPush}
                  >
                    <Send size={13} />
                    <span>{testingPush ? 'Sending…' : 'Send Test Notification'}</span>
                  </button>
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--danger"
                    disabled={unsubscribingPush}
                    onClick={handleDisablePush}
                  >
                    <BellOff size={13} />
                    <span>{unsubscribingPush ? 'Disabling…' : 'Disable'}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  disabled={subscribingPush || checkingPush || !vapidData?.enabled}
                  onClick={handleEnablePush}
                >
                  <BellRing size={13} />
                  <span>{subscribingPush ? 'Enabling…' : 'Enable Phone Notifications'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
