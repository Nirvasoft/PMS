import { useMemo } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Activity, Banknote, BarChart3, BookOpen, Box, Briefcase, Building2, Calendar,
  CalendarClock, CalendarDays, Car, ClipboardCheck, ClipboardList, Clock, Coins, CreditCard, Database,
  DollarSign, DoorOpen, Eraser, FileText, FileUp, FolderOpen, Gauge, Gavel, GitBranch,
  Home, Inbox, Key, Landmark, Layers, LayoutDashboard, Link2, MapPin, Megaphone,
  Package, Palette, PieChart, Plug, QrCode, Receipt, RotateCcw, Scale,
  Server, Settings, Shield, ShoppingCart, Sparkles, SquareKanban, Store, Tag,
  Target, Ticket, TrendingUp, Users, Users2, Wallet, Webhook, Workflow,
  Wrench, Zap,
} from 'lucide-react';
import { useAppSelector } from '../store';
import { useGetCompanyQuery } from '../store/api/organizationApi';
import { isAdminRole } from '../utils/permissions';
import { useSuperAdminHiddenPerms } from '../utils/superAdminMenuPrefs';
import { useRolePreview } from '../utils/rolePreview';
import { useFeatureFlags, type FeatureFlagKey } from '../hooks/useFeatureFlags';

export interface NavMenuItem {
  to: string;
  label: string;
  description?: string;
  icon?: LucideIcon;
  end?: boolean;
  permission?: string | string[];
  superAdminOnly?: boolean;
  flag?: FeatureFlagKey;
  isActiveOverride?: (pathname: string) => boolean;
}

export interface NavSubGroup {
  id: string;
  title: string;
  flag?: FeatureFlagKey;
  items: NavMenuItem[];
}

export interface NavTopGroup {
  id: string;
  label: string;
  to?: string; // direct top-level link (no hub page)
  permission?: string | string[];
  subGroups?: NavSubGroup[];
}

/**
 * Horizontal Menu — Business-Process Grouping (ERP Standard).
 * Each top-level group opens a Hub page (/hub/:groupId) showing its sections as tile cards.
 * Personal items (My Profile, Security, Notification Prefs, My Tasks, All Notifications)
 * live in the Avatar / Bell menus. Routes, permissions and feature flags are unchanged.
 * NOTE: The Sidebar (DashboardPage.tsx) intentionally keeps its original grouping.
 */
