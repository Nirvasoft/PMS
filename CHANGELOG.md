# Changelog

## v2.17.73 - 2027-01-03
- Improved Client: Eliminate 4 Vite INEFFECTIVE_DYNAMIC_IMPORT warnings via apiTagBridge & portalPrefillKeys

## v2.17.72 - 2027-01-03
- Changed P3: Split CSS & self-host Inter font, lazy-load ShopMapView, deduplicate backend/frontend helpers & add integration tests

## v2.17.71 - 2027-01-02
- Improved PMS: Replace Redis KEYS, fix N+1 queries, harden crons, queues, and client API calls

## v2.17.70 - 2027-01-02
- Fixed Security: Enforce multi-tenant isolation, RBAC guards, locks, and timezone fixes

## v2.17.69 - 2027-01-02
- Changed Arch: Complete E-3 DDL cleanup, E-2 service layer, E-1 monolith splits, and D-1 TS strictness

## v2.17.68 - 2027-01-02
- Changed Server: Extract shared utils and add tests

## v2.17.67 - 2027-01-02
- Fixed Security: Add SSRF, rate limits, and perf fixes

## v2.17.66 - 2026-12-31
- Fixed Security: Encrypt secrets and harden guards

## v2.17.65 - 2026-12-31
- Fixed Security: Harden auth, locks, and transactions

## v2.17.64 - 2026-12-28
- Added Portal: Refine portal UI and idle guard

## v2.17.63 - 2026-12-28
- Added Portal: Upgrade portal and admin pages

## v2.17.62 - 2026-12-28
- Added Portal: Shop profile and lock UI

## v2.17.61 - 2026-12-28
- Added Portal: Push enable banner in NotificationBell

## v2.17.60 - 2026-12-28
- Fixed Portal: Improve push permission and SW readiness

## v2.17.59 - 2026-12-27
- Added Portal: PWA app icon unread badge

## v2.17.58 - 2026-12-27
- Added Portal: Cross-platform haptics and clean push code

## v2.17.57 - 2026-12-27
- Added Portal: Push delivery diagnostics and simplify profile

## v2.17.56 - 2026-12-27
- Fixed Portal: Rotate stale VAPID push subscriptions

## v2.17.55 - 2026-12-27
- Added Portal: Admin push broadcast and DB VAPID storage

## v2.17.54 - 2026-12-27
- Added Portal: Custom unit picker sheet

## v2.17.53 - 2026-12-27
- Changed Portal: Refine unit switcher and safe-area viewport

## v2.17.52 - 2026-12-27
- Added Portal: Multi-unit switcher and theme-color sync

## v2.17.51 - 2026-12-27
- Added Auth,portal: Hide company code in portal login

## v2.17.50 - 2026-12-27
- Added Portal,tenant: Capacitor Android, install page, and email validation

## v2.17.49 - 2026-12-27
- Fixed Portal: Defer push prompt after PWA install

## v2.17.48 - 2026-12-26
- Changed Security: Unify lock screen form styles

## v2.17.47 - 2026-12-26
- Fixed Portal,roles: Refine haptics and super admin menu prefs

## v2.17.46 - 2026-12-26
- Fixed Portal: Improve PWA installability and haptics

## v2.17.45 - 2026-12-26
- Added Portal: Mobile haptic feedback

## v2.17.44 - 2026-12-26
- Fixed Portal,UI: Format slip amount and fix backup import

## v2.17.43 - 2026-12-26
- Added Security,server: Data backup and role preview

## v2.17.42 - 2026-12-25
- Changed AI: Move AI config card to Integrations

## v2.17.41 - 2026-12-25
- Improved Portal: Remove app monitor auto-polling

## v2.17.40 - 2026-12-25
- Added Portal,tenant: PWA app monitor and clean alert names

## v2.17.39 - 2026-12-25
- Fixed Portal: Display resident last name first

## v2.17.38 - 2026-12-25
- Changed Portal: Use solid mobile nav and fix padding

## v2.17.37 - 2026-12-25
- Added Portal,AR: Payment slips, utility chart, and search

## v2.17.36 - 2026-12-25
- Added Portal: Refine PWA install banner and icons

## v2.17.35 - 2026-12-25
- Added Portal: Install banner and refresh PWA icons

## v2.17.34 - 2026-12-24
- Fixed Portal: Ensure push_subscriptions table exists

## v2.17.33 - 2026-12-24
- Fixed Portal: Add PNG PWA icons and high-urgency push

## v2.17.32 - 2026-12-24
- Added Portal,UI: Mobile card tables and alert formatting

## v2.17.31 - 2026-12-24
- Added Portal: PWA web push notifications

## v2.17.30 - 2026-12-24
- Added Portal,tenant: Redesign portal and add portal access

