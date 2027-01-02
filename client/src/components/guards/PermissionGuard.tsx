import type { ReactNode } from 'react';
import { useAppSelector } from '../../store';
import { isAdminRole } from '../../utils/permissions';
import { useSuperAdminHiddenPerms } from '../../utils/superAdminMenuPrefs';
import { useRolePreview } from '../../utils/rolePreview';
import './PermissionGuard.css';

interface PermissionGuardProps {
  permission: string | string[];
  requireAll?: boolean;
  fallback?: ReactNode;
  /**
   * When true, denied content is removed from the tree entirely (old behavior) —
   * used for sidebar nav items/sections, where an inaccessible module should
   * disappear rather than sit around disabled. Defaults to false: denied content
   * stays visible but disabled with a "not-allowed" cursor and a tooltip, which is
   * what every action-button usage (Save/Create/Edit/Delete/etc.) wants, so a user
   * can see the control exists without being able to trigger it.
   */
  hideWhenDenied?: boolean;
  children: ReactNode;
}

const DENIED_TITLE = 'Permission required';

/**
 * Component that conditionally renders children based on user permissions.
 * Usage:
 *   <PermissionGuard permission="users.create">
 *     <CreateUserButton />
 *   </PermissionGuard>
 * By default, a denied action stays visible but disabled (not-allowed cursor +
 * title tooltip). Pass `hideWhenDenied` to remove it from the tree instead (nav items).
 */
const EMPTY_STRING_ARRAY: string[] = [];

export function PermissionGuard({
  permission,
  requireAll = false,
  fallback = null,
  hideWhenDenied = false,
  children,
}: PermissionGuardProps) {
  const userId = useAppSelector((state) => state.auth.user?.id);
  const permissions = useAppSelector((state) => state.auth.user?.permissions ?? EMPTY_STRING_ARRAY);
  const roles = useAppSelector((state) => state.auth.user?.roles ?? EMPTY_STRING_ARRAY);
  const superAdminHiddenPerms = useSuperAdminHiddenPerms(userId);
  const rolePreview = useRolePreview();
  const perms = Array.isArray(permission) ? permission : [permission];
  const isSuperAdmin = isAdminRole(roles);

  let hasAccess: boolean;
  if (isSuperAdmin && rolePreview) {
    // Super Admin "Preview As Role" mode: evaluate strictly against the previewed role's permissions
    hasAccess = requireAll
      ? perms.every((p) => rolePreview.permissions.includes(p))
      : perms.some((p) => rolePreview.permissions.includes(p));
  } else if (isSuperAdmin) {
    // For Super Admin nav items (hideWhenDenied), respect their personal Show/Hide preferences
    // configured in Roles & Permissions -> Super Admin. Action buttons stay always enabled.
    const isHiddenBySuperAdminPrefs =
      hideWhenDenied &&
      superAdminHiddenPerms.size > 0 &&
      (requireAll
        ? perms.some((p) => superAdminHiddenPerms.has(p))
        : perms.every((p) => superAdminHiddenPerms.has(p)));
    hasAccess = !isHiddenBySuperAdminPrefs;
  } else {
    hasAccess = requireAll
      ? perms.every((p) => permissions.includes(p))
      : perms.some((p) => permissions.includes(p));
  }

  if (hasAccess) return <>{children}</>;
  if (hideWhenDenied) return <>{fallback}</>;

  // Wrap (rather than clone) so this works regardless of whether children is a
  // single button or a whole group of them: the inner layer blocks all pointer
  // events so nothing inside is clickable, and the outer layer actually owns a
  // paintable box (not display:contents — a boxless element can't be hit-tested,
  // so its cursor/title would never fire) that the browser hit-tests against
  // once the inner layer stops intercepting, which is what shows the
  // not-allowed cursor and the title tooltip on hover.
  return (
    <span className="perm-denied-wrap" title={DENIED_TITLE}>
      <span className="perm-denied-inner" aria-disabled="true" inert={true}>
        {children}
      </span>
    </span>
  );
}

/**
 * Hook to check if the current user has a specific permission.
 * Usage:
 *   const canCreateUser = usePermission('users.create');
 */
export function usePermission(permission: string | string[], requireAll = false): boolean {
  const permissions = useAppSelector((state) => state.auth.user?.permissions ?? []);
  const roles = useAppSelector((state) => state.auth.user?.roles ?? []);
  const rolePreview = useRolePreview();
  const perms = Array.isArray(permission) ? permission : [permission];
  const isSuperAdmin = isAdminRole(roles);
  if (isSuperAdmin && rolePreview) {
    return requireAll
      ? perms.every((p) => rolePreview.permissions.includes(p))
      : perms.some((p) => rolePreview.permissions.includes(p));
  }
  return isSuperAdmin || (requireAll
    ? perms.every((p) => permissions.includes(p))
    : perms.some((p) => permissions.includes(p)));
}
