import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAppSelector } from '../store';
import { isAdminRole } from '../utils/permissions';
import { getDefaultRoute } from '../utils/defaultRoute';
import { PageSkeleton } from './common/SkeletonLoaders';

export function isPortalOnlyUser(roles: string[], permissions: string[]): boolean {
  if (isAdminRole(roles)) return false;
  const hasPortalRole = roles.some((r) => {
    const norm = r.toLowerCase().replace(/\s+/g, '_');
    return norm === 'tenant' || norm === 'resident' || norm === 'portal_user';
  });
  const hasNonPortalPerm = permissions.some(
    (p) => !p.startsWith('portal.') && !p.startsWith('settings-'),
  );
  return (hasPortalRole || permissions.includes('portal.read')) && !hasNonPortalPerm;
}

export function ProtectedRoute() {
  const { isAuthenticated, isLoading, user } = useAppSelector((s) => s.auth);
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="page-content" style={{ padding: 24 }}>
        <PageSkeleton cards={4} rows={6} />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Force password change — redirect to security settings if not already there
  if (user?.mustChangePassword && location.pathname !== '/settings/security') {
    return <Navigate to="/settings/security" replace />;
  }

  return <Outlet />;
}

/**
 * Blocks portal-only users (tenants/residents with no staff permissions) from
 * mounting staff/admin shell pages like /dashboard, /hub/*, or /admin/*.
 */
export function RequireStaffAccess() {
  const { user } = useAppSelector((s) => s.auth);
  if (isPortalOnlyUser(user?.roles ?? [], user?.permissions ?? [])) {
    return <Navigate to="/portal" replace />;
  }
  return <Outlet />;
}

export function PublicRoute() {
  const { isAuthenticated, user } = useAppSelector((s) => s.auth);
  if (isAuthenticated) {
    return <Navigate to={getDefaultRoute(user?.permissions ?? [], user?.roles ?? [])} replace />;
  }
  return <Outlet />;
}

/**
 * Route-level permission guard. Wraps a group of <Route> children.
 * If the user lacks the required permission(s), shows an Access Denied page.
 *
 * Usage in App.tsx:
 *   <Route element={<RequirePermission permission="users.read" />}>
 *     <Route path="/admin/users" element={<UsersPage />} />
 *   </Route>
 */
export function RequirePermission({
  permission,
  requireAll = false,
  portalFallback,
  allowWhenMustChangePassword = false,
}: {
  permission: string | string[];
  requireAll?: boolean;
  portalFallback?: string;
  allowWhenMustChangePassword?: boolean;
}) {
  const user = useAppSelector((s) => s.auth.user);
  const permissions = user?.permissions ?? [];
  const roles = user?.roles ?? [];
  const perms = Array.isArray(permission) ? permission : [permission];

  // Unblock forced password-change flow so users lacking settings-security.read
  // are never trapped in an Access Denied / redirect deadlock.
  if (allowWhenMustChangePassword && user?.mustChangePassword) {
    return <Outlet />;
  }

  if (portalFallback && isPortalOnlyUser(roles, permissions)) {
    return <Navigate to={portalFallback} replace />;
  }

  // Admin / Super Admin bypass all permission checks.
  const hasAccess = isAdminRole(roles) || (requireAll
    ? perms.every((p) => permissions.includes(p))
    : perms.some((p) => permissions.includes(p)));

  if (!hasAccess) {
    return (
      <div className="page-content">
        <div className="info-card" style={{ textAlign: 'center', padding: 60 }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>🚫</div>
          <h2>Access Denied</h2>
          <p className="text-muted">You don't have permission to access this page.</p>
          <p className="text-small text-muted" style={{ marginTop: 8 }}>
            Required: <code>{perms.join(', ')}</code>
          </p>
        </div>
      </div>
    );
  }

  return <Outlet />;
}

/**
 * Route-level Super Admin guard. Strictly restricts access to Super Admin users only.
 */
export function RequireSuperAdmin() {
  const roles = useAppSelector((s) => s.auth.user?.roles ?? []);
  if (!isAdminRole(roles)) {
    return (
      <div className="page-content">
        <div className="info-card" style={{ textAlign: 'center', padding: 60 }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>🚫</div>
          <h2>Access Denied</h2>
          <p className="text-muted">Only Super Admin can access this page.</p>
        </div>
      </div>
    );
  }
  return <Outlet />;
}
