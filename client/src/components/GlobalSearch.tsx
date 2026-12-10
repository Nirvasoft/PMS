import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, X, SquareKanban, Users, Key, GitBranch, Briefcase, Building2, Coins, Tag,
  Home, Users2, ClipboardList, FileUp, Target, Megaphone, Car, Link2, Ticket,
  Activity, LayoutDashboard, CalendarClock, Receipt, DollarSign, Gauge, Settings,
  Banknote, Clock, BarChart3, RotateCcw, FileText, Wallet, BookOpen, Layers,
  CreditCard, Scale, PieChart, Landmark, Box, Zap, Inbox, Workflow, Wrench,
  Calendar, Shield, CalendarDays, Package, Store, Sparkles, MapPin, ClipboardCheck,
  QrCode, DoorOpen, FolderOpen, Bell, TrendingUp, ShoppingCart, Palette, Gavel,
  Plug, Webhook, Server, User, ChevronRight, Loader2, type LucideIcon,
} from 'lucide-react';
import { useAppSelector } from '../store';
import { isAdminRole } from '../utils/permissions';
import { useFeatureFlags, type FeatureFlagKey } from '../hooks/useFeatureFlags';
import { useSelectedPropertyFilter } from '../hooks/useSelectedPropertyId';
import { useGlobalSearchQuery, type GlobalSearchGroup } from '../store/api/dashboardApi';
import './GlobalSearch.css';

interface GlobalSearchItem {
  id: string;
  title: string;
  description: string;
  module: string;
  moduleCode: string;
  path: string;
  icon: LucideIcon;
  permission?: string | string[];
  featureFlag?: FeatureFlagKey;
  keywords?: string[];
}

