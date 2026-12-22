/**
 * True only for Super Admin ("Super Admin" / "super_admin").
 *
 * 3-Tier Delegation Model:
 *   Super Admin (software seller) -> full bypass
 *   Customer Admin (delegated)    -> strictly filtered by permissions granted by Super Admin
 *   Staff Users                   -> strictly filtered by permissions granted by Customer Admin
 */
export function isAdminRole(roles: string[]): boolean {
  return isSuperAdminRole(roles);
}

/**
 * True only if any of the user's role names is Super Admin ("Super Admin" / "super_admin").
 */
export function isSuperAdminRole(roles: string[]): boolean {
  return roles.some((r) => r.toLowerCase().replace(/\s+/g, '_') === 'super_admin');
}
