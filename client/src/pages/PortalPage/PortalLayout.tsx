import { useState, useRef, useEffect, useCallback } from 'react';
import { NavLink, Navigate, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../store';
import {
  portalApi,
  useGetPortalDashboardQuery,
  useSendPortalAppHeartbeatMutation,
  useStartPortalSessionMutation,
  useHeartbeatSessionMutation,
  useEndPortalSessionMutation,
} from '../../store/api/portalApi';
import { isIosDevice, isStandalonePwa } from '../../utils/portalPush';
import { setSelectedPortalUnitId, useSelectedPortalUnitId } from '../../utils/portalActiveUnit';
import { useLogoutMutation } from '../../store/api/authApi';
import { useRealtimeNotifications } from '../../hooks/useRealtimeNotifications';
import NotificationBell from '../../components/notifications/NotificationBell';
import UserAvatarMenu, { type NavLayoutMode } from '../../components/UserAvatarMenu';
import PortalInstallBanner from './PortalInstallBanner';
import PortalSearchModal from './PortalSearchModal';
import toast from 'react-hot-toast';
import {
  Building2,
  Check,
  ChevronDown,
  Menu,
  X,
  Home,
  Shield,
  Search,
  LayoutDashboard,
  Receipt,
  Wrench,
  FileText,
  Store,
  UserPlus,
  CalendarDays,
  Megaphone,
  Truck,
  Users,
  User,
  FileCheck,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  WifiOff,
  ArrowUp,
} from 'lucide-react';
import '../../components/HorizontalNavbar.css';
import './PortalTheme.css';
import { triggerHaptic } from '../../utils/haptics';
import { clearAppBadge } from '../../utils/appBadge';
import '../../styles/portal.css';
import '../../styles/portal-community.css';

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
  { to: '/portal/shop', label: 'My Shop', icon: <Store size={18} /> },
  { to: '/portal/visitors', label: 'Visitors', icon: <UserPlus size={18} /> },
  { to: '/portal/bookings', label: 'Facility Bookings', icon: <CalendarDays size={18} /> },
  { to: '/portal/community', label: 'Community', icon: <Megaphone size={18} /> },
  { to: '/portal/move-requests', label: 'Move Requests', icon: <Truck size={18} /> },
];

const ACCOUNT_LINKS: PortalMenuItem[] = [
  { to: '/portal/residents', label: 'Residents', icon: <Users size={18} /> },
  { to: '/portal/profile', label: 'My Profile', icon: <User size={18} /> },
  { to: '/portal/kyc', label: 'KYC Documents', icon: <FileCheck size={18} /> },
];

const SIDEBAR_COLLAPSED_WIDTH = 64;

