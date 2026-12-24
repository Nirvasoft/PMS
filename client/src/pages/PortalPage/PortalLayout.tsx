import { useState, useRef, useEffect, useCallback } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useAppSelector } from '../../store';
import { useGetPortalDashboardQuery } from '../../store/api/portalApi';
import { useLogoutMutation } from '../../store/api/authApi';
import { useRealtimeNotifications } from '../../hooks/useRealtimeNotifications';
import NotificationBell from '../../components/notifications/NotificationBell';
import UserAvatarMenu, { type NavLayoutMode } from '../../components/UserAvatarMenu';
import PortalInstallBanner from './PortalInstallBanner';
import toast from 'react-hot-toast';
import {
  Building2,
  ChevronDown,
  Menu,
  X,
  Home,
  Shield,
  LayoutDashboard,
  Receipt,
  Wrench,
  FileText,
  UserPlus,
  CalendarDays,
  Megaphone,
  Truck,
  Users,
  User,
  FileCheck,
  Bell,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import '../../components/HorizontalNavbar.css';
import './PortalTheme.css';

interface PortalMenuItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}

const DIRECT_LINKS: PortalMenuItem[] = [
  { to: '/portal', label: 'Dashboard', icon: <LayoutDashboard size={18} />, end: true },
  { to: '/portal/invoices', label: 'Invoices & Payments', icon: <Receipt size={18} /> },
  { to: '/portal/maintenance', label: 'Maintenance', icon: <Wrench size={18} /> },
  { to: '/portal/lease', label: 'My Lease', icon: <FileText size={18} /> },
];

const SERVICE_LINKS: PortalMenuItem[] = [
  { to: '/portal/visitors', label: 'Visitors', icon: <UserPlus size={18} /> },
  { to: '/portal/bookings', label: 'Facility Bookings', icon: <CalendarDays size={18} /> },
  { to: '/portal/community', label: 'Community', icon: <Megaphone size={18} /> },
  { to: '/portal/move-requests', label: 'Move Requests', icon: <Truck size={18} /> },
];

const ACCOUNT_LINKS: PortalMenuItem[] = [
  { to: '/portal/residents', label: 'Residents', icon: <Users size={18} /> },
  { to: '/portal/profile', label: 'My Profile', icon: <User size={18} /> },
  { to: '/portal/kyc', label: 'KYC Documents', icon: <FileCheck size={18} /> },
  { to: '/portal/settings/notifications', label: 'Notification Preferences', icon: <Bell size={18} /> },
];

const SIDEBAR_COLLAPSED_WIDTH = 64;

