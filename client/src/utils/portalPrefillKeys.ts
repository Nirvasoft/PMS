/**
 * Session/local storage keys used to carry company code & email from the
 * tenant PWA install landing page (`/portal/install`) into the login screen.
 * Kept separate from `PortalInstallPage.tsx` so `LoginPage` does not statically
 * bundle the lazy-loaded install page or `portal.css`.
 */
export const PORTAL_PREFILL_CODE_KEY = 'pms_portal_prefill_code';
export const PORTAL_PREFILL_EMAIL_KEY = 'pms_portal_prefill_email';