export const NAV_GROUPS: NavTopGroup[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    to: '/dashboard',
    permission: 'dashboard.view',
  },
  {
    id: 'leasing',
    label: 'Property & Leasing',
    subGroups: [
      {
        id: 'lea-tenancy',
        title: 'Properties & Tenancy',
        items: [
          { to: '/admin/properties', label: 'Properties', description: 'Buildings, floors and units', icon: Home, permission: 'properties.read' },
          { to: '/admin/tenants', label: 'Tenants', description: 'Tenant profiles, KYC and contacts', icon: Users2, permission: 'tenants.read' },
          {
            to: '/admin/leases',
            label: 'Leases',
            description: 'Lease contracts and renewals',
            icon: ClipboardList,
            permission: 'leases.read',
            flag: 'leasingEnabled',
            isActiveOverride: (p) => p.startsWith('/admin/leases') && !p.startsWith('/admin/leases/general-import'),
          },
        ],
      },
      {
        id: 'lea-crm',
        title: 'CRM',
        flag: 'crmEnabled',
        items: [
          { to: '/admin/crm/leads', label: 'Lead Pipeline', description: 'Prospects from enquiry to lease', icon: Target, permission: 'crm-leads.read' },
          { to: '/admin/crm/campaigns', label: 'Campaigns', description: 'Marketing campaigns and results', icon: Megaphone, permission: 'crm-campaigns.read' },
        ],
      },
    ],
  },
  {
    id: 'billing-ar',
    label: 'Billing & AR',
    subGroups: [
      {
        id: 'bil-billing',
        title: 'Billing',
        items: [
          { to: '/admin/billing/dashboard', label: 'Billing Dashboard', description: 'Billing overview and KPIs', icon: LayoutDashboard, permission: 'billing-dashboard.read' },
          { to: '/admin/billing/schedules', label: 'Schedules', description: 'Recurring charges and billing runs', icon: CalendarClock, permission: 'billing-schedules.read' },
          { to: '/admin/billing/invoices', label: 'Invoices', description: 'Tenant invoices and their status', icon: Receipt, permission: 'billing-invoices.read' },
          { to: '/admin/billing/meter-records', label: 'Meter Records', description: 'Monthly utility meter readings', icon: Gauge, permission: 'meter.read' },
        ],
      },
      {
        id: 'bil-ar',
        title: 'Receivables',
        items: [
          { to: '/admin/ar/receipts', label: 'Receipts', description: 'Payments received from tenants', icon: Banknote, permission: 'ar-receipts.read' },
          { to: '/admin/ar/collections', label: 'Collections', description: 'Follow up on overdue balances', icon: BarChart3, permission: 'ar-collections.read' },
          { to: '/admin/ar/aging', label: 'Aging Report', description: 'Outstanding balances by age', icon: Clock, permission: 'ar-aging.read' },
          { to: '/admin/ar/refunds', label: 'Refunds', description: 'Money returned to tenants', icon: RotateCcw, permission: 'ar-refunds.read' },
          { to: '/admin/ar/statements', label: 'Statements', description: 'Tenant account statements', icon: FileText, permission: 'ar-statements.read' },
          { to: '/admin/ar/credits', label: 'Tenant Credits', description: 'Advance payments and credit balances', icon: Coins, permission: 'ar-credits.read' },
        ],
      },
    ],
  },
  {
    id: 'accounting',
    label: 'Accounting',
    subGroups: [
      {
        id: 'acc-ap',
        title: 'Payables',
        items: [
          { to: '/admin/ap/invoices', label: 'AP Invoices', description: 'Supplier invoices to pay', icon: FileText, permission: 'ap-invoices.read' },
          { to: '/admin/ap/vouchers', label: 'Payment Vouchers', description: 'Payments made to suppliers', icon: Wallet, permission: 'ap-vouchers.read' },
          { to: '/admin/ap/expenses', label: 'Expenses', description: 'Operating expenses', icon: Receipt, permission: 'ap-expenses.read' },
        ],
      },
      {
        id: 'acc-ledger',
        title: 'General Ledger',
        items: [
          { to: '/admin/gl/journal-entries', label: 'Journal Entries', description: 'Manual and system postings', icon: ClipboardList, permission: 'finance-journal.read' },
          { to: '/admin/gl/fiscal-periods', label: 'Fiscal Periods', description: 'Open and close accounting periods', icon: CalendarClock, permission: 'finance-fiscal-periods.read' },
          { to: '/admin/budgets', label: 'Budgets', description: 'Budget vs actual', icon: Wallet, permission: 'finance-budgets.read' },
          { to: '/admin/assets', label: 'Fixed Assets', description: 'Asset register and depreciation', icon: Box, permission: 'finance-assets.read' },
        ],
      },
      {
        id: 'acc-banking',
        title: 'Banking',
        items: [
          { to: '/admin/banking', label: 'Banking', description: 'Bank accounts and reconciliation', icon: Building2, end: true, permission: 'finance-banking.read' },
          { to: '/admin/banking/gateway-transactions', label: 'Gateway Payments', description: 'Online payment transactions', icon: Zap, permission: 'finance-gateway.read' },
        ],
      },
      {
        id: 'acc-statements',
        title: 'Financial Statements',
        items: [
          { to: '/admin/gl/trial-balance', label: 'Trial Balance', description: 'Debit and credit totals by account', icon: Scale, permission: 'finance-trial-balance.read' },
          { to: '/admin/gl/detailed-trial-balance', label: 'Detailed Trial', description: 'Trial balance with transactions', icon: FileText, permission: 'finance-detailed-trial.read' },
          { to: '/admin/gl/pnl', label: 'Profit & Loss', description: 'Income and expenses for a period', icon: PieChart, permission: 'finance-pnl.read' },
          { to: '/admin/gl/balance-sheet', label: 'Balance Sheet', description: 'Assets, liabilities and equity', icon: Landmark, permission: 'finance-balance-sheet.read' },
          { to: '/admin/gl/cash-flow', label: 'Cash Flow', description: 'Cash in and out', icon: Banknote, permission: 'finance-cash-flow.read' },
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
          { to: '/admin/maintenance', label: 'Maintenance Dashboard', description: 'Work order overview', icon: BarChart3, end: true, permission: 'maintenance-dashboard.read' },
          { to: '/admin/maintenance/tickets', label: 'Tickets', description: 'Repair and service requests', icon: Wrench, permission: 'maintenance-tickets.read' },
          { to: '/admin/maintenance/technicians', label: 'Technician Schedule', description: 'Technician assignments', icon: Calendar, permission: 'maintenance-technicians.read' },
          { to: '/admin/maintenance/sla-config', label: 'SLA Configuration', description: 'Response and resolution targets', icon: Shield, permission: 'maintenance-sla.read' },
          { to: '/admin/maintenance/pm', label: 'PM Schedules', description: 'Preventive maintenance plans', icon: CalendarClock, end: true, permission: 'maintenance-pm.read' },
          { to: '/admin/maintenance/pm/calendar', label: 'PM Calendar', description: 'Preventive maintenance calendar', icon: Calendar, permission: 'maintenance-pm-calendar.read' },
        ],
      },
      {
        id: 'ops-facility',
        title: 'Facility',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/facility/assets', label: 'Asset Registry', description: 'Building equipment and assets', icon: Box, permission: 'facility-assets.read' },
          { to: '/admin/facility/cam-costs', label: 'CAM Costs', description: 'Common area maintenance costs', icon: Receipt, permission: 'facility-cam.read' },
          { to: '/admin/facility/schedule', label: 'Booking Schedule', description: 'Facility bookings', icon: CalendarDays, permission: 'facility-schedule.read' },
        ],
      },
      {
        id: 'ops-inventory',
        title: 'Inventory',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/inventory/dashboard', label: 'Inventory Dashboard', description: 'Stock overview', icon: LayoutDashboard, permission: 'inventory-dashboard.read' },
          { to: '/admin/inventory/items', label: 'Item Catalog', description: 'Spare parts and supplies', icon: Package, permission: 'inventory-items.read' },
          { to: '/admin/inventory/stock', label: 'Stock Levels', description: 'On-hand quantity by store', icon: Layers, permission: 'inventory-stock.read' },
          { to: '/admin/inventory/stores', label: 'Stores', description: 'Storage locations', icon: Store, permission: 'inventory-stores.read' },
          { to: '/admin/inventory/movements', label: 'Movements', description: 'Stock in, out and transfers', icon: Activity, permission: 'inventory-movements.read' },
          { to: '/admin/inventory/purchase-requisitions', label: 'Purchase Requisitions', description: 'Requests to buy', icon: ClipboardList, permission: 'inventory-purchase-req.read' },
        ],
      },
    ],
  },
  {
    id: 'site-services',
    label: 'Site Services',
    subGroups: [
      {
        id: 'ops-housekeeping',
        title: 'Housekeeping',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/housekeeping/dashboard', label: 'Housekeeping Dashboard', description: 'Cleaning overview', icon: LayoutDashboard, permission: 'housekeeping-dashboard.read' },
          { to: '/admin/housekeeping', label: 'Tasks', description: 'Cleaning tasks', icon: Sparkles, end: true, permission: 'housekeeping-tasks.read' },
          { to: '/admin/housekeeping/schedules', label: 'Schedules', description: 'Recurring cleaning plans', icon: Calendar, permission: 'housekeeping-schedules.read' },
          { to: '/admin/housekeeping/zones', label: 'Zones', description: 'Cleaning areas', icon: MapPin, permission: 'housekeeping-zones.read' },
          { to: '/admin/housekeeping/inspections', label: 'Inspections', description: 'Quality checks', icon: ClipboardCheck, permission: 'housekeeping-inspections.read' },
        ],
      },
      {
        id: 'ops-security',
        title: 'Security',
        flag: 'maintenanceEnabled',
        items: [
          { to: '/admin/security/dashboard', label: 'Security Dashboard', description: 'Security overview', icon: LayoutDashboard, permission: 'security-dashboard.read' },
          { to: '/admin/security/incidents', label: 'Incidents', description: 'Reported security incidents', icon: Shield, permission: 'security-incidents.read' },
          { to: '/admin/security/patrol', label: 'Patrol Logs', description: 'Completed guard patrols', icon: MapPin, end: true, permission: 'security-patrol.read' },
          { to: '/admin/security/patrol/schedules', label: 'Patrol Schedules', description: 'Planned patrol routes', icon: Clock, permission: 'security-patrol-schedules.read' },
          { to: '/admin/security/patrol/scan', label: 'Patrol Scan', description: 'Checkpoint scanning', icon: QrCode, permission: 'security-patrol-scan.read' },
          { to: '/admin/security/access-events', label: 'Access Events', description: 'Door and gate access logs', icon: DoorOpen, permission: 'security-access-events.read' },
          { to: '/admin/security/blacklist', label: 'Visitor Blacklist', description: 'Blocked visitors', icon: Shield, permission: 'security-blacklist.read' },
        ],
      },
      {
        id: 'ops-parking',
        title: 'Parking',
        flag: 'parkingEnabled',
        items: [
          { to: '/admin/parking', label: 'Parking Overview', description: 'Slots and occupancy', icon: Car, end: true, permission: 'parking-overview.read' },
          { to: '/admin/parking/allocations', label: 'Allocations', description: 'Slots assigned to tenants', icon: Link2, permission: 'parking-allocations.read' },
          { to: '/admin/parking/visitors', label: 'Visitor Parking', description: 'Visitor vehicle passes', icon: Ticket, permission: 'parking-visitors.read' },
          { to: '/admin/parking/gate-logs', label: 'Gate Logs', description: 'Vehicle entry and exit', icon: Activity, permission: 'parking-gate-logs.read' },
          { to: '/admin/parking/vehicles', label: 'Vehicle Registry', description: 'Registered vehicles', icon: Car, permission: 'parking-vehicles.read' },
        ],
      },
    ],
  },
  {
    id: 'community',
    label: 'Community',
    subGroups: [
      {
        id: 'com-mall',
        title: 'Shopping Mall',
        flag: 'mallModuleEnabled',
        items: [
          { to: '/admin/mall', label: 'Mall Dashboard', description: 'Mall performance overview', icon: Store, end: true, permission: 'mall-dashboard.read' },
          { to: '/admin/mall/shops', label: 'Shop Directory', description: 'Shops and their locations', icon: Building2, permission: 'mall-shops.read' },
          { to: '/admin/mall/gto', label: 'GTO Management', description: 'Gross turnover rent', icon: TrendingUp, permission: 'mall-gto.read' },
          { to: '/admin/mall/cam', label: 'CAM Management', description: 'Common area charges', icon: DollarSign, permission: 'mall-cam.read' },
          { to: '/admin/mall/events', label: 'Events', description: 'Mall events and promotions', icon: Calendar, permission: 'mall-events.read' },
          { to: '/admin/mall/footfall', label: 'Footfall Analytics', description: 'Visitor traffic', icon: Activity, permission: 'mall-footfall.read' },
          { to: '/admin/mall/pos', label: 'POS Integration', description: 'Tenant sales feeds', icon: ShoppingCart, permission: 'mall-pos.read' },
        ],
      },
      {
        id: 'com-portal',
        title: 'Community & Portal',
        items: [
          { to: '/admin/community', label: 'Community Admin', description: 'Announcements and community posts', icon: Megaphone, permission: 'community-admin.read' },
          { to: '/admin/portal/quick-actions', label: 'Portal Quick Actions', description: 'Shortcuts shown to tenants', icon: Zap, permission: 'community-quick-actions.read' },
          { to: '/admin/portal/analytics', label: 'Portal Analytics', description: 'Tenant portal usage', icon: Activity, permission: 'community-analytics.read' },
          { to: '/admin/access-cards', label: 'Access Cards', description: 'Resident access cards', icon: CreditCard, permission: 'community-access-cards.read' },
          { to: '/admin/portal/branding', label: 'Portal Branding', description: 'Portal logo and colours', icon: Palette, permission: 'community-branding.read' },
          { to: '/documents', label: 'Document Vault', description: 'Stored files and folders', icon: FolderOpen, permission: 'documents.read', flag: 'documentVaultEnabled' },
        ],
      },
      {
        id: 'com-condo',
        title: 'Condo',
        flag: 'condoModuleEnabled',
        items: [
          { to: '/admin/condo/smart-meters', label: 'Smart Meters', description: 'Connected utility meters', icon: Zap, permission: 'condo-meters.read' },
          { to: '/admin/condo/funds', label: 'Funds', description: 'Sinking and maintenance funds', icon: Wallet, permission: 'condo-funds.read' },
          { to: '/admin/condo/meetings', label: 'Meetings (AGM)', description: 'Owner meetings and votes', icon: Users2, permission: 'condo-meetings.read' },
          { to: '/admin/condo/bylaws', label: 'By-Laws', description: 'Building rules', icon: Gavel, permission: 'condo-bylaws.read' },
        ],
      },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    subGroups: [
      {
        id: 'rep-analytics',
        title: 'Analytics',
        items: [
          { to: '/admin/bi', label: 'Executive Dashboard', description: 'Portfolio-wide performance', icon: BarChart3, end: true, permission: 'reports-executive.read' },
          { to: '/admin/bi/reports', label: 'BI Reports', description: 'Business intelligence reports', icon: PieChart, permission: 'reports-bi.read' },
          { to: '/admin/bi/anomalies', label: 'Anomaly Dashboard', description: 'Unusual data patterns', icon: Activity, permission: 'reports-anomalies.read' },
        ],
      },
      {
        id: 'rep-operational',
        title: 'Operational Reports',
        items: [
          { to: '/reports/invoices', label: 'Invoice Report', description: 'Invoices by period and status', icon: Receipt, permission: 'reports-invoices.read' },
          { to: '/reports/leases', label: 'Lease Report', description: 'Leases by status and expiry', icon: ClipboardList, permission: 'reports-leases.read', flag: 'leasingEnabled' },
          { to: '/reports/tenants', label: 'Tenant Report', description: 'Tenant list and details', icon: Users2, permission: 'reports-tenants.read' },
          { to: '/reports/units', label: 'Unit Report', description: 'Unit occupancy and status', icon: Building2, permission: 'reports-units.read' },
          { to: '/reports/meter-records', label: 'Meter Record Report', description: 'Meter readings by period', icon: Zap, permission: 'reports-meter-records.read' },
          { to: '/reports/charge-types', label: 'Charge Type Report', description: 'Charge types by floor level', icon: DollarSign, permission: 'reports-invoices.read' },
        ],
      },
    ],
  },
  {
    id: 'setup',
    label: 'Setup',
    subGroups: [
      {
        id: 'set-company',
        title: 'Company',
        items: [
          { to: '/admin/company', label: 'Company', description: 'Company profile and SSO', icon: Building2, permission: 'company.read' },
          { to: '/admin/billing/currency-rates', label: 'Currency Setup', description: 'Currencies and exchange rates', icon: Coins, permission: 'currency-rate.read' },
          { to: '/admin/prefix-setup', label: 'Prefix Setup', description: 'Document numbering', icon: Tag, permission: 'prefix-setup.read' },
        ],
      },
      {
        id: 'set-billing',
        title: 'Billing Setup',
        items: [
          { to: '/admin/billing/charge-categories', label: 'Charge Categories', description: 'Groups of charge types', icon: Tag, permission: 'charge-category.read' },
          { to: '/admin/billing/charge-types', label: 'Charge Types', description: 'Rent, service and utility charges', icon: DollarSign, permission: 'billing-charge-types.read' },
          { to: '/admin/billing/meter-setup', label: 'Meter Setup', description: 'Meters and tariffs', icon: SquareKanban, permission: 'meter.read' },
          {
            to: '/admin/billing/settings',
            label: 'Billing Settings',
            description: 'Billing defaults and rules',
            icon: Settings,
            permission: 'billing-settings.read',
            isActiveOverride: (p) =>
              p === '/admin/billing/settings' ||
              p.startsWith('/admin/billing/settings/') ||
              p.startsWith('/admin/billing/penalty-configs') ||
              p.startsWith('/admin/billing/tax-configs'),
          },
        ],
      },
      {
        id: 'set-finance',
        title: 'Finance Setup',
        items: [
          { to: '/admin/gl/accounts', label: 'Chart of Accounts', description: 'GL account structure', icon: BookOpen, permission: 'finance-coa.read' },
          { to: '/admin/gl/department-centers', label: 'Department', description: 'Finance departments', icon: GitBranch, permission: 'finance-departments.read' },
          { to: '/admin/gl/cost-centers', label: 'Cost Centers', description: 'Cost allocation centers', icon: Layers, permission: 'finance-cost-centers.read' },
          { to: '/admin/gl/payment-methods', label: 'Payment Method Setup', description: 'Cash, bank and card methods', icon: CreditCard, permission: 'finance-payment-methods.read' },
        ],
      },
      {
        id: 'set-users',
        title: 'Users & Access',
        items: [
          { to: '/admin/users', label: 'Users', description: 'User accounts and invitations', icon: Users, permission: 'users.read' },
          { to: '/admin/roles', label: 'Roles & Permissions', description: 'Who can access what', icon: Key, permission: 'roles.read' },
          { to: '/admin/departments', label: 'Divisions', description: 'Organisation divisions', icon: GitBranch, permission: 'departments.read' },
          { to: '/admin/positions', label: 'Positions', description: 'Job positions', icon: Briefcase, permission: 'positions.read' },
        ],
      },
      {
        id: 'set-system',
        title: 'System',
        items: [
          { to: '/tasks', label: 'My Tasks', description: 'Pending workflow tasks and approvals', icon: Inbox, flag: 'workflowEnabled' },
          { to: '/admin/workflows', label: 'Workflow Engine', description: 'Approval workflows', icon: Workflow, permission: 'workflows-engine.read', flag: 'workflowEnabled' },
          { to: '/admin/developer/integrations', label: 'Integrations', description: 'Connected systems such as V6 ERP', icon: Plug, permission: 'developer-integrations.read' },
          { to: '/admin/developer/webhooks', label: 'Webhooks', description: 'Event callbacks to other systems', icon: Webhook, permission: 'developer-webhooks.read' },
          { to: '/admin/developer/api-keys', label: 'API Keys', description: 'Keys for external access', icon: Key, permission: 'developer-api-keys.read' },
          { to: '/admin/developer/bms', label: 'BMS Devices', description: 'Building management devices', icon: Server, permission: 'developer-bms.read' },
          { to: '/admin/developer/cron-jobs', label: 'Cron Jobs', description: 'Scheduled background jobs', icon: Clock, permission: 'developer-cron-jobs.read' },
          { to: '/admin/leases/general-import', label: 'General Import', description: 'Bulk import meters, units, leases, tenants, invoices, charges and COA from Excel', icon: FileUp, permission: 'general-import.read' },
          { to: '/admin/developer/backups', label: 'Data Backup', description: 'Database backups, restore & auto schedule', icon: Database, permission: 'developer-backups.read' },
          { to: '/admin/developer/data-maintenance', label: 'Data Maintenance', description: 'Purge transactions while keeping setup data', icon: Eraser, superAdminOnly: true },
        ],
      },
    ],
  },
];

