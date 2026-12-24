import { useState, useEffect, useMemo } from 'react';
import {
  Bell,
  Moon,
  Sun,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { TableSkeleton } from '../../components/common/SkeletonLoaders';
import { SearchInput } from '../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../components/common/AddFilterBar';
import { TableScrollWrapper } from '../../components/TableScrollWrapper';
import {
  useGetPreferencesQuery,
  useUpdatePreferencesMutation,
  type NotificationPref,
} from '../../store/api/notificationsApi';
import './NotificationPreferencesPage.css';

type TabId = 'preferences' | 'quiet-hours';
type ChannelBoolKey = 'emailEnabled' | 'inAppEnabled';

const PAGE_SIZE = 25;

const CHANNEL_INFO: {
  key: ChannelBoolKey;
  label: string;
  channelKey: string;
}[] = [
  { key: 'emailEnabled', label: 'Email', channelKey: 'email' },
  { key: 'inAppEnabled', label: 'In-App', channelKey: 'in_app' },
];

const QUIET_PRESETS = [
  { label: 'Night (22:00 – 07:00)', start: '22:00', end: '07:00' },
  { label: 'Evening (21:00 – 08:00)', start: '21:00', end: '08:00' },
  { label: 'Late Night (23:00 – 06:00)', start: '23:00', end: '06:00' },
];

function guessCategory(code: string): string {
  const map: Record<string, string> = {
    invoice: 'Billing & Invoices',
    payment: 'Billing & Invoices',
    receipt: 'Billing & Invoices',
    billing: 'Billing & Invoices',
    lease: 'Lease & Contracts',
    tenant: 'Tenant Management',
    resident: 'Resident Management',
    maintenance: 'Maintenance',
    ticket: 'Maintenance',
    work: 'Maintenance',
    booking: 'Facility Booking',
    visitor: 'Visitor Management',
    announcement: 'Community',
    complaint: 'Community',
    security: 'Security & Access',
    system: 'System',
  };
  const prefix = code.split('_')[0];
  return map[prefix] || 'General';
}

function PrefSwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      className={`np-switch${checked ? ' is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="np-switch-thumb" />
    </button>
  );
}

interface PrefSnapshot {
  prefs: NotificationPref[];
  quietEnabled: boolean;
  quietStart: string;
  quietEnd: string;
}

export default function NotificationPreferencesPage() {
  const { data, isLoading } = useGetPreferencesQuery();
  const [updatePrefs, { isLoading: saving }] = useUpdatePreferencesMutation();

  const [activeTab, setActiveTab] = useState<TabId>('preferences');
  const [prefs, setPrefs] = useState<NotificationPref[]>([]);
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('07:00');
  const [savedSnapshot, setSavedSnapshot] = useState<PrefSnapshot | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (data?.data) {
      const loadedPrefs = data.data.preferences;
      const hasQuiet = Boolean(data.data.quietHoursStart && data.data.quietHoursEnd);
      const start = data.data.quietHoursStart || '22:00';
      const end = data.data.quietHoursEnd || '07:00';
      setPrefs(loadedPrefs);
      setQuietEnabled(hasQuiet);
      setQuietStart(start);
      setQuietEnd(end);
      setSavedSnapshot({
        prefs: loadedPrefs,
        quietEnabled: hasQuiet,
        quietStart: start,
        quietEnd: end,
      });
    }
  }, [data]);

  const hasChanges = useMemo(() => {
    if (!savedSnapshot) return false;
    if (quietEnabled !== savedSnapshot.quietEnabled) return true;
    if (quietEnabled && (quietStart !== savedSnapshot.quietStart || quietEnd !== savedSnapshot.quietEnd)) {
      return true;
    }
    return JSON.stringify(prefs) !== JSON.stringify(savedSnapshot.prefs);
  }, [prefs, quietEnabled, quietStart, quietEnd, savedSnapshot]);

  const handleDiscard = () => {
    if (!savedSnapshot) return;
    setPrefs(savedSnapshot.prefs);
    setQuietEnabled(savedSnapshot.quietEnabled);
    setQuietStart(savedSnapshot.quietStart);
    setQuietEnd(savedSnapshot.quietEnd);
  };

  const toggle = (code: string, field: ChannelBoolKey) => {
    setPrefs((prev) =>
      prev.map((p) => (p.templateCode === code ? { ...p, [field]: !p[field] } : p)),
    );
  };

  const handleSave = async () => {
    if (quietEnabled && (!quietStart || !quietEnd)) {
      toast.error('Please select both start and end times for Quiet Hours');
      return;
    }
    try {
      await updatePrefs({
        preferences: prefs.map((p) => ({
          templateCode: p.templateCode,
          emailEnabled: p.emailEnabled,
          smsEnabled: false,
          pushEnabled: false,
          inAppEnabled: p.inAppEnabled,
        })),
        quietHoursStart: quietEnabled ? quietStart : null,
        quietHoursEnd: quietEnabled ? quietEnd : null,
      }).unwrap();
      setSavedSnapshot({
        prefs,
        quietEnabled,
        quietStart,
        quietEnd,
      });
      toast.success('Notification preferences saved');
    } catch {
      toast.error('Failed to save preferences');
    }
  };

  const allCategories = useMemo(() => {
    const set = new Set<string>();
    prefs.forEach((p) => set.add(guessCategory(p.templateCode)));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [prefs]);

  const filterFields = useMemo<FilterFieldDef[]>(
    () => [
      ...(allCategories.length > 1
        ? [
            {
              key: 'category',
              label: 'Category',
              options: allCategories.map((c) => ({ value: c, label: c })),
            },
          ]
        : []),
      {
        key: 'channel',
        label: 'Channel',
        options: CHANNEL_INFO.map((c) => ({ value: c.channelKey, label: c.label })),
      },
      {
        key: 'priority',
        label: 'Priority',
        options: [
          { value: 'critical', label: 'Critical' },
          { value: 'standard', label: 'Standard' },
        ],
      },
    ],
    [allCategories],
  );

  const filteredPrefs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prefs
      .filter((p) => {
        const cat = guessCategory(p.templateCode);
        if (categoryFilter && cat !== categoryFilter) return false;
        if (channelFilter && !p.channels.includes(channelFilter)) return false;
        if (priorityFilter === 'critical' && !p.isCritical) return false;
        if (priorityFilter === 'standard' && p.isCritical) return false;
        if (q) {
          const hay = `${p.name} ${p.description || ''} ${p.templateCode} ${cat}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const catCmp = guessCategory(a.templateCode).localeCompare(guessCategory(b.templateCode));
        if (catCmp !== 0) return catCmp;
        return a.name.localeCompare(b.name);
      });
  }, [prefs, search, categoryFilter, channelFilter, priorityFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredPrefs.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedPrefs = filteredPrefs.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const startItem = filteredPrefs.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const endItem = Math.min(currentPage * PAGE_SIZE, filteredPrefs.length);

  const isListTab = activeTab === 'preferences';

  return (
    <div className="page-content">
      {/* Standard Page Header */}
      <div className="page-header">
        <div className="page-header-row" style={{ alignItems: 'center' }}>
          <div className="page-title-row" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div
              className="page-icon-lg"
              style={{
                width: 46,
                height: 46,
                borderRadius: 12,
                background: 'rgba(16, 185, 129, 0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent)',
                flexShrink: 0,
              }}
            >
              <Bell size={22} />
            </div>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Notification Preferences</h1>
              <p
                style={{
                  fontSize: '0.82rem',
                  color: 'var(--text-muted)',
                  margin: '2px 0 0',
                  minHeight: 18,
                  visibility: isListTab ? 'visible' : 'hidden',
                }}
                aria-hidden={!isListTab || undefined}
              >
                {isListTab ? (
                  isLoading ? (
                    <span
                      className="pms-skeleton-line"
                      style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                    />
                  ) : (
                    `${filteredPrefs.length} total`
                  )
                ) : (
                  '\u00A0'
                )}
              </p>
            </div>
          </div>

          <div className="np-header-actions">
            {hasChanges && (
              <button type="button" className="btn" onClick={handleDiscard} disabled={saving}>
                Discard
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSave}
              disabled={saving || !hasChanges}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              {saving && <Loader2 size={14} className="spin" />}
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </div>
      </div>

      {/* Standard Tabs */}
      <div className="tabs">
        <button
          type="button"
          className={`tab ${activeTab === 'preferences' ? 'active' : ''}`}
          onClick={() => setActiveTab('preferences')}
        >
          Preferences
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'quiet-hours' ? 'active' : ''}`}
          onClick={() => setActiveTab('quiet-hours')}
        >
          Quiet Hours
          {quietEnabled && <span className="np-tab-active-dot" aria-label="Active" />}
        </button>
      </div>

      {/* Tab Content */}
      <div className="tab-content">
        {activeTab === 'preferences' && (
          <>
            <div className="users-toolbar">
              <SearchInput
                id="notification-prefs-search"
                value={search}
                onChange={(val) => {
                  setSearch(val);
                  setPage(1);
                }}
              />
              <AddFilterBar
                fields={filterFields}
                values={{
                  category: categoryFilter,
                  channel: channelFilter,
                  priority: priorityFilter,
                }}
                onChange={(key, value) => {
                  if (key === 'category') setCategoryFilter(value);
                  else if (key === 'channel') setChannelFilter(value);
                  else if (key === 'priority') setPriorityFilter(value);
                  setPage(1);
                }}
                onClearAll={() => {
                  setCategoryFilter('');
                  setChannelFilter('');
                  setPriorityFilter('');
                  setPage(1);
                }}
              />
            </div>

            {isLoading ? (
              <TableSkeleton columns={5} rows={6} />
            ) : (
              <>
                <div className="users-table-wrap billing-table-wrap">
                  <TableScrollWrapper>
                    <table
                      className="audit-table billing-table users-table np-table portal-mobile-cards"
                      id="notification-preferences-table"
                    >
                      <thead>
                        <tr>
                          <th style={{ minWidth: 280 }}>Notification</th>
                          <th style={{ width: 175 }}>Category</th>
                          <th style={{ width: 115 }}>Priority</th>
                          <th className="np-ch-th">Email</th>
                          <th className="np-ch-th">In-App</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedPrefs.length === 0 ? (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                              {prefs.length === 0
                                ? 'No notification templates configured yet.'
                                : 'No notifications match your search or filters.'}
                            </td>
                          </tr>
                        ) : (
                          pagedPrefs.map((p) => (
                            <tr key={p.templateCode}>
                              <td className="pmc-primary" title={p.templateCode}>
                                <div className="np-item-cell">
                                  <span className="np-item-name">{p.name}</span>
                                  {p.description && <span className="np-item-desc">{p.description}</span>}
                                </div>
                              </td>
                              <td data-label="Category">
                                <span className="np-category-text">{guessCategory(p.templateCode)}</span>
                              </td>
                              <td className="pmc-status">
                                {p.isCritical ? (
                                  <span className="status-badge warning">Critical</span>
                                ) : (
                                  <span className="np-priority-standard">Standard</span>
                                )}
                              </td>
                              {CHANNEL_INFO.map((ch) => {
                                const supported = p.channels.includes(ch.channelKey);
                                const enabled = p[ch.key];
                                return (
                                  <td key={ch.key} className="np-ch-td" data-label={ch.label}>
                                    {supported ? (
                                      <PrefSwitch
                                        checked={enabled}
                                        onChange={() => toggle(p.templateCode, ch.key)}
                                        ariaLabel={`${enabled ? 'Disable' : 'Enable'} ${ch.label} for ${p.name}`}
                                      />
                                    ) : (
                                      <span className="text-muted" style={{ opacity: 0.4 }}>
                                        —
                                      </span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </TableScrollWrapper>
                </div>

                {filteredPrefs.length > PAGE_SIZE && (
                  <div className="billing-pagination">
                    <div className="pagination-left">
                      <span className="page-info">
                        {startItem}–{endItem} of {filteredPrefs.length}
                      </span>
                    </div>
                    <div className="page-btns">
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        title="Previous page"
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <span className="page-num-display">
                        Page {currentPage} of {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={currentPage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        title="Next page"
                      >
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {activeTab === 'quiet-hours' && (
          <div className="np-quiet-card">
            <div className="np-quiet-head">
              <div>
                <h2 className="np-quiet-title">Quiet Hours</h2>
                <p className="np-quiet-sub">
                  Pause non-critical notifications during off-hours. Critical security and billing alerts still deliver immediately.
                </p>
              </div>
              <div className="np-quiet-head-right">
                <span className={`status-badge ${quietEnabled ? 'active' : 'inactive'}`}>
                  {quietEnabled ? 'Active' : 'Off'}
                </span>
                <PrefSwitch
                  checked={quietEnabled}
                  onChange={(next) => {
                    setQuietEnabled(next);
                    if (next && (!quietStart || !quietEnd)) {
                      setQuietStart('22:00');
                      setQuietEnd('07:00');
                    }
                  }}
                  ariaLabel="Enable Quiet Hours"
                />
              </div>
            </div>

            <div className="np-quiet-body">
              {quietEnabled ? (
                <>
                  <div className="np-quiet-presets">
                    <span className="np-preset-label">Presets</span>
                    <div className="np-preset-pills">
                      {QUIET_PRESETS.map((preset) => {
                        const active = quietStart === preset.start && quietEnd === preset.end;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            className={`np-preset-pill${active ? ' is-active' : ''}`}
                            onClick={() => {
                              setQuietStart(preset.start);
                              setQuietEnd(preset.end);
                            }}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="np-quiet-grid">
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Moon size={13} /> Start Time
                      </label>
                      <input
                        type="time"
                        className="input-full np-time-input"
                        value={quietStart}
                        onChange={(e) => setQuietStart(e.target.value)}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Sun size={13} /> End Time
                      </label>
                      <input
                        type="time"
                        className="input-full np-time-input"
                        value={quietEnd}
                        onChange={(e) => setQuietEnd(e.target.value)}
                      />
                    </div>
                  </div>

                  {quietStart && quietEnd && (
                    <div className="np-quiet-status">
                      <CheckCircle size={14} />
                      <span>
                        Quiet hours active from <strong>{quietStart}</strong> to <strong>{quietEnd}</strong>
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <p className="np-quiet-off-note">
                  Quiet hours are currently disabled. Turn on the switch above to silence non-critical notifications during your chosen hours.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