export default function PortalLayout() {
  useRealtimeNotifications();
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAppSelector((s) => s.auth);
  const [logout] = useLogoutMutation();
  const hasAdminRole = Boolean(
    user?.roles?.some((r) => !['tenant', 'resident'].includes(r.trim().toLowerCase())),
  );
  const selectedUnitId = useSelectedPortalUnitId();
  const { data: dashboard } = useGetPortalDashboardQuery(
    selectedUnitId ? { unitId: selectedUnitId } : undefined,
  );
  const portalUnits = dashboard?.units ?? [];
  const [unitPickerOpen, setUnitPickerOpen] = useState(false);
  const [desktopUnitMenuOpen, setDesktopUnitMenuOpen] = useState(false);
  const desktopUnitMenuRef = useRef<HTMLDivElement>(null);
  const activeUnitOption = portalUnits.find((u) => u.unitId === selectedUnitId);
  const [sendAppHeartbeat] = useSendPortalAppHeartbeatMutation();

  // Track PWA install state, live online presence & active minutes every 60s
  useEffect(() => {
    const detectPlatform = () => {
      if (isIosDevice()) return 'ios';
      if (typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent)) return 'android';
      if (typeof window !== 'undefined' && window.innerWidth <= 960) return 'web';
      return 'desktop';
    };

    const platform = detectPlatform();
    const sendBeat = (deltaSeconds: number, isNewSession = false, forceInstalled = false) => {
      sendAppHeartbeat({
        isInstalled: forceInstalled || isStandalonePwa(),
        platform,
        deltaSeconds,
        isNewSession,
      }).catch(() => {});
    };

    // Initial session beat on open
    sendBeat(0, true, false);

    // Heartbeat every 60s while tab/app is visible
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        sendBeat(60, false, false);
      }
    }, 60_000);

    // Immediately record when user installs PWA to Home Screen
    const onInstalled = () => sendBeat(0, false, true);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [sendAppHeartbeat]);

  // #5 Offline / Online status
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  // #15 Scroll-to-Top visibility
  const [showScrollTop, setShowScrollTop] = useState(false);
  // #1 Mobile Pull-to-Refresh state
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const pullThresholdHapticFiredRef = useRef(false);
  const pullStartYRef = useRef<number | null>(null);

  const refreshPortalData = useCallback(() => {
    dispatch(
      portalApi.util.invalidateTags([
        'PortalDashboard',
        'PortalInvoices',
        'PortalMaintenance',
        'PortalLease',
        'PortalResidents',
        'PortalProfile',
        'PortalKyc',
      ]),
    );
  }, [dispatch]);

  useEffect(() => {
    const onOffline = () => setIsOnline(false);
    const onOnline = () => {
      setIsOnline(true);
      refreshPortalData();
      toast.success('Back online — data refreshed');
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [refreshPortalData]);

  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 300);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (window.innerWidth > 960 || refreshing) return;
    if (window.scrollY <= 2 && e.touches.length === 1) {
      pullStartYRef.current = e.touches[0].clientY;
      pullThresholdHapticFiredRef.current = false;
    } else {
      pullStartYRef.current = null;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (pullStartYRef.current === null || refreshing) return;
    const dy = e.touches[0].clientY - pullStartYRef.current;
    if (dy > 0 && window.scrollY <= 2) {
      const nextDist = Math.min(84, dy * 0.48);
      if (nextDist >= 56 && !pullThresholdHapticFiredRef.current) {
        pullThresholdHapticFiredRef.current = true;
        triggerHaptic(35);
      } else if (nextDist < 50 && pullThresholdHapticFiredRef.current) {
        pullThresholdHapticFiredRef.current = false;
      }
      setPullDistance(nextDist);
    } else {
      pullThresholdHapticFiredRef.current = false;
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    if (pullStartYRef.current === null) return;
    pullStartYRef.current = null;
    pullThresholdHapticFiredRef.current = false;
    if (pullDistance >= 56 && !refreshing) {
      triggerHaptic([30, 35, 30]);
      setRefreshing(true);
      setPullDistance(48);
      refreshPortalData();
      window.setTimeout(() => {
        setRefreshing(false);
        setPullDistance(0);
      }, 650);
    } else {
      setPullDistance(0);
    }
  };

  const overdueBadgeCount = dashboard?.invoiceSummary?.overdueCount ?? 0;
  const openTicketsBadgeCount = dashboard?.openTickets?.length ?? 0;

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
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (window.innerWidth <= 768) {
          setMobileSearchOpen((prev) => !prev);
        } else {
          setSearchOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  useEffect(() => {
    setOpenDropdown(null);
    setMobileOpen(false);
    setMobileSearchOpen(false);
    setDesktopUnitMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!desktopUnitMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (desktopUnitMenuRef.current && !desktopUnitMenuRef.current.contains(e.target as Node)) {
        setDesktopUnitMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDesktopUnitMenuOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [desktopUnitMenuOpen]);

  const handleTopbarSearchClick = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      setMobileSearchOpen((prev) => {
        const next = !prev;
        if (next) {
          requestAnimationFrame(() => {
            const input = document.querySelector<HTMLInputElement>(
              '.portal-pms-content .billing-filters input',
            );
            input?.focus();
          });
        }
        return next;
      });
    } else {
      setSearchOpen(true);
    }
  };

  useEffect(() => {
    if (!openDropdown) return;
    const onOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [openDropdown]);

  const [startPortalSession] = useStartPortalSessionMutation();
  const [heartbeatPortalSession] = useHeartbeatSessionMutation();
  const [endPortalSession] = useEndPortalSessionMutation();
  const portalSessionIdRef = useRef<string | null>(null);
  const lastTrackedPathRef = useRef<string>(location.pathname);
  const accessToken = useAppSelector((s) => s.auth.accessToken);

  // Track Portal Session lifecycle (start on mount, heartbeat on route change, end on close/unmount)
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    startPortalSession()
      .unwrap()
      .then((res) => {
        if (cancelled) {
          if (res?.sessionId) void endPortalSession(res.sessionId);
          return;
        }
        portalSessionIdRef.current = res?.sessionId || null;
      })
      .catch(() => { /* silent — analytics must never block portal */ });

    const endWithKeepalive = () => {
      const sid = portalSessionIdRef.current;
      if (!sid) return;
      portalSessionIdRef.current = null;
      try {
        void fetch(`/api/v1/portal/session/${encodeURIComponent(sid)}/end`, {
          method: 'POST',
          keepalive: true,
          credentials: 'include',
          headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        });
      } catch { /* ignore */ }
    };

    window.addEventListener('pagehide', endWithKeepalive);
    window.addEventListener('beforeunload', endWithKeepalive);

    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', endWithKeepalive);
      window.removeEventListener('beforeunload', endWithKeepalive);
      const sid = portalSessionIdRef.current;
      if (sid) {
        portalSessionIdRef.current = null;
        void endPortalSession(sid);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Increment pagesVisited on each portal page navigation
  useEffect(() => {
    if (lastTrackedPathRef.current === location.pathname) return;
    lastTrackedPathRef.current = location.pathname;
    if (portalSessionIdRef.current) {
      void heartbeatPortalSession(portalSessionIdRef.current);
    }
  }, [location.pathname, heartbeatPortalSession]);

  const handleLogout = async () => {
    const sid = portalSessionIdRef.current;
    if (sid) {
      portalSessionIdRef.current = null;
      try { await endPortalSession(sid).unwrap(); } catch { /* ignore */ }
    }
    clearAppBadge();
    await logout({ allDevices: false });
    toast.success('Signed out successfully');
    navigate('/login');
  };

  const propertyName = dashboard?.property?.name || 'Tenant Portal';
  const residentName = dashboard?.resident
    ? (dashboard.resident.lastName || '').trim() ||
      (dashboard.resident.firstName || '').trim() ||
      user?.email?.split('@')[0] ||
      'Tenant'
    : user?.email?.split('@')[0] || 'Tenant';
  const unitInfo = dashboard?.unit ? `Unit ${dashboard.unit.unitNumber}` : '';

  const branding = dashboard?.branding;
  const portalTitle = branding?.portalTitle?.trim() || 'Tenant Portal';
  const showMaintenance = branding?.showMaintenance !== false;
  const showShop = branding?.showShop !== false;
  const showVisitors = branding?.showVisitors !== false;
  const showBookings = branding?.showBookings !== false;
  const showCommunity = branding?.showCommunity !== false;
  const showMoveRequests = branding?.showMoveRequests !== false;
  const showResidents = branding?.showResidents !== false;
  const showKyc = branding?.showKyc !== false;

  const visibleDirectLinks = DIRECT_LINKS.filter(
    (l) => l.to !== '/portal/maintenance' || showMaintenance,
  );
  const visibleServiceLinks = SERVICE_LINKS.filter(
    (l) =>
      (l.to !== '/portal/shop' || showShop) &&
      (l.to !== '/portal/visitors' || showVisitors) &&
      (l.to !== '/portal/bookings' || showBookings) &&
      (l.to !== '/portal/community' || showCommunity) &&
      (l.to !== '/portal/move-requests' || showMoveRequests),
  );
  const visibleAccountLinks = ACCOUNT_LINKS.filter(
    (l) =>
      (l.to !== '/portal/residents' || showResidents) &&
      (l.to !== '/portal/kyc' || showKyc),
  );

  // Route guard: redirect to /portal if tenant navigates directly to a disabled feature URL
  const isCurrentRouteDisabled = Boolean(
    branding &&
      ((location.pathname.startsWith('/portal/maintenance') && !showMaintenance) ||
        (location.pathname.startsWith('/portal/shop') && !showShop) ||
        (location.pathname.startsWith('/portal/visitors') && !showVisitors) ||
        (location.pathname.startsWith('/portal/bookings') && !showBookings) ||
        (location.pathname.startsWith('/portal/community') && !showCommunity) ||
        (location.pathname.startsWith('/portal/move-requests') && !showMoveRequests) ||
        (location.pathname.startsWith('/portal/residents') && !showResidents) ||
        (location.pathname.startsWith('/portal/kyc') && !showKyc)),
  );

  const isServicesActive = visibleServiceLinks.some((l) => location.pathname.startsWith(l.to));
  const isAccountActive = visibleAccountLinks.some((l) => location.pathname.startsWith(l.to));
  const isDashboard = location.pathname === '/portal' || location.pathname === '/portal/';

  const rightControls = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      {hasAdminRole && (
        <NavLink to="/dashboard" className="portal-pms-admin-pill">
          <Shield size={13} />
          <span>Admin Panel</span>
        </NavLink>
      )}
      {!isDashboard && (
        <button
          type="button"
          className={`portal-topbar-search-btn${mobileSearchOpen ? ' is-active' : ''}`}
          onClick={handleTopbarSearchClick}
          aria-label="Search & Filter"
          title="Search"
        >
          <Search size={17} />
        </button>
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
        {visibleDirectLinks.map((item) => (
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
        {visibleServiceLinks.length > 0 && (
          <>
            <div className="portal-mobile-section-label">Site Services</div>
            {visibleServiceLinks.map((item) => (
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
          </>
        )}
        <div className="portal-mobile-section-label">My Account</div>
        {visibleAccountLinks.map((item) => (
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
      className={`app-layout${navLayout === 'horizontal' ? ' app-layout--horizontal' : ''} portal-pms-shell${mobileSearchOpen ? ' portal-mobile-search-open' : ''}`}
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
                    style={{ height: 34, width: 'auto', maxWidth: 120, objectFit: 'contain', borderRadius: 6 }}
                  />
                ) : (
                  <Building2 size={20} className="hnav-brand-icon" />
                )}
                <span className="hnav-brand-text">{portalTitle}</span>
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
              {visibleDirectLinks.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `hnav-trigger${isActive ? ' active' : ''}`}
                >
                  {item.label}
                </NavLink>
              ))}

              {visibleServiceLinks.length > 0 && (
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
                          {visibleServiceLinks.map((item) => (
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
              )}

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
                        {visibleAccountLinks.map((item) => (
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
              {branding?.logoUrl ? (
                <img
                  src={branding.logoUrl}
                  alt={propertyName}
                  className="logo-default"
                  style={{ height: 32, width: 'auto', maxWidth: isCollapsed ? 32 : 110, objectFit: 'contain', borderRadius: 6 }}
                />
              ) : (
                <Building2 size={24} className="sidebar-logo-icon logo-default" />
              )}
              {isCollapsed && <PanelLeftOpen size={24} className="logo-hover" />}
            </span>
            {!isCollapsed && <span className="sidebar-brand">{portalTitle}</span>}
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
            {visibleDirectLinks.map((item) => (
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

            {visibleServiceLinks.length > 0 && (isCollapsed ? (
              <div className="nav-section nav-section--collapsed">
                {visibleServiceLinks.map((item) => (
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
                  {visibleServiceLinks.map((item) => (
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
            ))}

            {isCollapsed ? (
              <div className="nav-section nav-section--collapsed">
                {visibleAccountLinks.map((item) => (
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
                  {visibleAccountLinks.map((item) => (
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
                  {branding?.logoUrl ? (
                    <img
                      src={branding.logoUrl}
                      alt={propertyName}
                      style={{ height: 30, width: 'auto', maxWidth: 100, objectFit: 'contain', borderRadius: 6 }}
                    />
                  ) : (
                    <Building2 size={19} className="hnav-brand-icon" />
                  )}
                  <span className="hnav-brand-text">{portalTitle}</span>
                </NavLink>
              </div>
              {rightControls}
            </div>
            {mobileDrawerContent}
          </>
        )}
        <div
          className="portal-pms-content"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          {/* #1 Pull-to-Refresh Indicator */}
          {(pullDistance > 6 || refreshing) && (
            <div
              className="portal-ptr-indicator"
              style={{ height: Math.max(36, pullDistance) }}
              aria-live="polite"
            >
              <span className={`portal-ptr-pill${refreshing ? ' is-spinning' : ''}`}>
                <RefreshCw
                  size={14}
                  style={
                    refreshing
                      ? undefined
                      : { transform: `rotate(${Math.min(360, pullDistance * 5)}deg)` }
                  }
                />
                <span>
                  {refreshing
                    ? 'Refreshing…'
                    : pullDistance >= 56
                      ? 'Release to refresh'
                      : 'Pull to refresh'}
                </span>
              </span>
            </div>
          )}

          {/* #5 Offline Banner */}
          {!isOnline && (
            <div className="portal-offline-banner" role="status">
              <WifiOff size={15} />
              <span>You are offline. Some data may be outdated until connection is restored.</span>
            </div>
          )}

          <PortalInstallBanner />

          {/* Desktop / Laptop (> 960px) 1-Line Multi-Unit Context Bar with Anchored Popover */}
          {portalUnits.length > 1 && (
            <div className="portal-desktop-context-bar" role="region" aria-label="My Units">
              <div className="portal-dcb-left">
                <span className="portal-unit-switcher-icon">
                  <Building2 size={14} />
                </span>
                <span className="portal-unit-switcher-label">My Units</span>
                <span className="portal-unit-switcher-count">{portalUnits.length}</span>
              </div>

              <div className="portal-dcb-right">
                <div className="portal-desk-unit-wrap" ref={desktopUnitMenuRef}>
                  <button
                    type="button"
                    className={`portal-desk-unit-trigger${desktopUnitMenuOpen ? ' is-open' : ''}`}
                    aria-haspopup="listbox"
                    aria-expanded={desktopUnitMenuOpen}
                    onClick={() => setDesktopUnitMenuOpen((v) => !v)}
                  >
                    <Building2 size={14} className="portal-desk-unit-icon" />
                    <span className="portal-desk-unit-text">
                      {activeUnitOption ? `Unit ${activeUnitOption.unitNumber}` : `All Units (${portalUnits.length})`}
                    </span>
                    {activeUnitOption && (
                      <span className="portal-desk-unit-badge">{portalUnits.length}</span>
                    )}
                    <ChevronDown size={14} className={`portal-desk-unit-chevron${desktopUnitMenuOpen ? ' is-open' : ''}`} />
                  </button>

                  {desktopUnitMenuOpen && (
                    <div className="portal-desk-unit-popover" role="listbox" aria-label="Select Unit">
                      <div className="portal-desk-unit-pop-head">
                        <span>Switch Unit</span>
                        <span className="portal-desk-unit-pop-count">{portalUnits.length} units</span>
                      </div>
                      <button
                        type="button"
                        role="option"
                        aria-selected={!selectedUnitId}
                        className={`portal-desk-unit-item is-all${!selectedUnitId ? ' active' : ''}`}
                        onClick={() => {
                          setSelectedPortalUnitId(undefined);
                          setDesktopUnitMenuOpen(false);
                        }}
                      >
                        <span className="portal-desk-unit-item-left">
                          <Building2 size={14} />
                          <span>All Units ({portalUnits.length})</span>
                        </span>
                        {!selectedUnitId && <Check size={14} className="portal-unit-option-check" />}
                      </button>
                      <div className="portal-desk-unit-divider" />
                      <div className="portal-desk-unit-list">
                        {portalUnits.map((u) => {
                          const isSelected = selectedUnitId === u.unitId;
                          return (
                            <button
                              key={u.unitId}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className={`portal-desk-unit-item${isSelected ? ' active' : ''}`}
                              onClick={() => {
                                setSelectedPortalUnitId(u.unitId);
                                setDesktopUnitMenuOpen(false);
                              }}
                            >
                              <span className="portal-desk-unit-item-left">
                                <span>Unit {u.unitNumber}</span>
                              </span>
                              {isSelected && <Check size={14} className="portal-unit-option-check" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Mobile-Only (<= 960px) Unit Switcher — untouched */}
          <div className="portal-mobile-only-bars">
            {portalUnits.length > 1 && (
              <div className="portal-unit-switcher">
                <div className="portal-unit-switcher-left">
                  <span className="portal-unit-switcher-icon">
                    <Building2 size={14} />
                  </span>
                  <span className="portal-unit-switcher-label">My Units</span>
                  <span className="portal-unit-switcher-count">{portalUnits.length}</span>
                </div>
                <button
                  type="button"
                  aria-label="Switch Unit"
                  aria-expanded={unitPickerOpen}
                  className="portal-unit-switcher-trigger"
                  onClick={() => {
                    triggerHaptic();
                    setUnitPickerOpen(true);
                  }}
                >
                  <span className="portal-unit-switcher-trigger-text">
                    {activeUnitOption ? `Unit ${activeUnitOption.unitNumber}` : 'All Units'}
                  </span>
                  <ChevronDown size={15} className="portal-unit-switcher-chevron-icon" />
                </button>
              </div>
            )}
          </div>

          {/* Custom Unit Picker Sheet / Modal */}
          {unitPickerOpen && portalUnits.length > 1 && (
            <div
              className="portal-unit-picker-overlay"
              onClick={() => setUnitPickerOpen(false)}
              role="dialog"
              aria-modal="true"
              aria-label="Select Unit"
            >
              <div className="portal-unit-picker-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="portal-more-handle" />
                <div className="portal-more-head">
                  <span className="portal-more-title">Select Unit ({portalUnits.length})</span>
                  <button
                    type="button"
                    className="portal-more-close"
                    onClick={() => setUnitPickerOpen(false)}
                    aria-label="Close"
                  >
                    <X size={16} />
                  </button>
                </div>

                <button
                  type="button"
                  className={`portal-unit-option-all${!selectedUnitId ? ' active' : ''}`}
                  onClick={() => {
                    triggerHaptic();
                    setSelectedPortalUnitId(undefined);
                    setUnitPickerOpen(false);
                  }}
                >
                  <span className="portal-unit-option-left">
                    <Building2 size={15} />
                    <span>All Units ({portalUnits.length})</span>
                  </span>
                  {!selectedUnitId && <Check size={16} />}
                </button>

                <div className="portal-unit-option-grid">
                  {portalUnits.map((u) => {
                    const isSelected = selectedUnitId === u.unitId;
                    return (
                      <button
                        key={u.unitId}
                        type="button"
                        className={`portal-unit-option-chip${isSelected ? ' active' : ''}`}
                        onClick={() => {
                          triggerHaptic();
                          setSelectedPortalUnitId(u.unitId);
                          setUnitPickerOpen(false);
                        }}
                      >
                        <span className="portal-unit-option-name">Unit {u.unitNumber}</span>
                        {isSelected && <Check size={14} className="portal-unit-option-check" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          {/* #4 Smooth Page Transition + Feature Route Guard */}
          <div key={location.pathname} className="portal-page-transition">
            {isCurrentRouteDisabled ? <Navigate to="/portal" replace /> : <Outlet />}
          </div>
        </div>
      </main>

      {/* #15 Scroll-to-Top Floating Button */}
      {showScrollTop && (
        <button
          type="button"
          className="portal-scroll-top-btn"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Scroll to top"
          title="Back to top"
        >
          <ArrowUp size={17} />
        </button>
      )}

      {/* Mobile Bottom Sticky Navigation Bar (<= 960px) */}
      <nav className="portal-bottom-nav" aria-label="Tenant Portal Mobile Navigation">
        <NavLink
          to="/portal"
          end
          className={({ isActive }) => `portal-bnav-item${isActive && !mobileOpen ? ' active' : ''}`}
          onClick={() => { triggerHaptic(); setMobileOpen(false); }}
        >
          <span className="portal-bnav-icon-wrap">
            <Home size={19} />
          </span>
          <span>Home</span>
        </NavLink>
        <NavLink
          to="/portal/invoices"
          className={({ isActive }) => `portal-bnav-item${isActive && !mobileOpen ? ' active' : ''}`}
          onClick={() => { triggerHaptic(); setMobileOpen(false); }}
        >
          <span className="portal-bnav-icon-wrap">
            <Receipt size={19} />
            {overdueBadgeCount > 0 && (
              <span className="portal-bnav-badge is-danger">
                {overdueBadgeCount > 99 ? '99+' : overdueBadgeCount}
              </span>
            )}
          </span>
          <span>Invoices</span>
        </NavLink>
        {showMaintenance && (
          <NavLink
            to="/portal/maintenance"
            className={({ isActive }) => `portal-bnav-item${isActive && !mobileOpen ? ' active' : ''}`}
            onClick={() => { triggerHaptic(); setMobileOpen(false); }}
          >
            <span className="portal-bnav-icon-wrap">
              <Wrench size={19} />
              {openTicketsBadgeCount > 0 && (
                <span className="portal-bnav-badge is-accent">
                  {openTicketsBadgeCount > 99 ? '99+' : openTicketsBadgeCount}
                </span>
              )}
            </span>
            <span>Maintenance</span>
          </NavLink>
        )}
        <NavLink
          to="/portal/lease"
          className={({ isActive }) => `portal-bnav-item${isActive && !mobileOpen ? ' active' : ''}`}
          onClick={() => { triggerHaptic(); setMobileOpen(false); }}
        >
          <span className="portal-bnav-icon-wrap">
            <FileText size={19} />
          </span>
          <span>Lease</span>
        </NavLink>
        <button
          type="button"
          className={`portal-bnav-item${mobileOpen || isServicesActive || isAccountActive ? ' active' : ''}`}
          onClick={() => { triggerHaptic(); setMobileOpen((p) => !p); }}
          aria-expanded={mobileOpen}
          aria-label="More menu"
        >
          <span className="portal-bnav-icon-wrap">
            <Menu size={19} />
          </span>
          <span>More</span>
        </button>
      </nav>

      {/* Slide-Up "More" Bottom Sheet (<= 960px) */}
      {mobileOpen && (
        <div
          className="portal-more-overlay"
          onClick={() => setMobileOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="More navigation"
        >
          <div className="portal-more-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="portal-more-handle" />
            <div className="portal-more-head">
              <span className="portal-more-title">More</span>
              <button
                type="button"
                className="portal-more-close"
                onClick={() => setMobileOpen(false)}
                aria-label="Close menu"
              >
                <X size={16} />
              </button>
            </div>

            {visibleServiceLinks.length > 0 && (
              <>
                <div className="portal-more-section-label">Site Services</div>
                <div className="portal-more-grid">
                  {visibleServiceLinks.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) => `portal-more-tile${isActive ? ' active' : ''}`}
                      onClick={() => { triggerHaptic(); setMobileOpen(false); }}
                    >
                      <span className="portal-more-tile-icon">{item.icon}</span>
                      <span className="portal-more-tile-label">{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              </>
            )}

            <div className="portal-more-section-label">My Account</div>
            <div className="portal-more-grid">
              {visibleAccountLinks.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `portal-more-tile${isActive ? ' active' : ''}`}
                  onClick={() => { triggerHaptic(); setMobileOpen(false); }}
                >
                  <span className="portal-more-tile-icon">{item.icon}</span>
                  <span className="portal-more-tile-label">{item.label}</span>
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      )}

      <PortalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