export const hubPath = (groupId: string) => `/hub/${groupId}`;

/**
 * True once company settings (which hold the feature flags) have loaded.
 * Until then every flag defaults to "on", so menus would briefly show disabled modules.
 */
export function useNavFlagsReady(): boolean {
  const { data, isError } = useGetCompanyQuery();
  return Boolean(data) || isError;
}

export function isNavItemActive(item: NavMenuItem, pathname: string): boolean {
  if (item.isActiveOverride) return item.isActiveOverride(pathname);
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

const EMPTY_LIST: string[] = [];

/** NAV_GROUPS filtered by the current user's permissions and enabled feature flags. */
export function useVisibleNavGroups(): NavTopGroup[] {
  const userId = useAppSelector((s) => s.auth.user?.id);
  const permissions = useAppSelector((s) => s.auth.user?.permissions ?? EMPTY_LIST);
  const roles = useAppSelector((s) => s.auth.user?.roles ?? EMPTY_LIST);
  const flags = useFeatureFlags();
  const isAdmin = isAdminRole(roles);
  const superAdminHiddenPerms = useSuperAdminHiddenPerms(userId);
  const rolePreview = useRolePreview();

  return useMemo(() => {
    const hasPermission = (perm?: string | string[]) => {
      if (!perm) return true;
      const list = Array.isArray(perm) ? perm : [perm];
      if (isAdmin && rolePreview) {
        return list.some((p) => rolePreview.permissions.includes(p));
      }
      if (isAdmin) {
        if (superAdminHiddenPerms.size === 0) return true;
        return !list.every((p) => superAdminHiddenPerms.has(p));
      }
      return list.some((p) => permissions.includes(p));
    };

    return NAV_GROUPS.map((group) => {
      if (group.to) return hasPermission(group.permission) ? group : null;
      const subGroups = (group.subGroups ?? [])
        .filter((sg) => !sg.flag || flags[sg.flag])
        .map((sg) => ({
          ...sg,
          items: sg.items.filter(
            (item) =>
              (!item.flag || flags[item.flag]) &&
              (!item.superAdminOnly || (isAdmin && !rolePreview)) &&
              hasPermission(item.permission),
          ),
        }))
        .filter((sg) => sg.items.length > 0);
      return subGroups.length > 0 ? { ...group, subGroups } : null;
    }).filter((g): g is NavTopGroup => g !== null);
  }, [permissions, flags, isAdmin, superAdminHiddenPerms, rolePreview]);
}
