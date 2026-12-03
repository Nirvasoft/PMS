import { useState, useRef, useEffect, useMemo, type ReactNode, type CSSProperties } from 'react';
import { NavLink, useLocation, Link } from 'react-router-dom';
import { Building2, Home, ChevronDown, ChevronRight, Menu, X } from 'lucide-react';
import { useAppSelector } from '../store';
import { isAdminRole } from '../utils/permissions';
import { useFeatureFlags, type FeatureFlagKey } from '../hooks/useFeatureFlags';
import { ALL_PROPERTIES } from '../hooks/useSelectedPropertyId';
import './HorizontalNavbar.css';

interface NavMenuItem {
  to: string;
  label: string;
  end?: boolean;
  permission?: string | string[];
  flag?: FeatureFlagKey;
  isActiveOverride?: (pathname: string) => boolean;
}

interface NavSubGroup {
  id: string;
  title: string;
  flag?: FeatureFlagKey;
  items: NavMenuItem[];
}

interface NavTopGroup {
  id: string;
  label: string;
  to?: string; // direct top-level link
  permission?: string | string[];
  alignRight?: boolean;
  items?: NavMenuItem[]; // 1-level dropdown (exact Sidebar section)
  subGroups?: NavSubGroup[]; // 2-level cascading dropdown (exact Sidebar sections)
}

/**
 * 1-to-1 mirror of every Sidebar section in DashboardPage.tsx (Option A — Zero Splitting).
 * Every section keeps its exact Sidebar title, exact items, and exact order so users
 * familiar with the Sidebar never have to re-learn where any screen lives.
 */
