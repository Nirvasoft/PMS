import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAppSelector } from '../store';
import { useSendActivityTraceBatchMutation } from '../store/api/authApi';
import { getDeviceFingerprint } from '../utils/deviceFingerprint';
import { detectAutomationSignals } from '../utils/automationDetector';

interface QueuedTraceEvent {
  eventType: 'page_view' | 'search' | 'click' | 'form_submit';
  module?: string;
  path: string;
  label: string;
  detail?: Record<string, unknown>;
  timestamp: string;
}

const SENSITIVE_FIELD_RE = /pass|pwd|secret|token|otp|pin|cvv|card|mfa|code/i;
const FLUSH_INTERVAL_MS = 5_000;
const SEARCH_DEBOUNCE_MS = 800;
const MAX_BATCH_SIZE = 20;

const PAGE_LABELS: Array<[RegExp, string, string]> = [
  [/^\/dashboard$/, 'Dashboard', 'Dashboard'],
  [/^\/admin\/properties\/create/, 'Create Property Form', 'Properties'],
  [/^\/admin\/properties\/[^/]+/, 'Property Detail', 'Properties'],
  [/^\/admin\/properties/, 'Properties List', 'Properties'],
  [/^\/admin\/tenants\/create/, 'Create Tenant Form', 'Tenants'],
  [/^\/admin\/tenants\/[^/]+/, 'Tenant Detail', 'Tenants'],
  [/^\/admin\/tenants/, 'Tenants List', 'Tenants'],
  [/^\/admin\/leases\/create/, 'Create Lease Form', 'Leases'],
  [/^\/admin\/leases\/[^/]+/, 'Lease Detail', 'Leases'],
  [/^\/admin\/leases/, 'Leases List', 'Leases'],
  [/^\/admin\/billing\/invoices\/create/, 'Create Invoice Form', 'Billing'],
  [/^\/admin\/billing\/invoices\/[^/]+/, 'Invoice Detail', 'Billing'],
  [/^\/admin\/billing\/invoices/, 'Invoices List', 'Billing'],
  [/^\/admin\/billing\/schedules/, 'Billing Schedules', 'Billing'],
  [/^\/admin\/billing\/meter-records/, 'Meter Records', 'Billing'],
  [/^\/admin\/ar\/receipts/, 'Receipts', 'Receivables (AR)'],
  [/^\/admin\/ar\/refunds/, 'Refund Requests', 'Receivables (AR)'],
  [/^\/admin\/ar\/credits/, 'Tenant Credits', 'Receivables (AR)'],
  [/^\/admin\/ar\/collections/, 'Collections', 'Receivables (AR)'],
  [/^\/admin\/ar\/aging/, 'Aging Report', 'Receivables (AR)'],
  [/^\/admin\/ar\/statements/, 'Statements', 'Receivables (AR)'],
  [/^\/admin\/ap\//, 'Accounts Payable', 'Payables (AP)'],
  [/^\/admin\/gl\//, 'General Ledger', 'General Ledger'],
  [/^\/admin\/mall\/shops/, 'Shop Directory', 'Shopping Mall'],
  [/^\/admin\/users/, 'User Management', 'Users'],
  [/^\/admin\/roles/, 'Roles & Permissions', 'Roles'],
  [/^\/reports\//, 'Reports', 'Reports'],
  [/^\/documents/, 'Document Vault', 'Documents'],
  [/^\/settings\/security/, 'Security Settings', 'Security'],
  [/^\/settings\/notifications/, 'Notification Preferences', 'Security'],
];

function resolvePageInfo(pathname: string): { label: string; module: string } {
  for (const [re, label, module] of PAGE_LABELS) {
    if (re.test(pathname)) return { label, module };
  }
  const clean = pathname.replace(/^\/admin\//, '').replace(/^\/+/, '');
  const seg = (clean.split('/')[0] || 'home').replace(/[-_]/g, ' ');
  const cap = seg.charAt(0).toUpperCase() + seg.slice(1);
  return { label: cap, module: cap };
}

function getCleanText(el: HTMLElement | null): string {
  if (!el) return '';
  const aria = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
  const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  const picked = text || aria;
  return picked.slice(0, 80);
}

/**
 * Lightweight, privacy-safe, batched user activity tracer.
 * Records page visits, debounced searches, button/tab clicks, and form submissions,
 * flushing in a single compact batch every 5 seconds with zero UI lag.
 */
export function ActivityTracer() {
  const location = useLocation();
  const isAuthenticated = useAppSelector((s) => s.auth.isAuthenticated);
  const accessToken = useAppSelector((s) => s.auth.accessToken);
  const [sendActivityTraceBatch] = useSendActivityTraceBatchMutation();

  const queueRef = useRef<QueuedTraceEvent[]>([]);
  const tokenRef = useRef<string | null>(accessToken);
  const pathRef = useRef<string>(location.pathname);
  const lastClickRef = useRef<{ key: string; ts: number }>({ key: '', ts: 0 });
  const recentTimestampsRef = useRef<number[]>([]);
  const searchTimersRef = useRef<Map<HTMLInputElement, number>>(new Map());

  tokenRef.current = accessToken;
  pathRef.current = location.pathname;

  const flush = (useKeepalive = false) => {
    const token = tokenRef.current;
    if (!token || queueRef.current.length === 0) return;
    const batch = queueRef.current.splice(0, 50);
    const deviceFingerprint = getDeviceFingerprint();
    if (!useKeepalive) {
      // Use central RTK Query client so 401 token refresh, 423 lock, and 403 IP-block apply consistently
      void sendActivityTraceBatch({ deviceFingerprint, events: batch }).unwrap().catch(() => {});
      return;
    }
    // Page-unload keepalive beacon requires raw fetch with keepalive:true
    void fetch('/api/v1/auth/activity-trace/batch', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${token}`,
        'X-Device-Fingerprint': deviceFingerprint,
      },
      body: JSON.stringify({ deviceFingerprint, events: batch }),
      keepalive: true,
    }).catch(() => {
      // Silently drop telemetry on network error — never disrupt the user
    });
  };

  const enqueue = (ev: Omit<QueuedTraceEvent, 'timestamp'>, extraSignals?: string[]) => {
    if (!tokenRef.current) return;
    const nowMs = Date.now();
    // Detect inhuman burst speed (>= 12 tracked actions within 2 seconds)
    const recent = recentTimestampsRef.current.filter((t) => nowMs - t <= 2000);
    recent.push(nowMs);
    recentTimestampsRef.current = recent;

    const baseSignals = detectAutomationSignals();
    const combined = new Set<string>(baseSignals);
    if (extraSignals) {
      for (const s of extraSignals) combined.add(s);
    }
    if (recent.length >= 12) {
      combined.add('burst_speed');
    }

    const detail = combined.size > 0
      ? { ...(ev.detail || {}), automationSuspected: true, automationSignals: Array.from(combined) }
      : ev.detail;

    queueRef.current.push({
      ...ev,
      detail,
      timestamp: new Date(nowMs).toISOString(),
    });
    if (queueRef.current.length >= MAX_BATCH_SIZE) {
      flush(false);
    }
  };

  // 1. Track route / page navigation
  useEffect(() => {
    if (!isAuthenticated || !accessToken) return;
    const { label, module } = resolvePageInfo(location.pathname);
    enqueue({
      eventType: 'page_view',
      module,
      path: location.pathname,
      label: `Opened ${label}`,
      detail: { pathname: location.pathname, search: location.search || undefined },
    });
  }, [isAuthenticated, accessToken, location.pathname]);

  // 2. Track clicks, debounced searches, form submits + periodic 5s flush
  useEffect(() => {
    if (!isAuthenticated || !accessToken) return;

    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const clickable = target.closest('button, a, [role="button"], [role="tab"]') as HTMLElement | null;
      if (!clickable) return;

      const text = getCleanText(clickable);
      if (!text || text.length < 2) return;

      const dedupeKey = `${pathRef.current}|${text}`;
      const now = Date.now();
      if (lastClickRef.current.key === dedupeKey && now - lastClickRef.current.ts < 600) {
        return;
      }
      lastClickRef.current = { key: dedupeKey, ts: now };

      const { module } = resolvePageInfo(pathRef.current);
      const tag = clickable.tagName.toLowerCase();
      const role = clickable.getAttribute('role');
      const verb = role === 'tab' ? 'Switched tab' : tag === 'a' ? 'Clicked link' : 'Clicked';
      enqueue(
        {
          eventType: 'click',
          module,
          path: pathRef.current,
          label: `${verb} "${text}"`,
          detail: { element: role || tag, text },
        },
        e.isTrusted === false ? ['untrusted_click'] : undefined,
      );
    };

    const onInput = (e: Event) => {
      const el = e.target as HTMLInputElement | null;
      if (!el || el.tagName !== 'INPUT') return;
      const type = (el.type || 'text').toLowerCase();
      if (type === 'password' || type === 'hidden' || type === 'checkbox' || type === 'radio') return;

      const attrs = `${el.name || ''} ${el.id || ''} ${el.placeholder || ''} ${el.getAttribute('aria-label') || ''}`;
      if (SENSITIVE_FIELD_RE.test(attrs)) return;

      const isSearch =
        type === 'search' ||
        /search|filter|find/i.test(`${el.placeholder || ''} ${el.getAttribute('aria-label') || ''} ${el.className || ''}`);
      if (!isSearch) return;

      const prevTimer = searchTimersRef.current.get(el);
      if (prevTimer) window.clearTimeout(prevTimer);

      const timer = window.setTimeout(() => {
        searchTimersRef.current.delete(el);
        const q = (el.value || '').trim();
        if (!q || q.length < 2) return;
        const { module, label: pageLabel } = resolvePageInfo(pathRef.current);
        enqueue({
          eventType: 'search',
          module,
          path: pathRef.current,
          label: `Searched "${q.slice(0, 60)}"`,
          detail: { query: q.slice(0, 100), page: pageLabel },
        });
      }, SEARCH_DEBOUNCE_MS);
      searchTimersRef.current.set(el, timer);
    };

    const onSubmit = (e: Event) => {
      const form = e.target as HTMLFormElement | null;
      if (!form || form.tagName !== 'FORM') return;
      const heading =
        form.closest('[role="dialog"]')?.querySelector('h2, h3')?.textContent?.trim() ||
        form.querySelector('h2, h3')?.textContent?.trim() ||
        form.getAttribute('aria-label') ||
        '';
      const { module, label: pageLabel } = resolvePageInfo(pathRef.current);
      const formTitle = heading || pageLabel;
      enqueue({
        eventType: 'form_submit',
        module,
        path: pathRef.current,
        label: `Submitted form: ${formTitle.slice(0, 80)}`,
        detail: { form: formTitle.slice(0, 100) },
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush(true);
    };
    const onBeforeUnload = () => flush(true);

    document.addEventListener('click', onClick, true);
    document.addEventListener('input', onInput, true);
    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    const interval = window.setInterval(() => flush(false), FLUSH_INTERVAL_MS);

    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('submit', onSubmit, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.clearInterval(interval);
      searchTimersRef.current.forEach((t) => window.clearTimeout(t));
      searchTimersRef.current.clear();
      flush(true);
    };
  }, [isAuthenticated, accessToken]);

  return null;
}
