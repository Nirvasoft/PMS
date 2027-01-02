import { Suspense, lazy as reactLazy, useEffect, useRef, type ComponentType } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Provider } from 'react-redux';
import { Toaster, ToastBar, toast } from 'react-hot-toast';
import { X } from 'lucide-react';
import { store, useAppDispatch } from './store';
import { ProtectedRoute, PublicRoute, RequirePermission, RequireStaffAccess, RequireSuperAdmin } from './components/RouteGuards';
import MobileDeviceGuard from './components/MobileDeviceGuard';
import IdleSessionGuard from './components/IdleSessionGuard';
import { ActivityTracer } from './hooks/useActivityTracer';
import { DialogProvider } from './components/DialogProvider';
import { LanguageProvider } from './i18n/LanguageProvider';
import { useRefreshTokensMutation } from './store/api/authApi';
import { setCredentials, setLoading } from './store/slices/authSlice';

// Eagerly loaded login shell (DashboardLayout & DashboardHome are lazy-loaded so /login and Portal stay lean)
import LoginPage from './pages/LoginPage/LoginPage';
// Small and opened from every Horizontal Menu click — loaded eagerly so tiles appear instantly
import MenuHubPage from './pages/MenuHubPage/MenuHubPage';

const CHUNK_RELOAD_TS_KEY = 'pms-chunk-reload-ts';
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;
const CHUNK_LOAD_ERROR = /fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|failed to load module script|unable to preload css|unexpected token '<'|disallowed mime type|mime type of "text\/html"|chunkloaderror|loading chunk [\w-]+ failed|loading css chunk [\w-]+ failed/i;

function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? '');
  return CHUNK_LOAD_ERROR.test(msg);
}

function canAutoReloadChunk(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    const pathKey = `${CHUNK_RELOAD_TS_KEY}:${window.location.pathname}`;
    const last = Number(sessionStorage.getItem(pathKey) || '0');
    return Date.now() - last > CHUNK_RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function triggerCacheBustingReload() {
  const rootUrl = `${window.location.origin}/index.html?_t=${Date.now()}`;
  Promise.allSettled([
    fetch(rootUrl, { cache: 'reload', credentials: 'same-origin' }),
    fetch(window.location.href, { cache: 'reload', credentials: 'same-origin' }),
  ]).finally(() => {
    window.location.reload();
  });
}

function reloadOnceOnStaleChunk(error: unknown): boolean {
  if (!isChunkLoadError(error)) return false;
  if (!canAutoReloadChunk()) return false;
  try {
    const pathKey = `${CHUNK_RELOAD_TS_KEY}:${window.location.pathname}`;
    sessionStorage.setItem(pathKey, String(Date.now()));
    triggerCacheBustingReload();
    return true;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadOnceOnStaleChunk(event.payload ?? new Error('fetch dynamically imported module'))) {
      event.preventDefault();
    }
  });
}

