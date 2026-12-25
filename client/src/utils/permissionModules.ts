// Shared permission module ordering, menu sections, and human-friendly menu labels.
// Single source of truth used by AssignPermissionPage and UserDetailPage.

export const MODULE_ORDER = [
  'dashboard',
  'users', 'roles', 'departments', 'positions',
  'company', 'ai-assistant', 'currency-rate', 'prefix-setup', 'properties', 'unit', 'floor', 'tenants', 'leases', 'general-import',
  'crm-leads', 'crm-campaigns',
  'parking-overview', 'parking-allocations', 'parking-visitors', 'parking-gate-logs', 'parking-vehicles',
  'billing-dashboard', 'billing-schedules', 'billing-invoices', 'charge-category', 'billing-charge-types', 'meter', 'billing-settings',
  'ar-receipts', 'ar-aging', 'ar-collections', 'ar-refunds', 'ar-statements', 'ar-credits',
  'ap-invoices', 'ap-vouchers', 'ap-expenses',
  'finance-coa', 'finance-departments', 'finance-cost-centers', 'finance-payment-methods', 'finance-journal', 'finance-fiscal-periods', 'finance-trial-balance', 'finance-detailed-trial', 'finance-pnl', 'finance-balance-sheet', 'finance-cash-flow', 'finance-budgets', 'finance-assets', 'finance-banking', 'finance-gateway',
  'workflows-tasks', 'workflows-engine',
  'maintenance-dashboard', 'maintenance-tickets', 'maintenance-technicians', 'maintenance-sla', 'maintenance-pm', 'maintenance-pm-calendar',
  'facility-assets', 'facility-cam', 'facility-schedule',
  'inventory-dashboard', 'inventory-items', 'inventory-stock', 'inventory-stores', 'inventory-movements', 'inventory-purchase-req',
  'housekeeping-dashboard', 'housekeeping-tasks', 'housekeeping-schedules', 'housekeeping-zones', 'housekeeping-inspections',
  'security-dashboard', 'security-incidents', 'security-patrol', 'security-patrol-schedules', 'security-patrol-scan', 'security-access-events', 'security-blacklist',
  'documents',
  'notifications',
  'mall-dashboard', 'mall-shops', 'mall-gto', 'mall-cam', 'mall-events', 'mall-footfall', 'mall-pos',
  'community-admin', 'community-quick-actions', 'community-analytics', 'community-access-cards', 'community-branding',
  'condo-meters', 'condo-funds', 'condo-meetings', 'condo-bylaws',
  'portal',
  'reports-executive', 'reports-bi', 'reports-anomalies',
  'reports-invoices', 'reports-leases', 'reports-tenants', 'reports-units', 'reports-meter-records', 'reports-charge-types',
  'developer-integrations', 'developer-webhooks', 'developer-api-keys', 'developer-bms', 'developer-cron-jobs', 'developer-backups',
  'settings-security', 'settings-notifications', 'settings-profile',
];