const GLOBAL_SEARCH_ITEMS: GlobalSearchItem[] = [
  // Dashboard
  {
    id: 'dashboard',
    title: 'Dashboard',
    description: 'Overview widgets, KPIs, and property analytics',
    module: 'Dashboard',
    moduleCode: 'HOME',
    path: '/dashboard',
    icon: SquareKanban,
    permission: 'dashboard.view',
    keywords: ['home', 'overview', 'kpi', 'widgets', 'analytics'],
  },

  // Administration
  {
    id: 'admin-users',
    title: 'Users',
    description: 'Browse, add, invite, and manage staff accounts',
    module: 'Administration',
    moduleCode: 'ADMIN',
    path: '/admin/users',
    icon: Users,
    permission: 'users.read',
    keywords: ['staff', 'accounts', 'members', 'invite'],
  },
  {
    id: 'admin-roles',
    title: 'Roles & Permissions',
    description: 'Configure user roles and access permissions',
    module: 'Administration',
    moduleCode: 'ADMIN',
    path: '/admin/roles',
    icon: Key,
    permission: 'roles.read',
    keywords: ['rbac', 'access', 'security', 'assign permission'],
  },
  {
    id: 'admin-divisions',
    title: 'Divisions',
    description: 'Manage company divisions and organizational hierarchy',
    module: 'Administration',
    moduleCode: 'ADMIN',
    path: '/admin/departments',
    icon: GitBranch,
    permission: 'departments.read',
    keywords: ['departments', 'org chart', 'structure'],
  },
  {
    id: 'admin-positions',
    title: 'Positions',
    description: 'Define job titles and position levels',
    module: 'Administration',
    moduleCode: 'ADMIN',
    path: '/admin/positions',
    icon: Briefcase,
    permission: 'positions.read',
    keywords: ['job title', 'designation'],
  },

  // Organization
  {
    id: 'org-company',
    title: 'Company',
    description: 'Company profile, branches, regions, and feature toggles',
    module: 'Organization',
    moduleCode: 'ORG',
    path: '/admin/company',
    icon: Building2,
    permission: 'company.read',
    keywords: ['branches', 'regions', 'business units', 'features'],
  },
  {
    id: 'org-currency',
    title: 'Currency Setup',
    description: 'Configure base currency and exchange rates per property',
    module: 'Organization',
    moduleCode: 'ORG',
    path: '/admin/billing/currency-rates',
    icon: Coins,
    permission: 'currency-rate.read',
    keywords: ['exchange rate', 'fx', 'mmk', 'usd'],
  },
  {
    id: 'org-prefix',
    title: 'Prefix Setup',
    description: 'Document numbering prefixes and auto-increment sequences',
    module: 'Organization',
    moduleCode: 'ORG',
    path: '/admin/prefix-setup',
    icon: Tag,
    permission: 'prefix-setup.read',
    keywords: ['sequence', 'numbering', 'running number'],
  },
  {
    id: 'org-properties',
    title: 'Properties',
    description: 'Manage properties, floor setups, and P-Units',
    module: 'Organization',
    moduleCode: 'ORG',
    path: '/admin/properties',
    icon: Home,
    permission: 'properties.read',
    keywords: ['p-unit', 'units', 'floors', 'floor setup', 'towers', 'buildings'],
  },
  {
    id: 'org-tenants',
    title: 'Tenants',
    description: 'Browse, add, merge, and verify tenant profiles & KYC',
    module: 'Organization',
    moduleCode: 'ORG',
    path: '/admin/tenants',
    icon: Users2,
    permission: 'tenants.read',
    keywords: ['customers', 'renters', 'kyc', 'occupants'],
  },
  {
    id: 'org-leases',
    title: 'Leases',
    description: 'Create, approve, activate, renew, and terminate leases',
    module: 'Organization',
    moduleCode: 'ORG',
    path: '/admin/leases',
    icon: ClipboardList,
    permission: 'leases.read',
    featureFlag: 'leasingEnabled',
    keywords: ['contracts', 'rental agreement', 'renewal', 'termination'],
  },
  {
    id: 'org-general-import',
    title: 'General Import',
    description: 'Bulk import tenants, units, and lease records from Excel',
    module: 'Organization',
    moduleCode: 'ORG',
    path: '/admin/leases/general-import',
    icon: FileUp,
    permission: 'general-import.read',
    featureFlag: 'leasingEnabled',
    keywords: ['excel', 'csv', 'bulk upload', 'migration'],
  },

  // CRM
  {
    id: 'crm-leads',
    title: 'Lead Pipeline',
    description: 'Track prospects, viewings, LOIs, and lease conversions',
    module: 'CRM',
    moduleCode: 'CRM',
    path: '/admin/crm/leads',
    icon: Target,
    permission: 'crm-leads.read',
    featureFlag: 'crmEnabled',
    keywords: ['prospects', 'sales', 'loi', 'viewings', 'pipeline'],
  },
  {
    id: 'crm-campaigns',
    title: 'Campaigns',
    description: 'Manage marketing campaigns, budgets, and lead ROI',
    module: 'CRM',
    moduleCode: 'CRM',
    path: '/admin/crm/campaigns',
    icon: Megaphone,
    permission: 'crm-campaigns.read',
    featureFlag: 'crmEnabled',
    keywords: ['marketing', 'roi', 'ads', 'promotions'],
  },

  // Parking
  {
    id: 'parking-overview',
    title: 'Parking Overview',
    description: 'Parking zones, slot availability, and occupancy overview',
    module: 'Parking',
    moduleCode: 'PARK',
    path: '/admin/parking',
    icon: Car,
    permission: 'parking-overview.read',
    featureFlag: 'parkingEnabled',
    keywords: ['slots', 'zones', 'car park'],
  },
  {
    id: 'parking-allocations',
    title: 'Parking Allocations',
    description: 'Assign parking bays to tenants and units',
    module: 'Parking',
    moduleCode: 'PARK',
    path: '/admin/parking/allocations',
    icon: Link2,
    permission: 'parking-allocations.read',
    featureFlag: 'parkingEnabled',
    keywords: ['bays', 'assign'],
  },
  {
    id: 'parking-visitors',
    title: 'Visitor Parking',
    description: 'Issue and track temporary visitor parking passes',
    module: 'Parking',
    moduleCode: 'PARK',
    path: '/admin/parking/visitors',
    icon: Ticket,
    permission: 'parking-visitors.read',
    featureFlag: 'parkingEnabled',
    keywords: ['guest', 'passes'],
  },
  {
    id: 'parking-gate-logs',
    title: 'Gate Logs',
    description: 'Vehicle entry and exit gate activity logs',
    module: 'Parking',
    moduleCode: 'PARK',
    path: '/admin/parking/gate-logs',
    icon: Activity,
    permission: 'parking-gate-logs.read',
    featureFlag: 'parkingEnabled',
    keywords: ['entry', 'exit', 'barrier'],
  },
  {
    id: 'parking-vehicles',
    title: 'Vehicle Registry',
    description: 'Registered tenant and staff vehicle directory',
    module: 'Parking',
    moduleCode: 'PARK',
    path: '/admin/parking/vehicles',
    icon: Car,
    permission: 'parking-vehicles.read',
    featureFlag: 'parkingEnabled',
    keywords: ['plate', 'cars'],
  },

  // Billing
  {
    id: 'billing-dashboard',
    title: 'Billing Dashboard',
    description: 'Billing summary, overdue totals, and revenue status',
    module: 'Billing',
    moduleCode: 'BILL',
    path: '/admin/billing/dashboard',
    icon: LayoutDashboard,
    permission: 'billing-dashboard.read',
    keywords: ['billing overview', 'revenue'],
  },
  {
    id: 'billing-schedules',
    title: 'Billing Schedules',
    description: 'Recurring charge schedules and Review & Confirm queue',
    module: 'Billing',
    moduleCode: 'BILL',
    path: '/admin/billing/schedules',
    icon: CalendarClock,
    permission: 'billing-schedules.read',
    keywords: ['recurring', 'review and confirm', 'run billing'],
  },
  {
    id: 'billing-invoices',
    title: 'Invoices',
    description: 'Issue, send, preview, void, and push invoices to V6 ERP',
    module: 'Billing',
    moduleCode: 'BILL',
    path: '/admin/billing/invoices',
    icon: Receipt,
    permission: 'billing-invoices.read',
    keywords: ['bills', 'credit note', 'v6', 'recap'],
  },
  {
    id: 'billing-charge-categories',
    title: 'Charge Categories',
    description: 'Group charge types and configure monthly billing flags',
    module: 'Billing',
    moduleCode: 'BILL',
    path: '/admin/billing/charge-categories',
    icon: Tag,
    permission: 'charge-category.read',
    keywords: ['monthly', 'categories'],
  },
  {
    id: 'billing-charge-types',
    title: 'Charge Types',
    description: 'Manage rent, utility, service charges, and GL mappings',
    module: 'Billing',
    moduleCode: 'BILL',
    path: '/admin/billing/charge-types',
    icon: DollarSign,
    permission: 'billing-charge-types.read',
    keywords: ['fees', 'tax', 'gl account'],
  },
  {
    id: 'billing-meter-setup',
    title: 'Meter Setup',
    description: 'Configure MEPE, Sub, CT, Water, and Lighting meters',
    module: 'Billing',
    moduleCode: 'BILL',
    path: '/admin/billing/meter-setup',
    icon: SquareKanban,
    permission: 'meter.read',
    keywords: ['lighting meter', 'utility', 'electricity', 'water', 'watt', 'rate'],
  },
  {
    id: 'billing-meter-records',
    title: 'Meter Records',
    description: 'Import and review periodic utility meter readings',
    module: 'Billing',
    moduleCode: 'BILL',
    path: '/admin/billing/meter-records',
    icon: Gauge,
    permission: 'meter.read',
    keywords: ['readings', 'import meter', 'usage'],
  },
  {
    id: 'billing-settings',
    title: 'Billing Settings',
    description: 'Late penalties, tax rates, and billing configuration',
    module: 'Billing',
    moduleCode: 'BILL',
    path: '/admin/billing/settings',
    icon: Settings,
    permission: 'billing-settings.read',
    keywords: ['penalty', 'tax config', 'grace period'],
  },

  // Accounts Receivable
  {
    id: 'ar-receipts',
    title: 'Receipts',
    description: 'Record tenant payments and allocate receipts to invoices',
    module: 'Accounts Receivable',
    moduleCode: 'AR',
    path: '/admin/ar/receipts',
    icon: Banknote,
    permission: 'ar-receipts.read',
    keywords: ['payments', 'allocation', 'cash', 'bank'],
  },
  {
    id: 'ar-aging',
    title: 'Aging Report',
    description: 'Overdue receivable buckets (30/60/90+ days)',
    module: 'Accounts Receivable',
    moduleCode: 'AR',
    path: '/admin/ar/aging',
    icon: Clock,
    permission: 'ar-aging.read',
    keywords: ['overdue', 'receivables'],
  },
  {
    id: 'ar-collections',
    title: 'Collections',
    description: 'Track overdue follow-ups and collection reminders',
    module: 'Accounts Receivable',
    moduleCode: 'AR',
    path: '/admin/ar/collections',
    icon: BarChart3,
    permission: 'ar-collections.read',
    keywords: ['dunning', 'follow up'],
  },
  {
    id: 'ar-refunds',
    title: 'Refunds',
    description: 'Process deposit and overpayment refunds to tenants',
    module: 'Accounts Receivable',
    moduleCode: 'AR',
    path: '/admin/ar/refunds',
    icon: RotateCcw,
    permission: 'ar-refunds.read',
    keywords: ['deposit refund'],
  },
  {
    id: 'ar-statements',
    title: 'Statements',
    description: 'Generate tenant account statements of balances',
    module: 'Accounts Receivable',
    moduleCode: 'AR',
    path: '/admin/ar/statements',
    icon: FileText,
    permission: 'ar-statements.read',
    keywords: ['soa', 'statement of account'],
  },
  {
    id: 'ar-credits',
    title: 'Tenant Credits',
    description: 'Manage tenant credit balances and unapplied credits',
    module: 'Accounts Receivable',
    moduleCode: 'AR',
    path: '/admin/ar/credits',
    icon: Coins,
    permission: 'ar-credits.read',
    keywords: ['credit balance', 'advance'],
  },

  // Accounts Payable
  {
    id: 'ap-invoices',
    title: 'AP Invoices',
    description: 'Track and approve vendor bills and supplier invoices',
    module: 'Accounts Payable',
    moduleCode: 'AP',
    path: '/admin/ap/invoices',
    icon: FileText,
    permission: 'ap-invoices.read',
    keywords: ['vendor bills', 'supplier'],
  },
  {
    id: 'ap-vouchers',
    title: 'Payment Vouchers',
    description: 'Issue and track vendor payment vouchers',
    module: 'Accounts Payable',
    moduleCode: 'AP',
    path: '/admin/ap/vouchers',
    icon: Wallet,
    permission: 'ap-vouchers.read',
    keywords: ['disbursement', 'payout'],
  },
  {
    id: 'ap-expenses',
    title: 'Expenses',
    description: 'Record and categorize operating expenses',
    module: 'Accounts Payable',
    moduleCode: 'AP',
    path: '/admin/ap/expenses',
    icon: Receipt,
    permission: 'ap-expenses.read',
    keywords: ['operating costs', 'claims'],
  },

  // Finance / GL
  {
    id: 'gl-coa',
    title: 'Chart of Accounts',
    description: 'Manage GL accounts, codes, and account types',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/accounts',
    icon: BookOpen,
    permission: 'finance-coa.read',
    keywords: ['coa', 'gl account', 'ledger'],
  },
  {
    id: 'gl-departments',
    title: 'Department',
    description: 'Manage accounting department centers for GL entries',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/department-centers',
    icon: GitBranch,
    permission: 'finance-departments.read',
    keywords: ['department center', 'accounting'],
  },
  {
    id: 'gl-cost-centers',
    title: 'Cost Centers',
    description: 'Configure cost centers for financial tracking',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/cost-centers',
    icon: Layers,
    permission: 'finance-cost-centers.read',
    keywords: ['cost center', 'accounting'],
  },
  {
    id: 'gl-payment-methods',
    title: 'Payment Method Setup',
    description: 'Configure cash, bank, and payment method GL links',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/payment-methods',
    icon: CreditCard,
    permission: 'finance-payment-methods.read',
    keywords: ['bank', 'cash', 'transfer'],
  },
  {
    id: 'gl-journal',
    title: 'Journal Entries',
    description: 'Review and post double-entry general ledger journals',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/journal-entries',
    icon: ClipboardList,
    permission: 'finance-journal.read',
    keywords: ['debit', 'credit', 'posting'],
  },
  {
    id: 'gl-fiscal',
    title: 'Fiscal Periods',
    description: 'Open, close, and lock accounting fiscal periods',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/fiscal-periods',
    icon: CalendarClock,
    permission: 'finance-fiscal-periods.read',
    keywords: ['period close', 'accounting year'],
  },
  {
    id: 'gl-trial-balance',
    title: 'Trial Balance',
    description: 'Account debit and credit summary for a period',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/trial-balance',
    icon: Scale,
    permission: 'finance-trial-balance.read',
    keywords: ['tb', 'balances'],
  },
  {
    id: 'gl-detailed-trial',
    title: 'Detailed Trial',
    description: 'Transaction-level general ledger trial balance',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/detailed-trial-balance',
    icon: FileText,
    permission: 'finance-detailed-trial.read',
    keywords: ['detailed trial balance', 'ledger lines'],
  },
  {
    id: 'gl-pnl',
    title: 'Profit & Loss',
    description: 'Income statement showing revenue, expenses, and net income',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/pnl',
    icon: PieChart,
    permission: 'finance-pnl.read',
    keywords: ['income statement', 'p&l', 'revenue'],
  },
  {
    id: 'gl-balance-sheet',
    title: 'Balance Sheet',
    description: 'Assets, liabilities, and equity financial position',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/balance-sheet',
    icon: Landmark,
    permission: 'finance-balance-sheet.read',
    keywords: ['assets', 'liabilities', 'equity'],
  },
  {
    id: 'gl-cash-flow',
    title: 'Cash Flow',
    description: 'Operating, investing, and financing cash movements',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/gl/cash-flow',
    icon: Banknote,
    permission: 'finance-cash-flow.read',
    keywords: ['cashflow', 'liquidity'],
  },
  {
    id: 'gl-budgets',
    title: 'Budgets',
    description: 'Annual budgets and budget-vs-actual variance tracking',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/budgets',
    icon: Wallet,
    permission: 'finance-budgets.read',
    keywords: ['variance', 'forecast'],
  },
  {
    id: 'gl-assets',
    title: 'Fixed Assets',
    description: 'Track capital assets and depreciation schedules',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/assets',
    icon: Box,
    permission: 'finance-assets.read',
    keywords: ['depreciation', 'capex'],
  },
  {
    id: 'gl-banking',
    title: 'Banking',
    description: 'Manage bank accounts, balances, and reconciliations',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/banking',
    icon: Building2,
    permission: 'finance-banking.read',
    keywords: ['bank accounts', 'reconciliation'],
  },
  {
    id: 'gl-gateway',
    title: 'Gateway Payments',
    description: 'Online payment gateway logs and settlement status',
    module: 'Finance',
    moduleCode: 'GL',
    path: '/admin/banking/gateway-transactions',
    icon: Zap,
    permission: 'finance-gateway.read',
    keywords: ['stripe', 'online payment'],
  },

  // Workflows
  {
    id: 'wf-tasks',
    title: 'My Tasks',
    description: 'Pending approval tasks and workflow inbox',
    module: 'Workflows',
    moduleCode: 'WF',
    path: '/tasks',
    icon: Inbox,
    permission: 'workflows-tasks.read',
    featureFlag: 'workflowEnabled',
    keywords: ['approvals', 'inbox', 'pending'],
  },
  {
    id: 'wf-engine',
    title: 'Workflow Engine',
    description: 'Design and manage automated approval workflows',
    module: 'Workflows',
    moduleCode: 'WF',
    path: '/admin/workflows',
    icon: Workflow,
    permission: 'workflows-engine.read',
    featureFlag: 'workflowEnabled',
    keywords: ['approval flow', 'automation'],
  },

  // Maintenance
  {
    id: 'maint-dashboard',
    title: 'Maintenance Dashboard',
    description: 'Work order KPIs, SLA compliance, and open tickets',
    module: 'Maintenance',
    moduleCode: 'MAINT',
    path: '/admin/maintenance',
    icon: BarChart3,
    permission: 'maintenance-dashboard.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['work orders', 'repairs'],
  },
  {
    id: 'maint-tickets',
    title: 'Maintenance Tickets',
    description: 'Create, assign, and resolve maintenance requests',
    module: 'Maintenance',
    moduleCode: 'MAINT',
    path: '/admin/maintenance/tickets',
    icon: Wrench,
    permission: 'maintenance-tickets.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['work orders', 'issues', 'repairs'],
  },
  {
    id: 'maint-tech',
    title: 'Technician Schedule',
    description: 'View and plan technician job assignments',
    module: 'Maintenance',
    moduleCode: 'MAINT',
    path: '/admin/maintenance/technicians',
    icon: Calendar,
    permission: 'maintenance-technicians.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['engineers', 'dispatch'],
  },
  {
    id: 'maint-sla',
    title: 'SLA Configuration',
    description: 'Response and resolution SLA rules by priority',
    module: 'Maintenance',
    moduleCode: 'MAINT',
    path: '/admin/maintenance/sla-config',
    icon: Shield,
    permission: 'maintenance-sla.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['service level', 'escalation'],
  },
  {
    id: 'maint-pm',
    title: 'PM Schedules',
    description: 'Preventive maintenance plans and recurring tasks',
    module: 'Maintenance',
    moduleCode: 'MAINT',
    path: '/admin/maintenance/pm',
    icon: CalendarClock,
    permission: 'maintenance-pm.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['preventive maintenance'],
  },
  {
    id: 'maint-pm-cal',
    title: 'PM Calendar',
    description: 'Calendar view of upcoming preventive maintenance',
    module: 'Maintenance',
    moduleCode: 'MAINT',
    path: '/admin/maintenance/pm/calendar',
    icon: Calendar,
    permission: 'maintenance-pm-calendar.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['preventive calendar'],
  },

  // Facility
  {
    id: 'fac-assets',
    title: 'Asset Registry',
    description: 'Track building equipment, warranties, and QR tags',
    module: 'Facility',
    moduleCode: 'FAC',
    path: '/admin/facility/assets',
    icon: Box,
    permission: 'facility-assets.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['equipment', 'qr'],
  },
  {
    id: 'fac-cam',
    title: 'CAM Costs',
    description: 'Common area maintenance expenses and allocation',
    module: 'Facility',
    moduleCode: 'FAC',
    path: '/admin/facility/cam-costs',
    icon: Receipt,
    permission: 'facility-cam.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['common area'],
  },
  {
    id: 'fac-schedule',
    title: 'Booking Schedule',
    description: 'Manage shared facility bookings and reservations',
    module: 'Facility',
    moduleCode: 'FAC',
    path: '/admin/facility/schedule',
    icon: CalendarDays,
    permission: 'facility-schedule.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['amenity booking', 'rooms'],
  },

  // Inventory
  {
    id: 'inv-dashboard',
    title: 'Inventory Dashboard',
    description: 'Stock summary, low-stock alerts, and store overview',
    module: 'Inventory',
    moduleCode: 'INV',
    path: '/admin/inventory/dashboard',
    icon: LayoutDashboard,
    permission: 'inventory-dashboard.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['stock overview'],
  },
  {
    id: 'inv-items',
    title: 'Item Catalog',
    description: 'Manage spare parts, materials, and SKU items',
    module: 'Inventory',
    moduleCode: 'INV',
    path: '/admin/inventory/items',
    icon: Package,
    permission: 'inventory-items.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['products', 'sku', 'parts'],
  },
  {
    id: 'inv-stock',
    title: 'Stock Levels',
    description: 'On-hand quantities across stores and reorder points',
    module: 'Inventory',
    moduleCode: 'INV',
    path: '/admin/inventory/stock',
    icon: Layers,
    permission: 'inventory-stock.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['on hand', 'quantity'],
  },
  {
    id: 'inv-stores',
    title: 'Stores',
    description: 'Configure warehouses and inventory storage locations',
    module: 'Inventory',
    moduleCode: 'INV',
    path: '/admin/inventory/stores',
    icon: Store,
    permission: 'inventory-stores.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['warehouses', 'locations'],
  },
  {
    id: 'inv-movements',
    title: 'Stock Movements',
    description: 'Track stock issues, receipts, and store transfers',
    module: 'Inventory',
    moduleCode: 'INV',
    path: '/admin/inventory/movements',
    icon: Activity,
    permission: 'inventory-movements.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['stock ledger', 'transfers'],
  },
  {
    id: 'inv-pr',
    title: 'Purchase Requisitions',
    description: 'Create and approve material purchase requests',
    module: 'Inventory',
    moduleCode: 'INV',
    path: '/admin/inventory/purchase-requisitions',
    icon: ClipboardList,
    permission: 'inventory-purchase-req.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['pr', 'procurement'],
  },

  // Housekeeping
  {
    id: 'hk-dashboard',
    title: 'Housekeeping Dashboard',
    description: 'Cleaning task completion and inspection metrics',
    module: 'Housekeeping',
    moduleCode: 'HK',
    path: '/admin/housekeeping/dashboard',
    icon: LayoutDashboard,
    permission: 'housekeeping-dashboard.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'hk-tasks',
    title: 'Housekeeping Tasks',
    description: 'Assign and track daily cleaning tasks',
    module: 'Housekeeping',
    moduleCode: 'HK',
    path: '/admin/housekeeping',
    icon: Sparkles,
    permission: 'housekeeping-tasks.read',
    featureFlag: 'maintenanceEnabled',
    keywords: ['cleaning'],
  },
  {
    id: 'hk-schedules',
    title: 'Housekeeping Schedules',
    description: 'Recurring cleaning schedules by zone',
    module: 'Housekeeping',
    moduleCode: 'HK',
    path: '/admin/housekeeping/schedules',
    icon: Calendar,
    permission: 'housekeeping-schedules.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'hk-zones',
    title: 'Housekeeping Zones',
    description: 'Define cleaning areas and checklists',
    module: 'Housekeeping',
    moduleCode: 'HK',
    path: '/admin/housekeeping/zones',
    icon: MapPin,
    permission: 'housekeeping-zones.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'hk-inspections',
    title: 'Housekeeping Inspections',
    description: 'Quality inspection scores and audit logs',
    module: 'Housekeeping',
    moduleCode: 'HK',
    path: '/admin/housekeeping/inspections',
    icon: ClipboardCheck,
    permission: 'housekeeping-inspections.read',
    featureFlag: 'maintenanceEnabled',
  },

  // Security
  {
    id: 'sec-dashboard',
    title: 'Security Dashboard',
    description: 'Security incidents, patrols, and access overview',
    module: 'Security',
    moduleCode: 'SEC',
    path: '/admin/security/dashboard',
    icon: LayoutDashboard,
    permission: 'security-dashboard.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'sec-incidents',
    title: 'Security Incidents',
    description: 'Log and investigate property security incidents',
    module: 'Security',
    moduleCode: 'SEC',
    path: '/admin/security/incidents',
    icon: Shield,
    permission: 'security-incidents.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'sec-patrol',
    title: 'Patrol Logs',
    description: 'Guard patrol checkpoints and completion logs',
    module: 'Security',
    moduleCode: 'SEC',
    path: '/admin/security/patrol',
    icon: MapPin,
    permission: 'security-patrol.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'sec-patrol-schedules',
    title: 'Patrol Schedules',
    description: 'Configure guard patrol routes and shifts',
    module: 'Security',
    moduleCode: 'SEC',
    path: '/admin/security/patrol/schedules',
    icon: Clock,
    permission: 'security-patrol-schedules.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'sec-patrol-scan',
    title: 'Patrol Scan',
    description: 'Scan QR checkpoints during security rounds',
    module: 'Security',
    moduleCode: 'SEC',
    path: '/admin/security/patrol/scan',
    icon: QrCode,
    permission: 'security-patrol-scan.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'sec-access',
    title: 'Access Events',
    description: 'Door access logs and entry event history',
    module: 'Security',
    moduleCode: 'SEC',
    path: '/admin/security/access-events',
    icon: DoorOpen,
    permission: 'security-access-events.read',
    featureFlag: 'maintenanceEnabled',
  },
  {
    id: 'sec-blacklist',
    title: 'Visitor Blacklist',
    description: 'Manage restricted visitors and security alerts',
    module: 'Security',
    moduleCode: 'SEC',
    path: '/admin/security/blacklist',
    icon: Shield,
    permission: 'security-blacklist.read',
    featureFlag: 'maintenanceEnabled',
  },

  // Documents & Notifications
  {
    id: 'docs-vault',
    title: 'Document Vault',
    description: 'Centralized repository for lease & property documents',
    module: 'Documents',
    moduleCode: 'DOCS',
    path: '/documents',
    icon: FolderOpen,
    permission: 'documents.read',
    featureFlag: 'documentVaultEnabled',
    keywords: ['files', 'attachments', 'vault'],
  },
  {
    id: 'notif-all',
    title: 'All Notifications',
    description: 'View system alerts, reminders, and notifications',
    module: 'Notifications',
    moduleCode: 'NOTIF',
    path: '/notifications',
    icon: Bell,
    permission: ['notifications.send', 'notifications.logs', 'notifications.manage'],
  },
  {
    id: 'notif-admin',
    title: 'Logs & Templates',
    description: 'Notification delivery logs and email templates',
    module: 'Notifications',
    moduleCode: 'NOTIF',
    path: '/admin/notifications',
    icon: FileText,
    permission: 'notifications.logs',
    featureFlag: 'notificationsAdminEnabled',
  },

  // Shopping Mall
  {
    id: 'mall-dashboard',
    title: 'Mall Dashboard',
    description: 'Shopping mall occupancy, GTO, and footfall KPIs',
    module: 'Shopping Mall',
    moduleCode: 'MALL',
    path: '/admin/mall',
    icon: Store,
    permission: 'mall-dashboard.read',
    featureFlag: 'mallModuleEnabled',
  },
  {
    id: 'mall-shops',
    title: 'Shop Directory',
    description: 'Browse retail brands, shop profiles, and floor plans',
    module: 'Shopping Mall',
    moduleCode: 'MALL',
    path: '/admin/mall/shops',
    icon: Building2,
    permission: 'mall-shops.read',
    featureFlag: 'mallModuleEnabled',
    keywords: ['retail', 'brands', 'directory'],
  },
  {
    id: 'mall-gto',
    title: 'GTO Management',
    description: 'Gross turnover sales reporting and percentage rent',
    module: 'Shopping Mall',
    moduleCode: 'MALL',
    path: '/admin/mall/gto',
    icon: TrendingUp,
    permission: 'mall-gto.read',
    featureFlag: 'mallModuleEnabled',
  },
  {
    id: 'mall-cam',
    title: 'CAM Management',
    description: 'Mall common area maintenance billing & reconciliation',
    module: 'Shopping Mall',
    moduleCode: 'MALL',
    path: '/admin/mall/cam',
    icon: DollarSign,
    permission: 'mall-cam.read',
    featureFlag: 'mallModuleEnabled',
  },
  {
    id: 'mall-events',
    title: 'Mall Events',
    description: 'Plan mall promotions, atrium bookings, and events',
    module: 'Shopping Mall',
    moduleCode: 'MALL',
    path: '/admin/mall/events',
    icon: Calendar,
    permission: 'mall-events.read',
    featureFlag: 'mallModuleEnabled',
  },
  {
    id: 'mall-footfall',
    title: 'Footfall Analytics',
    description: 'Visitor traffic trends and peak mall hours',
    module: 'Shopping Mall',
    moduleCode: 'MALL',
    path: '/admin/mall/footfall',
    icon: Activity,
    permission: 'mall-footfall.read',
    featureFlag: 'mallModuleEnabled',
  },
  {
    id: 'mall-pos',
    title: 'POS Integration',
    description: 'Connect tenant POS sales feeds for GTO billing',
    module: 'Shopping Mall',
    moduleCode: 'MALL',
    path: '/admin/mall/pos',
    icon: ShoppingCart,
    permission: 'mall-pos.read',
    featureFlag: 'mallModuleEnabled',
  },

  // Community & Condo & Portal
  {
    id: 'comm-admin',
    title: 'Community Admin',
    description: 'Announcements, notices, and community posts',
    module: 'Community',
    moduleCode: 'COMM',
    path: '/admin/community',
    icon: Megaphone,
    permission: 'community-admin.read',
  },
  {
    id: 'comm-quick',
    title: 'Portal Quick Actions',
    description: 'Configure tenant portal shortcuts and actions',
    module: 'Community',
    moduleCode: 'COMM',
    path: '/admin/portal/quick-actions',
    icon: Zap,
    permission: 'community-quick-actions.read',
  },
  {
    id: 'comm-analytics',
    title: 'Portal Analytics',
    description: 'Tenant portal usage and engagement metrics',
    module: 'Community',
    moduleCode: 'COMM',
    path: '/admin/portal/analytics',
    icon: Activity,
    permission: 'community-analytics.read',
  },
  {
    id: 'comm-cards',
    title: 'Access Cards',
    description: 'Issue and manage RFID/access cards for occupants',
    module: 'Community',
    moduleCode: 'COMM',
    path: '/admin/access-cards',
    icon: CreditCard,
    permission: 'community-access-cards.read',
  },
  {
    id: 'comm-branding',
    title: 'Portal Branding',
    description: 'Customize tenant portal colors, logo, and theme',
    module: 'Community',
    moduleCode: 'COMM',
    path: '/admin/portal/branding',
    icon: Palette,
    permission: 'community-branding.read',
  },
  {
    id: 'condo-meters',
    title: 'Smart Meters',
    description: 'Monitor IoT smart utility meters and consumption',
    module: 'Condo',
    moduleCode: 'CONDO',
    path: '/admin/condo/smart-meters',
    icon: Zap,
    permission: 'condo-meters.read',
    featureFlag: 'condoModuleEnabled',
  },
  {
    id: 'condo-funds',
    title: 'Condo Funds',
    description: 'Sinking fund and management fund balances',
    module: 'Condo',
    moduleCode: 'CONDO',
    path: '/admin/condo/funds',
    icon: Wallet,
    permission: 'condo-funds.read',
    featureFlag: 'condoModuleEnabled',
  },
  {
    id: 'condo-meetings',
    title: 'Meetings (AGM)',
    description: 'Annual general meetings, agendas, and voting',
    module: 'Condo',
    moduleCode: 'CONDO',
    path: '/admin/condo/meetings',
    icon: Users2,
    permission: 'condo-meetings.read',
    featureFlag: 'condoModuleEnabled',
  },
  {
    id: 'condo-bylaws',
    title: 'By-Laws',
    description: 'Condominium rules, regulations, and violations',
    module: 'Condo',
    moduleCode: 'CONDO',
    path: '/admin/condo/bylaws',
    icon: Gavel,
    permission: 'condo-bylaws.read',
    featureFlag: 'condoModuleEnabled',
  },
  {
    id: 'tenant-portal',
    title: 'Portal Dashboard',
    description: 'Switch to the tenant self-service portal view',
    module: 'Tenant Portal',
    moduleCode: 'PORTAL',
    path: '/portal',
    icon: Home,
    permission: 'portal.read',
  },

  // Analytics & Reports
  {
    id: 'bi-exec',
    title: 'Executive Dashboard',
    description: 'High-level portfolio revenue and occupancy executive view',
    module: 'Analytics',
    moduleCode: 'BI',
    path: '/admin/bi',
    icon: BarChart3,
    permission: 'reports-executive.read',
  },
  {
    id: 'bi-reports',
    title: 'BI Reports',
    description: 'Custom business intelligence reports and exports',
    module: 'Analytics',
    moduleCode: 'BI',
    path: '/admin/bi/reports',
    icon: PieChart,
    permission: 'reports-bi.read',
  },
  {
    id: 'bi-anomalies',
    title: 'Anomaly Dashboard',
    description: 'Detect unusual billing or consumption anomalies',
    module: 'Analytics',
    moduleCode: 'BI',
    path: '/admin/bi/anomalies',
    icon: Activity,
    permission: 'reports-anomalies.read',
  },
  {
    id: 'rpt-invoices',
    title: 'Invoice Report',
    description: 'Detailed invoice summary and exportable report',
    module: 'Reports',
    moduleCode: 'RPT',
    path: '/reports/invoices',
    icon: Receipt,
    permission: 'reports-invoices.read',
  },
  {
    id: 'rpt-leases',
    title: 'Lease Report',
    description: 'Active, expiring, and historical lease reports',
    module: 'Reports',
    moduleCode: 'RPT',
    path: '/reports/leases',
    icon: ClipboardList,
    permission: 'reports-leases.read',
    featureFlag: 'leasingEnabled',
  },
  {
    id: 'rpt-tenants',
    title: 'Tenant Report',
    description: 'Tenant directory, KYC, and occupancy reports',
    module: 'Reports',
    moduleCode: 'RPT',
    path: '/reports/tenants',
    icon: Users2,
    permission: 'reports-tenants.read',
  },
  {
    id: 'rpt-units',
    title: 'Unit Report',
    description: 'Unit inventory, vacancy, and rental rate reports',
    module: 'Reports',
    moduleCode: 'RPT',
    path: '/reports/units',
    icon: Building2,
    permission: 'reports-units.read',
  },
  {
    id: 'rpt-meters',
    title: 'Meter Record Report',
    description: 'Utility meter reading and consumption report',
    module: 'Reports',
    moduleCode: 'RPT',
    path: '/reports/meter-records',
    icon: Zap,
    permission: 'reports-meter-records.read',
  },

  // Developer
  {
    id: 'dev-integrations',
    title: 'Integrations',
    description: 'Configure V6 ERP, payment gateways, and external apps',
    module: 'Developer',
    moduleCode: 'DEV',
    path: '/admin/developer/integrations',
    icon: Plug,
    permission: 'developer-integrations.read',
    keywords: ['v6 erp', 'sync', 'connectors'],
  },
  {
    id: 'dev-webhooks',
    title: 'Webhooks',
    description: 'Manage outbound webhook endpoints and delivery logs',
    module: 'Developer',
    moduleCode: 'DEV',
    path: '/admin/developer/webhooks',
    icon: Webhook,
    permission: 'developer-webhooks.read',
  },
  {
    id: 'dev-apikeys',
    title: 'API Keys',
    description: 'Generate and revoke API access keys',
    module: 'Developer',
    moduleCode: 'DEV',
    path: '/admin/developer/api-keys',
    icon: Key,
    permission: 'developer-api-keys.read',
  },
  {
    id: 'dev-bms',
    title: 'BMS Devices',
    description: 'Building management system IoT devices & gateways',
    module: 'Developer',
    moduleCode: 'DEV',
    path: '/admin/developer/bms',
    icon: Server,
    permission: 'developer-bms.read',
  },
  {
    id: 'dev-cron',
    title: 'Cron Jobs',
    description: 'Monitor scheduled background jobs and execution logs',
    module: 'Developer',
    moduleCode: 'DEV',
    path: '/admin/developer/cron-jobs',
    icon: Clock,
    permission: 'developer-cron-jobs.read',
  },

  // Settings
  {
    id: 'set-security',
    title: 'Security Settings',
    description: 'Password policy, MFA, and active login sessions',
    module: 'Settings',
    moduleCode: 'SET',
    path: '/settings/security',
    icon: Shield,
    permission: 'settings-security.read',
    keywords: ['mfa', '2fa', 'password'],
  },
  {
    id: 'set-notif',
    title: 'Notification Prefs',
    description: 'Customize personal email and in-app alert preferences',
    module: 'Settings',
    moduleCode: 'SET',
    path: '/settings/notifications',
    icon: Bell,
    permission: 'settings-notifications.read',
  },
  {
    id: 'set-profile',
    title: 'My Profile',
    description: 'View and edit your personal profile details',
    module: 'Settings',
    moduleCode: 'SET',
    path: '/settings/profile',
    icon: User,
    permission: 'settings-profile.read',
    keywords: ['account', 'avatar'],
  },
];