function extractFailedModuleUrl(error: unknown): string | null {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const match = msg.match(/https?:\/\/[^\s'")]+?\.m?js(?:\?[^\s'")]*)?|\/assets\/[^\s'")]+?\.m?js(?:\?[^\s'")]*)?/i);
  return match ? match[0] : null;
}

// Wrap React.lazy with automatic cache-busting retry on transient network blips
// and a silent reload when a chunk 404s / returns index.html after a new deploy.
function lazy<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return reactLazy(() => {
    const attempt = (retriesLeft: number, bustUrl?: string | null): Promise<{ default: T }> => {
      const loader = bustUrl
        ? () => import(/* @vite-ignore */ `${bustUrl}${bustUrl.includes('?') ? '&' : '?'}retry=${3 - retriesLeft}-${Date.now()}`) as Promise<{ default: T }>
        : factory;
      return loader().catch((err) => {
        if (retriesLeft > 0) {
          const nextBustUrl = bustUrl || extractFailedModuleUrl(err);
          return new Promise<{ default: T }>((resolve) => {
            setTimeout(() => resolve(attempt(retriesLeft - 1, nextBustUrl)), (3 - retriesLeft) * 350);
          });
        }
        if (reloadOnceOnStaleChunk(err)) {
          return new Promise<{ default: T }>(() => {});
        }
        throw err;
      });
    };
    return attempt(2);
  });
}

// Lazy-loaded route pages (split into on-demand chunks)
const MfaVerifyPage = lazy(() => import('./pages/MfaVerifyPage/MfaVerifyPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage/ResetPasswordPage'));
const SecuritySettingsPage = lazy(() => import('./pages/SecuritySettings/SecuritySettingsPage'));
const SsoCompletePage = lazy(() => import('./pages/SsoCompletePage/SsoCompletePage'));
const AcceptInvitePage = lazy(() => import('./pages/AcceptInvitePage/AcceptInvitePage'));
const SsoConfigPage = lazy(() => import('./pages/admin/SsoConfigPage'));
const UsersPage = lazy(() => import('./pages/admin/UsersPage/UsersPage'));
const RolesPage = lazy(() => import('./pages/admin/RolesPage/RolesPage'));
const AssignPermissionPage = lazy(() => import('./pages/admin/RolesPage/AssignPermissionPage'));
const DepartmentsPage = lazy(() => import('./pages/admin/DepartmentsPage/DepartmentsPage'));
const CompanyPage = lazy(() => import('./pages/admin/CompanyPage/CompanyPage'));
const PrefixSetupPage = lazy(() => import('./pages/admin/PrefixSetupPage/PrefixSetupPage'));
const PropertiesPage = lazy(() => import('./pages/admin/PropertiesPage/PropertiesPage'));
const CreatePropertyPage = lazy(() => import('./pages/admin/PropertiesPage/CreatePropertyPage'));
const PropertyDetailPage = lazy(() => import('./pages/admin/PropertyDetailPage/PropertyDetailPage'));
const TenantListPage = lazy(() => import('./pages/admin/TenantsPage/TenantListPage'));
const TenantDetailPage = lazy(() => import('./pages/admin/TenantsPage/TenantDetailPage'));
const CreateTenantPage = lazy(() => import('./pages/admin/TenantsPage/CreateTenantPage'));
const MergeTenantPage = lazy(() => import('./pages/admin/TenantsPage/MergeTenantPage'));
const KycRequirementsPage = lazy(() => import('./pages/admin/TenantsPage/KycRequirementsPage'));
const LeaseListPage = lazy(() => import('./pages/admin/LeasesPage/LeaseListPage'));
const LeaseDetailPage = lazy(() => import('./pages/admin/LeasesPage/LeaseDetailPage'));
const CreateLeasePage = lazy(() => import('./pages/admin/LeasesPage/CreateLeasePage'));
const LeaseTemplatesPage = lazy(() => import('./pages/admin/LeasesPage/LeaseTemplatesPage'));
const LeaseClausesPage = lazy(() => import('./pages/admin/LeasesPage/LeaseClausesPage'));
const GeneralImportPage = lazy(() => import('./pages/admin/LeasesPage/GeneralImportPage'));
const LeadPipelinePage = lazy(() => import('./pages/admin/CRMPage/LeadPipelinePage'));
const CreateLeadPage = lazy(() => import('./pages/admin/CRMPage/CreateLeadPage'));
const CRMLeadDetailPage = lazy(() => import('./pages/admin/CRMPage/LeadDetailPage'));
const CampaignsPage = lazy(() => import('./pages/admin/CRMPage/CampaignsPage'));
const ParkingOverviewPage = lazy(() => import('./pages/admin/ParkingPage/ParkingOverviewPage'));
const AllocationManager = lazy(() => import('./pages/admin/ParkingPage/AllocationManager'));
const VisitorParkingPage = lazy(() => import('./pages/admin/ParkingPage/VisitorParkingPage'));
const GateAccessLogsPage = lazy(() => import('./pages/admin/ParkingPage/GateAccessLogsPage'));
const VehicleRegistryPage = lazy(() => import('./pages/admin/ParkingPage/VehicleRegistryPage'));
const InvoiceListPage = lazy(() => import('./pages/admin/BillingPage/InvoiceListPage'));
const InvoiceDetailPage = lazy(() => import('./pages/admin/BillingPage/InvoiceDetailPage'));
const CreateInvoicePage = lazy(() => import('./pages/admin/BillingPage/CreateInvoicePage'));
const BillingSchedulesPage = lazy(() => import('./pages/admin/BillingPage/BillingSchedulesPage'));
const BillingDashboardPage = lazy(() => import('./pages/admin/BillingPage/BillingDashboardPage'));
const ChargeCategoriesPage = lazy(() => import('./pages/admin/BillingPage/ChargeCategoriesPage'));
const ChargeTypesPage = lazy(() => import('./pages/admin/BillingPage/ChargeTypesPage'));
const CurrencyRatesPage = lazy(() => import('./pages/admin/BillingPage/CurrencyRatesPage'));
const MeterSetupPage = lazy(() => import('./pages/admin/BillingPage/MeterSetupPage'));
const MeterRecordsPage = lazy(() => import('./pages/admin/BillingPage/MeterRecordsPage'));
const PenaltyConfigPage = lazy(() => import('./pages/admin/BillingPage/PenaltyConfigPage'));
const TaxConfigPage = lazy(() => import('./pages/admin/BillingPage/TaxConfigPage'));
const BillingSettingsPage = lazy(() => import('./pages/admin/BillingPage/BillingSettingsPage'));
const ReceiptsPage = lazy(() => import('./pages/admin/ARPage/ReceiptsPage'));
const AgingReportPage = lazy(() => import('./pages/admin/ARPage/AgingReportPage'));
const CollectionDashboard = lazy(() => import('./pages/admin/ARPage/CollectionDashboard'));
const RefundsPage = lazy(() => import('./pages/admin/ARPage/RefundsPage'));
const TenantStatementPage = lazy(() => import('./pages/admin/ARPage/TenantStatementPage'));
const TenantCreditsPage = lazy(() => import('./pages/admin/ARPage/TenantCreditsPage'));
const ApInvoiceListPage = lazy(() => import('./pages/admin/APPage/ApInvoiceListPage'));
const ApInvoiceDetailPage = lazy(() => import('./pages/admin/APPage/ApInvoiceDetailPage'));
const PaymentVouchersPage = lazy(() => import('./pages/admin/APPage/PaymentVouchersPage'));
const ExpensesPage = lazy(() => import('./pages/admin/APPage/ExpensesPage'));
const ChartOfAccountsPage = lazy(() => import('./pages/admin/GLPage/ChartOfAccountsPage'));
const DepartmentCentersPage = lazy(() => import('./pages/admin/GLPage/DepartmentCentersPage'));
const CostCentersPage = lazy(() => import('./pages/admin/GLPage/CostCentersPage'));
const PaymentMethodSetupPage = lazy(() => import('./pages/admin/GLPage/PaymentMethodSetupPage'));
const JournalEntriesPage = lazy(() => import('./pages/admin/GLPage/JournalEntriesPage'));
const FiscalPeriodsPage = lazy(() => import('./pages/admin/GLPage/FiscalPeriodsPage'));
const TrialBalancePage = lazy(() => import('./pages/admin/GLPage/TrialBalancePage'));
const DetailedTrialBalancePage = lazy(() => import('./pages/admin/GLPage/DetailedTrialBalancePage'));
const ProfitAndLossPage = lazy(() => import('./pages/admin/GLPage/ProfitAndLossPage'));
const BalanceSheetPage = lazy(() => import('./pages/admin/GLPage/BalanceSheetPage'));
const CashFlowPage = lazy(() => import('./pages/admin/GLPage/CashFlowPage'));
const BudgetsPage = lazy(() => import('./pages/admin/AssetsPage/BudgetsPage'));
const AssetsListPage = lazy(() => import('./pages/admin/AssetsPage/AssetsListPage'));
const AssetDetailPage = lazy(() => import('./pages/admin/AssetsPage/AssetDetailPage'));
const BankAccountsPage = lazy(() => import('./pages/admin/BankingPage/BankAccountsPage'));
const GatewayTransactionsPage = lazy(() => import('./pages/admin/BankingPage/GatewayTransactionsPage'));
const ReconciliationPage = lazy(() => import('./pages/admin/BankingPage/ReconciliationPage'));
const WorkflowsPage = lazy(() => import('./pages/admin/WorkflowsPage/WorkflowsPage'));
const DesignerPage = lazy(() => import('./pages/admin/WorkflowsPage/DesignerPage'));
const WorkflowInstancePage = lazy(() => import('./pages/admin/WorkflowInstancePage/WorkflowInstancePage'));
const MyTasksPage = lazy(() => import('./pages/admin/MyTasksPage/MyTasksPage'));
const UserDetailPage = lazy(() => import('./pages/admin/UserDetailPage/UserDetailPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage/NotificationsPage'));
const NotificationPreferencesPage = lazy(() => import('./pages/NotificationsPage/NotificationPreferencesPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage/ProfilePage'));
const PositionsPage = lazy(() => import('./pages/admin/PositionsPage/PositionsPage'));
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage/VerifyEmailPage'));
const DocumentsPage = lazy(() => import('./pages/DocumentsPage/DocumentsPage'));
const SharedDocumentPage = lazy(() => import('./pages/SharedDocumentPage/SharedDocumentPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage/ReportsPage'));
const TicketListPage = lazy(() => import('./pages/admin/MaintenancePage/TicketListPage'));
const TicketDetailPage = lazy(() => import('./pages/admin/MaintenancePage/TicketDetailPage'));
const TechnicianSchedulePage = lazy(() => import('./pages/admin/MaintenancePage/TechnicianSchedulePage'));
const SlaConfigPage = lazy(() => import('./pages/admin/MaintenancePage/SlaConfigPage'));
const SlaReportPage = lazy(() => import('./pages/admin/MaintenancePage/SlaReportPage'));
const CategoriesPage = lazy(() => import('./pages/admin/MaintenancePage/CategoriesPage'));
const PmScheduleListPage = lazy(() => import('./pages/admin/MaintenancePage/PmScheduleListPage'));
const PmWorkOrderListPage = lazy(() => import('./pages/admin/MaintenancePage/PmWorkOrderListPage'));
const PmScheduleDetailPage = lazy(() => import('./pages/admin/MaintenancePage/PmScheduleDetailPage'));
const PmCalendarPage = lazy(() => import('./pages/admin/MaintenancePage/PmCalendarPage'));
const MaintenanceDashboard = lazy(() => import('./pages/admin/MaintenancePage/MaintenanceDashboard'));
const AssetRegistryPage = lazy(() => import('./pages/admin/FacilityPage/AssetRegistryPage'));
const FacilityAssetDetailPage = lazy(() => import('./pages/admin/FacilityPage/AssetDetailPage'));
const CamCostPage = lazy(() => import('./pages/admin/FacilityPage/CamCostPage'));
const FacilitySchedulePage = lazy(() => import('./pages/admin/FacilitySchedulePage/FacilitySchedulePage'));
const UtilitySystemsPage = lazy(() => import('./pages/admin/FacilityPage/UtilitySystemsPage'));
const QrScanLandingPage = lazy(() => import('./pages/admin/FacilityPage/QrScanLandingPage'));
const ItemCatalogPage = lazy(() => import('./pages/admin/InventoryPage/ItemCatalogPage'));
const InventoryDashboard = lazy(() => import('./pages/admin/InventoryPage/InventoryDashboard'));
const StockLevelsPage = lazy(() => import('./pages/admin/InventoryPage/StockLevelsPage'));
const StoreManagementPage = lazy(() => import('./pages/admin/InventoryPage/StoreManagementPage'));
const MovementsPage = lazy(() => import('./pages/admin/InventoryPage/MovementsPage'));
const PurchaseRequisitionsPage = lazy(() => import('./pages/admin/InventoryPage/PurchaseRequisitionsPage'));
const HousekeepingTasksPage = lazy(() => import('./pages/admin/HousekeepingPage/HousekeepingTasksPage'));
const HousekeepingDashboard = lazy(() => import('./pages/admin/HousekeepingPage/HousekeepingDashboard'));
const InspectionsPage = lazy(() => import('./pages/admin/HousekeepingPage/InspectionsPage'));
const ZoneManagementPage = lazy(() => import('./pages/admin/HousekeepingPage/ZoneManagementPage'));
const ScheduleManagementPage = lazy(() => import('./pages/admin/HousekeepingPage/ScheduleManagementPage'));
const SecurityIncidentsPage = lazy(() => import('./pages/admin/SecurityPage/SecurityIncidentsPage'));
const SecurityDashboard = lazy(() => import('./pages/admin/SecurityPage/SecurityDashboard'));
const IncidentDetailPage = lazy(() => import('./pages/admin/SecurityPage/IncidentDetailPage'));
const PatrolLogsPage = lazy(() => import('./pages/admin/SecurityPage/PatrolLogsPage'));
const PatrolScheduleManagement = lazy(() => import('./pages/admin/SecurityPage/PatrolScheduleManagement'));
const PatrolScanPage = lazy(() => import('./pages/admin/SecurityPage/PatrolScanPage'));
const AccessEventsPage = lazy(() => import('./pages/admin/SecurityPage/AccessEventsPage'));
const VisitorBlacklistPage = lazy(() => import('./pages/admin/SecurityPage/VisitorBlacklistPage'));
const PortalLayout = lazy(() => import('./pages/PortalPage/PortalLayout'));
const PortalInstallPage = lazy(() => import('./pages/PortalPage/PortalInstallPage'));
const PortalDashboard = lazy(() => import('./pages/PortalPage/PortalDashboard'));
const PortalInvoices = lazy(() => import('./pages/PortalPage/PortalInvoices'));
const PaymentSuccessPage = lazy(() => import('./pages/PortalPage/PaymentSuccessPage'));
const PortalMaintenance = lazy(() => import('./pages/PortalPage/PortalMaintenance'));
const PortalLease = lazy(() => import('./pages/PortalPage/PortalLease'));
const PortalResidents = lazy(() => import('./pages/PortalPage/PortalResidents'));
const PortalProfile = lazy(() => import('./pages/PortalPage/PortalProfile'));
const PortalKyc = lazy(() => import('./pages/PortalPage/PortalKyc'));
const PortalVisitors = lazy(() => import('./pages/PortalPage/PortalVisitors'));
const PortalBookings = lazy(() => import('./pages/PortalPage/PortalBookings'));
const PortalCommunity = lazy(() => import('./pages/PortalPage/PortalCommunity'));
const PortalMoveRequests = lazy(() => import('./pages/PortalPage/PortalMoveRequests'));
const PortalShopPage = lazy(() => import('./pages/PortalPage/PortalShopPage'));
const CommunityAdminPage = lazy(() => import('./pages/admin/CommunityAdminPage/CommunityAdminPage'));
const QuickActionsAdminPage = lazy(() => import('./pages/admin/QuickActionsAdminPage/QuickActionsAdminPage'));
const PortalAnalyticsPage = lazy(() => import('./pages/admin/PortalAnalyticsPage/PortalAnalyticsPage'));
const AccessCardsPage = lazy(() => import('./pages/admin/AccessCardsPage/AccessCardsPage'));
const PortalBrandingPage = lazy(() => import('./pages/admin/PortalBrandingPage/PortalBrandingPage'));
const MallDashboard = lazy(() => import('./pages/admin/MallDashboard'));
const DashboardLayout = lazy(() => import('./pages/DashboardPage/DashboardPage'));
const DashboardHome = lazy(() =>
  import('./pages/DashboardPage/DashboardPage').then((m) => ({ default: m.DashboardHome })),
);
const ShopDirectoryPage = lazy(() => import('./pages/admin/ShopDirectoryPage'));
const PublicMallNavigationPage = lazy(() => import('./pages/PublicMallNavigationPage/PublicMallNavigationPage'));
const GtoManagementPage = lazy(() => import('./pages/admin/GtoManagementPage'));
const CamManagementPage = lazy(() => import('./pages/admin/CamManagementPage'));
const MallEventsPage = lazy(() => import('./pages/admin/MallEventsPage'));
const FootfallAnalyticsPage = lazy(() => import('./pages/admin/FootfallAnalyticsPage'));
const PosIntegrationPage = lazy(() => import('./pages/admin/PosIntegrationPage'));
const SmartMeterPage = lazy(() => import('./pages/admin/SmartMeterPage'));
const FundsPage = lazy(() => import('./pages/admin/FundsPage'));
const MeetingsPage = lazy(() => import('./pages/admin/MeetingsPage'));
const BylawsPage = lazy(() => import('./pages/admin/BylawsPage'));
const IntegrationsPage = lazy(() => import('./pages/admin/IntegrationsPage'));
const DataBackupPage = lazy(() => import('./pages/admin/DataBackupPage'));
const DataMaintenancePage = lazy(() => import('./pages/admin/DataMaintenancePage/DataMaintenancePage'));
const WebhooksPage = lazy(() => import('./pages/admin/WebhooksPage'));
const ApiKeysPage = lazy(() => import('./pages/admin/ApiKeysPage'));
const BmsPage = lazy(() => import('./pages/admin/BmsPage'));
const CronJobsPage = lazy(() => import('./pages/admin/CronJobsPage/CronJobsPage'));
const ExecutiveDashboardPage = lazy(() => import('./pages/admin/ExecutiveDashboardPage'));
const BiReportsPage = lazy(() => import('./pages/admin/BiReportsPage'));
const AnomalyDashboardPage = lazy(() => import('./pages/admin/AnomalyDashboardPage'));
const AdminCompaniesPage = lazy(() => import('./pages/admin/AdminCompaniesPage/AdminCompaniesPage'));

function AuthBootstrap({ children }: { children: React.ReactNode }) {
  const dispatch = useAppDispatch();
  const [refreshTokens] = useRefreshTokensMutation();
  const bootstrappedRef = useRef(false);

  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;

    const tryRefresh = async () => {
      try {
        const result = await refreshTokens().unwrap();
        if (result.data && result.data.accessToken && result.data.user) {
          dispatch(setCredentials({
            user: {
              id: result.data.user.id,
              email: result.data.user.email,
              companyId: result.data.user.companyId,
              roles: result.data.user.roles ?? [],
              permissions: result.data.user.permissions ?? [],
              mustChangePassword: result.data.user.mustChangePassword,
            },
            accessToken: result.data.accessToken,
            expiresIn: result.data.expiresIn,
            sessionLocked: Boolean(result.data.sessionLocked),
          }));
          return;
        }
      } catch {
        // No valid refresh token — user needs to log in
      }
      dispatch(setLoading(false));
    };
    tryRefresh();
  }, [dispatch, refreshTokens]);

  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '45vh', color: 'var(--text-secondary, #94a3b8)', fontSize: '0.88rem' }}>
          Loading…
        </div>
      }
    >
    <Routes>
      {/* Public routes */}
      <Route element={<PublicRoute />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/login/mfa" element={<MfaVerifyPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
      </Route>

      {/* Email verification & SSO callback — outside PublicRoute so logged-in users aren't bounced */}
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/sso/complete" element={<SsoCompletePage />} />

      {/* Public shared document viewer, Mall Indoor Navigation & Tenant Portal Install — no auth required */}
      <Route path="/shared/documents/:token" element={<SharedDocumentPage />} />
      <Route path="/mall/navigate" element={<PublicMallNavigationPage />} />
      <Route path="/portal/install" element={<PortalInstallPage />} />

      {/* Protected routes */}
      <Route element={<ProtectedRoute />}>
        <Route element={<DashboardLayout />}>
          <Route element={<RequireStaffAccess />}>
            <Route path="/dashboard" element={<DashboardHome />} />
            {/* Horizontal Menu hub pages (tiles filtered by the user's own permissions) */}
            <Route path="/hub/:groupId" element={<MenuHubPage />} />
          </Route>

          {/* User, Role, Division & Position Management — gated 1-to-1 */}
          <Route element={<RequirePermission permission="users.read" />}>
            <Route path="/admin/users" element={<UsersPage />} />
            <Route path="/admin/users/:id" element={<UserDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="roles.read" />}>
            <Route path="/admin/roles" element={<RolesPage />} />
            <Route path="/admin/roles/assign-permission" element={<AssignPermissionPage />} />
          </Route>
          <Route element={<RequirePermission permission="departments.read" />}>
            <Route path="/admin/departments" element={<DepartmentsPage />} />
          </Route>
          <Route element={<RequirePermission permission="positions.read" />}>
            <Route path="/admin/positions" element={<PositionsPage />} />
          </Route>

          {/* Company, SSO & Prefix Setup */}
          <Route element={<RequirePermission permission={['company.manage', 'company.read']} />}>
            <Route path="/admin/company" element={<CompanyPage />} />
            <Route path="/admin/sso" element={<SsoConfigPage />} />
          </Route>
          <Route element={<RequirePermission permission="prefix-setup.read" />}>
            <Route path="/admin/prefix-setup" element={<PrefixSetupPage />} />
          </Route>

          {/* Properties — requires properties.read */}
          <Route element={<RequirePermission permission="properties.read" />}>
            <Route path="/admin/properties" element={<PropertiesPage />} />
            <Route path="/admin/properties/create" element={<CreatePropertyPage />} />
            <Route path="/admin/properties/:id" element={<PropertyDetailPage />} />
          </Route>

          {/* Tenants — requires tenants.read */}
          <Route element={<RequirePermission permission="tenants.read" />}>
            <Route path="/admin/tenants" element={<TenantListPage />} />
            <Route path="/admin/tenants/new" element={<CreateTenantPage />} />
            <Route path="/admin/tenants/merge" element={<MergeTenantPage />} />
            <Route path="/admin/tenants/kyc-requirements" element={<KycRequirementsPage />} />
            <Route path="/admin/tenants/:id" element={<TenantDetailPage />} />
          </Route>

          {/* Leases & General Import — gated independently */}
          <Route element={<RequirePermission permission="leases.read" />}>
            <Route path="/admin/leases" element={<LeaseListPage />} />
            <Route path="/admin/leases/new" element={<CreateLeasePage />} />
            <Route path="/admin/leases/templates" element={<LeaseTemplatesPage />} />
            <Route path="/admin/leases/clauses" element={<LeaseClausesPage />} />
            <Route path="/admin/leases/:id" element={<LeaseDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="general-import.read" />}>
            <Route path="/admin/leases/general-import" element={<GeneralImportPage />} />
          </Route>

          {/* CRM — leads and campaigns are gated independently */}
          <Route element={<RequirePermission permission="crm-leads.read" />}>
            <Route path="/admin/crm/leads" element={<LeadPipelinePage />} />
            <Route path="/admin/crm/leads/new" element={<CreateLeadPage />} />
            <Route path="/admin/crm/leads/:id" element={<CRMLeadDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="crm-campaigns.read" />}>
            <Route path="/admin/crm/campaigns" element={<CampaignsPage />} />
          </Route>

          {/* Parking — gated 1-to-1 per sub-menu */}
          <Route element={<RequirePermission permission="parking-overview.read" />}>
            <Route path="/admin/parking" element={<ParkingOverviewPage />} />
          </Route>
          <Route element={<RequirePermission permission="parking-allocations.read" />}>
            <Route path="/admin/parking/allocations" element={<AllocationManager />} />
          </Route>
          <Route element={<RequirePermission permission="parking-visitors.read" />}>
            <Route path="/admin/parking/visitors" element={<VisitorParkingPage />} />
          </Route>
          <Route element={<RequirePermission permission="parking-gate-logs.read" />}>
            <Route path="/admin/parking/gate-logs" element={<GateAccessLogsPage />} />
          </Route>
          <Route element={<RequirePermission permission="parking-vehicles.read" />}>
            <Route path="/admin/parking/vehicles" element={<VehicleRegistryPage />} />
          </Route>

          {/* Billing, AR, AP & Finance — gated 1-to-1 per sub-menu */}
          <Route element={<RequirePermission permission="billing-invoices.read" />}>
            <Route path="/admin/billing/invoices" element={<InvoiceListPage />} />
            <Route path="/admin/billing/invoices/new" element={<CreateInvoicePage />} />
            <Route path="/admin/billing/invoices/:id/edit" element={<CreateInvoicePage />} />
            <Route path="/admin/billing/invoices/:id" element={<InvoiceDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="billing-schedules.read" />}>
            <Route path="/admin/billing/schedules" element={<BillingSchedulesPage />} />
          </Route>
          <Route element={<RequirePermission permission="billing-dashboard.read" />}>
            <Route path="/admin/billing/dashboard" element={<BillingDashboardPage />} />
          </Route>
          <Route element={<RequirePermission permission="charge-category.read" />}>
            <Route path="/admin/billing/charge-categories" element={<ChargeCategoriesPage />} />
          </Route>
          <Route element={<RequirePermission permission="billing-charge-types.read" />}>
            <Route path="/admin/billing/charge-types" element={<ChargeTypesPage />} />
          </Route>
          <Route element={<RequirePermission permission="currency-rate.read" />}>
            <Route path="/admin/billing/currency-rates" element={<CurrencyRatesPage />} />
          </Route>
          <Route element={<RequirePermission permission="meter.read" />}>
            <Route path="/admin/billing/meter-setup" element={<MeterSetupPage />} />
            <Route path="/admin/billing/meter-records" element={<MeterRecordsPage />} />
          </Route>
          <Route element={<RequirePermission permission="billing-settings.read" />}>
            <Route path="/admin/billing/penalty-configs" element={<PenaltyConfigPage />} />
            <Route path="/admin/billing/tax-configs" element={<TaxConfigPage />} />
            <Route path="/admin/billing/settings" element={<BillingSettingsPage />} />
          </Route>
          <Route element={<RequirePermission permission="ar-receipts.read" />}>
            <Route path="/admin/ar/receipts" element={<ReceiptsPage />} />
          </Route>
          <Route element={<RequirePermission permission="ar-aging.read" />}>
            <Route path="/admin/ar/aging" element={<AgingReportPage />} />
          </Route>
          <Route element={<RequirePermission permission="ar-collections.read" />}>
            <Route path="/admin/ar/collections" element={<CollectionDashboard />} />
          </Route>
          <Route element={<RequirePermission permission="ar-refunds.read" />}>
            <Route path="/admin/ar/refunds" element={<RefundsPage />} />
          </Route>
          <Route element={<RequirePermission permission="ar-statements.read" />}>
            <Route path="/admin/ar/statements" element={<TenantStatementPage />} />
          </Route>
          <Route element={<RequirePermission permission="ar-credits.read" />}>
            <Route path="/admin/ar/credits" element={<TenantCreditsPage />} />
          </Route>
          <Route element={<RequirePermission permission="ap-invoices.read" />}>
            <Route path="/admin/ap/invoices" element={<ApInvoiceListPage />} />
            <Route path="/admin/ap/invoices/:id" element={<ApInvoiceDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="ap-vouchers.read" />}>
            <Route path="/admin/ap/vouchers" element={<PaymentVouchersPage />} />
          </Route>
          <Route element={<RequirePermission permission="ap-expenses.read" />}>
            <Route path="/admin/ap/expenses" element={<ExpensesPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-coa.read" />}>
            <Route path="/admin/gl/accounts" element={<ChartOfAccountsPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-departments.read" />}>
            <Route path="/admin/gl/department-centers" element={<DepartmentCentersPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-cost-centers.read" />}>
            <Route path="/admin/gl/cost-centers" element={<CostCentersPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-payment-methods.read" />}>
            <Route path="/admin/gl/payment-methods" element={<PaymentMethodSetupPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-journal.read" />}>
            <Route path="/admin/gl/journal-entries" element={<JournalEntriesPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-fiscal-periods.read" />}>
            <Route path="/admin/gl/fiscal-periods" element={<FiscalPeriodsPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-trial-balance.read" />}>
            <Route path="/admin/gl/trial-balance" element={<TrialBalancePage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-detailed-trial.read" />}>
            <Route path="/admin/gl/detailed-trial-balance" element={<DetailedTrialBalancePage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-pnl.read" />}>
            <Route path="/admin/gl/pnl" element={<ProfitAndLossPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-balance-sheet.read" />}>
            <Route path="/admin/gl/balance-sheet" element={<BalanceSheetPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-cash-flow.read" />}>
            <Route path="/admin/gl/cash-flow" element={<CashFlowPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-budgets.read" />}>
            <Route path="/admin/budgets" element={<BudgetsPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-assets.read" />}>
            <Route path="/admin/assets" element={<AssetsListPage />} />
            <Route path="/admin/assets/:id" element={<AssetDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-banking.read" />}>
            <Route path="/admin/banking" element={<BankAccountsPage />} />
            <Route path="/admin/banking/reconcile/:bankAccountId" element={<ReconciliationPage />} />
          </Route>
          <Route element={<RequirePermission permission="finance-gateway.read" />}>
            <Route path="/admin/banking/gateway-transactions" element={<GatewayTransactionsPage />} />
          </Route>

          {/* Maintenance — gated 1-to-1 per sub-menu */}
          <Route element={<RequirePermission permission="maintenance-dashboard.read" />}>
            <Route path="/admin/maintenance" element={<MaintenanceDashboard />} />
          </Route>
          <Route element={<RequirePermission permission="maintenance-tickets.read" />}>
            <Route path="/admin/maintenance/tickets" element={<TicketListPage />} />
            <Route path="/admin/maintenance/tickets/:id" element={<TicketDetailPage />} />
            <Route path="/admin/maintenance/categories" element={<CategoriesPage />} />
          </Route>
          <Route element={<RequirePermission permission="maintenance-technicians.read" />}>
            <Route path="/admin/maintenance/technicians" element={<TechnicianSchedulePage />} />
          </Route>
          <Route element={<RequirePermission permission="maintenance-sla.read" />}>
            <Route path="/admin/maintenance/sla-config" element={<SlaConfigPage />} />
            <Route path="/admin/maintenance/sla-report" element={<SlaReportPage />} />
          </Route>
          <Route element={<RequirePermission permission="maintenance-pm.read" />}>
            <Route path="/admin/maintenance/pm" element={<PmScheduleListPage />} />
            <Route path="/admin/maintenance/pm/work-orders" element={<PmWorkOrderListPage />} />
            <Route path="/admin/maintenance/pm/:id" element={<PmScheduleDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="maintenance-pm-calendar.read" />}>
            <Route path="/admin/maintenance/pm/calendar" element={<PmCalendarPage />} />
          </Route>

          {/* Facility — gated 1-to-1 per sub-menu */}
          <Route element={<RequirePermission permission="facility-assets.read" />}>
            <Route path="/admin/facility/assets" element={<AssetRegistryPage />} />
            <Route path="/admin/facility/assets/:id/scan" element={<QrScanLandingPage />} />
            <Route path="/admin/facility/assets/:id" element={<FacilityAssetDetailPage />} />
            <Route path="/admin/facility/utility-systems" element={<UtilitySystemsPage />} />
          </Route>
          <Route element={<RequirePermission permission="facility-cam.read" />}>
            <Route path="/admin/facility/cam-costs" element={<CamCostPage />} />
          </Route>
          <Route element={<RequirePermission permission="facility-schedule.read" />}>
            <Route path="/admin/facility/schedule" element={<FacilitySchedulePage />} />
          </Route>

          {/* Inventory — gated 1-to-1 per sub-menu */}
          <Route element={<RequirePermission permission="inventory-dashboard.read" />}>
            <Route path="/admin/inventory/dashboard" element={<InventoryDashboard />} />
          </Route>
          <Route element={<RequirePermission permission="inventory-items.read" />}>
            <Route path="/admin/inventory/items" element={<ItemCatalogPage />} />
          </Route>
          <Route element={<RequirePermission permission="inventory-stock.read" />}>
            <Route path="/admin/inventory/stock" element={<StockLevelsPage />} />
          </Route>
          <Route element={<RequirePermission permission="inventory-stores.read" />}>
            <Route path="/admin/inventory/stores" element={<StoreManagementPage />} />
          </Route>
          <Route element={<RequirePermission permission="inventory-movements.read" />}>
            <Route path="/admin/inventory/movements" element={<MovementsPage />} />
          </Route>
          <Route element={<RequirePermission permission="inventory-purchase-req.read" />}>
            <Route path="/admin/inventory/purchase-requisitions" element={<PurchaseRequisitionsPage />} />
          </Route>

          {/* Housekeeping */}
          <Route element={<RequirePermission permission="housekeeping-dashboard.read" />}>
            <Route path="/admin/housekeeping/dashboard" element={<HousekeepingDashboard />} />
          </Route>
          <Route element={<RequirePermission permission="housekeeping-tasks.read" />}>
            <Route path="/admin/housekeeping" element={<HousekeepingTasksPage />} />
          </Route>
          <Route element={<RequirePermission permission="housekeeping-inspections.read" />}>
            <Route path="/admin/housekeeping/inspections" element={<InspectionsPage />} />
          </Route>
          <Route element={<RequirePermission permission="housekeeping-zones.read" />}>
            <Route path="/admin/housekeeping/zones" element={<ZoneManagementPage />} />
          </Route>
          <Route element={<RequirePermission permission="housekeeping-schedules.read" />}>
            <Route path="/admin/housekeeping/schedules" element={<ScheduleManagementPage />} />
          </Route>

          {/* Security & Visitors */}
          <Route element={<RequirePermission permission="security-dashboard.read" />}>
            <Route path="/admin/security/dashboard" element={<SecurityDashboard />} />
            <Route path="/admin/visitors" element={<Navigate to="/admin/security/dashboard" replace />} />
          </Route>
          <Route element={<RequirePermission permission="security-incidents.read" />}>
            <Route path="/admin/security/incidents" element={<SecurityIncidentsPage />} />
            <Route path="/admin/security/incidents/:id" element={<IncidentDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="security-patrol.read" />}>
            <Route path="/admin/security/patrol" element={<PatrolLogsPage />} />
          </Route>
          <Route element={<RequirePermission permission="security-patrol-schedules.read" />}>
            <Route path="/admin/security/patrol/schedules" element={<PatrolScheduleManagement />} />
          </Route>
          <Route element={<RequirePermission permission="security-patrol-scan.read" />}>
            <Route path="/admin/security/patrol/scan" element={<PatrolScanPage />} />
          </Route>
          <Route element={<RequirePermission permission="security-access-events.read" />}>
            <Route path="/admin/security/access-events" element={<AccessEventsPage />} />
          </Route>
          <Route element={<RequirePermission permission="security-blacklist.read" />}>
            <Route path="/admin/security/blacklist" element={<VisitorBlacklistPage />} />
          </Route>

          {/* Workflows & Tasks */}
          <Route element={<RequirePermission permission="workflows-engine.read" />}>
            <Route path="/admin/workflows" element={<WorkflowsPage />} />
            <Route path="/admin/workflows/instances/:id" element={<WorkflowInstancePage />} />
          </Route>
          <Route element={<RequirePermission permission="workflows-tasks.read" />}>
            <Route path="/tasks" element={<MyTasksPage />} />
          </Route>

          {/* Personal Settings & Notifications */}
          <Route element={<RequirePermission permission="settings-security.read" allowWhenMustChangePassword />}>
            <Route path="/settings/security" element={<SecuritySettingsPage />} />
          </Route>
          <Route element={<RequirePermission permission="settings-notifications.read" portalFallback="/portal/settings/notifications" />}>
            <Route path="/settings/notifications" element={<NotificationPreferencesPage />} />
          </Route>
          <Route path="/settings/profile" element={<ProfilePage />} />
          <Route element={<RequirePermission permission="notifications.read" portalFallback="/portal/notifications" />}>
            <Route path="/notifications" element={<NotificationsPage />} />
          </Route>

          {/* Documents */}
          <Route element={<RequirePermission permission="documents.read" />}>
            <Route path="/documents" element={<DocumentsPage />} />
          </Route>

          {/* Reports */}
          <Route element={<RequirePermission permission={['reports-invoices.read', 'reports-leases.read', 'reports-tenants.read', 'reports-units.read', 'reports-meter-records.read']} />}>
            <Route path="/reports" element={<Navigate to="/reports/invoices" replace />} />
          </Route>
          <Route element={<RequirePermission permission="reports-invoices.read" />}>
            <Route path="/reports/invoices" element={<ReportsPage key="invoice-report" mode="invoice" />} />
          </Route>
          <Route element={<RequirePermission permission="reports-leases.read" />}>
            <Route path="/reports/leases" element={<ReportsPage key="lease-report" mode="lease" />} />
          </Route>
          <Route element={<RequirePermission permission="reports-tenants.read" />}>
            <Route path="/reports/tenants" element={<ReportsPage key="tenant-report" mode="tenant" />} />
          </Route>
          <Route element={<RequirePermission permission="reports-units.read" />}>
            <Route path="/reports/units" element={<ReportsPage key="unit-report" mode="unit" />} />
          </Route>
          <Route element={<RequirePermission permission="reports-meter-records.read" />}>
            <Route path="/reports/meter-records" element={<ReportsPage key="meter-record-report" mode="meterRecord" />} />
          </Route>
          <Route element={<RequirePermission permission={['reports-invoices.read', 'billing-charge-types.read']} />}>
            <Route path="/reports/charge-types" element={<ReportsPage key="charge-type-report" mode="chargeType" />} />
          </Route>

          {/* Module 6.1 — Mall */}
          <Route element={<RequirePermission permission="mall-dashboard.read" />}>
            <Route path="/admin/mall" element={<MallDashboard />} />
          </Route>
          <Route element={<RequirePermission permission="mall-shops.read" />}>
            <Route path="/admin/mall/shops" element={<ShopDirectoryPage />} />
          </Route>
          <Route element={<RequirePermission permission="mall-gto.read" />}>
            <Route path="/admin/mall/gto" element={<GtoManagementPage />} />
          </Route>
          <Route element={<RequirePermission permission="mall-cam.read" />}>
            <Route path="/admin/mall/cam" element={<CamManagementPage />} />
          </Route>
          <Route element={<RequirePermission permission="mall-events.read" />}>
            <Route path="/admin/mall/events" element={<MallEventsPage />} />
          </Route>
          <Route element={<RequirePermission permission="mall-footfall.read" />}>
            <Route path="/admin/mall/footfall" element={<FootfallAnalyticsPage />} />
          </Route>
          <Route element={<RequirePermission permission="mall-pos.read" />}>
            <Route path="/admin/mall/pos" element={<PosIntegrationPage />} />
          </Route>

          {/* Community Admin */}
          <Route element={<RequirePermission permission="community-admin.read" />}>
            <Route path="/admin/community" element={<CommunityAdminPage />} />
          </Route>
          <Route element={<RequirePermission permission="community-quick-actions.read" />}>
            <Route path="/admin/portal/quick-actions" element={<QuickActionsAdminPage />} />
          </Route>
          <Route element={<RequirePermission permission="community-analytics.read" />}>
            <Route path="/admin/portal/analytics" element={<PortalAnalyticsPage />} />
          </Route>
          <Route element={<RequirePermission permission="community-access-cards.read" />}>
            <Route path="/admin/access-cards" element={<AccessCardsPage />} />
          </Route>
          <Route element={<RequirePermission permission="community-branding.read" />}>
            <Route path="/admin/portal/branding" element={<PortalBrandingPage />} />
          </Route>

          {/* Module 6.2 — Condo */}
          <Route element={<RequirePermission permission="condo-meters.read" />}>
            <Route path="/admin/condo/smart-meters" element={<SmartMeterPage />} />
          </Route>
          <Route element={<RequirePermission permission="condo-funds.read" />}>
            <Route path="/admin/condo/funds" element={<FundsPage />} />
          </Route>
          <Route element={<RequirePermission permission="condo-meetings.read" />}>
            <Route path="/admin/condo/meetings" element={<MeetingsPage />} />
          </Route>
          <Route element={<RequirePermission permission="condo-bylaws.read" />}>
            <Route path="/admin/condo/bylaws" element={<BylawsPage />} />
          </Route>

          {/* Module 6.3 — BI & Analytics */}
          <Route element={<RequirePermission permission="reports-executive.read" />}>
            <Route path="/admin/bi" element={<ExecutiveDashboardPage />} />
          </Route>
          <Route element={<RequirePermission permission="reports-bi.read" />}>
            <Route path="/admin/bi/reports" element={<BiReportsPage />} />
          </Route>
          <Route element={<RequirePermission permission="reports-anomalies.read" />}>
            <Route path="/admin/bi/anomalies" element={<AnomalyDashboardPage />} />
          </Route>

          {/* Module 6.3 — Enterprise Integrations */}
          <Route element={<RequirePermission permission="developer-integrations.read" />}>
            <Route path="/admin/developer/integrations" element={<IntegrationsPage />} />
          </Route>
          <Route element={<RequirePermission permission="developer-webhooks.read" />}>
            <Route path="/admin/developer/webhooks" element={<WebhooksPage />} />
          </Route>
          <Route element={<RequirePermission permission="developer-api-keys.read" />}>
            <Route path="/admin/developer/api-keys" element={<ApiKeysPage />} />
          </Route>
          <Route element={<RequirePermission permission="developer-bms.read" />}>
            <Route path="/admin/developer/bms" element={<BmsPage />} />
          </Route>
          <Route element={<RequirePermission permission="developer-cron-jobs.read" />}>
            <Route path="/admin/developer/cron-jobs" element={<CronJobsPage />} />
          </Route>
          <Route element={<RequirePermission permission="developer-backups.read" />}>
            <Route path="/admin/developer/backups" element={<DataBackupPage />} />
          </Route>
          <Route element={<RequireSuperAdmin />}>
            <Route path="/admin/developer/data-maintenance" element={<DataMaintenancePage />} />
          </Route>

          {/* System Admin */}
          <Route element={<RequirePermission permission="companies.provision" />}>
            <Route path="/admin/system/companies" element={<AdminCompaniesPage />} />
          </Route>
        </Route>

        {/* Full-screen Workflow Designer & Mall Floor Plan Map — no sidebar layout */}
        <Route element={<RequirePermission permission="workflows-engine.read" />}>
          <Route path="/admin/workflows/:id/design" element={<DesignerPage />} />
        </Route>
        <Route element={<RequirePermission permission="mall-shops.read" />}>
          <Route path="/admin/mall/shops/map" element={<ShopDirectoryPage fullScreenMap />} />
        </Route>

        {/* Portal — Tenant/Resident self-service */}
        <Route element={<PortalLayout />}>
          <Route path="/portal" element={<PortalDashboard />} />
          <Route path="/portal/invoices" element={<PortalInvoices />} />
          <Route path="/portal/payments/success" element={<PaymentSuccessPage />} />
          <Route path="/portal/maintenance" element={<PortalMaintenance />} />
          <Route path="/portal/lease" element={<PortalLease />} />
          <Route path="/portal/residents" element={<PortalResidents />} />
          <Route path="/portal/profile" element={<PortalProfile />} />
          <Route path="/portal/kyc" element={<PortalKyc />} />
          <Route path="/portal/visitors" element={<PortalVisitors />} />
          <Route path="/portal/bookings" element={<PortalBookings />} />
          <Route path="/portal/community" element={<PortalCommunity />} />
          <Route path="/portal/move-requests" element={<PortalMoveRequests />} />
          <Route path="/portal/shop" element={<PortalShopPage />} />
          <Route path="/portal/notifications" element={<NotificationsPage />} />
          <Route path="/portal/settings/notifications" element={<NotificationPreferencesPage />} />
        </Route>
      </Route>

      {/* Route Aliases */}
      <Route path="/admin/facility-bookings" element={<Navigate to="/admin/facility/schedule" replace />} />
      <Route path="/admin/preventive-maintenance" element={<Navigate to="/admin/maintenance/pm" replace />} />
      <Route path="/admin/inventory" element={<Navigate to="/admin/inventory/dashboard" replace />} />

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
    </Suspense>
  );
}

// ── Global Error Boundary (catches ALL React errors) ──
import { Component, type ReactNode as RN2 } from 'react';
class GlobalErrorBoundary extends Component<
  { children: RN2 },
  { hasError: boolean; isReloadingChunk: boolean; error?: Error; info?: string }
> {
  state = { hasError: false, isReloadingChunk: false, error: undefined as Error | undefined, info: '' };
  private handlePopState = () => {
    if (this.state.hasError) {
      this.setState({ hasError: false, isReloadingChunk: false, error: undefined, info: '' });
    }
  };
  static getDerivedStateFromError(error: Error) {
    if (isChunkLoadError(error) && canAutoReloadChunk()) {
      return { hasError: true, isReloadingChunk: true, error };
    }
    return { hasError: true, isReloadingChunk: false, error };
  }
  componentDidMount() {
    window.addEventListener('popstate', this.handlePopState);
    if (import.meta.hot) {
      import.meta.hot.on('vite:afterUpdate', () => {
        if (this.state.hasError) {
          this.setState({ hasError: false, isReloadingChunk: false, error: undefined, info: '' });
        }
      });
    }
  }
  componentWillUnmount() {
    window.removeEventListener('popstate', this.handlePopState);
  }
  componentDidCatch(error: Error, info: any) {
    if (reloadOnceOnStaleChunk(error)) return;
    this.setState({ isReloadingChunk: false, info: info?.componentStack || '' });
    console.error('Global Error Boundary caught:', error, info);
  }
  render() {
    if (this.state.hasError) {
      if (this.state.isReloadingChunk) {
        return null;
      }
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      return (
        <div style={{ padding: 40, maxWidth: 600, margin: '80px auto', fontFamily: 'system-ui' }}>
          <h2 style={{ color: '#ef4444' }}>
            {isOffline ? '⚠️ Connection Lost' : '⚠️ Application Error'}
          </h2>
          <p style={{ color: '#94a3b8' }}>
            {isOffline
              ? 'You appear to be offline. Please check your network connection and reload.'
              : 'Something went wrong while rendering this page. Try reloading or returning to login.'}
          </p>
          {import.meta.env.DEV && (
            <pre style={{
              background: '#1e293b', color: '#f8fafc', padding: 16, borderRadius: 8,
              overflow: 'auto', fontSize: '0.78rem', maxHeight: 300, whiteSpace: 'pre-wrap',
            }}>
              {this.state.error?.message}
              {'\n\n'}
              {this.state.error?.stack}
              {this.state.info && `\n\nComponent Stack:\n${this.state.info}`}
            </pre>
          )}
          <button onClick={() => window.location.href = '/login'}
            style={{ marginTop: 16, padding: '8px 20px', background: '#6366f1', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
            Back to Login
          </button>
          <button onClick={() => window.location.reload()}
            style={{ marginTop: 16, marginLeft: 8, padding: '8px 20px', background: '#334155', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <GlobalErrorBoundary>
      <Provider store={store}>
        <LanguageProvider>
          <DialogProvider>
            <BrowserRouter>
              <AuthBootstrap>
                <MobileDeviceGuard>
                  <IdleSessionGuard />
                  <ActivityTracer />
                  <AppRoutes />
                </MobileDeviceGuard>
              </AuthBootstrap>
              <Toaster
                position="top-right"
                containerStyle={{ zIndex: 100000 }}
                toastOptions={{
                  duration: 3000,
                  style: {
                    background: 'var(--surface-elevated)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '12px',
                    fontSize: '14px',
                  },
                }}
              >
                {(t) =>
                  t.type === 'custom' ? (
                    <>{typeof t.message === 'function' ? t.message(t) : t.message}</>
                  ) : (
                    <ToastBar toast={t}>
                      {({ icon, message }) => (
                        <>
                          {icon}
                          {message}
                          {t.type !== 'loading' && (
                            <button
                              onClick={() => toast.dismiss(t.id)}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                background: 'transparent',
                                border: 'none',
                                cursor: 'pointer',
                                color: 'var(--text-secondary)',
                                padding: 4,
                                marginLeft: 4,
                              }}
                            >
                              <X size={14} />
                            </button>
                          )}
                        </>
                      )}
                    </ToastBar>
                  )
                }
              </Toaster>
            </BrowserRouter>
          </DialogProvider>
        </LanguageProvider>
      </Provider>
    </GlobalErrorBoundary>
  );
}