export default function PortalLayout() {
  useRealtimeNotifications();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAppSelector((s) => s.auth);
  const [logout] = useLogoutMutation();
  const { data: dashboard } = useGetPortalDashboardQuery();

  const [navLayout, setNavLayout] = useState<NavLayoutMode>(() => {
    const saved = localStorage.getItem('nav-layout-mode');
    return saved === 'horizontal' ? 'horizontal' : 'sidebar';
  });

  const handleChangeNavLayout = useCallback((next: NavLayoutMode) => {
    setNavLayout(next);
    localStorage.setItem('nav-layout-mode', next);
  }, []);

  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('sidebar-collapsed') === '1';
  });

  const toggleCollapse = useCallback(() => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('sidebar-collapsed', next ? '1' : '0');
      return next;
    });
  }, []);

  const [openDropdown, setOpenDropdown] = useState<'services' | 'account' | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpenDropdown(null);
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!openDropdown) return;
    const onOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    const mobileDrawerContent = mobileOpen && (
    <>
      <div
        className="portal-mobile-backdrop"
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />
      <div className="hnav-mobile-drawer portal-mobile-drawer">
        {DIRECT_LINKS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `hnav-mobile-link${isActive ? ' active' : ''}`}
          >
            <span className="portal-mobile-link-inner">
              {item.icon}
              <span>{item.label}</span>
            </span>
          </NavLink>
        ))}
        <div className="portal-mobile-section-label">Site Services</div>
        {SERVICE_LINKS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `hnav-mobile-link${isActive ? ' active' : ''}`}
          >
            <span className="portal-mobile-link-inner">
              {item.icon}
              <span>{item.label}</span>
            </span>
          </NavLink>
        ))}
        <div className="portal-mobile-section-label">My Account</div>
        {ACCOUNT_LINKS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `hnav-mobile-link${isActive ? ' active' : ''}`}
          >
            <span className="portal-mobile-link-inner">
              {item.icon}
              <span>{item.label}</span>
            </span>
          </NavLink>
        ))}
      </div>
    </>
  );

  return () => document.removeEventListener('mousedown', onOutside);
  }, [openDropdown]);

  const handleLogout = async () => {
    await logout({ allDevices: false });
    toast.success('Signed out successfully');
    navigate('/login');
  };

  const propertyName = dashboard?.property?.name || 'Tenant Portal';
  const residentName = dashboard?.resident
    ? `${dashboard.resident.firstName} ${dashboard.resident.lastName}`.trim()
    : user?.email?.split('@')[0] || 'Tenant';
  const unitInfo = dashboard?.unit ? `Unit ${dashboard.unit.unitNumber}` : '';
  const hasAdminRole = Boolean(
    user?.roles?.some((r) => !['tenant', 'resident'].includes(r.trim().toLowerCase())),
  );

  const branding = (dashboard as { branding?: { logoUrl?: string; primaryColor?: string } } | undefined)?.branding;
  const isServicesActive = SERVICE_LINKS.some((l) => location.pathname.startsWith(l.to));
  const isAccountActive = ACCOUNT_LINKS.some((l) => location.pathname.startsWith(l.to));

  const rightControls = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      {hasAdminRole && (
        <NavLink to="/dashboard" className="portal-pms-admin-pill">
          <Shield size={13} />
          <span>Admin Panel</span>
        </NavLink>
      )}
      <NotificationBell />
      <UserAvatarMenu
        displayName={residentName}
        email={user?.email}
        avatarUrl={dashboard?.resident?.avatarUrl}
        canViewProfile
        profilePath="/portal/profile"
        navLayout={navLayout}
        onChangeNavLayout={handleChangeNavLayout}
        onLogout={handleLogout}
      />
    </div>
  );

  const mobileDrawerContent = mobileOpen && (
    <>
      <div
        className="portal-mobile-backdrop"
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />
      <div className="hnav-mobile-drawer portal-mobile-drawer">
        {DIRECT_LINKS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `hnav-mobile-link${isActive ? ' active' : ''}`}
          >
            <span className="portal-mobile-link-inner">
              {item.icon}
              <span>{item.label}</span>
            </span>
          </NavLink>
        ))}
        <div className="portal-mobile-section-label">Site Services</div>
        {SERVICE_LINKS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `hnav-mobile-link${isActive ? ' active' : ''}`}
          >
            <span className="portal-mobile-link-inner">
              {item.icon}
              <span>{item.label}</span>
            </span>
          </NavLink>
        ))}
        <div className="portal-mobile-section-label">My Account</div>
        {ACCOUNT_LINKS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `hnav-mobile-link${isActive ? ' active' : ''}`}
          >
            <span className="portal-mobile-link-inner">
              {item.icon}
              <span>{item.label}</span>
            </span>
          </NavLink>
        ))}
      </div>
    </>
  );

  return (
    <div
      className={`app-layout${navLayout === 'horizontal' ? ' app-layout--horizontal' : ''} portal-pms-shell`}
    >
      {navLayout === 'horizontal' ? (
        <header className="hnav-header" ref={navRef}>
          {/* Row 1: Top Utility Bar */}
          <div className="hnav-topbar">
            <div className="hnav-left">
              <NavLink to="/portal" className="hnav-brand">
                {branding?.logoUrl ? (
                  <img
                    src={branding.logoUrl}
                    alt={propertyName}
                    style={{ height: 24, maxWidth: 36, objectFit: 'contain' }}
                  />
                ) : (
                  <Building2 size={20} className="hnav-brand-icon" />
                )}
                <span className="hnav-brand-text">Tenant Portal</span>
              </NavLink>

              {unitInfo && (
                <div className="hnav-prop-wrap">
                  <div className="hnav-prop-static">
                    <Home size={14} />
                    <span>{propertyName !== 'Tenant Portal' ? `${propertyName} · ${unitInfo}` : unitInfo}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="hnav-right">
              {rightControls}
              <button
                type="button"
                className="hnav-mobile-toggle"
                onClick={() => setMobileOpen((p) => !p)}
                aria-label="Toggle navigation"
              >
                {mobileOpen ? <X size={18} /> : <Menu size={18} />}
              </button>
            </div>
          </div>

          {/* Row 2: Horizontal Menu Bar */}
          <nav className="hnav-menubar" aria-label="Tenant Portal Navigation">
            <div className="hnav-links">
              {DIRECT_LINKS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `hnav-trigger${isActive ? ' active' : ''}`}
                >
                  {item.label}
                </NavLink>
              ))}

              <div className="hnav-dropdown-wrap">
                <button
                  type="button"
                  className={`hnav-trigger${isServicesActive ? ' active' : ''}${openDropdown === 'services' ? ' is-open' : ''}`}
                  onClick={() => setOpenDropdown((p) => (p === 'services' ? null : 'services'))}
                >
                  <span>Site Services</span>
                  <ChevronDown size={14} className={`hnav-chevron${openDropdown === 'services' ? ' open' : ''}`} />
                </button>
                {openDropdown === 'services' && (
                  <div className="hnav-dropdown-panel hnav-dd-cols-1">
                    <div className="hnav-dd-section">
                      <div className="hnav-dd-section-title">Resident Services</div>
                      <div className="hnav-dd-items">
                        {SERVICE_LINKS.map((item) => (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            className={({ isActive }) => `hnav-dd-item${isActive ? ' active' : ''}`}
                          >
                            {item.label}
                          </NavLink>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="hnav-dropdown-wrap">
                <button
                  type="button"
                  className={`hnav-trigger${isAccountActive ? ' active' : ''}${openDropdown === 'account' ? ' is-open' : ''}`}
                  onClick={() => setOpenDropdown((p) => (p === 'account' ? null : 'account'))}
                >
                  <span>Account</span>
                  <ChevronDown size={14} className={`hnav-chevron${openDropdown === 'account' ? ' open' : ''}`} />
                </button>
                {openDropdown === 'account' && (
                  <div className="hnav-dropdown-panel hnav-dd-cols-1">
                    <div className="hnav-dd-section">
                      <div className="hnav-dd-section-title">My Account</div>
                      <div className="hnav-dd-items">
                        {ACCOUNT_LINKS.map((item) => (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            className={({ isActive }) => `hnav-dd-item${isActive ? ' active' : ''}`}
                          >
                            {item.label}
                          </NavLink>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </nav>

          {/* Mobile Slide-Down Drawer */}
          {mobileDrawerContent}
        </header>
      ) : (
        <aside
          className={`sidebar${isCollapsed ? ' sidebar--collapsed' : ''}`}
          style={isCollapsed ? { width: SIDEBAR_COLLAPSED_WIDTH } : undefined}
        >
          {/* Sidebar Header (matches Main PMS) */}
          <div
            className={`sidebar-header${isCollapsed ? ' sidebar-header--collapsed' : ''}`}
            onClick={isCollapsed ? toggleCollapse : undefined}
          >
            <span className="sidebar-logo-wrap">
              <Building2 size={24} className="sidebar-logo-icon logo-default" />
              {isCollapsed && <PanelLeftOpen size={24} className="logo-hover" />}
            </span>
            {!isCollapsed && <span className="sidebar-brand">Tenant Portal</span>}
            {!isCollapsed && (
              <button
                type="button"
                className="sidebar-collapse-btn"
                onClick={toggleCollapse}
                title="Collapse sidebar"
              >
                <PanelLeftClose size={22} />
              </button>
            )}
          </div>

          <nav className={`sidebar-nav${isCollapsed ? ' sidebar-nav--collapsed' : ''}`}>
            {DIRECT_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                title={isCollapsed ? item.label : undefined}
              >
                {item.icon}
                {!isCollapsed && <span>{item.label}</span>}
              </NavLink>
            ))}

            {isCollapsed ? (
              <div className="nav-section nav-section--collapsed">
                {SERVICE_LINKS.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                    title={item.label}
                  >
                    {item.icon}
                  </NavLink>
                ))}
              </div>
            ) : (
              <div className="nav-section">
                <div className="nav-section-toggle" style={{ cursor: 'default' }}>
                  <span className="nav-section-label-text">Site Services</span>
                </div>
                <div className="nav-section-items expanded">
                  {SERVICE_LINKS.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              </div>
            )}

            {isCollapsed ? (
              <div className="nav-section nav-section--collapsed">
                {ACCOUNT_LINKS.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                    title={item.label}
                  >
                    {item.icon}
                  </NavLink>
                ))}
              </div>
            ) : (
              <div className="nav-section">
                <div className="nav-section-toggle" style={{ cursor: 'default' }}>
                  <span className="nav-section-label-text">My Account</span>
                </div>
                <div className="nav-section-items expanded">
                  {ACCOUNT_LINKS.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              </div>
            )}
          </nav>
        </aside>
      )}

      <main
        className="main-content"
        style={
          navLayout === 'sidebar' && isCollapsed
            ? { marginLeft: SIDEBAR_COLLAPSED_WIDTH }
            : undefined
        }
      >
        {navLayout === 'sidebar' && (
          <>
            <div className="top-bar portal-sidebar-topbar">
              <div className="portal-mobile-brand-row">
                <button
                  type="button"
                  className="hnav-mobile-toggle portal-sidebar-mobile-toggle"
                  onClick={() => setMobileOpen((p) => !p)}
                  aria-label="Toggle navigation"
                >
                  {mobileOpen ? <X size={18} /> : <Menu size={18} />}
                </button>
                <NavLink to="/portal" className="hnav-brand portal-mobile-brand">
                  <Building2 size={19} className="hnav-brand-icon" />
                  <span className="hnav-brand-text">Tenant Portal</span>
                </NavLink>
              </div>
              {rightControls}
            </div>
            {mobileDrawerContent}
          </>
        )}
        <div className="portal-pms-content">
          <PortalInstallBanner />
          <Outlet />
        </div>
      </main>
    </div>
  );
}