const NAV_GROUPS: NavTopGroup[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    to: '/dashboard',
    permission: 'dashboard.view',
  },
  {
    id: 'organization',
    label: 'Organization',
    items: [
      { to: '/admin/company', label: 'Company', permission: 'company.read' },
      { to: '/admin/billing/currency-rates', label: 'Currency Setup', permission: 'currency-rate.read' },
      { to: '/admin/prefix-setup', label: 'Prefix Setup', permission: 'prefix-setup.read' },
      { to: '/admin/properties', label: 'Properties', end: true, permission: 'properties.read' },
      { to: '/admin/tenants', label: 'Tenants', permission: 'tenants.read' },
      {
        to: '/admin/leases',
        label: 'Leases',
        permission: 'leases.read',
        flag: 'leasingEnabled',
        isActiveOverride: (p) => p.startsWith('/admin/leases') && !p.startsWith('/admin/leases/general-import'),
      },
      { to: '/admin/leases/general-import', label: 'General Import', permission: 'general-import.read', flag: 'leasingEnabled' },
    ],
  },
  {
    id: 'billing',
    label: 'Billing',
    items: [
      { to: '/admin/billing/dashboard', label: 'Dashboard', permission: 'billing-dashboard.read' },
      { to: '/admin/billing/schedules', label: 'Schedules', permission: 'billing-schedules.read' },
      { to: '/admin/billing/invoices', label: 'Invoices', permission: 'billing-invoices.read' },
      { to: '/admin/billing/charge-categories', label: 'Charge Categories', permission: 'charge-category.read' },
      { to: '/admin/billing/charge-types', label: 'Charge Types', permission: 'billing-charge-types.read' },
      { to: '/admin/billing/meter-setup', label: 'Meter Setup', permission: 'meter.read' },
      { to: '/admin/billing/meter-records', label: 'Meter Records', permission: 'meter.read' },
      { to: '/admin/billing/settings', label: 'Settings', permission: 'billing-settings.read' },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    subGroups: [
      {
        id: 'fin-ar',
        title: 'Accounts Receivable',
        items: [
          { to: '/admin/ar/receipts', label: 'Receipts', permission: 'ar-receipts.read' },
          { to: '/admin/ar/aging', label: 'Aging Report', permission: 'ar-aging.read' },
          { to: '/admin/ar/collections', label: 'Collections', permission: 'ar-collections.read' },
          { to: '/admin/ar/refunds', label: 'Refunds', permission: 'ar-refunds.read' },
          { to: '/admin/ar/statements', label: 'Statements', permission: 'ar-statements.read' },
          { to: '/admin/ar/credits', label: 'Tenant Credits', permission: 'ar-credits.read' },
        ],
      },
      {
        id: 'fin-ap',
        title: 'Accounts Payable',
        items: [
          { to: '/admin/ap/invoices', label: 'AP Invoices', permission: 'ap-invoices.read' },
          { to: '/admin/ap/vouchers', label: 'Payment Vouchers', permission: 'ap-vouchers.read' },
          { to: '/admin/ap/expenses', label: 'Expenses', permission: 'ap-expenses.read' },
        ],
      },
      {
        id: 'fin-gl',
        title: 'Finance',
        items: [
          { to: '/admin/gl/accounts', label: 'Chart of Accounts', permission: 'finance-coa.read' },
          { to: '/admin/gl/department-centers', label: 'Department', permission: 'finance-departments.read' },
          { to: '/admin/gl/cost-centers', label: 'Cost Centers', permission: 'finance-cost-centers.read' },
          { to: '/admin/gl/payment-methods', label: 'Payment Method Setup', permission: 'finance-payment-methods.read' },
          { to: '/admin/gl/journal-entries', label: 'Journal Entries', permission: 'finance-journal.read' },
          { to: '/admin/gl/fiscal-periods', label: 'Fiscal Periods', permission: 'finance-fiscal-periods.read' },
          { to: '/admin/gl/trial-balance', label: 'Trial Balance', permission: 'finance-trial-balance.read' },
          { to: '/admin/gl/detailed-trial-balance', label: 'Detailed Trial', permission: 'finance-detailed-trial.read' },
          { to: '/admin/gl/pnl', label: 'Profit & Loss', permission: 'finance-pnl.read' },
          { to: '/admin/gl/balance-sheet', label: 'Balance Sheet', permission: 'finance-balance-sheet.read' },
          { to: '/admin/gl/cash-flow', label: 'Cash Flow', permission: 'finance-cash-flow.read' },
          { to: '/admin/budgets', label: 'Budgets', permission: 'finance-budgets.read' },
          { to: '/admin/assets', label: 'Fixed Assets', permission: 'finance-assets.read' },
          { to: '/admin/banking', label: 'Banking', end: true, permission: 'finance-banking.read' },
          { to: '/admin/banking/gateway-transactions', label: 'Gateway Payments', permission: 'finance-gateway.read' },
        ],
      },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    subGroups: [
      {
        id: 'ops-maintenance',
        title: 'Maintenance',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/maintenance', label: 'Dashboard', end: true, permission: 'maintenance-dashboard.read' },
          { to: '/admin/maintenance/tickets', label: 'Tickets', permission: 'maintenance-tickets.read' },
          { to: '/admin/maintenance/technicians', label: 'Technician Schedule', permission: 'maintenance-technicians.read' },
          { to: '/admin/maintenance/sla-config', label: 'SLA Configuration', permission: 'maintenance-sla.read' },
          { to: '/admin/maintenance/pm', label: 'PM Schedules', end: true, permission: 'maintenance-pm.read' },
          { to: '/admin/maintenance/pm/calendar', label: 'PM Calendar', permission: 'maintenance-pm-calendar.read' },
        ],
      },
      {
        id: 'ops-facility',
        title: 'Facility',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/facility/assets', label: 'Asset Registry', permission: 'facility-assets.read' },
          { to: '/admin/facility/cam-costs', label: 'CAM Costs', permission: 'facility-cam.read' },
          { to: '/admin/facility/schedule', label: 'Booking Schedule', permission: 'facility-schedule.read' },
        ],
      },
      {
        id: 'ops-inventory',
        title: 'Inventory',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/inventory/dashboard', label: 'Dashboard', permission: 'inventory-dashboard.read' },
          { to: '/admin/inventory/items', label: 'Item Catalog', permission: 'inventory-items.read' },
          { to: '/admin/inventory/stock', label: 'Stock Levels', permission: 'inventory-stock.read' },
          { to: '/admin/inventory/stores', label: 'Stores', permission: 'inventory-stores.read' },
          { to: '/admin/inventory/movements', label: 'Movements', permission: 'inventory-movements.read' },
          { to: '/admin/inventory/purchase-requisitions', label: 'Purchase Requisitions', permission: 'inventory-purchase-req.read' },
        ],
      },
      {
        id: 'ops-housekeeping',
        title: 'Housekeeping',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/housekeeping/dashboard', label: 'Dashboard', permission: 'housekeeping-dashboard.read' },
          { to: '/admin/housekeeping', label: 'Tasks', end: true, permission: 'housekeeping-tasks.read' },
          { to: '/admin/housekeeping/schedules', label: 'Schedules', permission: 'housekeeping-schedules.read' },
          { to: '/admin/housekeeping/zones', label: 'Zones', permission: 'housekeeping-zones.read' },
          { to: '/admin/housekeeping/inspections', label: 'Inspections', permission: 'housekeeping-inspections.read' },
        ],
      },
      {
        id: 'ops-security',
        title: 'Security',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/security/dashboard', label: 'Dashboard', permission: 'security-dashboard.read' },
          { to: '/admin/security/incidents', label: 'Incidents', permission: 'security-incidents.read' },
          { to: '/admin/security/patrol', label: 'Patrol Logs', end: true, permission: 'security-patrol.read' },
          { to: '/admin/security/patrol/schedules', label: 'Patrol Schedules', permission: 'security-patrol-schedules.read' },
          { to: '/admin/security/patrol/scan', label: 'Patrol Scan', permission: 'security-patrol-scan.read' },
          { to: '/admin/security/access-events', label: 'Access Events', permission: 'security-access-events.read' },
          { to: '/admin/security/blacklist', label: 'Visitor Blacklist', permission: 'security-blacklist.read' },
        ],
      },
      {
        id: 'ops-parking',
        title: 'Parking',
        flag: 'parkingEnabled',
        items: [
          { to: '/admin/parking', label: 'Parking Overview', end: true, permission: 'parking-overview.read' },
          { to: '/admin/parking/allocations', label: 'Allocations', permission: 'parking-allocations.read' },
          { to: '/admin/parking/visitors', label: 'Visitor Parking', permission: 'parking-visitors.read' },
          { to: '/admin/parking/gate-logs', label: 'Gate Logs', permission: 'parking-gate-logs.read' },
          { to: '/admin/parking/vehicles', label: 'Vehicle Registry', permission: 'parking-vehicles.read' },
        ],
      },
    ],
  },
  {
    id: 'modules',
    label: 'Modules',
    subGroups: [
      {
        id: 'mod-crm',
        title: 'CRM',
        flag: 'crmEnabled',
        items: [
          { to: '/admin/crm/leads', label: 'Lead Pipeline', permission: 'crm-leads.read' },
          { to: '/admin/crm/campaigns', label: 'Campaigns', permission: 'crm-campaigns.read' },
        ],
      },
      {
        id: 'mod-mall',
        title: 'Shopping Mall',
        flag: 'mallModuleEnabled',
        items: [
          { to: '/admin/mall', label: 'Mall Dashboard', end: true, permission: 'mall-dashboard.read' },
          { to: '/admin/mall/shops', label: 'Shop Directory', permission: 'mall-shops.read' },
          { to: '/admin/mall/gto', label: 'GTO Management', permission: 'mall-gto.read' },
          { to: '/admin/mall/cam', label: 'CAM Management', permission: 'mall-cam.read' },
          { to: '/admin/mall/events', label: 'Events', permission: 'mall-events.read' },
          { to: '/admin/mall/footfall', label: 'Footfall Analytics', permission: 'mall-footfall.read' },
          { to: '/admin/mall/pos', label: 'POS Integration', permission: 'mall-pos.read' },
        ],
      },
      {
        id: 'mod-community',
        title: 'Community',
        items: [
          { to: '/admin/community', label: 'Community Admin', permission: 'community-admin.read' },
          { to: '/admin/portal/quick-actions', label: 'Portal Quick Actions', permission: 'community-quick-actions.read' },
          { to: '/admin/portal/analytics', label: 'Portal Analytics', permission: 'community-analytics.read' },
          { to: '/admin/access-cards', label: 'Access Cards', permission: 'community-access-cards.read' },
          { to: '/admin/portal/branding', label: 'Portal Branding', permission: 'community-branding.read' },
        ],
      },
      {
        id: 'mod-condo',
        title: 'Condo',
        flag: 'condoModuleEnabled',
        items: [
          { to: '/admin/condo/smart-meters', label: 'Smart Meters', permission: 'condo-meters.read' },
          { to: '/admin/condo/funds', label: 'Funds', permission: 'condo-funds.read' },
          { to: '/admin/condo/meetings', label: 'Meetings (AGM)', permission: 'condo-meetings.read' },
          { to: '/admin/condo/bylaws', label: 'By-Laws', permission: 'condo-bylaws.read' },
        ],
      },
      {
        id: 'mod-portal',
        title: 'Tenant Portal',
        items: [
          { to: '/portal', label: 'Portal Dashboard', permission: 'portal.read' },
        ],
      },
      {
        id: 'mod-docs',
        title: 'Documents',
        flag: 'documentVaultEnabled',
        items: [
          { to: '/documents', label: 'Document Vault', permission: 'documents.read' },
        ],
      },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    alignRight: true,
    subGroups: [
      {
        id: 'rep-analytics',
        title: 'Analytics',
        items: [
          { to: '/admin/bi', label: 'Executive Dashboard', end: true, permission: 'reports-executive.read' },
          { to: '/admin/bi/reports', label: 'BI Reports', permission: 'reports-bi.read' },
          { to: '/admin/bi/anomalies', label: 'Anomaly Dashboard', permission: 'reports-anomalies.read' },
        ],
      },
      {
        id: 'rep-reports',
        title: 'Reports',
        items: [
          { to: '/reports/invoices', label: 'Invoice Report', permission: 'reports-invoices.read' },
          { to: '/reports/leases', label: 'Lease Report', permission: 'reports-leases.read', flag: 'leasingEnabled' },
          { to: '/reports/tenants', label: 'Tenant Report', permission: 'reports-tenants.read' },
          { to: '/reports/units', label: 'Unit Report', permission: 'reports-units.read' },
          { to: '/reports/meter-records', label: 'Meter Record Report', permission: 'reports-meter-records.read' },
        ],
      },
    ],
  },
  {
    id: 'administration',
    label: 'Administration',
    alignRight: true,
    subGroups: [
      {
        id: 'adm-main',
        title: 'Administration',
        items: [
          { to: '/admin/users', label: 'Users', permission: 'users.read' },
          { to: '/admin/roles', label: 'Roles & Permissions', permission: 'roles.read' },
          { to: '/admin/departments', label: 'Divisions', permission: 'departments.read' },
          { to: '/admin/positions', label: 'Positions', permission: 'positions.read' },
        ],
      },
      {
        id: 'adm-workflows',
        title: 'Workflows',
        flag: 'workflowEnabled',
        items: [
          { to: '/tasks', label: 'My Tasks', permission: 'workflows-tasks.read' },
          { to: '/admin/workflows', label: 'Workflow Engine', permission: 'workflows-engine.read' },
        ],
      },
      {
        id: 'adm-notifications',
        title: 'Notifications',
        items: [
          { to: '/notifications', label: 'All Notifications', permission: ['notifications.send', 'notifications.logs', 'notifications.manage'] },
          { to: '/admin/notifications', label: 'Logs & Templates', permission: 'notifications.logs', flag: 'notificationsAdminEnabled' },
        ],
      },
      {
        id: 'adm-developer',
        title: 'Developer',
        items: [
          { to: '/admin/developer/integrations', label: 'Integrations', permission: 'developer-integrations.read' },
          { to: '/admin/developer/webhooks', label: 'Webhooks', permission: 'developer-webhooks.read' },
          { to: '/admin/developer/api-keys', label: 'API Keys', permission: 'developer-api-keys.read' },
          { to: '/admin/developer/bms', label: 'BMS Devices', permission: 'developer-bms.read' },
          { to: '/admin/developer/cron-jobs', label: 'Cron Jobs', permission: 'developer-cron-jobs.read' },
        ],
      },
      {
        id: 'adm-settings',
        title: 'Settings',
        items: [
          { to: '/settings/security', label: 'Security', permission: 'settings-security.read' },
          { to: '/settings/notifications', label: 'Notification Prefs', permission: 'settings-notifications.read' },
          { to: '/settings/profile', label: 'My Profile', permission: 'settings-profile.read' },
        ],
      },
    ],
  },
];

