/**
 * Canonical domain status constant lists shared across billing, AR, leasing, and maintenance.
 * Prevents subtle status drift from repeated inline string arrays.
 */

/** Invoice statuses that represent an open, collectible balance. */
export const OUTSTANDING_INVOICE_STATUSES = [
  'issued',
  'sent',
  'partially_paid',
  'overdue',
] as const;

/** Maintenance ticket statuses excluded from active/open queues and SLA timers. */
export const CLOSED_TICKET_STATUSES = [
  'completed',
  'closed',
  'cancelled',
] as const;

/** Lease statuses that occupy or hold a unit. */
export const ACTIVE_OR_CONFIRMED_STATUSES = [
  'active',
  'confirmed',
] as const;

/** Journal entry statuses included in posted GL balances. */
export const POSTED_JOURNAL_STATUSES = [
  'posted',
  'reversed',
] as const;