## v2.17.29 - 2026-12-23
- Fixed Auth,property: MFA lock check and property scope

## v2.17.28 - 2026-12-23
- Added Security: Device lock and i18n

## v2.17.27 - 2026-12-22
- Added Security: Expand AI bot detection and current trace tag

## v2.17.26 - 2026-12-22
- Added Security: Automation signal detection

## v2.17.25 - 2026-12-22
- Fixed Auth: Prevent login hangs on redis timeout

## v2.17.24 - 2026-12-22
- Added Security: Timed lock and trace date range

## v2.17.23 - 2026-12-22
- Fixed Roles,search: Allow own-role edit and simplify search

## v2.17.22 - 2026-12-22
- Added Security: Enhance user trace map panel

## v2.17.21 - 2026-12-22
- Added Security: 3-tier permission delegation

## v2.17.20 - 2026-12-22
- Fixed Security: Exempt super admin from lockout

## v2.17.19 - 2026-12-22
- Fixed Auth: Use deviceInfo fingerprint on MFA login

## v2.17.18 - 2026-12-22
- Added Security,lease: User activity trace map

## v2.17.17 - 2026-12-21
- Added AR: Refine refunds and receipt drawer

## v2.17.16 - 2026-12-18
- Added AR,AP,UI: Modernize AR/AP tables, lease templates, and nav groups

## v2.17.15 - 2026-12-18
- Added Reports,lease: Charge type report, lease form template, and export toolbar

## v2.17.14 - 2026-12-17
- Fixed Security,billing,parking: Harden route guards, sanitization, and server sorting

## v2.17.13 - 2026-12-16
- Added Billing,parking: Column sorting, browser pagination, and UI polish

## v2.17.12 - 2026-12-16
- Added Billing,UI: Apply table settings and unified action bars across billing and admin pages

## v2.17.11 - 2026-12-16
- Added Parking,security: Parking table settings and live device limit enforcement

## v2.17.10 - 2026-12-16
- Added Crm: Redesign crm pages with table settings and fix ts errors

## v2.17.9 - 2026-12-16
- Added Billing: Billing period from-to on schedule confirm and roll dates on billing run
- Changed Billing: Align rental invoice notice recipient, subject, paragraph, date, and note
- Added Billing: Allow running billing with unconfirmed categories after separate-invoice confirmation
- Added Billing: Save manual invoices as draft with edit and issue actions
- Added Billing: Store schedule_type on billing schedules by creation source
- Changed Crm: Replace lead loi_details JSON with separate columns
- Changed Leases: Replace rental_agreement JSON with separate columns
- Fixed Billing: Meter due date, export speed, unbilled guard, and lighting sync
- Fixed Billing: Meter tenant round-trip, multi-meter billing, cycle, and re-import sync
- Fixed Meter-records: Unwrap excel cells, handle zero-usage and validation, and batch import queries

## v2.17.8 - 2026-12-15
- Added UI: Apply unified action bars and TableSettings across admin pages

## v2.17.7 - 2026-12-15
- Added Security,UI: Session lock screen, table settings, and user/tenant detail redesign

## v2.17.6 - 2026-12-15
- Added UI,auth: Sortable table headers and live password policy

## v2.17.5 - 2026-12-10
- Added Security: Admin MFA management, manual lock, and device rename

## v2.17.4 - 2026-12-10
- Added Security: Idle session guard and failed login alerts

## v2.17.3 - 2026-12-10
- Added Security: Company-wide device and audit scoping

## v2.17.2 - 2026-12-10
- Added Notifications,security: Redesign notification prefs and live device logout

## v2.17.1 - 2026-12-10
- Added Security: Enforce live ip policy and refine realtime alerts

## v2.17.0 - 2026-12-12
- Added Horizontal Menu Hub Pages with Sidebar Icons
- Added Charges Rate Bulk Update Tab
- Added Charge Type Search Modal for Invoices & Meters
- Added Occupied Unit Charge Schedules
- Added Version Footer on Auth Pages (`© 2026 · PMS 2.17.0`)
- Added Windows Server Full Deployment Guide PDF
- Changed Avatar Menu to Include My Tasks, Security & Notification Prefs
- Fixed Direct Activation Draft Schedule & TypeScript Errors

## v2.16.0 - 2026-12-05
- Added Switchable Horizontal Navbar Layout
- Added Global Live Record Search (Tenants, Leases, Invoices, Units, Users)
- Added Unified Auth Layout Across Sign-In & Auth Pages
- Added Invoice Detail Page Redesign
- Added Property Rental Rate Setup Tab & Unit Level
- Added AI Assistant Permission Gating
- Added Shared Lighting Meter Codes (`lt-0001`)
- Added Currency, NRC & KYC Support to Tenant Import
- Changed Runtime to Node.js 24 LTS & Compact Page Headers
- Fixed Monthly Postpaid Billing Schedules, Concurrent Leases & V6 Invoice Mapping