const ENTITY_ICONS: Record<GlobalSearchGroup['entity'], LucideIcon> = {
  tenants: Users2,
  leases: ClipboardList,
  invoices: Receipt,
  units: Building2,
  users: User,
};

const ENTITY_CODES: Record<GlobalSearchGroup['entity'], string> = {
  tenants: 'TENANT',
  leases: 'LEASE',
  invoices: 'INV',
  units: 'UNIT',
  users: 'USER',
};

const MAX_RECENT_ITEMS = 5;
const MAX_RECENT_QUERIES = 5;

interface RecentSearchItem {
  kind: 'app' | 'record';
  id: string;
  title: string;
  subtitle: string;
  path: string;
  moduleCode?: string;
  entity?: GlobalSearchGroup['entity'];
}

function getRecentItemsKey(userId?: string): string {
  return `pms_gs_recent_items_${userId || 'anon'}`;
}

function getRecentQueriesKey(userId?: string): string {
  return `pms_gs_recent_queries_${userId || 'anon'}`;
}

function loadRecentItems(userId?: string): RecentSearchItem[] {
  try {
    const raw = localStorage.getItem(getRecentItemsKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RecentSearchItem =>
          x &&
          typeof x === 'object' &&
          (x.kind === 'app' || x.kind === 'record') &&
          typeof x.id === 'string' &&
          typeof x.title === 'string' &&
          typeof x.path === 'string',
      )
      .slice(0, MAX_RECENT_ITEMS);
  } catch {
    return [];
  }
}

