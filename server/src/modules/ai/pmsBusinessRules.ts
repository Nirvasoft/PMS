import { hasUserPermission } from './pmsKnowledgeBase';

export interface PmsBusinessRuleTopic {
  id: string;
  title: string;
  permissions: string[];
  keywords: string[];
  content: string;
}

/**
 * Deep PMS business logic, formulas, and troubleshooting rules injected into Gemini
 * when relevant to the user's question.
 */
export const PMS_BUSINESS_RULES: PmsBusinessRuleTopic[] = [
  {
    id: 'billing-flow-and-troubleshooting',
    title: 'Billing Schedule, Review & Confirm, Run Billing & Proration Rules',
    permissions: ['billing-schedules.read', 'billing-invoices.read'],
    keywords: [
      'run billing', 'not generating', 'no invoice', 'prorate', 'prorated', 'already invoiced',
      'billing cycle', 'billing day', 'confirm', 'unconfirm', 'review', 'next billing date', 'temporary',
      'invoice မထွက်', 'မထွက်ဘူး', 'ကွန်ဖမ်း', 'အတည်ပြု', 'ပရိုရိတ်',
    ],
    content: [
      '- **Why Run Billing might skip a schedule**: Run Billing ONLY invoices schedules whose status is `confirmed` (NOT `active` or `paused`), whose `nextBillingDate <= As-Of Date`, and whose linked Lease (if any) is `active` and not deleted.',
      '- **Review & Confirm step**: Go to **Billing -> Schedules -> Review & Confirm**, pick the Bill Date, filter by Currency/Floor if needed, choose a Charge Category pill, verify Unit/Tenant/Amount, and click **Confirm** (either selected rows via checkboxes or **Confirm All**).',
      '- **After Run Billing**: Invoiced schedules automatically return from `confirmed` back to `active` and advance `nextBillingDate` by their billing cycle (`monthly` = 1 mo, `quarterly` = 3 mo, `semi_annual` = 6 mo, `tri_quarterly` = 9 mo, `annual` = 12 mo).',
      '- **Already Invoiced warning**: If an invoice line already exists for the same property + tenant + unit + charge type + period date, Review & Confirm flags it as `Already Invoiced` and Run Billing skips duplicate invoicing while advancing the next billing date.',
      '- **Temporary schedules**: Checking `Is Temporary` on New Schedule allows selecting any property tenant (even without an active lease) for ad-hoc charges.',
      '- **Billing Day**: Must be between 1 and 28 so every calendar month (including February) has a valid billing date.',
    ].join('\n'),
  },
  {
    id: 'currency-and-exchange-rate',
    title: 'Base Currency, Exchange Rates & Conversion Rules',
    permissions: ['currency-rate.read', 'company.read', 'billing-schedules.read', 'billing-invoices.read'],
    keywords: [
      'currency', 'base currency', 'exchange', 'rate', 'multiply', 'divide', 'mmk', 'usd', 'base amount',
      'ငွေကြေး', 'ငွေလဲနှုန်း', 'အခြေခံငွေကြေး',
    ],
    content: [
      '- Each Property configures its own **Base Currency** (e.g. MMK) and foreign exchange rates (e.g. USD) in **Organization -> Currency Setup**.',
      '- **Conversion formula**: If operator is `multiply`, `Base Amount = Amount * Rate`; if `divide`, `Base Amount = Amount / Rate`. Cross-currency display converts via two hops: `FromCurrency -> BaseCurrency -> ToCurrency`.',
      '- **Auto-binding**: Creating a **New Tenant** automatically pre-selects the property Base Currency. Creating a **Billing Schedule** binds Currency from the selected Unit (or Tenant/Property fallback) and shows read-only Base Amount.',
      '- **Rate snapshot**: Leases and generated Invoices store a snapshot of `currencyRate` at creation/billing time so historical invoices do not change when future exchange rates are updated.',
    ].join('\n'),
  },
  {
    id: 'meter-setup-and-records',
    title: 'Meter Setup, Meter Records Import & Billing Integration',
    permissions: ['meter.read', 'reports-meter-records.read'],
    keywords: [
      'meter', 'mepe', 'sub meter', 'ct meter', 'water meter', 'factor', 'unit lost', 'horse power',
      'meter record', 'template', 'excel', 'reading', 'detail', 'summary',
      'မီတာ', 'ရေမီတာ', 'မီးမီတာ', 'ဖတ်ချက်', 'တွက်နည်း',
    ],
    content: [
      '- **Meter Types**: `MEPE Meter`, `Sub Meter` (requires selecting a `Main Meter`), `CT Meter`, and `Water Meter`. Categories: `lighting`, `water`, `aircon`, `aircon_lighting`, `lighting_telenor`.',
      '- **Calculation**: Usage = `End Unit - Start Unit` (End Unit must be greater than Start Unit). Each Meter Setup links to a `Charge Type`, `Rate`, optional `Factor`, `Unit Lost %`, and `Maintenance Fee`.',
      '- **Monthly Workflow**: (1) Configure meters in **Billing -> Meter Setup**. (2) In **Property Detail -> Meter Records**, click **Export Template** for the target Bill Date to download pre-filled Excel rows. (3) Fill in Start/End Units & Dates and **Import Excel** — importing creates Meter Records and syncs billing schedules automatically. (4) View **Reports -> Meter Record Report** in **Detail** (per reading) or **Summary** (grouped totals) mode.',
    ].join('\n'),
  },
  {
    id: 'unit-status-and-lease-lifecycle',
    title: 'P-Unit Status Lifecycle & Lease Activation / Termination',
    permissions: ['unit.read', 'properties.read', 'leases.read'],
    keywords: [
      'unit status', 'available', 'occupied', 'reserved', 'maintenance', 'not for rent', 'bulk status',
      'activate', 'terminate', 'renew', 'handover', 'deposit', 'occupancy',
      'အခန်းအခြေအနေ', 'အခန်းလွတ်', 'စာချုပ်ဖျက်', 'သက်တမ်းတိုး',
    ],
    content: [
      '- **P-Unit Statuses**: `available` (vacant & ready to lease), `reserved` (held for prospective tenant), `occupied` (has active lease), `maintenance` (under repair), `not_for_rent` (excluded from leasing).',
      '- **Bulk Status Change**: In Property Detail -> P-Units (List view), checkboxes appear once you filter to `Available` or `Reserved` so you can safely toggle units between `Available` and `Reserved` without overriding `Occupied` leases.',
      '- **Lease Activation**: Activating a Draft lease marks the unit `occupied` and auto-creates recurring Billing Schedules (Rent + unit charges).',
      '- **Lease Termination / Cancellation**: Terminating a lease cancels future recurring schedules and releases the unit back to `available`.',
      '- **Dynamic P-Unit Counts**: Filtering by Tower, Floor, Unit Type, or Search dynamically recalculates Total, per-status counts, and Occupancy % across Floor Plan, List, and Grid views.',
    ].join('\n'),
  },
  {
    id: 'v6-erp-and-accounting',
    title: 'V6 ERP Accounting Integration & Troubleshooting',
    permissions: ['developer-integrations.read', 'billing-invoices.read', 'finance-journal.read'],
    keywords: [
      'v6', 'erp', 'push', 'accounting', 'gl account', 'department', 'cost center', 'sent', 'failed',
      'integration', 'journal', 'sync',
      'စာရင်းကိုင်', 'ချိတ်ဆက်', 'ပို့မရ',
    ],
    content: [
      '- **When V6 ERP Accounting Integration is Active** (configured under **Developer -> Integrations**): `GL Account`, `Department`, and `Cost Center` become mandatory on Charge Types, Billing Schedules, and Invoices.',
      '- **Send to V6 ERP**: On **Billing -> Invoices**, only invoices with status `issued` can be pushed to V6 ERP. Successfully pushed invoices automatically change status from `issued` to `sent`.',
      '- **Common V6 Push Failures**: (1) Missing Tenant Customer Code / GL mapping, (2) Missing Charge Type GL Account / Department / Cost Center, (3) V6 endpoint credentials or URL misconfigured under **Developer -> Integrations**.',
    ].join('\n'),
  },
  {
    id: 'permissions-scope-and-visibility',
    title: 'Permissions, Property Scope, Floor Scope & Feature Flags Troubleshooting',
    permissions: ['users.read', 'roles.read', 'departments.read', 'positions.read'],
    keywords: [
      'permission', 'role', 'menu missing', 'cannot see', 'hidden', 'access denied', '403',
      'property scope', 'floor scope', 'feature flag', 'module hidden', 'admin',
      'မီနူးမပေါ်', 'မမြင်ရ', 'ပါမစ်ရှင်', 'ဝင်မရ', 'ခွင့်ပြုချက်',
    ],
    content: [
      '- **4 layers control what a user can see and do**:',
      '  1. **Role Permissions** (**Administration -> Roles & Permissions**): e.g. `billing-invoices.read` shows Invoices menu; `billing-invoices.write` enables Create/Void/Run Billing buttons.',
      '  2. **Property Scope**: A role or user assignment can be restricted to specific Properties; unscoped roles see all company properties.',
      '  3. **Floor Scope**: Roles can be restricted to specific Floor numbers ("All Floors" picker in Roles & Permissions), limiting Units, Leases, and Stats to those floors.',
      '  4. **Company Feature Flags** (**Organization -> Company**): Entire modules (`leasingEnabled`, `crmEnabled`, `parkingEnabled`, `maintenanceEnabled`, `mallEnabled`, `condoEnabled`, `documentVaultEnabled`, `workflowEnabled`) can be turned On/Off per company.',
      '- **Admin / Super Admin roles** bypass module permission checks automatically.',
    ].join('\n'),
  },
  {
    id: 'mall-condo-portal',
    title: 'Shopping Mall, Condo & Tenant Portal Modules',
    permissions: [
      'mall-dashboard.read', 'mall-shops.read', 'mall-gto.read', 'mall-cam.read',
      'condo-meters.read', 'condo-funds.read', 'condo-meetings.read', 'condo-bylaws.read',
      'portal.read',
    ],
    keywords: [
      'mall', 'shopping mall', 'shop', 'brand', 'footfall', 'gtr', 'condo', 'smart meter', 'agm',
      'portal', 'tenant portal', 'resident', 'community', 'announcement', 'visitor', 'access card',
      'မောလ်', 'ကွန်ဒို', 'ပေါ်တယ်', 'ဧည့်သည်',
    ],
    content: [
      '- **Shopping Mall**: Manages Shop Directory, Brand Profiles, Gross Turnover (GTR) / sales submissions, and Footfall analytics (enable `mallEnabled` in Company settings).',
      '- **Condo**: Manages Condo-specific smart meter polling, resident directory, facilities booking, and community announcements (enable `condoEnabled`).',
      '- **Tenant Portal**: Self-service portal where tenants/residents log in to view their Invoices, Receipts, Maintenance Tickets, Visitor Passes, Access Cards, and Facility Bookings.',
    ].join('\n'),
  },
];

export function matchBusinessRules(
  query: string,
  userPermissions: string[],
  userRoles: string[],
  limit = 3,
): PmsBusinessRuleTopic[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored = PMS_BUSINESS_RULES
    .filter((topic) => hasUserPermission(userPermissions, userRoles, topic.permissions))
    .map((topic) => {
      let score = 0;
      for (const kw of topic.keywords) {
        if (q.includes(kw.toLowerCase())) score += 4;
      }
      return { topic, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.topic);

  return scored;
}