export function sortByMenuOrder(modules: string[]): string[] {
  return [...modules].sort((a, b) => {
    const ia = MODULE_ORDER.indexOf(a);
    const ib = MODULE_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

export const MODULE_SECTIONS: Record<string, string> = {
  users: 'Administration', roles: 'Administration', departments: 'Administration', positions: 'Administration',
  company: 'Organization', 'ai-assistant': 'Organization', 'currency-rate': 'Organization', 'prefix-setup': 'Organization', properties: 'Organization', floor: 'Organization', unit: 'Organization', tenants: 'Organization', leases: 'Organization', 'general-import': 'Organization',
  'crm-leads': 'CRM', 'crm-campaigns': 'CRM',
  'parking-overview': 'Parking', 'parking-allocations': 'Parking', 'parking-visitors': 'Parking', 'parking-gate-logs': 'Parking', 'parking-vehicles': 'Parking',
  'billing-dashboard': 'Billing', 'billing-schedules': 'Billing', 'billing-invoices': 'Billing', 'charge-category': 'Billing', 'billing-charge-types': 'Billing', meter: 'Billing', 'billing-settings': 'Billing',
  'ar-receipts': 'Accounts Receivable', 'ar-aging': 'Accounts Receivable', 'ar-collections': 'Accounts Receivable', 'ar-refunds': 'Accounts Receivable', 'ar-statements': 'Accounts Receivable', 'ar-credits': 'Accounts Receivable',
  'ap-invoices': 'Accounts Payable', 'ap-vouchers': 'Accounts Payable', 'ap-expenses': 'Accounts Payable',
  'finance-coa': 'Finance', 'finance-departments': 'Finance', 'finance-cost-centers': 'Finance', 'finance-payment-methods': 'Finance', 'finance-journal': 'Finance', 'finance-fiscal-periods': 'Finance', 'finance-trial-balance': 'Finance', 'finance-detailed-trial': 'Finance', 'finance-pnl': 'Finance', 'finance-balance-sheet': 'Finance', 'finance-cash-flow': 'Finance', 'finance-budgets': 'Finance', 'finance-assets': 'Finance', 'finance-banking': 'Finance', 'finance-gateway': 'Finance',
  'workflows-tasks': 'Workflows', 'workflows-engine': 'Workflows',
  'maintenance-dashboard': 'Maintenance', 'maintenance-tickets': 'Maintenance', 'maintenance-technicians': 'Maintenance', 'maintenance-sla': 'Maintenance', 'maintenance-pm': 'Maintenance', 'maintenance-pm-calendar': 'Maintenance',
  'facility-assets': 'Facility', 'facility-cam': 'Facility', 'facility-schedule': 'Facility',
  'inventory-dashboard': 'Inventory', 'inventory-items': 'Inventory', 'inventory-stock': 'Inventory', 'inventory-stores': 'Inventory', 'inventory-movements': 'Inventory', 'inventory-purchase-req': 'Inventory',
  'housekeeping-dashboard': 'Housekeeping', 'housekeeping-tasks': 'Housekeeping', 'housekeeping-schedules': 'Housekeeping', 'housekeeping-zones': 'Housekeeping', 'housekeeping-inspections': 'Housekeeping',
  'security-dashboard': 'Security', 'security-incidents': 'Security', 'security-patrol': 'Security', 'security-patrol-schedules': 'Security', 'security-patrol-scan': 'Security', 'security-access-events': 'Security', 'security-blacklist': 'Security',
  documents: 'Documents',
  notifications: 'Notifications',
  'mall-dashboard': 'Shopping Mall', 'mall-shops': 'Shopping Mall', 'mall-gto': 'Shopping Mall', 'mall-cam': 'Shopping Mall', 'mall-events': 'Shopping Mall', 'mall-footfall': 'Shopping Mall', 'mall-pos': 'Shopping Mall',
  'community-admin': 'Community', 'community-quick-actions': 'Community', 'community-analytics': 'Community', 'community-access-cards': 'Community', 'community-branding': 'Community',
  'condo-meters': 'Condo', 'condo-funds': 'Condo', 'condo-meetings': 'Condo', 'condo-bylaws': 'Condo',
  portal: 'Tenant Portal',
  'reports-executive': 'Analytics', 'reports-bi': 'Analytics', 'reports-anomalies': 'Analytics',
  'reports-invoices': 'Reports', 'reports-leases': 'Reports', 'reports-tenants': 'Reports', 'reports-units': 'Reports', 'reports-meter-records': 'Reports', 'reports-charge-types': 'Reports',
  'developer-integrations': 'Developer', 'developer-webhooks': 'Developer', 'developer-api-keys': 'Developer', 'developer-bms': 'Developer', 'developer-cron-jobs': 'Developer', 'developer-backups': 'Developer',
  'settings-security': 'Settings', 'settings-notifications': 'Settings', 'settings-profile': 'Settings',
};

export const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  users: 'Users',
  roles: 'Roles & Permissions',
  departments: 'Divisions',
  positions: 'Positions',
  company: 'Company',
  'ai-assistant': 'AI Assistant',
  'currency-rate': 'Currency Setup',
  'prefix-setup': 'Prefix Setup',
  properties: 'Properties',
  floor: 'Floor Setup',
  unit: 'Unit',
  tenants: 'Tenants',
  leases: 'Leases',
  'general-import': 'General Import',
  'crm-leads': 'Lead Pipeline',
  'crm-campaigns': 'Campaigns',
  'parking-overview': 'Parking Overview',
  'parking-allocations': 'Allocations',
  'parking-visitors': 'Visitor Parking',
  'parking-gate-logs': 'Gate Logs',
  'parking-vehicles': 'Vehicle Registry',
  'billing-dashboard': 'Dashboard',
  'billing-schedules': 'Schedules',
  'billing-invoices': 'Invoices',
  'charge-category': 'Charge Categories',
  'billing-charge-types': 'Charge Types',
  meter: 'Meter Setup',
  'billing-settings': 'Settings',
  'ar-receipts': 'Receipts',
  'ar-aging': 'Aging Report',
  'ar-collections': 'Collections',
  'ar-refunds': 'Refunds',
  'ar-statements': 'Statements',
  'ar-credits': 'Tenant Credits',
  'ap-invoices': 'AP Invoices',
  'ap-vouchers': 'Payment Vouchers',
  'ap-expenses': 'Expenses',
  'finance-coa': 'Chart of Accounts',
  'finance-departments': 'Department',
  'finance-cost-centers': 'Cost Centers',
  'finance-payment-methods': 'Payment Method Setup',
  'finance-journal': 'Journal Entries',
  'finance-fiscal-periods': 'Fiscal Periods',
  'finance-trial-balance': 'Trial Balance',
  'finance-detailed-trial': 'Detailed Trial',
  'finance-pnl': 'Profit & Loss',
  'finance-balance-sheet': 'Balance Sheet',
  'finance-cash-flow': 'Cash Flow',
  'finance-budgets': 'Budgets',
  'finance-assets': 'Fixed Assets',
  'finance-banking': 'Banking',
  'finance-gateway': 'Gateway Payments',
  'workflows-tasks': 'My Tasks',
  'workflows-engine': 'Workflow Engine',
  'maintenance-dashboard': 'Dashboard',
  'maintenance-tickets': 'Tickets',
  'maintenance-technicians': 'Technician Schedule',
  'maintenance-sla': 'SLA Configuration',
  'maintenance-pm': 'PM Schedules',
  'maintenance-pm-calendar': 'PM Calendar',
  'facility-assets': 'Asset Registry',
  'facility-cam': 'CAM Costs',
  'facility-schedule': 'Booking Schedule',
  'inventory-dashboard': 'Dashboard',
  'inventory-items': 'Item Catalog',
  'inventory-stock': 'Stock Levels',
  'inventory-stores': 'Stores',
  'inventory-movements': 'Movements',
  'inventory-purchase-req': 'Purchase Requisitions',
  'housekeeping-dashboard': 'Dashboard',
  'housekeeping-tasks': 'Tasks',
  'housekeeping-schedules': 'Schedules',
  'housekeeping-zones': 'Zones',
  'housekeeping-inspections': 'Inspections',
  'security-dashboard': 'Dashboard',
  'security-incidents': 'Incidents',
  'security-patrol': 'Patrol Logs',
  'security-patrol-schedules': 'Patrol Schedules',
  'security-patrol-scan': 'Patrol Scan',
  'security-access-events': 'Access Events',
  'security-blacklist': 'Visitor Blacklist',
  documents: 'Document Vault',
  notifications: 'Notifications',
  'mall-dashboard': 'Mall Dashboard',
  'mall-shops': 'Shop Directory',
  'mall-gto': 'GTO Management',
  'mall-cam': 'CAM Management',
  'mall-events': 'Events',
  'mall-footfall': 'Footfall Analytics',
  'mall-pos': 'POS Integration',
  'community-admin': 'Community Admin',
  'community-quick-actions': 'Portal Quick Actions',
  'community-analytics': 'Portal Analytics',
  'community-access-cards': 'Access Cards',
  'community-branding': 'Portal Branding',
  'condo-meters': 'Smart Meters',
  'condo-funds': 'Funds',
  'condo-meetings': 'Meetings (AGM)',
  'condo-bylaws': 'By-Laws',
  portal: 'Portal Dashboard',
  'reports-executive': 'Executive Dashboard',
  'reports-bi': 'BI Reports',
  'reports-anomalies': 'Anomaly Dashboard',
  'reports-invoices': 'Invoice Report',
  'reports-leases': 'Lease Report',
  'reports-tenants': 'Tenant Report',
  'reports-units': 'Unit Report',
  'reports-meter-records': 'Meter Record Report',
  'reports-charge-types': 'Charge Type Report',
  'developer-integrations': 'Integrations',
  'developer-webhooks': 'Webhooks',
  'developer-api-keys': 'API Keys',
  'developer-bms': 'BMS Devices',
  'developer-cron-jobs': 'Cron Jobs',
  'developer-backups': 'Data Backup',
  'settings-security': 'Security',
  'settings-notifications': 'Notification Prefs',
  'settings-profile': 'My Profile',
};

export function moduleLabel(module: string): string {
  if (MODULE_LABELS[module]) return MODULE_LABELS[module];
  return module
    .split(/[-_]+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

export function moduleSection(module: string): string | undefined {
  return MODULE_SECTIONS[module];
}

export function moduleMenuTitle(module: string): string {
  const label = moduleLabel(module);
  const section = MODULE_SECTIONS[module];
  if (!section || section.toLowerCase() === label.toLowerCase()) return label;
  return `${section} › ${label}`;
}