function loadRecentQueries(userId?: string): string[] {
  try {
    const raw = localStorage.getItem(getRecentQueriesKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(0, MAX_RECENT_QUERIES);
  } catch {
    return [];
  }
}

interface NavigableEntry {
  key: string;
  path: string;
  recentItem?: RecentSearchItem;
  saveQuery?: boolean;
}

export default function GlobalSearch() {
  const navigate = useNavigate();
  const activePropertyId = useSelectedPropertyFilter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const userId = useAppSelector((state) => state.auth.user?.id);
  const permissions = useAppSelector((state) => state.auth.user?.permissions ?? []);
  const roles = useAppSelector((state) => state.auth.user?.roles ?? []);
  const featureFlags = useFeatureFlags();
  const admin = isAdminRole(roles);

  const [recentItems, setRecentItems] = useState<RecentSearchItem[]>(() => loadRecentItems(userId));
  const [recentQueries, setRecentQueries] = useState<string[]>(() => loadRecentQueries(userId));

  // Reload per-user recent history when signed-in user changes
  useEffect(() => {
    setRecentItems(loadRecentItems(userId));
    setRecentQueries(loadRecentQueries(userId));
  }, [userId]);

  const recordRecentItem = useCallback(
    (item: RecentSearchItem) => {
      setRecentItems((prev) => {
        const next = [item, ...prev.filter((r) => r.path !== item.path)].slice(0, MAX_RECENT_ITEMS);
        try {
          localStorage.setItem(getRecentItemsKey(userId), JSON.stringify(next));
        } catch { /* ignore storage quota errors */ }
        return next;
      });
    },
    [userId],
  );

  const recordRecentQuery = useCallback(
    (rawQuery: string) => {
      const cleaned = rawQuery.trim();
      if (cleaned.length < 2) return;
      const lower = cleaned.toLowerCase();
      setRecentQueries((prev) => {
        const next = [cleaned, ...prev.filter((q) => q.toLowerCase() !== lower)].slice(0, MAX_RECENT_QUERIES);
        try {
          localStorage.setItem(getRecentQueriesKey(userId), JSON.stringify(next));
        } catch { /* ignore storage quota errors */ }
        return next;
      });
    },
    [userId],
  );

  const removeRecentItem = useCallback(
    (path: string) => {
      setRecentItems((prev) => {
        const next = prev.filter((r) => r.path !== path);
        try {
          localStorage.setItem(getRecentItemsKey(userId), JSON.stringify(next));
        } catch { /* ignore */ }
        return next;
      });
    },
    [userId],
  );

  const removeRecentQuery = useCallback(
    (kw: string) => {
      const lower = kw.toLowerCase();
      setRecentQueries((prev) => {
        const next = prev.filter((q) => q.toLowerCase() !== lower);
        try {
          localStorage.setItem(getRecentQueriesKey(userId), JSON.stringify(next));
        } catch { /* ignore */ }
        return next;
      });
    },
    [userId],
  );

  const clearAllRecent = useCallback(() => {
    setRecentItems([]);
    setRecentQueries([]);
    try {
      localStorage.removeItem(getRecentItemsKey(userId));
      localStorage.removeItem(getRecentQueriesKey(userId));
    } catch { /* ignore */ }
  }, [userId]);

  // Debounce live record search (220ms)
  useEffect(() => {
    const trimmed = query.trim();
    if (!open || trimmed.length < 2) {
      setDebouncedQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  const { data: searchRes, isFetching: isSearchingRecords } = useGlobalSearchQuery(
    { q: debouncedQuery, propertyId: activePropertyId || undefined },
    { skip: !open || debouncedQuery.length < 2 },
  );
  const recordGroups = debouncedQuery.length >= 2 ? (searchRes?.data?.groups ?? []) : [];

  // Filter catalog strictly by user's permissions & enabled feature flags
  const accessibleItems = useMemo(() => {
    return GLOBAL_SEARCH_ITEMS.filter((item) => {
      if (item.featureFlag && !featureFlags[item.featureFlag]) return false;
      if (!item.permission || admin) return true;
      const perms = Array.isArray(item.permission) ? item.permission : [item.permission];
      return perms.some((p) => permissions.includes(p));
    });
  }, [permissions, admin, featureFlags]);

  const accessibleById = useMemo(() => {
    const map = new Map<string, GlobalSearchItem>();
    for (const item of accessibleItems) map.set(item.id, item);
    return map;
  }, [accessibleItems]);

  const trimmedQuery = query.trim();

  // Only show accessible apps + saved records in Recent section when search input is empty
  const visibleRecentItems = useMemo(() => {
    if (trimmedQuery) return [];
    return recentItems.filter((item) => {
      if (item.kind === 'app') return accessibleById.has(item.id);
      return true;
    });
  }, [trimmedQuery, recentItems, accessibleById]);

  const showRecentSection = !trimmedQuery && (recentQueries.length > 0 || visibleRecentItems.length > 0);

  const filteredItems = useMemo(() => {
    const trimmed = trimmedQuery.toLowerCase();
    if (!trimmed) return accessibleItems;
    const tokens = trimmed.split(/\s+/).filter(Boolean);

    const scored = accessibleItems
      .map((item) => {
        const titleL = item.title.toLowerCase();
        const modL = item.module.toLowerCase();
        const codeL = item.moduleCode.toLowerCase();
        const descL = item.description.toLowerCase();
        const kwL = (item.keywords || []).join(' ').toLowerCase();
        const haystack = `${titleL} ${modL} ${codeL} ${descL} ${kwL}`;

        const allMatch = tokens.every((tok) => haystack.includes(tok));
        if (!allMatch) return null;

        let score = 0;
        if (titleL.startsWith(trimmed)) score += 100;
        else if (titleL.includes(trimmed)) score += 60;
        if (modL.startsWith(trimmed) || codeL === trimmed) score += 45;
        else if (modL.includes(trimmed)) score += 30;
        if (kwL.includes(trimmed)) score += 20;
        if (descL.includes(trimmed)) score += 10;
        return { item, score };
      })
      .filter((entry): entry is { item: GlobalSearchItem; score: number } => entry !== null);

    scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
    return scored.map((s) => s.item);
  }, [accessibleItems, trimmedQuery]);

  const displayedAppItems = trimmedQuery ? filteredItems.slice(0, 6) : filteredItems;

  // Unified flat list for keyboard navigation across recent items + matching apps + record groups + "Search in ..." actions
  const { navigableEntries, indexByKey } = useMemo(() => {
    const entries: NavigableEntry[] = [];
    const map = new Map<string, number>();

    for (const recItem of visibleRecentItems) {
      const key = `recent:${recItem.kind}:${recItem.path}`;
      map.set(key, entries.length);
      entries.push({ key, path: recItem.path, recentItem: recItem });
    }
    for (const item of displayedAppItems) {
      const key = `app:${item.id}`;
      map.set(key, entries.length);
      entries.push({
        key,
        path: item.path,
        recentItem: {
          kind: 'app',
          id: item.id,
          title: item.title,
          subtitle: item.description,
          path: item.path,
          moduleCode: item.moduleCode,
        },
        saveQuery: true,
      });
    }
    for (const group of recordGroups) {
      for (const rec of group.items) {
        const key = `rec:${group.entity}:${rec.id}`;
        map.set(key, entries.length);
        entries.push({
          key,
          path: rec.path,
          recentItem: {
            kind: 'record',
            id: rec.id,
            title: rec.title,
            subtitle: rec.subtitle,
            path: rec.path,
            moduleCode: ENTITY_CODES[group.entity],
            entity: group.entity,
          },
          saveQuery: true,
        });
      }
      const allKey = `all:${group.entity}`;
      map.set(allKey, entries.length);
      entries.push({ key: allKey, path: group.searchAllPath, saveQuery: true });
    }
    return { navigableEntries: entries, indexByKey: map };
  }, [visibleRecentItems, displayedAppItems, recordGroups]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open, recordGroups.length]);

  const closeSearch = useCallback(() => {
    setOpen(false);
    setQuery('');
    setDebouncedQuery('');
    setActiveIndex(0);
  }, []);

  const openSearch = useCallback(() => {
    setOpen(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const handleNavigate = useCallback(
    (path: string, options?: { recentItem?: RecentSearchItem; saveQuery?: boolean }) => {
      if (options?.recentItem) {
        recordRecentItem(options.recentItem);
      }
      if (options?.saveQuery && trimmedQuery.length >= 2) {
        recordRecentQuery(trimmedQuery);
      }
      navigate(path);
      closeSearch();
    },
    [navigate, closeSearch, recordRecentItem, recordRecentQuery, trimmedQuery],
  );

  const handleSelectRecentQuery = useCallback(
    (kw: string) => {
      setQuery(kw);
      setDebouncedQuery(kw.trim());
      setActiveIndex(0);
      recordRecentQuery(kw);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [recordRecentQuery],
  );

  // Global Ctrl+K / Cmd+K shortcut + Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) {
          inputRef.current?.focus();
          inputRef.current?.select();
        } else {
          openSearch();
        }
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        closeSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, openSearch, closeSearch]);

  // Close when clicking outside
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closeSearch();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, closeSearch]);

  // Keep keyboard-highlighted row visible inside scrollable dropdown
  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-gs-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (navigableEntries.length > 0) {
        setActiveIndex((prev) => (prev + 1) % navigableEntries.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (navigableEntries.length > 0) {
        setActiveIndex((prev) => (prev - 1 + navigableEntries.length) % navigableEntries.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = navigableEntries[activeIndex];
      if (target) {
        handleNavigate(target.path, {
          recentItem: target.recentItem,
          saveQuery: target.saveQuery,
        });
      }
    }
  };

  return (
    <div className={`gs-root${open ? ' gs-root--open' : ''}`} ref={containerRef}>
      {!open ? (
        <button
          type="button"
          className="gs-trigger-btn"
          onClick={openSearch}
          title="Search apps & records (Ctrl+K)"
          aria-label="Search apps and records"
        >
          <Search size={18} />
        </button>
      ) : (
        <>
          <div className="gs-input-pill">
            <Search size={16} className="gs-input-icon" />
            <input
              ref={inputRef}
              type="text"
              className="gs-input"
              placeholder="Search apps, tenants, invoices, units…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleInputKeyDown}
              autoComplete="off"
              spellCheck={false}
              aria-label="Search apps and records"
              aria-expanded={open}
              aria-controls="global-search-listbox"
            />
            <button
              type="button"
              className="gs-clear-btn"
              onClick={() => {
                if (query) {
                  setQuery('');
                  setDebouncedQuery('');
                  inputRef.current?.focus();
                } else {
                  closeSearch();
                }
              }}
              title={query ? 'Clear search' : 'Close search (Esc)'}
              aria-label={query ? 'Clear search' : 'Close search'}
            >
              <X size={15} />
            </button>
          </div>

          <div
            id="global-search-listbox"
            className="gs-dropdown"
            role="listbox"
            ref={listRef}
          >
            {/* Section 0: Recent Keywords + Recent Visited Items (when input is empty) */}
            {showRecentSection && (
              <>
                <div className="gs-section-header">
                  <span className="gs-section-title">Recent</span>
                  <button
                    type="button"
                    className="gs-clear-recent-btn"
                    onClick={clearAllRecent}
                  >
                    Clear
                  </button>
                </div>

                {recentQueries.length > 0 && (
                  <div className="gs-recent-chips" role="group" aria-label="Recent searches">
                    {recentQueries.map((kw) => (
                      <div key={kw} className="gs-recent-chip">
                        <button
                          type="button"
                          className="gs-recent-chip-btn"
                          onClick={() => handleSelectRecentQuery(kw)}
                          title={`Search "${kw}"`}
                        >
                          <Clock size={12} className="gs-recent-chip-icon" />
                          <span className="gs-recent-chip-text">{kw}</span>
                        </button>
                        <button
                          type="button"
                          className="gs-recent-chip-remove"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeRecentQuery(kw);
                          }}
                          title={`Remove "${kw}"`}
                          aria-label={`Remove recent search ${kw}`}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {visibleRecentItems.map((recItem) => {
                  const catalogItem = recItem.kind === 'app' ? accessibleById.get(recItem.id) : undefined;
                  const Icon = catalogItem
                    ? catalogItem.icon
                    : recItem.entity
                      ? ENTITY_ICONS[recItem.entity] || Clock
                      : Clock;
                  const title = catalogItem ? catalogItem.title : recItem.title;
                  const subtitle = catalogItem ? catalogItem.description : recItem.subtitle;
                  const code = catalogItem
                    ? catalogItem.moduleCode
                    : recItem.moduleCode || (recItem.entity ? ENTITY_CODES[recItem.entity] : undefined);
                  const idx = indexByKey.get(`recent:${recItem.kind}:${recItem.path}`) ?? -1;
                  const isActive = idx === activeIndex;

                  return (
                    <div
                      key={`recent-${recItem.kind}-${recItem.path}`}
                      className={`gs-item-wrap${isActive ? ' gs-item-wrap--active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        data-gs-idx={idx}
                        className={`gs-item gs-item--recent${isActive ? ' gs-item--active' : ''}`}
                        onClick={() => handleNavigate(recItem.path, { recentItem: recItem })}
                      >
                        <span className={`gs-item-icon${recItem.kind === 'record' ? ' gs-item-icon--record' : ''}`}>
                          <Icon size={17} />
                        </span>
                        <span className="gs-item-body">
                          <span className="gs-item-title">{title}</span>
                          {subtitle && <span className="gs-item-desc">{subtitle}</span>}
                        </span>
                        {code && <span className="gs-item-code">{code}</span>}
                      </button>
                      <button
                        type="button"
                        className="gs-item-remove"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRecentItem(recItem.path);
                        }}
                        title="Remove from recent"
                        aria-label={`Remove ${title} from recent`}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  );
                })}

                <div className="gs-section-divider" />
              </>
            )}

            {/* Section 1: Matching Apps / All Apps */}
            {trimmedQuery ? (
              <div className="gs-section-title">Matching apps</div>
            ) : showRecentSection ? (
              <div className="gs-section-title">All apps</div>
            ) : null}

            {displayedAppItems.length === 0 ? (
              <div className="gs-no-match">
                No app matches &ldquo;{trimmedQuery}&rdquo;.
              </div>
            ) : (
              displayedAppItems.map((item) => {
                const Icon = item.icon;
                const idx = indexByKey.get(`app:${item.id}`) ?? -1;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-gs-idx={idx}
                    className={`gs-item${isActive ? ' gs-item--active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() =>
                      handleNavigate(item.path, {
                        recentItem: {
                          kind: 'app',
                          id: item.id,
                          title: item.title,
                          subtitle: item.description,
                          path: item.path,
                          moduleCode: item.moduleCode,
                        },
                        saveQuery: true,
                      })
                    }
                  >
                    <span className="gs-item-icon">
                      <Icon size={17} />
                    </span>
                    <span className="gs-item-body">
                      <span className="gs-item-title">{item.title}</span>
                      <span className="gs-item-desc">{item.description}</span>
                    </span>
                    <span className="gs-item-code" title={item.module}>
                      {item.moduleCode}
                    </span>
                  </button>
                );
              })
            )}

            {/* Section 2+: Separated Live Record Groups (Tenants, Leases, Invoices, Units, Users) */}
            {trimmedQuery.length >= 2 && (
              <>
                {isSearchingRecords && recordGroups.length === 0 && (
                  <>
                    <div className="gs-section-divider" />
                    <div className="gs-loading-row">
                      <Loader2 size={14} className="spin" />
                      <span>Searching records…</span>
                    </div>
                  </>
                )}

                {!isSearchingRecords && debouncedQuery.length >= 2 && recordGroups.length === 0 && (
                  <>
                    <div className="gs-section-divider" />
                    <div className="gs-section-title">Records</div>
                    <div className="gs-no-match">
                      No records match &ldquo;{trimmedQuery}&rdquo;.
                    </div>
                  </>
                )}

                {recordGroups.map((group) => {
                  const EntityIcon = ENTITY_ICONS[group.entity] || Search;
                  const allIdx = indexByKey.get(`all:${group.entity}`) ?? -1;
                  const isAllActive = allIdx === activeIndex;

                  return (
                    <div key={group.entity} className="gs-record-group">
                      <div className="gs-section-divider" />
                      <div className="gs-section-title">{group.label}</div>

                      {group.items.map((rec) => {
                        const idx = indexByKey.get(`rec:${group.entity}:${rec.id}`) ?? -1;
                        const isActive = idx === activeIndex;
                        return (
                          <button
                            key={rec.id}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            data-gs-idx={idx}
                            className={`gs-item gs-item--record${isActive ? ' gs-item--active' : ''}`}
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() =>
                              handleNavigate(rec.path, {
                                recentItem: {
                                  kind: 'record',
                                  id: rec.id,
                                  title: rec.title,
                                  subtitle: rec.subtitle,
                                  path: rec.path,
                                  moduleCode: ENTITY_CODES[group.entity],
                                  entity: group.entity,
                                },
                                saveQuery: true,
                              })
                            }
                          >
                            <span className="gs-item-icon gs-item-icon--record">
                              <EntityIcon size={17} />
                            </span>
                            <span className="gs-item-body">
                              <span className="gs-item-title">{rec.title}</span>
                              <span className="gs-item-desc">{rec.subtitle}</span>
                            </span>
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        role="option"
                        aria-selected={isAllActive}
                        data-gs-idx={allIdx}
                        className={`gs-search-all${isAllActive ? ' gs-item--active' : ''}`}
                        onMouseEnter={() => setActiveIndex(allIdx)}
                        onClick={() => handleNavigate(group.searchAllPath, { saveQuery: true })}
                      >
                        <Search size={14} className="gs-search-all-icon" />
                        <span className="gs-search-all-label">{group.searchAllLabel}</span>
                        <ChevronRight size={14} className="gs-search-all-arrow" />
                      </button>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