## v2.15.0 - 2026-11-28
- Added Meter Record Report
- Added Repeat Meter Import Schedule Sync
- Added Audit Log & User Activity Enhancements
- Changed Report Alerts to Clean Modal Notices
- Fixed Rent Charge Filtering & Meter Schedule Billing Date

## v2.14.0 - 2026-11-21
- Added Billing Schedule Review & Confirmation Step Before Run Billing
- Added Locked System Charge Categories (Rent, Deposit, Utility)
- Added Tri-Quarterly (9-Month) Billing Cycle
- Added Central Invoice, Lease, Tenant & Unit Reports
- Added Payment Voucher Detail & Edit Mode
- Changed Prefix Setup Layout & KYC Review Modal
- Fixed Stale-Chunk Route Errors, V6 Invoice Mapping & Profile Update

## v2.13.0 - 2026-11-14
- Added 3D Mall Map Custom Shapes & Bezier Curve Editor
- Added Public Leasing Enquiries & Map Photos
- Added Multi-Language Support
- Added Property Contact Channels & Per-Property Document Sequences
- Added Termination Penalty Configuration & Property-Scoped AR Aging
- Added V6 ERP Invoice Payload Mapping & Conditional Finance UI
- Fixed Auto-Reload on Stale Deploy Chunks & Lease Termination Schedules

## v2.12.0 - 2026-11-07
- Added Mall Floor Plan 12-Degree Tile Rotation
- Added Circle Ring Sector & Multi-Block Unit Tiles
- Changed Modal Box & Menu Structure
- Fixed Public QR Map Navigation, Invoices & Billing Schedules

## v2.11.0 - 2026-10-31
- Added Updates Across Mall, Finance, Billing, Leases, CRM & Parking
- Fixed Receipts, Payment Vouchers, AP Invoices & Finance Bugs

## v2.10.0 - 2026-10-24
- Added Payment Method Setup for Receipts & Payment Vouchers
- Added Department & Cost Center to Charge Types, Invoices & Journal Entries
- Added Mall Floor Plans & COA General Import
- Added Bulk Invoice Report Preview & Global Loading Indicator
- Changed Invoice List Performance with DB Indexes & Caching
- Fixed Startup Seeding Timeout, Prefix Setup & Next Billing Date Calculation

## v2.9.0 - 2026-10-17
- Added GL Department Centers & Cost Centers
- Added Business Cron Manager UI
- Added Fixed & Per-Sqft Unit Charge Calculation Types
- Added Meter Charge Type Link & Red-Border Form Validation
- Changed Admin Departments to Divisions & Standardized Page Headers
- Fixed General Import, Invoices, Properties & Parking Light Mode

## v2.8.0 - 2026-10-10
- Added General Import Module
- Added Invoice Second Reference Field
- Added API Keys & Contract Form Updates
- Fixed General Import, Invoices, Leases & Dashboard Bugs

## v2.7.0 - 2026-10-03
- Added Integration, Billing & Lease Enhancements
- Changed Billing, Company & New Lease Layouts
- Fixed Lead-to-Lease Conversion, Invoices & Light Mode Styling

## v2.6.0 - 2026-09-26
- Added Property-Scoped Tenants & Floor Setup Prefixes
- Added Receipts, Currency Setup & Role Updates
- Fixed Invoices, Tenant List, Floor Plan & Tower Bugs

## v2.5.0 - 2026-09-19
- Added Currency Support to Units & Tenants
- Fixed Image Uploads, Meter Export, Login, Billing & Deploy DB Issue

## v2.4.0 - 2026-09-12
- Added Meter Billing Records, Meter Setup History & Unit Charge History
- Added Billing Schedule Quantity & Assign Permissions
- Fixed Auth, Dashboard, Invoice List & Currency Bugs

## v2.3.0 - 2026-09-05
- Added Role Property & Floor Scoping
- Added Meter Reading Start Date & History
- Added Lease Import, Charge Categories & Unit Types
- Fixed Invoice/Lease Reports, Active Property Scoping & CRM Bugs

## v2.2.0 - 2026-08-29
- Added Common Bill Calculate Option on Units
- Added Meter Setup, Rental Agreements, Parking & Zone Updates
- Fixed Bulk Create, Floor Setup, Leases & Lead Pipeline Bugs

## v2.1.0 - 2026-08-22
- Added Collapsible Icon-Only Sidebar
- Added Tenant Father Name & NRC Fields
- Added Floor Setup, Meter Setup & Property Overview Updates
- Fixed Danger Button Styling, Myanmar Font Config & Invoice Report

## v2.0.0 - 2026-08-15
- Initial PMS v2 Production Release (`6a33a51`)