interface PropertyOption {
  id: string;
  name: string;
}

interface HorizontalNavbarProps {
  properties: PropertyOption[];
  currentPropertyValue: string;
  currentPropertyLabel: string;
  hideAllPropertiesOption: boolean;
  onSelectProperty: (value: string) => void;
  rightSlot: ReactNode;
}

export default function HorizontalNavbar({
  properties,
  currentPropertyValue,
  currentPropertyLabel,
  hideAllPropertiesOption,
  onSelectProperty,
  rightSlot,
}: HorizontalNavbarProps) {
  const location = useLocation();
  const permissions = useAppSelector((s) => s.auth.user?.permissions ?? []);
  const roles = useAppSelector((s) => s.auth.user?.roles ?? []);
  const flags = useFeatureFlags();
  const isAdmin = isAdminRole(roles);

  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [openSubGroupId, setOpenSubGroupId] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileExpandedGroup, setMobileExpandedGroup] = useState<string | null>(null);
  const [mobileExpandedSub, setMobileExpandedSub] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);

  const hasPermission = (perm?: string | string[]) => {
    if (!perm || isAdmin) return true;
    const list = Array.isArray(perm) ? perm : [perm];
    return list.some((p) => permissions.includes(p));
  };

  const visibleGroups = useMemo(() => {
    return NAV_GROUPS.map((group) => {
      if (group.to) {
        return hasPermission(group.permission) ? group : null;
      }
      if (group.items) {
        const items = group.items.filter(
          (item) => (!item.flag || flags[item.flag]) && hasPermission(item.permission),
        );
        if (items.length === 0) return null;
        return { ...group, items };
      }
      const subGroups = (group.subGroups ?? [])
        .filter((sg) => !sg.flag || flags[sg.flag])
        .map((sg) => ({
          ...sg,
          items: sg.items.filter((item) => (!item.flag || flags[item.flag]) && hasPermission(item.permission)),
        }))
        .filter((sg) => sg.items.length > 0);

      if (subGroups.length === 0) return null;
      return { ...group, subGroups };
    }).filter((g): g is NavTopGroup => g !== null);
  }, [permissions, roles, flags, isAdmin]);

  const isItemActive = (item: NavMenuItem, pathname: string) => {
    if (item.isActiveOverride) return item.isActiveOverride(pathname);
    if (item.end) return pathname === item.to;
    return pathname === item.to || pathname.startsWith(`${item.to}/`);
  };

  const { activeGroupId, activeSubGroupId } = useMemo(() => {
    for (const group of visibleGroups) {
      if (group.to) {
        if (location.pathname === group.to) {
          return { activeGroupId: group.id, activeSubGroupId: null };
        }
        continue;
      }
      if (group.items) {
        if (group.items.some((item) => isItemActive(item, location.pathname))) {
          return { activeGroupId: group.id, activeSubGroupId: null };
        }
        continue;
      }
      for (const sg of group.subGroups ?? []) {
        if (sg.items.some((item) => isItemActive(item, location.pathname))) {
          return { activeGroupId: group.id, activeSubGroupId: sg.id };
        }
      }
    }
    return { activeGroupId: null, activeSubGroupId: null };
  }, [visibleGroups, location.pathname]);

  // Close menus on route change
  useEffect(() => {
    setOpenGroupId(null);
    setOpenSubGroupId(null);
    setMobileOpen(false);
  }, [location.pathname]);

  // Close menus on outside click or Escape
  useEffect(() => {
    if (!openGroupId && !mobileOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenGroupId(null);
        setOpenSubGroupId(null);
        setMobileOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenGroupId(null);
        setOpenSubGroupId(null);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openGroupId, mobileOpen]);

  const handleToggleTopGroup = (group: NavTopGroup) => {
    if (openGroupId === group.id) {
      setOpenGroupId(null);
      setOpenSubGroupId(null);
    } else {
      setOpenGroupId(group.id);
      const matchingSub = group.subGroups?.find((sg) => sg.id === activeSubGroupId);
      setOpenSubGroupId(matchingSub ? matchingSub.id : null);
    }
  };

  const hasMultipleProperties = properties.length > 1;

  return (
    <header ref={navRef} className="hnav-header">
      {/* Row 1: Top Utility Bar (Brand + Property on Left | Search, AI, Bell, Avatar on Right) */}
      <div className="hnav-topbar">
        <div className="hnav-left">
          <Link to="/dashboard" className="hnav-brand" title="PMS">
            <Building2 size={21} className="hnav-brand-icon" />
            <span className="hnav-brand-text">PMS</span>
          </Link>

          {properties.length > 0 && (
            <div className="hnav-prop-wrap">
              {hasMultipleProperties ? (
                <select
                  aria-label="Active Property"
                  title={currentPropertyLabel}
                  value={currentPropertyValue}
                  onChange={(e) => onSelectProperty(e.target.value)}
                  className="hnav-prop-select"
                >
                  {!hideAllPropertiesOption && <option value={ALL_PROPERTIES}>All Properties</option>}
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              ) : (
                <div className="hnav-prop-static" title={currentPropertyLabel}>
                  <Home size={14} />
                  <span>{currentPropertyLabel}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="hnav-right">
          {rightSlot}
          <button
            type="button"
            className="hnav-mobile-toggle"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((prev) => !prev)}
          >
            {mobileOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
      </div>

      {/* Row 2: Dedicated Horizontal Menu Bar (Left-Aligned, Icon-Free + Exact Sidebar Sections) */}
      <div className="hnav-menubar">
        <nav className="hnav-links" aria-label="Main navigation">
          {visibleGroups.map((group) => {
            if (group.to) {
              return (
                <NavLink
                  key={group.id}
                  to={group.to}
                  end
                  className={({ isActive }) => `hnav-trigger${isActive ? ' active' : ''}`}
                  onClick={() => {
                    setOpenGroupId(null);
                    setOpenSubGroupId(null);
                  }}
                >
                  <span>{group.label}</span>
                </NavLink>
              );
            }

            const isOpen = openGroupId === group.id;
            const isActive = activeGroupId === group.id;

            return (
              <div
                key={group.id}
                className={`hnav-group${group.alignRight ? ' hnav-group--right' : ''}`}
              >
                <button
                  type="button"
                  className={`hnav-trigger${isActive ? ' active' : ''}${isOpen ? ' open' : ''}`}
                  aria-expanded={isOpen}
                  aria-haspopup="menu"
                  onClick={() => handleToggleTopGroup(group)}
                >
                  <span>{group.label}</span>
                  <ChevronDown size={13} className={`hnav-chevron${isOpen ? ' open' : ''}`} />
                </button>

                {/* 1-Level Direct Dropdown (e.g., Organization, Billing) */}
                {isOpen && group.items && (
                  <div className="hnav-dropdown" role="menu">
                    {group.items.map((item) => {
                      const itemActive = isItemActive(item, location.pathname);
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          end={item.end}
                          role="menuitem"
                          className={`hnav-flyout-item${itemActive ? ' active' : ''}`}
                          onClick={() => {
                            setOpenGroupId(null);
                            setOpenSubGroupId(null);
                          }}
                        >
                          {item.label}
                        </NavLink>
                      );
                    })}
                  </div>
                )}

                {/* 2-Level Cascading Dropdown (Exact Sidebar Sections → Items) */}
                {isOpen && group.subGroups && (
                  <div className="hnav-dropdown" role="menu">
                    {group.subGroups.map((sg) => {
                      const isSubOpen = openSubGroupId === sg.id;
                      const isSubActive = activeSubGroupId === sg.id;
                      return (
                        <div
                          key={sg.id}
                          className="hnav-dd-wrap"
                          onMouseEnter={() => setOpenSubGroupId(sg.id)}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            aria-haspopup="menu"
                            aria-expanded={isSubOpen}
                            className={`hnav-dd-item${isSubOpen ? ' is-open' : ''}${isSubActive ? ' is-active' : ''}`}
                            onClick={() => setOpenSubGroupId((prev) => (prev === sg.id ? null : sg.id))}
                          >
                            <span>{sg.title}</span>
                            <ChevronRight size={14} className="hnav-dd-arrow" />
                          </button>

                          {/* Level-2 Flyout Sub-Menu */}
                          {isSubOpen && (
                            <div
                              className={`hnav-flyout${sg.items.length > 8 ? ' hnav-flyout--2col' : ''}`}
                              style={
                                sg.items.length > 8
                                  ? ({ '--flyout-rows': Math.ceil(sg.items.length / 2) } as CSSProperties)
                                  : undefined
                              }
                              role="menu"
                            >
                              {sg.items.map((item) => {
                                const itemActive = isItemActive(item, location.pathname);
                                return (
                                  <NavLink
                                    key={item.to}
                                    to={item.to}
                                    end={item.end}
                                    role="menuitem"
                                    className={`hnav-flyout-item${itemActive ? ' active' : ''}`}
                                    onClick={() => {
                                      setOpenGroupId(null);
                                      setOpenSubGroupId(null);
                                    }}
                                  >
                                    {item.label}
                                  </NavLink>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Mobile / Tablet Slide-Down Accordion Drawer (Text-Only) */}
      {mobileOpen && (
        <div className="hnav-mobile-drawer" role="menu">
          {visibleGroups.map((group) => {
            if (group.to) {
              return (
                <NavLink
                  key={group.id}
                  to={group.to}
                  end
                  className={({ isActive }) => `hnav-mobile-link${isActive ? ' active' : ''}`}
                  onClick={() => setMobileOpen(false)}
                >
                  <span>{group.label}</span>
                </NavLink>
              );
            }
            const expanded = mobileExpandedGroup === group.id;
            return (
              <div key={group.id} className="hnav-mobile-group">
                <button
                  type="button"
                  className={`hnav-mobile-group-btn${activeGroupId === group.id ? ' active' : ''}`}
                  onClick={() => {
                    setMobileExpandedGroup((prev) => (prev === group.id ? null : group.id));
                    setMobileExpandedSub(null);
                  }}
                >
                  <span>{group.label}</span>
                  <ChevronDown size={15} className={`hnav-chevron${expanded ? ' open' : ''}`} />
                </button>
                {expanded && group.items && (
                  <div className="hnav-mobile-subitems">
                    {group.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        className={`hnav-mobile-subitem${isItemActive(item, location.pathname) ? ' active' : ''}`}
                        onClick={() => setMobileOpen(false)}
                      >
                        {item.label}
                      </NavLink>
                    ))}
                  </div>
                )}
                {expanded && group.subGroups && (
                  <div className="hnav-mobile-subgroups">
                    {group.subGroups.map((sg) => {
                      const subExpanded = mobileExpandedSub === sg.id;
                      return (
                        <div key={sg.id} className="hnav-mobile-subgroup">
                          <button
                            type="button"
                            className={`hnav-mobile-subgroup-btn${activeSubGroupId === sg.id ? ' active' : ''}`}
                            onClick={() => setMobileExpandedSub((prev) => (prev === sg.id ? null : sg.id))}
                          >
                            <span>{sg.title}</span>
                            <ChevronRight size={14} className={`hnav-chevron${subExpanded ? ' open' : ''}`} />
                          </button>
                          {subExpanded && (
                            <div className="hnav-mobile-subitems">
                              {sg.items.map((item) => (
                                <NavLink
                                  key={item.to}
                                  to={item.to}
                                  end={item.end}
                                  className={`hnav-mobile-subitem${isItemActive(item, location.pathname) ? ' active' : ''}`}
                                  onClick={() => setMobileOpen(false)}
                                >
                                  {item.label}
                                </NavLink>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </header>
  );
}
