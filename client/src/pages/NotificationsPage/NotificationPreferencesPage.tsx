import { useState, useEffect, useMemo, Fragment } from 'react';
import {
  Bell,
  Mail,
  Monitor,
  Moon,
  Sun,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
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

type ChannelBoolKey = 'emailEnabled' | 'inAppEnabled';

const CHANNEL_INFO: {
  key: ChannelBoolKey;
  label: string;
  icon: React.ReactNode;
  channelKey: string;
}[] = [
  { key: 'emailEnabled', label: 'Email', icon: <Mail size={14} />, channelKey: 'email' },
  { key: 'inAppEnabled', label: 'In-App', icon: <Monitor size={14} />, channelKey: 'in_app' },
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

  const [prefs, setPrefs] = useState<NotificationPref[]>([]);
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('07:00');
  const [savedSnapshot, setSavedSnapshot] = useState<PrefSnapshot | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(() => new Set());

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

  // Toggle only templates that actually support the given channel
  const toggleAllChannel = (field: ChannelBoolKey, channelKey: string, enabled: boolean) => {
    setPrefs((prev) =>
      prev.map((p) =>
        p.channels.includes(channelKey) ? { ...p, [field]: enabled } : p,
      ),
    );
  };

  // Toggle all supported channels for every item in a single category
  const toggleCategoryAll = (category: string, enable: boolean) => {
    setPrefs((prev) =>
      prev.map((p) => {
        if (guessCategory(p.templateCode) !== category) return p;
        return {
          ...p,
          emailEnabled: p.channels.includes('email') ? enable : p.emailEnabled,
          inAppEnabled: p.channels.includes('in_app') ? enable : p.inAppEnabled,
        };
      }),
    );
  };

  // 1-Click Notification Presets
  const applyPreset = (preset: 'all' | 'in_app_only' | 'email_only' | 'mute') => {
    setPrefs((prev) =>
      prev.map((p) => {
        const supports = (ch: string) => p.channels.includes(ch);
        if (preset === 'all') {
          return {
            ...p,
            emailEnabled: supports('email') ? true : p.emailEnabled,
            inAppEnabled: supports('in_app') ? true : p.inAppEnabled,
          };
        }
        if (preset === 'in_app_only') {
          return {
            ...p,
            emailEnabled: supports('email') ? false : p.emailEnabled,
            inAppEnabled: supports('in_app') ? true : p.inAppEnabled,
          };
        }
        if (preset === 'email_only') {
          return {
            ...p,
            emailEnabled: supports('email') ? true : p.emailEnabled,
            inAppEnabled: supports('in_app') ? false : p.inAppEnabled,
          };
        }
        // mute
        return {
          ...p,
          emailEnabled: supports('email') ? false : p.emailEnabled,
          inAppEnabled: supports('in_app') ? false : p.inAppEnabled,
        };
      }),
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
          { value: 'critical', label: 'Critical Only' },
          { value: 'standard', label: 'Standard' },
        ],
      },
    ],
    [allCategories],
  );

  const isFiltering = Boolean(search.trim() || categoryFilter || channelFilter || priorityFilter);

  const filteredPrefs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prefs.filter((p) => {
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
    });
  }, [prefs, search, categoryFilter, channelFilter, priorityFilter]);

  const grouped = useMemo(() => {
    const groups: Record<string, NotificationPref[]> = {};
    filteredPrefs.forEach((p) => {
      const cat = guessCategory(p.templateCode);
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(p);
    });
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredPrefs]);

  const hasAnyCollapsed = allCategories.some((c) => collapsedCategories.has(c));

  const toggleCategoryCollapse = (cat: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const handleToggleExpandAll = () => {
    if (hasAnyCollapsed) setCollapsedCategories(new Set());
    else setCollapsedCategories(new Set(allCategories));
  };

  return (
    <div className="page-content" style={{ paddingBottom: hasChanges ? 84 : undefined }}>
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
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
                {isLoading ? (
                  <span
                    className="pms-skeleton-line"
                    style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                  />
                ) : (
                  `${prefs.length} total`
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

      {isLoading ? (
        <TableSkeleton columns={3} rows={6} />
      ) : (
        <>
          {/* Quick Presets & Accurate Master Channel Controls */}
          {prefs.length > 0 && (
            <div className="np-controls-card">
              <div className="np-controls-row">
                <div className="np-controls-group">
                  <span className="np-controls-label">Presets</span>
                  <button type="button" className="np-pill-btn" onClick={() => applyPreset('all')}>
                    All On
                  </button>
                  <button type="button" className="np-pill-btn" onClick={() => applyPreset('in_app_only')}>
                    In-App Only
                  </button>
                  <button type="button" className="np-pill-btn" onClick={() => applyPreset('email_only')}>
                    Email Only
                  </button>
                  <button type="button" className="np-pill-btn" onClick={() => applyPreset('mute')}>
                    Mute All
                  </button>
                </div>
              </div>

              <div className="np-controls-divider" />

              <div className="np-controls-row">
                <div className="np-controls-group">
                  <span className="np-controls-label">Channels</span>
                  {CHANNEL_INFO.map((ch) => {
                    const supported = prefs.filter((p) => p.channels.includes(ch.channelKey));
                    const enabledCount = supported.filter((p) => p[ch.key]).length;
                    const totalSupported = supported.length;
                    const allOn = totalSupported > 0 && enabledCount === totalSupported;
                    const allOff = enabledCount === 0;
                    const stateLabel =
                      totalSupported === 0
                        ? 'Unavailable'
                        : allOn
                          ? 'All On'
                          : allOff
                            ? 'All Off'
                            : `${enabledCount}/${totalSupported}`;

                    return (
                      <button
                        key={ch.key}
                        type="button"
                        disabled={totalSupported === 0}
                        className={`np-pill-btn${allOn ? ' is-active' : !allOff && totalSupported > 0 ? ' is-partial' : ''}`}
                        onClick={() => toggleAllChannel(ch.key, ch.channelKey, !allOn)}
                        title={
                          totalSupported === 0
                            ? `No templates support ${ch.label}`
                            : `${allOn ? 'Disable' : 'Enable'} ${ch.label} for all ${totalSupported} supported notifications`
                        }
                      >
                        {ch.icon}
                        <span>{ch.label}</span>
                        <span className="np-pill-state">· {stateLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Standard Search + Filter Toolbar */}
          <div className="users-toolbar">
            <SearchInput
              id="notification-prefs-search"
              value={search}
              onChange={setSearch}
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
              }}
              onClearAll={() => {
                setCategoryFilter('');
                setChannelFilter('');
                setPriorityFilter('');
              }}
            />
            {!isFiltering && allCategories.length > 1 && (
              <div className="np-toolbar-actions">
                <button
                  type="button"
                  className="np-expand-btn"
                  onClick={handleToggleExpandAll}
                >
                  {hasAnyCollapsed ? (
                    <>
                      <ChevronsUpDown size={14} />
                      <span>Expand All</span>
                    </>
                  ) : (
                    <>
                      <ChevronsDownUp size={14} />
                      <span>Collapse All</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Single Unified Grouped Table (Email + In-App) */}
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table np-table" id="notification-preferences-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 260 }}>Notification</th>
                    {CHANNEL_INFO.map((ch) => (
                      <th key={ch.key} className="np-ch-th">
                        <span className="np-th-inner">
                          {ch.icon}
                          <span>{ch.label}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grouped.length === 0 ? (
                    <tr>
                      <td colSpan={3} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {prefs.length === 0
                          ? 'No notification templates configured yet.'
                          : 'No notifications match your search or filters.'}
                      </td>
                    </tr>
                  ) : (
                    grouped.map(([category, items]) => {
                      const isCollapsed = !isFiltering && collapsedCategories.has(category);
                      const allCatOn = items.every((p) =>
                        CHANNEL_INFO.every((ch) => !p.channels.includes(ch.channelKey) || p[ch.key]),
                      );

                      return (
                        <Fragment key={category}>
                          <tr className="np-cat-row">
                            <td colSpan={3}>
                              <div className="np-cat-header">
                                <button
                                  type="button"
                                  className="np-cat-toggle-btn"
                                  onClick={() => !isFiltering && toggleCategoryCollapse(category)}
                                  aria-expanded={!isCollapsed}
                                >
                                  {!isFiltering &&
                                    (isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />)}
                                  <span>{category}</span>
                                  <span className="np-cat-count">{items.length}</span>
                                </button>

                                <button
                                  type="button"
                                  className="np-cat-all-btn"
                                  onClick={() => toggleCategoryAll(category, !allCatOn)}
                                >
                                  {allCatOn ? 'Turn all off' : 'Turn all on'}
                                </button>
                              </div>
                            </td>
                          </tr>

                          {!isCollapsed &&
                            items.map((p) => (
                              <tr key={p.templateCode}>
                                <td title={p.templateCode}>
                                  <div className="np-item-name-line">
                                    <span className="np-item-name">{p.name}</span>
                                    {p.isCritical && <span className="np-critical-badge">Critical</span>}
                                  </div>
                                  {p.description && <div className="np-item-desc">{p.description}</div>}
                                </td>
                                {CHANNEL_INFO.map((ch) => {
                                  const supported = p.channels.includes(ch.channelKey);
                                  const enabled = p[ch.key];
                                  return (
                                    <td key={ch.key} className="np-ch-td">
                                      {supported ? (
                                        <PrefSwitch
                                          checked={enabled}
                                          onChange={() => toggle(p.templateCode, ch.key)}
                                          ariaLabel={`${enabled ? 'Disable' : 'Enable'} ${ch.label} for ${p.name}`}
                                        />
                                      ) : (
                                        <span className="text-muted" style={{ opacity: 0.35 }}>
                                          —
                                        </span>
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {/* Quiet Hours Card (Emerald Theme + Toggle + Presets) */}
          <div className="np-quiet-card">
            <div className="np-quiet-head">
              <div className="np-quiet-head-left">
                <span className="np-quiet-icon" aria-hidden="true">
                  <Moon size={18} />
                </span>
                <div>
                  <h3 className="np-quiet-title">Quiet Hours</h3>
                  <p className="np-quiet-sub">
                    Pause non-critical notifications during off-hours. Critical security and billing alerts still deliver immediately.
                  </p>
                </div>
              </div>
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

            {quietEnabled && (
              <div className="np-quiet-body">
                <div className="np-quiet-presets">
                  <span className="np-controls-label">Quick Schedule</span>
                  {QUIET_PRESETS.map((preset) => {
                    const active = quietStart === preset.start && quietEnd === preset.end;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        className={`np-pill-btn${active ? ' is-active' : ''}`}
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

                <div className="np-quiet-grid">
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Moon size={13} /> Start Time
                    </label>
                    <input
                      type="time"
                      className="input-full"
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
                      className="input-full"
                      value={quietEnd}
                      onChange={(e) => setQuietEnd(e.target.value)}
                    />
                  </div>
                </div>

                {quietStart && quietEnd && (
                  <div className="np-quiet-status">
                    <CheckCircle size={14} />
                    <span>
                      Quiet hours active: <strong>{quietStart}</strong> to <strong>{quietEnd}</strong>
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* Floating Unsaved Changes Bar (Emerald Theme + Discard) */}
      {hasChanges && (
        <div className="np-unsaved-bar" role="status" aria-live="polite">
          <span className="np-unsaved-dot" aria-hidden="true" />
          <span>You have unsaved changes</span>
          <div className="np-unsaved-actions">
            <button type="button" className="btn btn-sm" onClick={handleDiscard} disabled={saving}>
              Discard
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleSave}
              disabled={saving}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              {saving && <Loader2 size={13} className="spin" />}
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
