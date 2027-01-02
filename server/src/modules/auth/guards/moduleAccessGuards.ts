import { requireModuleAccess, requireStaffSession, requireSuperAdmin } from './roleGuard';

/**
 * Centralized RBAC guard matrix for every staff/admin API mount in `src/index.ts`.
 * Permission codes match `prisma/seed-all.ts`, `permissions.service.ts`, and `client/src/App.tsx` 1-to-1.
 *
 * Every guard automatically:
 *  - Denies Tenant/Resident portal-only accounts from staff/admin routes (default-deny).
 *  - Denies API keys unless explicit external colon-scopes are declared.
 *  - Enforces read vs write permission separation for interactive staff.
 *  - Allows interactive Super Admin unconditionally.
 */
export const MODULE_GUARDS = {
  // ── System & Developer ──
  cronJobs: requireSuperAdmin(),
  bms: requireModuleAccess({
    read: ['developer-bms.read'],
    write: ['developer-bms.write'],
  }),
  sequences: requireModuleAccess({
    // Staff forms preview sequence numbers on GET; only prefix/company managers can mutate
    read: [
      'prefix-setup.read', 'company.read', 'company.manage',
      'properties.read', 'unit.read', 'tenants.read', 'leases.read',
      'billing-invoices.read', 'ar-receipts.read', 'ap-invoices.read', 'finance-journal.read',
    ],
    write: ['prefix-setup.write', 'company.manage'],
  }),
  search: requireStaffSession(),

  // ── Tenants & KYC ──
  tenants: requireModuleAccess({
    read: [
      'tenants.read', 'leases.read', 'billing-invoices.read', 'billing-schedules.read',
      'ar-receipts.read', 'ar-statements.read', 'ar-credits.read', 'ar-aging.read',
      'ar-collections.read', 'ar-refunds.read', 'reports-tenants.read', 'reports-leases.read',
      'reports-invoices.read', 'mall-shops.read', 'mall-gto.read', 'parking-allocations.read',
      'parking-vehicles.read', 'crm-leads.read', 'maintenance-tickets.read', 'documents.read',
      'community-access-cards.read', 'community-analytics.read', 'dashboard.view',
    ],
    write: ['tenants.create', 'tenants.update', 'tenants.delete', 'tenants.kyc', 'tenants.blacklist'],
    apiReadScopes: ['tenants:read'],
    apiWriteScopes: ['tenants:write'],
  }),
  kycRequirements: requireModuleAccess({
    read: ['tenants.read', 'tenants.kyc'],
    write: ['tenants.kyc', 'tenants.update', 'tenants.create'],
  }),

  // ── Leases ──
  leases: requireModuleAccess({
    read: [
      'leases.read', 'billing-invoices.read', 'billing-schedules.read', 'ar-receipts.read',
      'ar-statements.read', 'reports-leases.read', 'reports-invoices.read', 'mall-shops.read',
      'mall-gto.read', 'mall-cam.read', 'tenants.read', 'meter.read', 'dashboard.view',
    ],
    write: ['leases.create', 'leases.update', 'leases.approve', 'leases.terminate'],
    apiReadScopes: ['leases:read'],
    apiWriteScopes: ['leases:write'],
  }),

  // ── Workflow & Documents ──
  workflowDefinitions: requireModuleAccess({
    read: ['workflows-engine.read', 'workflows-tasks.read'],
    write: ['workflows-engine.write'],
  }),
  workflowInstances: requireModuleAccess({
    read: ['workflows-engine.read', 'workflows-tasks.read'],
    write: ['workflows-engine.write', 'workflows-tasks.write'],
  }),
  workflowTasks: requireModuleAccess({
    read: ['workflows-tasks.read', 'workflows-engine.read'],
    write: ['workflows-tasks.write', 'workflows-engine.write'],
  }),
  documents: requireModuleAccess({
    read: ['documents.read', 'tenants.read', 'leases.read', 'properties.read'],
    write: ['documents.write', 'tenants.kyc', 'tenants.update', 'leases.update', 'properties.update'],
  }),

  // ── CRM & Parking ──
  crmLeads: requireModuleAccess({
    read: ['crm-leads.read', 'crm-campaigns.read', 'leases.read'],
    write: ['crm-leads.write'],
  }),
  crmCampaigns: requireModuleAccess({
    read: ['crm-campaigns.read', 'crm-leads.read'],
    write: ['crm-campaigns.write'],
  }),
  parking: requireModuleAccess({
    read: [
      'parking-overview.read', 'parking-allocations.read', 'parking-visitors.read',
      'parking-gate-logs.read', 'parking-vehicles.read', 'tenants.read', 'leases.read',
    ],
    write: [
      'parking-overview.write', 'parking-allocations.write', 'parking-visitors.write',
      'parking-gate-logs.write', 'parking-vehicles.write',
    ],
  }),

  // ── Billing Engine ──
  chargeCategories: requireModuleAccess({
    read: [
      'charge-category.read', 'billing-charge-types.read', 'billing-invoices.read',
      'billing-schedules.read', 'leases.read', 'reports-invoices.read', 'reports-charge-types.read',
    ],
    write: ['charge-category.create', 'charge-category.update', 'charge-category.delete', 'billing-charge-types.write'],
  }),
  chargeTypes: requireModuleAccess({
    read: [
      'billing-charge-types.read', 'charge-category.read', 'billing-invoices.read',
      'billing-schedules.read', 'leases.read', 'meter.read', 'reports-invoices.read',
      'reports-charge-types.read', 'mall-cam.read',
    ],
    write: ['billing-charge-types.write'],
  }),
  meterSetup: requireModuleAccess({
    read: ['meter.read', 'billing-schedules.read', 'billing-invoices.read', 'unit.read', 'leases.read', 'reports-meter-records.read'],
    write: ['meter.create', 'meter.update', 'meter.delete'],
  }),
  currencyRates: requireModuleAccess({
    read: [
      'currency-rate.read', 'billing-invoices.read', 'billing-schedules.read', 'leases.read',
      'ar-receipts.read', 'ap-invoices.read', 'finance-journal.read', 'properties.read',
    ],
    write: ['currency-rate.create', 'currency-rate.update', 'currency-rate.delete'],
  }),
  billingSchedules: requireModuleAccess({
    read: ['billing-schedules.read', 'billing-invoices.read', 'leases.read', 'meter.read'],
    write: ['billing-schedules.write', 'billing-invoices.write', 'leases.update'],
  }),
  invoices: requireModuleAccess({
    read: [
      'billing-invoices.read', 'billing-dashboard.read', 'billing-schedules.read',
      'ar-receipts.read', 'ar-aging.read', 'ar-collections.read', 'ar-statements.read',
      'ar-credits.read', 'ar-refunds.read', 'reports-invoices.read', 'leases.read',
      'tenants.read', 'dashboard.view',
    ],
    write: ['billing-invoices.write'],
    apiReadScopes: ['invoices:read'],
    apiWriteScopes: ['invoices:write'],
  }),
  billingRun: requireModuleAccess({
    read: ['billing-invoices.read', 'billing-schedules.read'],
    write: ['billing-invoices.write', 'billing-schedules.write'],
  }),
  billingSettings: requireModuleAccess({
    read: ['billing-settings.read', 'billing-invoices.read', 'billing-schedules.read', 'leases.read'],
    write: ['billing-settings.write'],
  }),

  // ── Accounts Receivable (AR) ──
  arReceipts: requireModuleAccess({
    read: [
      'ar-receipts.read', 'ar-collections.read', 'ar-aging.read', 'ar-statements.read',
      'billing-invoices.read', 'finance-banking.read', 'dashboard.view',
    ],
    write: ['ar-receipts.write'],
    apiReadScopes: ['payments:read'],
  }),
  arReports: requireModuleAccess({
    read: ['ar-aging.read', 'ar-collections.read', 'ar-receipts.read', 'ar-statements.read', 'billing-dashboard.read', 'dashboard.view'],
    write: ['ar-aging.write', 'ar-collections.write'],
  }),
  arRefunds: requireModuleAccess({
    read: ['ar-refunds.read', 'ar-receipts.read'],
    write: ['ar-refunds.write'],
  }),
  arCredits: requireModuleAccess({
    read: ['ar-credits.read', 'ar-receipts.read', 'ar-statements.read', 'billing-invoices.read'],
    write: ['ar-credits.write', 'ar-receipts.write'],
  }),
  arStatement: requireModuleAccess({
    read: ['ar-statements.read', 'ar-receipts.read', 'ar-aging.read', 'billing-invoices.read', 'tenants.read'],
    write: ['ar-statements.write'],
  }),

  // ── Accounts Payable (AP) ──
  apInvoices: requireModuleAccess({
    read: ['ap-invoices.read', 'ap-vouchers.read'],
    write: ['ap-invoices.write'],
  }),
  apVouchers: requireModuleAccess({
    read: ['ap-vouchers.read', 'ap-invoices.read'],
    write: ['ap-vouchers.create', 'ap-vouchers.update'],
  }),
  apExpenses: requireModuleAccess({
    read: ['ap-expenses.read'],
    write: ['ap-expenses.write'],
  }),
  apReports: requireModuleAccess({
    read: ['ap-invoices.read', 'ap-vouchers.read', 'ap-expenses.read'],
    write: ['ap-invoices.write'],
  }),

  // ── Budgets, Assets & Banking ──
  budgets: requireModuleAccess({
    read: ['finance-budgets.read'],
    write: ['finance-budgets.write'],
  }),
  assets: requireModuleAccess({
    read: ['finance-assets.read'],
    write: ['finance-assets.write'],
  }),
  banking: requireModuleAccess({
    read: ['finance-banking.read', 'finance-gateway.read', 'ar-receipts.read', 'ap-vouchers.read'],
    write: ['finance-banking.write', 'finance-gateway.write'],
  }),

  // ── Maintenance, PM, Facility, Inventory, Housekeeping, Security ──
  maintenance: requireModuleAccess({
    read: [
      'maintenance-dashboard.read', 'maintenance-tickets.read', 'maintenance-technicians.read',
      'maintenance-sla.read', 'maintenance-pm.read', 'dashboard.view',
    ],
    write: [
      'maintenance-tickets.write', 'maintenance-technicians.write',
      'maintenance-sla.write', 'maintenance-dashboard.write',
    ],
    apiReadScopes: ['tickets:read'],
    apiWriteScopes: ['tickets:write'],
  }),
  pm: requireModuleAccess({
    read: ['maintenance-pm.read', 'maintenance-pm-calendar.read', 'maintenance-dashboard.read'],
    write: ['maintenance-pm.write', 'maintenance-pm-calendar.write'],
  }),
  facility: requireModuleAccess({
    read: ['facility-assets.read', 'facility-cam.read', 'facility-schedule.read', 'maintenance-pm.read'],
    write: ['facility-assets.write', 'facility-cam.write', 'facility-schedule.write'],
  }),
  inventory: requireModuleAccess({
    read: [
      'inventory-dashboard.read', 'inventory-items.read', 'inventory-stock.read',
      'inventory-stores.read', 'inventory-movements.read', 'inventory-purchase-req.read',
      'maintenance-tickets.read',
    ],
    write: [
      'inventory-dashboard.write', 'inventory-items.write', 'inventory-stock.write',
      'inventory-stores.write', 'inventory-movements.write', 'inventory-purchase-req.write',
    ],
  }),
  housekeeping: requireModuleAccess({
    read: [
      'housekeeping-dashboard.read', 'housekeeping-tasks.read', 'housekeeping-inspections.read',
      'housekeeping-zones.read', 'housekeeping-schedules.read',
    ],
    write: [
      'housekeeping-dashboard.write', 'housekeeping-tasks.write', 'housekeeping-inspections.write',
      'housekeeping-zones.write', 'housekeeping-schedules.write',
    ],
  }),
  security: requireModuleAccess({
    read: [
      'security-dashboard.read', 'security-incidents.read', 'security-patrol.read',
      'security-patrol-schedules.read', 'security-patrol-scan.read', 'security-access-events.read',
    ],
    write: [
      'security-dashboard.write', 'security-incidents.write', 'security-patrol.write',
      'security-patrol-schedules.write', 'security-patrol-scan.write', 'security-access-events.write',
    ],
  }),
  visitorBlacklist: requireModuleAccess({
    read: ['security-blacklist.read', 'security-dashboard.read'],
    write: ['security-blacklist.write'],
  }),

  // ── Admin Portal, Community & Facility Booking ──
  adminPortalQuickActions: requireModuleAccess({
    read: ['community-quick-actions.read', 'community-admin.read'],
    write: ['community-quick-actions.write', 'community-admin.write'],
  }),
  adminPortalAnalytics: requireModuleAccess({
    read: ['community-analytics.read', 'tenants.read', 'community-admin.read'],
    write: ['community-analytics.write', 'notifications.send', 'community-admin.write'],
  }),
  adminPortalPaymentProofs: requireModuleAccess({
    read: ['ar-receipts.read', 'billing-invoices.read', 'community-analytics.read'],
    write: ['ar-receipts.write', 'billing-invoices.write'],
  }),
  adminAccessCards: requireModuleAccess({
    read: ['community-access-cards.read', 'security-access-events.read'],
    write: ['community-access-cards.write'],
  }),
  adminPortalBranding: requireModuleAccess({
    read: ['community-branding.read', 'company.read'],
    write: ['community-branding.write', 'company.manage'],
  }),
  adminFacilityBookings: requireModuleAccess({
    read: ['facility-schedule.read', 'community-admin.read'],
    write: ['facility-schedule.write', 'community-admin.write'],
  }),
  adminCommunity: requireModuleAccess({
    read: ['community-admin.read'],
    write: ['community-admin.write'],
  }),

  // ── General Ledger (GL) ──
  gl: requireModuleAccess({
    read: [
      'finance-coa.read', 'finance-journal.read', 'finance-fiscal-periods.read',
      'finance-trial-balance.read', 'finance-detailed-trial.read', 'finance-pnl.read',
      'finance-balance-sheet.read', 'finance-cash-flow.read',
      'finance-departments.read', 'finance-cost-centers.read', 'finance-payment-methods.read',
      'billing-invoices.read', 'ar-receipts.read', 'ap-invoices.read', 'ap-vouchers.read',
      'finance-budgets.read', 'finance-banking.read', 'dashboard.view',
    ],
    write: [
      'finance-coa.write', 'finance-journal.write', 'finance-fiscal-periods.write',
      'finance-departments.create', 'finance-departments.update', 'finance-departments.delete',
      'finance-cost-centers.create', 'finance-cost-centers.update', 'finance-cost-centers.delete',
      'finance-payment-methods.create', 'finance-payment-methods.update', 'finance-payment-methods.delete',
    ],
  }),

  // ── Shopping Mall ──
  mall: requireModuleAccess({
    read: [
      'mall-dashboard.read', 'mall-shops.read', 'mall-gto.read', 'mall-cam.read',
      'mall-events.read', 'mall-footfall.read', 'mall-pos.read',
      'properties.read', 'unit.read', 'leases.read',
    ],
    write: [
      'mall-dashboard.write', 'mall-shops.write', 'mall-gto.write', 'mall-cam.write',
      'mall-events.write', 'mall-footfall.write', 'mall-pos.write',
    ],
  }),

  // ── Dashboard & Saved Reports ──
  dashboard: requireStaffSession(),
  reports: requireStaffSession(),

  // ── Condo & BI ──
  condo: requireModuleAccess({
    read: ['condo-meters.read', 'condo-funds.read', 'condo-meetings.read', 'condo-bylaws.read'],
    write: ['condo-meters.write', 'condo-funds.write', 'condo-meetings.write', 'condo-bylaws.write'],
  }),
  bi: requireModuleAccess({
    read: ['reports-executive.read', 'reports-bi.read', 'reports-anomalies.read'],
    write: ['reports-executive.write', 'reports-bi.write', 'reports-anomalies.write'],
  }),
} as const;
