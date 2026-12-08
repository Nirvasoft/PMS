# PRODUCT DEVELOPMENT SPECIFICATION — Property Management System (PMS)

**Version:** `2.17.0`  
**Prepared:** May 15, 2026 · **Last Updated:** December 8, 2026  
**Tech Stack:** Node.js 24 LTS | Express 5 | Prisma 6 | PostgreSQL 16 | Redis 7 | React 19 | Vite 8  
**Scope:** 6 Phases · 39 Backend Domain Modules · 207 Database Models · 194 Web Routes

> **Document Note:** This specification has been updated from the initial `v1.0` blueprint (May 15, 2026) to reflect the live `v2.17.0` production implementation across `server/`, `client/`, `prisma/`, `.do/`, and `deploy/`. All tables have been placed inline under their respective sections for readability.

## Document Revision History

| Version | Date | Summary of Changes |
|---|---|---|
| `1.0` | May 15, 2026 | Initial 6-phase Product Development Specification blueprint. |
| `2.17.0` | December 8, 2026 | Aligned full specification with production codebase: upgraded runtime to **Node.js 24 LTS**, **Express 5.1**, **React 19.2**, **Vite 8**, **PostgreSQL 16** (207 Prisma models + 3 auto-ensured audit/blob tables), **DigitalOcean App Platform & Spaces**, **Dual-Tier Background Jobs** (12 DB-managed `CronManager` jobs + 10 in-memory workers), **4-Layer Authorization** (13 Feature Flags + RBAC + Property/Floor Scoping + Portal Isolation), **Per-Company Gemini AI Assistant**, **Rental Rate Setup & Bulk Charges Rate Update**, **Postpaid Billing & Strict Invoice Types**, **Shared Lighting Meters (`LT-0001`)**, **V6 ERP & 11 Enterprise Connectors**, **Horizontal Navbar Menu Hubs**, and **Standardized GL-Style Searchable Browse Modals (`ChargeTypeBrowser` & `TenantBrowser`)**. |

---

# 1. Executive Summary

This document defines the full-scope Product Development Specification for the multi-tenant, cloud-ready **Property Management System (PMS)**. The platform serves commercial and residential real estate operators — including office towers, shopping malls, residential condominiums, mixed-use developments, and multi-property portfolios.

Built on a **Node.js 24 LTS (Express 5)** backend with **Prisma ORM 6**, **PostgreSQL 16**, **Redis 7**, and a **React 19 + Vite 8** frontend, the PMS was architected across six progressive development phases. As of **Version 2.17.0 (December 8, 2026)**, the complete web platform across Phases 1 through 6 is implemented and operational in production, while dedicated React Native mobile apps remain on the post-web roadmap (served in the interim via the responsive Tenant/Resident Portal SPA).

## 1.1 Production Platform Footprint (`v2.17.0`)

| Dimension | Live Implementation Footprint | Reference |
|---|---|---|
| **Application Version** | `2.17.0` (Server & Client synchronized) | `client/package.json` |
| **Backend Domain Modules** | `39` modular Express routers under `/api/v1/*` | `server/src/index.ts` |
| **Database Schema** | `207` Prisma models (`6,218` lines) + `3` auto-ensured tables (`rental_rate_setup_history`, `charge_rate_update_history`, `unit_photo_blobs`) | `server/prisma/schema.prisma` |
| **Frontend API Slices** | `38` RTK Query API slices with unified auth & property context | `client/src/store/api/` |
| **Frontend Routes** | `194` React Router v7 routes (Admin, Tenant Portal, Public Mall, Shared Docs) | `client/src/App.tsx` |
| **Scheduled Automation** | `12` DB-managed `CronManager` jobs + `10` lightweight in-memory workers | `server/src/common/cronManager.service.ts` |
| **External Integrations** | `11` connector types (incl. V6 ERP), `30` webhook events, `15` API key scopes | `server/src/modules/integrations/` |
| **Company Feature Flags** | `13` toggleable per-company module flags with 30-second cache | `server/src/common/featureFlags.ts` |

---

# 2. Product Goals & Objectives

## 2.1 Primary Goals

- Centralize all property operations — portfolio structure, leasing, utility metering, billing, double-entry accounting, maintenance, and tenant self-service — into one cohesive platform.
- Provide a configurable, multi-company, multi-branch, multi-property, and floor-scoped architecture suited to large portfolio operators.
- Deliver fast, accessible, dark/light-themed web experiences for operations teams, finance teams, management, and tenants/residents, with a clear path to purpose-built native mobile applications.
- Enable data-driven decision-making through customizable KPI dashboards, operational & financial reports, BI anomaly detection, and a permission-gated, multilingual (EN/MY/TH) **Google Gemini AI Assistant**.
- Support bi-directional enterprise integrations with ERP/accounting systems (including **V6 ERP**, SAP, NetSuite, Dynamics 365, QuickBooks, Xero), payment gateways (Stripe, PayTabs), e-signature platforms (DocuSign, Adobe Sign), Google Calendar, smart meters, RFID, and BMS/BACnet.

## 2.2 Non-Goals (Out of Scope)

- Public property listing marketplace / MLS portal syndication.
- Construction project management or BIM integration.
- Full Human Resources or Payroll processing.
- Low-level IoT device firmware flashing or hardware provisioning.

---

# 3. Technology Stack

The platform uses a clean, containerized Node.js + React + PostgreSQL stack deployed to **DigitalOcean App Platform (`sgp1`)** via multi-stage Docker images, with local Docker Compose support and on-premise deployment bundles (`deploy/windows` and `deploy/tomcat`).

| Layer | Technology | Package / Tool | Purpose |
|---|---|---|---|
| **Frontend Web** | React `19.2.6` | Vite `8.0.12`, TypeScript `~6.0.2`, React Router `7.15.1` | Admin SPA, Tenant/Resident Portal, Public Mall Wayfinding (`194` routes) |
| **UI & Styling** | Custom CSS Design System | CSS Custom Properties (`index.css`), `lucide-react 1.16.0`, `react-hot-toast 2.6.0` | Deep Forest Dark (default) & High-Contrast Light themes, Horizontal/Sidebar layouts, GL-style Portal Lookup Modals |
| **Data Visualization** | Recharts & Flow/Grid | `recharts 3.8.1`, `@xyflow/react 12.10.2`, `react-grid-layout 2.2.4` | Executive BI charts, visual workflow designer, drag-and-drop KPI dashboards |
| **State & API Cache** | Redux Toolkit `2.11.2` | RTK Query (`38` slices), `react-redux 9.2.6` | Global state, normalized API caching, automatic JWT refresh & `X-Property-Id` injection |
| **Mobile (Roadmap)** | Responsive Web Portal (Live) / React Native (Planned) | Expo / React Navigation (planned) | Currently served via mobile-responsive Tenant Portal SPA; 4 native apps on post-web roadmap |
| **Backend Runtime** | Node.js `24.x` LTS | `node:24-slim` (`--max-old-space-size=1536`), Express `5.1.0`, TypeScript `5.8.3`, Zod `3.25.11` | Modular REST APIs (`39` domain modules), strict schema validation |
| **ORM & Database** | PostgreSQL `16` | Prisma ORM `6.8.2` (`207` models + RLS) | Multi-tenant relational persistence, Row-Level Security (`app.current_company_id`), transactional integrity |
| **Cache & Rate Limit** | Redis `7` | `ioredis 5.6.1`, `express-rate-limit 7.5.0`, `rate-limit-redis` | Distributed caching, auth/API rate limiting (graceful fallback when Redis is optional) |
| **Background Jobs** | Dual-Tier Scheduler | `node-cron 4.2.1`, DB-managed `CronManager` (`12` jobs) + `10` in-memory workers | Pool-safe scheduled billing, penalties, escalations, PM tasks, webhook retries, notifications |
| **Real-Time** | WebSockets | Socket.IO `4.8.3` (`socket.io-client 4.8.3`) | Authenticated `user:{id}` and `company:{id}` live notification & status broadcasts |
| **Search** | PostgreSQL Live Search | `/api/v1/search` + server-side debounced queries | Global record search across tenants, units, leases, invoices, properties, and work orders |
| **Documents & Media** | DigitalOcean Spaces (S3) / Local FS | `@aws-sdk/client-s3 3.1053.0`, Puppeteer `25.0.4` + Chromium, Handlebars `4.7.9`, ExcelJS `4.4.0`, Sharp `0.34.5`, QRCode `1.5.4`, Multer `2.1.0` | PDF invoices/leases, Excel imports/exports, SHA-256 checksums, 1-hour pre-signed URLs, PostgreSQL `unit_photo_blobs` floor-plan hydration |
| **Auth & Security** | Custom Zero-Trust Auth | `jsonwebtoken 9.0.2`, `bcryptjs 3.0.2`, `otplib 12.0.1`, `helmet 8.1.0`, `ua-parser-js` | JWT (15m access / 1d–30d refresh), TOTP MFA, Enterprise SSO, `pms_sk_*` API keys (`15` scopes), device tracking, IP policies, HIBP breach check, AES secret encryption |
| **AI Assistant** | Google Gemini API | `gemini-flash-lite-latest` (per-company encrypted API key) | Multilingual (EN/MY/TH) conversational assistant with live PMS tool calling & permission gating |
| **Email & Comms** | SMTP / Messaging | Nodemailer / SMTP (`SMTP_*`), Socket.IO in-app, webhook adapters | Transactional emails, scheduled broadcasts, reminder queues |
| **Payments** | Stripe & PayTabs | `stripe 22.4.0` + signature-verified webhooks | Online tenant payments and automated receipt reconciliation |
| **Cloud & On-Prem Deploy** | DigitalOcean App Platform + Docker | Multi-stage Dockerfile (`node:24-slim` + Chromium + Noto/CJK fonts), `.do/app.yaml`, Managed PG 16, `deploy/windows`, `deploy/tomcat` | Cloud CI/CD (`sgp1`), static SPA edge hosting, and Windows/Tomcat on-premise deployment |
| **Observability** | Winston `3.17.0` | Structured JSON/console logs, Prisma slow-query alerts, `/api/v1/health`, Cron/Webhook/ERP sync logs | Application health, error diagnostics, audit & integration tracking |

---

# 4. System Architecture Overview

## 4.1 Architecture Pattern

The system adopts a **Modular Monolith** engineered for operational simplicity, ACID transactional consistency, and clear domain boundaries:

- **39 Domain Modules:** Each business domain (Auth, Properties, Units, Tenants, Leases, Billing, AR, AP, GL, Maintenance, Mall, Condo, Integrations, AI, etc.) is organized under `server/src/modules/<domain>` with dedicated Express routes, Zod validators, services, and Prisma queries.
- **Dual-Tier Background Automation:** Rather than introducing heavy external broker infrastructure early, scheduled workloads are split to protect the PostgreSQL connection pool:
  - **Tier 1 (`CronManager`):** 12 daily/monthly DB-managed business jobs (`billing.daily`, `billing.penalty_check`, `billing.overdue_transition`, `leases.escalation`, `leases.renewal`, `maintenance.pm_generator`, `maintenance.facility_alert`, `mall.cam_billing`, `mall.gto_reminder`, `system.document_expiry`, `system.kyc_expiry`, `parking.pass_expiry`) with configurable cron expressions, timezone (`Asia/Yangon` default), execution logs, and manual triggers via `/api/v1/developer/cron-jobs`.
  - **Tier 2 (In-Memory Workers):** 10 lightweight high-frequency workers (Workflow SLA & Delay Resume, Maintenance SLA & Ticket Lifecycle, Housekeeping Task Generator, Mall Footfall Sync, Condo Smart Meter Polling, Outbound Webhook Retry Queue, Permission Override Expiry, Notification Queue/Scheduled Dispatch, and CRM Viewing Reminders) running without DB log bloat.
- **Real-Time Layer:** Socket.IO mounted on `/socket.io` validates JWT tokens during handshake and joins clients automatically into isolated `user:{userId}` and `company:{companyId}` rooms.

## 4.2 Multi-Tenancy Strategy & Four-Layer Authorization

Data isolation is enforced using defense-in-depth across PostgreSQL and Express middleware:

- **PostgreSQL Row-Level Security (RLS):** Every authenticated request executes `tenantContextMiddleware`, binding the PostgreSQL session variable `app.current_company_id` from the verified JWT or `pms_sk_*` API key. Unauthenticated requests leave the session variable unset so RLS-protected tables return zero rows. Service queries also include explicit `companyId` filters, and background cron jobs iterate companies with `setTenantContext(company.id)` and `RESET app.current_company_id` in `finally`.
- **Company Provisioning:** New companies are created transactionally via `POST /api/v1/admin/companies/provision`, bootstrapping default roles, departments, password policies, sequence definitions, and the initial admin user. Users sign in with company code + email + password (company code auto-fills and hides automatically in single-company deployments).
- **Four-Layer Authorization Model:**
  1. **Company Feature Flags (`featureFlags.ts`):** `13` toggleable per-company module flags cached for 30s (`leasingEnabled`, `workflowEnabled`, `documentVaultEnabled`, `crmEnabled`, `parkingEnabled`, `maintenanceEnabled`, `facilityEnabled`, `inventoryEnabled`, `housekeepingEnabled`, `securityEnabled`, `notificationsAdminEnabled`, `mallModuleEnabled`, `condoModuleEnabled`). Disabled modules return `403`.
  2. **RBAC + Time-Bound Permission Overrides (`roleGuard.ts`):** Granular `requirePermission` checks across role templates plus per-user grant/revoke overrides automatically cleaned up by `permissionOverrideExpiry.job`.
  3. **Property & Floor Scoping (`propertyAccessGuard.ts`):** Combines `user_roles.property_id`, role-level `role_properties`, and floor-level `role_floors` (`getUserFloorScope`). Admin / Super Admin roles bypass scoping.
  4. **Tenant Portal Isolation (`tenantPortalGuard.ts`):** Strictly restricts `/api/v1/portal/*` routes to authenticated tenant/resident principals.

## 4.3 API Design Principles

- **Pure RESTful JSON APIs:** All endpoints live under `/api/v1/*` with consistent resource modeling (GraphQL was intentionally omitted to simplify caching, authorization middleware, and RTK Query codegen/maintenance).
- **Standardized Response Envelope:** `{ success: true, data, meta? }` on success and `{ success: false, errors: [{ code, message, field? }] }` via centralized `AppError` + `asyncHandler` + `errorHandler`.
- **Pagination & Filtering:** Standardized offset/page-size pagination (`page`, `limit`, `total`, `totalPages`) alongside multi-word search and property/floor/status filters.
- **Property Context Header:** Operational requests carry `X-Property-Id` injected automatically by the RTK Query `baseQueryWithReauth` interceptor.
- **Programmatic Access:** Scoped `pms_sk_*` API keys support 15 fine-grained permissions (`leases:read`, `invoices:write`, `payments:read`, etc.) for external systems.

## 4.4 Frontend UX & Design System Standards

- **Dual Theme Tokens:** Defined in `client/src/index.css` supporting **Deep Forest Dark Mode** (default) and **High-Contrast Light Mode** (`[data-theme="light"]`), with unified table header tokens (`--table-header-bg`, `--table-header-text`, `--table-header-border`), 2-decimal monetary alignment, and compact page headers.
- **Flexible Navigation Modes:** Supports both the classic vertical collapsible sidebar and an optional **Horizontal Navbar Layout** with **Menu Hub Pages** (`NavHubPage`, Settings & Tasks hub), **Global Live Record Search**, **Active Property Switcher** (`/api/v1/properties/my-scope`), and an avatar menu.
- **Standardized GL-Style Searchable Browse Modals:** Replaced large native `<select>` dropdowns across the platform with a unified **GL Account Search Style** input control (flush right-edge emerald magnifying-glass button + inline clear `×` + `780px` React Portal modal at `z-index: 1500` with Escape-key isolation):
  - **`ChargeTypeBrowser`:** `line`, `field`, and `filter` variants (`Code | Charge Name | Category | Tax %`) deployed across Create Invoice, Credit Note, AP Invoice, Payment Voucher, Record Receipts, Meter Setup (Form & Filter), Billing Schedules, Unit Charges, Penalty Config, and Charges Rate Update.
  - **`TenantBrowser` & `TenantComboBox`:** Dual-mode (server-side debounced search/pagination and client-side paginated browse) displaying `Tenant ID | Name | Mobile | ID Number` across all 11 tenant-selection pages (Create Invoice, Billing Schedules, Create Lease, Record Receipts, Tenant Credits, Refunds, Tenant Statement, Merge Tenants, Parking Allocations, Vehicle Registry, and Reports).

---

# 5. Development Phases — Summary

The PMS was designed and delivered across six progressive phases. Each phase concludes with verification, UAT sign-off, and production release readiness.

| Phase | Name | Target Timeline | Core Modules | Status (`v2.17.0`) |
|---|---|---|---|---|
| **Phase 1** | Core Platform Foundation | Months 1–3 | Auth & Security, Users/RBAC, Organization & Sequences, Workflow Engine, Notifications, Document Vault, Dashboard/Reports/Search, Gemini AI Assistant | **Implemented & Live** |
| **Phase 2** | Property Structure & Leasing | Months 4–6 | Properties, Floor/Rental/Charge Rate Setup, Towers/Units/Meters, Bulk Excel Import, Tenants/KYC/Merge, Leases, CRM & Google Calendar, Parking | **Implemented & Live** |
| **Phase 3** | Billing & Financial Management | Months 7–9 | Billing Engine (Postpaid & Strict Types), Charge Categories/Types, Meter Setup (`LT-xxxx`), Multi-Currency, AR, AP, GL, Budgets & Assets, Banking | **Implemented & Live** |
| **Phase 4** | Maintenance & Facility Operations | Months 10–12 | Maintenance Ticketing & Work Orders, Preventive Maintenance, Facility & CAM Pools, Inventory & Stores, Housekeeping, Security & Patrols | **Implemented & Live** |
| **Phase 5** | Tenant Experience & Mobility | Months 13–15 | Tenant/Resident Portal, Branding & Access Cards, Visitor QR Passes & Blacklist, Facility Booking, Community; Native Mobile Apps | **Web Portal Live** · Native Mobile Apps Roadmap |
| **Phase 6** | Vertical Specializations, BI & Integrations | Months 16–18+ | Shopping Mall (GTO/CAM/Footfall/Wayfinding), Condo (Smart Meters/Funds/AGM/Bylaws), BI & Anomaly Detection, 11 Integrations (incl. V6 ERP), Developer Portal & Cron Admin | **Implemented & Live** |

---

# 6. Detailed Module Specifications (Phases 1–6)

## Phase 1: Core Platform Foundation

**Scope:** Authentication · Users & Roles · Organization & Sequences · Workflow Engine · Notifications · Document Vault · Dashboard/Reports/Search · AI Assistant

Phase 1 establishes the multi-tenant security, access control, organization hierarchy, workflow orchestration, notification dispatch, document storage, reporting, and AI infrastructure relied upon by every domain module.

### 6.1.1 Authentication & Security

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Login / Logout & Auth Layout** | Company code + email + password (auto-filled when single company), unified `AuthLayout`, 15m JWT access token + rotating 1d/30d refresh token, concurrent session controls | `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `POST /api/v1/auth/refresh`, `GET /api/v1/auth/company/info` |
| **Enterprise SSO & OAuth2** | Per-company SSO provider configuration, callback completion (`/sso/complete`), JWT issuance | `GET /api/v1/auth/sso/:provider`, `POST /api/v1/auth/sso/callback` |
| **MFA / 2FA** | TOTP authenticator (`otplib`) with dedicated 5-minute MFA challenge token (`JWT_MFA_SECRET`) and backup codes | `POST /api/v1/auth/mfa/enable`, `POST /api/v1/auth/mfa/verify` |
| **Device Management** | Trusted device fingerprinting (`ua-parser-js`), active session inspection, remote revocation | `GET /api/v1/auth/devices`, `DELETE /api/v1/auth/devices/:id` |
| **IP Restrictions** | Organization-level CIDR allow/block policies enforced at login and API entry | `POST /api/v1/admin/ip-policy`, `GET /api/v1/admin/ip-policy` |
| **Audit & User Activity** | Comprehensive login/logout and domain action audit trails with IP, device, and user activity viewer | `GET /api/v1/auth/audit-logs`, `GET /api/v1/admin/audit-logs` |
| **Password & Secret Security** | Password policy rules, optional HaveIBeenPwned check (`HIBP_CHECK_ENABLED`), AES encryption (`ENCRYPTION_KEY`) for stored credentials | `PUT /api/v1/auth/password-policy` |

### 6.1.2 User & Role Management

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **User Management** | User CRUD, email invitations (`/invitations`), bulk import, avatar upload, activation/deactivation | `GET /api/v1/users`, `POST /api/v1/users`, `POST /api/v1/invitations` |
| **RBAC & Role Templates** | Role CRUD, granular permission matrix, pre-built templates (Admin, Manager, Finance, Maintenance, Security, Tenant) | `GET /api/v1/roles`, `PUT /api/v1/roles/:id/permissions`, `GET /api/v1/role-templates` |
| **Dynamic Permission Overrides** | Per-user grant/revoke overrides with optional expiration automatically cleaned by `permissionOverrideExpiry.job` | `POST /api/v1/users/:id/permissions/override` |
| **Property & Floor Role Scoping** | Restricts user visibility to assigned properties (`user_roles.property_id`, `role_properties`) and specific floors (`role_floors`) | `GET /api/v1/properties/my-scope`, `PUT /api/v1/roles/:id` |
| **Departments & Positions** | Organizational tree, department CRUD, position levels, reporting lines, and approval routing tiers | `GET /api/v1/departments`, `GET /api/v1/positions` |

### 6.1.3 Organization, Feature Flags & Sequences

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Multi-Company & Provisioning** | Company settings, parent-child structure, branding/logos, unique company code, transactional company provisioning | `GET /api/v1/company`, `POST /api/v1/admin/companies/provision`, `GET /api/v1/admin/companies` |
| **Company Feature Flags** | 13 per-company module switches (Leasing, Workflow, Vault, CRM, Parking, Maintenance, Facility, Inventory, Housekeeping, Security, Notifications, Mall, Condo) | `GET /api/v1/company/features`, `PUT /api/v1/company/features` |
| **Branches, Regions & Business Units** | Branch offices, geographic regions, and P&L business units for multi-entity reporting | `GET /api/v1/branches`, `GET /api/v1/regions`, `GET /api/v1/business-units` |
| **Document Sequences** | Configurable prefix, padding, and auto-increment counters for invoices, receipts, leases, vouchers, and meters | `GET /api/v1/sequences`, `PUT /api/v1/sequences/:id` |

### 6.1.4 Workflow Engine

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Visual Workflow Designer** | Drag-and-drop node graph builder (`@xyflow/react`) supporting approval, notification, condition, and delay nodes | `GET /api/v1/workflow-definitions`, `POST /api/v1/workflow-definitions` |
| **Instances & Approval Tasks** | Sequential/parallel routing, conditional branching, delegation, and centralized My Tasks inbox | `POST /api/v1/workflow-instances`, `GET /api/v1/workflow-tasks`, `POST /api/v1/workflow-tasks/:id/action` |
| **SLA & Delay Workers** | In-memory SLA escalation and delay-timer resume workers triggering alerts and auto-escalation | Background workers (`workflowSlaEscalation`, `workflowDelayResume`) |

### 6.1.5 Notification Center

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **In-App & Real-Time Alerts** | Socket.IO live push to `user:{id}` and `company:{id}`, notification bell, read/unread tracking | `GET /api/v1/notifications`, `PUT /api/v1/notifications/:id/read` |
| **Templates & Email Delivery** | Merge-field HTML templates, SMTP delivery with retry queue worker, scheduled broadcasts | `GET /api/v1/notification-templates`, `POST /api/v1/notifications/schedule` |

### 6.1.6 Document Vault

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **File Storage & Versioning** | Multi-file upload to DigitalOcean Spaces (S3) or local FS, SHA-256 checksums, 1-hour pre-signed URLs, version history | `POST /api/v1/documents/upload`, `GET /api/v1/documents/:id/versions` |
| **Folders, Sharing & Expiry** | Nested folders, entity linkage (tenant/lease/property), public share links (`/shared/documents`), automated daily expiry scanner (`system.document_expiry`) | `GET /api/v1/document-folders`, `GET /api/v1/shared/documents/:token`, `GET /api/v1/documents/expiring` |

### 6.1.7 Dashboard, Reports, Search & AI Assistant

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **KPI Dashboard & Widgets** | User-customizable drag-and-drop layout (`react-grid-layout`), Recharts visualizations, live drill-downs | `GET /api/v1/dashboard/widgets`, `POST /api/v1/dashboard/layout` |
| **Operational & Financial Reports** | Cross-module reports (Invoice, Lease, Tenant, Unit Report, Meter Record Report, AR Aging, Trial Balance) with server-side ExcelJS & Puppeteer PDF exports and clean modal validation notices | `GET /api/v1/reports/*`, `POST /api/v1/reports/:id/export` |
| **Global Live Record Search** | Instant topbar search across tenants, units, leases, invoices, properties, and tickets scoped by company/property/floor | `GET /api/v1/search` |
| **Per-Company Gemini AI Assistant** | Conversational assistant (`gemini-flash-lite-latest`) supporting English, Myanmar, and Thai; live PMS tool calling; menu & domain permission gating (`ai-assistant.use`); `20 req/min` rate limit; encrypted per-company API key | `POST /api/v1/ai/chat`, `GET /api/v1/ai/config`, `PUT /api/v1/ai/config` |

---

## Phase 2: Property Structure & Leasing

**Scope:** Properties & Rate Setup · Towers, Units & Meters · Bulk Import · Tenants & KYC · Lease Management · CRM · Parking

Phase 2 delivers the physical real estate hierarchy, pricing & bulk charge administration, tenant onboarding, complete lease lifecycle, CRM pipeline, and parking operations.

### 6.2.1 Property Management & Rate Setup

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Property Profile & Structure** | Property CRUD (Commercial, Residential, Mall, Condo, Mixed-Use), geo-location, active property context switcher, facility types, multi-tower & floor hierarchy | `GET /api/v1/properties`, `GET /api/v1/properties/:id`, `GET /api/v1/facility-types` |
| **Floor Setup** | Standardized per-property floor numbering, display labels, sort order, validation, and synchronization with units & floor scoping | `GET /api/v1/floor-setup`, `POST /api/v1/floor-setup`, `PUT /api/v1/floor-setup/:id` |
| **Rental Rate Setup** | Property/floor/unit-level pricing tiers with inline rate change history (`rental_rate_setup_history`) and auto-apply to matching existing and newly created units | `GET /api/v1/rental-rate-setup`, `POST /api/v1/rental-rate-setup` |
| **Bulk Charges Rate Update** | Property-level **Charges Rate Update** tab targeting existing `unit_charges` by Charge Type (via `ChargeTypeBrowser`, excl. `RENT`), strict Calculation Method (`Fixed` vs `Per SqFt`), and optional Floor filter; 5 operators (`amount_fixed`, `pct_increase`, `pct_decrease`, `amount_increase`, `amount_decrease`); Preview summary + Confirm mode (Units Only vs Sync Schedules resetting `confirmed → active`); atomic transaction writing `unit_charge_history` and batch `charge_rate_update_history` | `GET /api/v1/properties/:id/charge-rate-updates/history`, `POST /api/v1/properties/:id/charge-rate-updates/preview`, `POST /api/v1/properties/:id/charge-rate-updates/apply` |

### 6.2.2 Tower, Block, Unit & Meter Management

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Towers, Unit Types & Unit Profiles** | Tower CRUD, unit types, area (`sqft`/`sqm`), unit level, status lifecycle (`available`/`occupied`/`reserved`/`maintenance`), persistent floor-plan photos backed by PostgreSQL `unit_photo_blobs` | `GET /api/v1/properties/:propertyId/towers`, `GET /api/v1/units`, `GET /api/v1/unit-types` |
| **Unit Charges & Occupied Sync** | Per-unit recurring charges (`Fixed` or `Per SqFt`) selected via `ChargeTypeBrowser` with full change history (`unit_charge_history`). Adding a charge to an occupied unit creates a standalone billing schedule; editing syncs draft leases and optionally syncs `active`/`confirmed` schedules (resetting `confirmed → active`) | `GET /api/v1/units/:id/charges`, `POST /api/v1/units/:id/charges`, `PUT /api/v1/units/:id/charges/:chargeId` |
| **Meter Setup & Meter Records** | Utility meter assignment (Electricity, Water, Shared Lighting with auto-generated `LT-0001` codes & watt-based calculation), periodic reading entry, repeat import updating existing meter billing schedules | `GET /api/v1/billing/meter-setup`, `GET /api/v1/meter-records`, `POST /api/v1/meter-records/import` |
| **General Bulk Excel Import** | Property-scoped Excel import for towers, units, tenants (with currency, NRC, and KYC fields), leases, invoices, and leads with property-scoped tenant code deduplication | `POST /api/v1/properties/:propertyId/general-import` |

### 6.2.3 Tenant Management

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Tenant Profile & Multi-Word Search** | Individual & corporate tenants, NRC/ID/tax details, preferred currency, emergency contacts, multi-word search, and standardized **GL-style `TenantBrowser`** (`Tenant ID | Name | Mobile | ID Number`) across all 11 tenant-picking screens | `GET /api/v1/tenants`, `POST /api/v1/tenants`, `PUT /api/v1/tenants/:id` |
| **KYC & Expiry Automation** | Configurable KYC checklist (`kyc-requirements`), verification status auto-recalculation, daily expiry scanner (`system.kyc_expiry`) | `GET /api/v1/kyc-requirements`, `POST /api/v1/tenants/:id/kyc` |
| **Blacklist & Duplicate Merge** | Tenant blacklist log with re-inquiry warnings, plus safe **Merge Tenants** workflow consolidating duplicate tenant records, leases, invoices, and receipts | `POST /api/v1/tenants/:id/blacklist`, `POST /api/v1/tenants/merge` |

### 6.2.4 Lease Management

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Lease Wizard & Templates** | Full contract lifecycle (`draft → active → renewed/terminated/expired`), concurrent lease conflict prevention, configurable Handlebars PDF contract templates & clause library, deposit charges shown in lease terms | `GET /api/v1/leases`, `POST /api/v1/leases`, `GET /api/v1/lease-templates`, `GET /api/v1/lease-clauses` |
| **Activation, Partial Payments & Escalations** | Lease activation with direct upfront invoices (removing corresponding draft schedules cleanly), partial payment tracking with 2-decimal precision, automated rent escalations (`leases.escalation`) | `POST /api/v1/leases/:id/activate`, `PUT /api/v1/leases/:id/escalation` |
| **Renewals, Amendments, Terminations & eSign** | 90/60/30-day renewal alerts (`leases.renewal`), lease amendments, inline-validated termination modal with deposit settlement, DocuSign/Adobe Sign status tracking | `POST /api/v1/leases/:id/renew`, `POST /api/v1/leases/:id/amend`, `POST /api/v1/leases/:id/terminate` |

### 6.2.5 CRM & Leasing

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Lead Pipeline & Campaigns** | Inquiry capture, Kanban/list stages, agent assignment, marketing campaigns, lead-to-lease conversion | `GET /api/v1/leads`, `POST /api/v1/leads`, `GET /api/v1/marketing-campaigns` |
| **Viewing Appointments & Google Calendar** | Scheduled viewings, automated in-memory viewing reminders, two-way Google Calendar OAuth sync | `POST /api/v1/leads/:id/viewings`, `GET /api/v1/crm/google-calendar/auth-url` |

### 6.2.6 Parking Management

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Zones, Slots & Allocations** | Parking types, zones, slots (Car/Bike/EV), lease-linked tenant allocations with daily pass expiry (`parking.pass_expiry`) | `GET /api/v1/properties/:propertyId/parking/slots`, `POST /api/v1/parking/allocations` |
| **Vehicles, Visitor Passes & RFID** | Tenant vehicle registry (using `TenantBrowser`), visitor QR parking passes, RFID gate access event webhooks | `GET /api/v1/tenants/:tenantId/vehicles`, `POST /api/v1/parking/rfid-events` |

---

## Phase 3: Billing & Financial Management

**Scope:** Billing Engine · Charge Categories & Types · Multi-Currency · Accounts Receivable · Accounts Payable · General Ledger · Budgeting & Fixed Assets · Banking

Phase 3 delivers an enterprise financial stack from flexible charge configuration and postpaid recurring billing through collections, vendor disbursements, double-entry General Ledger, budgeting, fixed assets, and bank reconciliation.

### 6.3.1 Billing Engine

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Charge Categories & Charge Types** | Locked system categories (`rent`, `deposit`, `utility`) plus custom categories (`monthly` flag), dynamic Charge Types mapped to GL accounts, Department, Cost Center, and V6 charge accounts, selectable via `ChargeTypeBrowser` | `GET /api/v1/billing/charge-categories`, `GET /api/v1/billing/charge-types` |
| **Strict Invoice Type Enforcement** | Persisted `billType` (`monthly`, `rental`, `deposit`, `other`) strictly derived from Charge Category rules; automated billing runs group sale invoices strictly by resolved `billType` | `POST /api/v1/invoices`, `POST /api/v1/billing/run` |
| **Postpaid Billing Schedules & Review Lock** | Postpaid in-arrears monthly `nextBillingDate` computation; single-cycle non-monthly dates clamped to `lease.endDate`; partial rent qty maintained at `1` across cycles; Schedule Review & Confirm gate warns/blocks Run Billing if unconfirmed schedules remain | `GET /api/v1/billing/schedules`, `POST /api/v1/billing/schedules/:id/confirm`, `POST /api/v1/billing/run` |
| **Automated Daily Billing, Penalties & Overdue** | `CronManager` jobs `billing.daily`, `billing.penalty_check` (using `ChargeTypeBrowser` in penalty config), and `billing.overdue_transition` | `GET /api/v1/billing/penalty-config`, `POST /api/v1/billing/penalties/run` |
| **Multi-Currency Rates & History** | Property base currency, exchange rates (`multiply`/`divide`), two-hop valuation (`source → base → target`), full audit trail (`currency_rate_history`) | `GET /api/v1/billing/currency-rates`, `GET /api/v1/billing/currency-rates/history` |
| **Tax Config & Credit Notes** | Configurable tax codes/percentages, credit note issuance with `ChargeTypeBrowser` line selection, invoice recap modal | `GET /api/v1/billing/tax-configs`, `POST /api/v1/invoices/:id/credit-note` |

### 6.3.2 Accounts Receivable (AR)

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Invoices (List, Form & Redesigned Detail)** | Branded Puppeteer PDF invoices (Noto/CJK font support), redesigned Invoice Detail layout, Invoice List streamlined (Invoice Type shown in Form/Detail/Filter rather than list clutter), batch send/print | `GET /api/v1/invoices`, `GET /api/v1/invoices/:id`, `GET /api/v1/invoices/:id/pdf` |
| **Receipts & Cash Receipts** | Multi-method payment receipts, partial & multi-invoice allocations, standalone cash receipts (with `ChargeTypeBrowser` & `TenantBrowser`), automatic overpayment credit creation | `POST /api/v1/receipts`, `GET /api/v1/receipts/:id` |
| **Credits, Refunds, Aging & Statements** | Tenant credit balance ledger, refund requests & approvals, AR aging buckets (Current, 1–30, 31–60, 61–90, 90+ days), period-based Tenant Statements | `GET /api/v1/ar/aging`, `GET /api/v1/tenants/:id/credits`, `POST /api/v1/refunds`, `GET /api/v1/tenants/:id/statement` |

### 6.3.3 Accounts Payable (AP)

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Vendor Invoices & Approval** | Vendor bill recording with `ChargeTypeBrowser` line lookup, multi-tier approval workflow integration, AP aging | `GET /api/v1/ap/invoices`, `POST /api/v1/ap/invoices`, `GET /api/v1/ap/aging` |
| **Payment Vouchers & Expenses** | Cash and invoice-allocated payment vouchers, departmental expense tracking, budget-vs-actual checks | `POST /api/v1/ap/payment-vouchers`, `GET /api/v1/expenses` |

### 6.3.4 General Ledger (GL)

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Chart of Accounts, Dept & Cost Centers** | Hierarchical COA (Assets, Liabilities, Equity, Income, Expense), Department & Cost Center dimensions, GL lookup modal | `GET /api/v1/gl/accounts`, `GET /api/v1/gl/departments`, `GET /api/v1/gl/cost-centers` |
| **Journal Entries, Fiscal Periods & Statements** | Manual & auto-posted double-entry JEs, reversals, fiscal period locking, Trial Balance, P&L, Balance Sheet, Cash Flow | `POST /api/v1/gl/journal-entries`, `GET /api/v1/gl/trial-balance`, `POST /api/v1/gl/fiscal-periods/:id/close` |

### 6.3.5 Budgeting & Fixed Assets

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Property & Dept Budgets** | Annual/monthly budgets per property and department, variance tracking and alerts | `GET /api/v1/budgets`, `GET /api/v1/budgets/variance` |
| **Fixed Asset Register & Depreciation** | Asset lifecycle, straight-line / declining balance monthly depreciation posting to GL, inter-property transfers | `GET /api/v1/assets`, `POST /api/v1/assets/:id/depreciate`, `POST /api/v1/assets/:id/transfer` |

### 6.3.6 Banking & Reconciliation

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Bank Accounts & Reconciliation** | Multi-currency bank accounts per property, statement import (CSV/OFX/MT940), receipt/voucher matching | `GET /api/v1/banking/accounts`, `POST /api/v1/banking/accounts/:id/reconcile` |
| **Online Payment Gateways** | Stripe (`stripe 22.4.0`) and PayTabs integration with signature-verified webhooks (`/api/v1/webhooks`) and automated receipt posting | `POST /api/v1/banking/payments/initiate`, `POST /api/v1/webhooks/stripe` |

---

## Phase 4: Maintenance & Facility Operations

**Scope:** Maintenance Ticketing · Preventive Maintenance · Facility & CAM Pools · Spare Parts Inventory · Housekeeping · Security & Patrols

### 6.4.1 Maintenance Management

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Tickets & Work Orders** | Tenant/staff ticket intake (P1–P4), photo attachments, technician dispatch, material/labor costing, 1–5 star tenant rating | `POST /api/v1/maintenance/tickets`, `POST /api/v1/maintenance/work-orders` |
| **SLA Tracking & Lifecycle Automation** | Category/priority SLA policies monitored by in-memory workers (`maintenanceSlaMonitor`, `maintenanceTicketLifecycle`) | `GET /api/v1/maintenance/sla-policies`, `GET /api/v1/maintenance/sla-report` |

### 6.4.2 Preventive Maintenance (PM)

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Schedules, Checklists & Auto-Jobs** | Asset-linked recurring schedules, pass/fail inspection checklists, daily auto-generation via `maintenance.pm_generator` | `GET /api/v1/pm/schedules`, `GET /api/v1/pm/checklists`, `GET /api/v1/pm/calendar` |

### 6.4.3 Facility & Inventory Management

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Equipment & Facility Alerts** | Equipment registry, serials, warranties, CAM cost pools, daily warranty/inspection alerts (`maintenance.facility_alert`) | `GET /api/v1/facility/equipment`, `GET /api/v1/facility/cam-pools` |
| **Multi-Store Spare Parts Inventory** | Stores, part catalog, bin locations, stock receipts/issues to work orders, reorder thresholds, purchase requisitions | `GET /api/v1/inventory/items`, `POST /api/v1/inventory/movements`, `POST /api/v1/inventory/requisitions` |

### 6.4.4 Housekeeping & Security

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Housekeeping** | Zone definitions, recurring cleaning schedules, in-memory daily task generator, supervisor quality inspections | `GET /api/v1/housekeeping/zones`, `POST /api/v1/housekeeping/schedules`, `POST /api/v1/housekeeping/inspections` |
| **Security & Patrols** | Incident reporting with severity/photos, QR/NFC patrol checkpoints & logs, access control & CCTV event webhooks | `POST /api/v1/security/incidents`, `POST /api/v1/security/patrol-logs`, `POST /api/v1/security/access-events` |

---

## Phase 5: Tenant Experience & Mobility

**Scope:** Tenant & Resident Portal · Visitor Management · Facility Booking & Community · Mobile Applications (Roadmap)

### 6.5.1 Tenant & Resident Portals

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Self-Service Portal & Branding** | Branded per-company portal with quick actions, invoices, online payments, lease documents, maintenance requests, access cards, and move-in/move-out scheduling | `GET /api/v1/portal/dashboard`, `GET /api/v1/portal/branding`, `POST /api/v1/portal/move-requests` |
| **Occupant & Access Card Management** | Resident directory, family/occupant registry, digital/physical access card requests | `GET /api/v1/portal/residents`, `GET /api/v1/portal/access-cards` |

### 6.5.2 Visitor Management

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Pre-Registration, QR Passes & Blacklist** | Tenant visitor pre-registration, one-time QR pass generation, gate check-in/check-out, walk-in approval, visitor blacklist & overstay alerts | `POST /api/v1/visitors/pre-register`, `GET /api/v1/visitors/:id/qr`, `POST /api/v1/visitors/:id/checkin` |

### 6.5.3 Facility Booking & Community

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Amenity Booking** | Availability calendar, capacity & advance-window rules, deposit/fee billing | `GET /api/v1/facilities/availability`, `POST /api/v1/facilities/bookings` |
| **Community Hub** | Management announcements, polls & surveys, resident complaints/feedback with SLA responses | `GET /api/v1/admin/community/announcements`, `POST /api/v1/admin/community/polls`, `POST /api/v1/portal/complaints` |

### 6.5.4 Mobile Applications (Roadmap)

All tenant, technician, security, and manager workflows are currently live via the mobile-responsive Web SPA. Four dedicated React Native (Expo) applications consuming the same `/api/v1/*` APIs are planned as a subsequent delivery track:

| Planned App | Target Persona | Consumed APIs |
|---|---|---|
| **Resident App** | Tenants & Residents | `/api/v1/portal/*`, `/api/v1/facilities/*`, `/api/v1/visitors/*` |
| **Technician App** | Maintenance Engineers | `/api/v1/maintenance/*`, `/api/v1/pm/*`, `/api/v1/inventory/*` |
| **Security App** | Gate & Patrol Guards | `/api/v1/visitors/*`, `/api/v1/security/*`, `/api/v1/parking/*` |
| **Manager App** | Property & Portfolio Managers | `/api/v1/dashboard/*`, `/api/v1/workflow-tasks/*`, `/api/v1/reports/*` |

---

## Phase 6: Vertical Specializations, BI & Enterprise Integrations

**Scope:** Shopping Mall · Condominium · Advanced BI & AI · Enterprise Integrations & Developer Portal

### 6.6.1 Shopping Mall Specific

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Shops, GTO Sales & Public Wayfinding** | Shop directory, tenant mix, GTO percentage-rent leases, monthly submission reminders (`mall.gto_reminder`), public mall directory & wayfinding (`/public/mall`) | `GET /api/v1/mall/shops`, `POST /api/v1/mall/gto-sales`, `GET /api/v1/public/mall/:slug` |
| **CAM Billing, Events & Footfall** | Common area cost pools & GLA allocation with monthly auto-billing (`mall.cam_billing`), mall events/booths, people-counter footfall sync worker | `POST /api/v1/mall/cam/generate`, `GET /api/v1/mall/events`, `GET /api/v1/mall/footfall` |

### 6.6.2 Condo & Residential Specific

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Smart Meters & Funds** | Automated smart meter polling worker, Sinking Fund & Management Fund ledgers, contribution tracking | `GET /api/v1/condo/smart-meters`, `GET /api/v1/condo/funds` |
| **AGM / EGM & Bylaws** | Meeting notices, proxy voting, resolutions, minutes publishing, bylaw repository, violations & fines | `POST /api/v1/condo/meetings`, `GET /api/v1/condo/bylaws`, `POST /api/v1/condo/violations` |

### 6.6.3 Advanced BI & AI Insights

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **Executive BI & Anomaly Detection** | Multi-property KPI consolidation, occupancy/revenue trend charts, anomaly detection dashboard for billing and maintenance spikes | `GET /api/v1/bi/executive-summary`, `GET /api/v1/bi/anomalies` |
| **Multilingual AI Insights (Gemini)** | Natural-language operational queries in English, Myanmar, and Thai powered by Google Gemini with permission-checked live PMS tools | `POST /api/v1/ai/chat` |

### 6.6.4 Enterprise Integrations & Developer Platform

| Module | Key Features | API Endpoints (Sample) |
|---|---|---|
| **V6 ERP Integration** | Per-property integration gating (`v6Status.helper.ts`), cached API/web tokens, charge account binding on invoices, automated & batch invoice push (`issued → sent`, qty-1 normalized lines), receipt push, entity mapping (`integration_entity_maps`), and paginated sync logs | `GET /api/v1/integrations`, `POST /api/v1/integrations/:id/sync`, `GET /api/v1/integrations/:id/logs` |
| **Multi-ERP, Accounting, eSign & BMS** | 11 connector types total: `v6erp`, `sap`, `netsuite`, `dynamics365`, `quickbooks`, `xero`, `docusign`, `adobesign`, `stripe`, `paytabs`, `bacnet_bms` | `GET /api/v1/integrations`, `GET /api/v1/bms/devices` |
| **Developer Portal, Webhooks & Cron Admin** | Scoped `pms_sk_*` API keys (`15` scopes), `30` outbound webhook events with exponential retry worker (`webhookRetry.ts`), and DB-managed Cron Job Admin UI | `GET /api/v1/developer/api-keys`, `POST /api/v1/developer/webhooks`, `GET /api/v1/developer/cron-jobs` |

---

# 7. Core Data Model Entities

The PostgreSQL 16 schema (`server/prisma/schema.prisma`) comprises **207 Prisma models** (`6,218` lines) plus **3 self-ensured operational tables** (`rental_rate_setup_history`, `charge_rate_update_history`, `unit_photo_blobs`) created idempotently on first access to prevent Prisma Client generation locks during zero-downtime updates.

**Persistence Conventions:**
- **Primary Keys:** UUID v4 (`@db.Uuid`, `gen_random_uuid()`).
- **Monetary & Area Precision:** `DECIMAL(15, 2)` for currency/rates, `DECIMAL(5, 4)` for tax rates, `DECIMAL(10, 2)` for unit area (`area_sqft`, `area_sqm`).
- **Soft Deletes & Audit Trails:** Standard `created_at`, `updated_at`, `deleted_at` columns across core models, backed by dedicated history tables (`unit_charge_history`, `currency_rate_history`, `meter_setup_history`, `rental_rate_setup_history`, `charge_rate_update_history`).

| Entity | Key Fields | Core Relationships |
|---|---|---|
| **Company** | `id`, `code`, `name`, `settings` (JSON feature flags), `tax_id`, `logo_url` | Has many: Properties, Users, Tenants, ChargeTypes, Sequences |
| **Property** | `id`, `company_id`, `code`, `name`, `type`, `base_currency`, `address` | Has many: Towers, FloorSetups, RentalRateSetups, Units, MeterSetups, CurrencyRates, Leases |
| **FloorSetup** | `id`, `property_id`, `floor_number`, `floor_label`, `sort_order` | Belongs to: Property; Referenced by: Units, RoleFloors |
| **RentalRateSetup** | `id`, `property_id`, `floor`, `unit_level`, `rate_per_sqft`, `effective_date` | Belongs to: Property; Logs to: `rental_rate_setup_history` |
| **Unit** | `id`, `property_id`, `tower_id`, `floor`, `unit_number`, `unit_type_id`, `area_sqft`, `status` | Belongs to: Property, Tower; Has many: UnitCharges, Leases, MeterSetups, PhotoBlobs |
| **ChargeType** | `id`, `company_id`, `code`, `name`, `category_id`, `tax_rate`, `gl_account_id`, `v6_account_code` | Belongs to: Company, ChargeCategory; Used by: UnitCharges, BillingSchedules, InvoiceLines |
| **UnitCharge** | `id`, `unit_id`, `charge_type_id`, `calc_method` (`fixed`/`per_sqft`), `rate`, `amount`, `currency` | Belongs to: Unit, ChargeType; Logs to: `unit_charge_history`, `charge_rate_update_history` |
| **Tenant** | `id`, `company_id`, `tenant_code`, `type`, `name`, `mobile`, `id_number`, `currency`, `kyc_status`, `is_blacklisted` | Has many: Leases, Invoices, Receipts, Credits, Vehicles, Documents |
| **Lease** | `id`, `property_id`, `unit_id`, `tenant_id`, `lease_number`, `start_date`, `end_date`, `rent_amount`, `status` | Belongs to: Property, Unit, Tenant; Has many: BillingSchedules, Invoices, Amendments |
| **BillingSchedule** | `id`, `property_id`, `lease_id`, `unit_id`, `tenant_id`, `charge_type_id`, `amount`, `next_billing_date`, `status` (`draft`/`active`/`confirmed`) | Belongs to: Lease (optional for occupied unit standalone charges), Unit, Tenant, ChargeType |
| **Invoice** | `id`, `property_id`, `tenant_id`, `lease_id`, `invoice_number`, `bill_type` (`monthly`/`rental`/`deposit`/`other`), `total_amount`, `balance_due`, `status` | Has many: InvoiceLines, ReceiptAllocations, CreditNotes |
| **Receipt** | `id`, `property_id`, `tenant_id`, `receipt_number`, `payment_method`, `amount`, `currency` | Belongs to: Tenant; Has many: ReceiptAllocations |
| **MaintenanceTicket / WorkOrder** | `id`, `property_id`, `unit_id`, `priority`, `status`, `sla_due_at`, `technician_id` | Belongs to: Property, Unit; Has many: WorkOrders, Attachments |
| **User / Role / Scope** | `id`, `company_id`, `email`, `mfa_enabled`, `role_id`, `role_properties`, `role_floors` | Belongs to: Company, Department; Controls 4-layer authorization |
| **IntegrationConfig** | `id`, `company_id`, `property_id`, `provider` (`v6erp`, `stripe`, etc.), `encrypted_credentials`, `is_active` | Has many: IntegrationEntityMaps, IntegrationSyncLogs |

---

# 8. Non-Functional Requirements

## 8.1 Performance

- **API Latency:** p95 `< 300ms` for standard paginated CRUD endpoints with indexed `company_id` + `property_id` filters.
- **Large Selector Scalability:** Zero client DOM lag on properties with thousands of tenants or charge types via debounced server-side pagination in `TenantBrowser` and `ChargeTypeBrowser`.
- **Bulk Operations:** Atomic interactive transactions (`maxWait: 15s`, `timeout: 60s`) with batch `createMany` audit writes for Bulk Charges Rate Updates and automated billing runs.
- **Connection Pool Protection:** Dual-tier job scheduler isolates high-frequency checks in memory so background workers never starve live HTTP requests.

## 8.2 Scalability & Deployment

- **Cloud Hosting:** DigitalOcean App Platform (`sgp1`) with static CDN SPA delivery (`client`), containerized Node 24 API (`server`), Managed PostgreSQL 16, and DigitalOcean Spaces S3 + CDN.
- **On-Premise Support:** Reproducible deployment packages maintained in `deploy/windows` and `deploy/tomcat`, plus `docker-compose.yml` (PostgreSQL 16 + Redis 7) for local/private hosting.
- **Proxy & Container Tuning:** Non-blocking server boot binds HTTP port `3000` immediately for `/api/v1/health` readiness probes; `keepAliveTimeout = 65s`, `headersTimeout = 66s`, `requestTimeout = 300s`; ephemeral container floor-plan loss eliminated via `unit_photo_blobs` startup hydration.

## 8.3 Security

- **Transport & Storage Encryption:** TLS 1.3+ in transit; AES encryption (`ENCRYPTION_KEY`) for stored third-party API keys (V6 ERP, Gemini, SMTP, Stripe); `bcryptjs` password hashes; `SHA-256` file checksums and 1-hour S3 pre-signed URLs.
- **Tenant & Access Hardening:** PostgreSQL RLS (`app.current_company_id`), Helmet HTTP headers, CORS allowlisting (`FRONTEND_URL`), Redis/memory rate limiting (`10 req/60s` on auth, `20 req/min` on AI), TOTP MFA, device tracking, CIDR IP policies, HIBP breach checks, and strict `pms_sk_*` API key scoping.

## 8.4 Availability, Reliability & Observability

- **Target SLA:** `99.9%` availability across managed cloud deployments with automated daily PostgreSQL backups and Point-in-Time Recovery (PITR).
- **Graceful Lifecycle:** Handles `SIGTERM` / `SIGINT` cleanly by halting background notification workers, draining Prisma connections, and closing Redis sockets.
- **Observability:** Winston structured JSON/console logging, Prisma slow-query warnings, versioned `/api/v1/health` endpoint, Cron Job execution history, Webhook delivery audit logs, and ERP Sync logs.

---

# 9. Testing & Quality Assurance Strategy

| Test Type | Tooling / Method | Target Scope | Execution Cadence |
|---|---|---|---|
| **Static Type Safety** | TypeScript strict (`tsc --noEmit` on `server/` & `client/`) | 100% clean compile across backend & frontend | Every PR & pre-commit |
| **Unit & Service Tests** | Jest / ts-jest | Core financial calculations (billing, penalties, multi-currency, bulk rate operators) | Every PR / CI |
| **API Integration Tests** | Supertest + isolated PostgreSQL test DB | Multi-tenant RLS isolation, RBAC/property/floor guards, Zod validation, critical endpoints | Every PR / CI |
| **Live Browser E2E Verification** | Playwright / Live Staging Browser Flows | Critical workflows (Lease activation, Billing Run, Charges Rate Update, Receipts, Portal, Lookups) | Pre-release |
| **Performance & Pool Testing** | k6 / Load scripts | Concurrent CRUD + bulk billing run + DB pool stability under load | Pre-major release |
| **Security & Dependency Audit** | `npm audit`, OWASP checklist, RLS verification | Zero Critical/High vulnerabilities; zero cross-tenant leakage | Weekly + Pre-release |
| **User Acceptance Testing (UAT)** | Stakeholder walkthrough on staging tenants | 100% business sign-off on operational & ERP flows | End of each release cycle |

---

# 10. Suggested Team Structure

Total recommended full-scale delivery & operations team: **10–14 people** (core web & backend delivery achieved with a lean 6–10 person squad; expand with 2 mobile engineers when executing the native mobile track).

| Role | Headcount | Responsibilities |
|---|---|---|
| **Product Manager** | 1 | Roadmap, stakeholder alignment, sprint prioritization, UAT sign-off |
| **Technical Lead / Architect** | 1 | Modular architecture, Prisma schema governance, security/RLS review, release oversight |
| **Backend Engineers (Node.js / TS)** | 2–3 | Express 5 modules, Prisma transactions, billing/accounting logic, ERP integrations, cron jobs |
| **Frontend Engineers (React / TS)** | 2–3 | React 19 + Vite 8 SPA, RTK Query slices, custom CSS design tokens, lookup modals, dashboards |
| **Mobile Engineers (React Native)** | 2 *(Roadmap)* | Native Resident, Technician, Security, and Manager apps consuming `/api/v1/*` |
| **QA Engineer** | 1–2 | Automated E2E/integration suites, financial reconciliation checks, UAT facilitation |
| **DevOps / Cloud Engineer** | 1 | DigitalOcean App Platform / Docker, Managed PostgreSQL/Redis, on-prem Windows/Tomcat builds |
| **UI/UX Designer** | 1 | Design system tokens (Dark/Light), responsive layouts, usability & accessibility |
| **Business Analyst** | 1 | Domain accounting rules, Excel migration templates, V6 ERP mapping, user manuals |

---

# 11. Risk Register

| Risk | Probability | Impact | Current Status & Mitigation |
|---|---|---|---|
| **PostgreSQL connection pool saturation from scheduled jobs** | Medium | High | **Mitigated (`v2.17.0`):** Split automation into 12 daily/monthly `CronManager` jobs + 10 lightweight in-memory workers with explicit tenant context reset. |
| **Ephemeral container storage loss on cloud redeploys** | Medium | High | **Mitigated (`v2.17.0`):** Documents stored in DigitalOcean Spaces S3; unit floor plans persisted in PostgreSQL `unit_photo_blobs` and auto-hydrated on startup/cache miss. |
| **Cross-tenant or cross-property data leakage** | Low | Critical | **Mitigated (`v2.17.0`):** Enforced 4-layer defense — PostgreSQL RLS (`app.current_company_id`), explicit `companyId` predicates, `propertyAccessGuard`, and `role_floors` scoping. |
| **Legacy spreadsheet data migration inconsistencies** | Medium | High | **Mitigated (`v2.17.0`):** Dedicated General Excel Import endpoint with property-scoped tenant code checks, NRC/currency/KYC handling, and Merge Tenants utility. |
| **Third-party ERP / gateway API changes (V6 ERP, Stripe, eSign)** | Medium | Medium | **Mitigated (`v2.17.0`):** Adapter/connector abstraction across 11 providers, encrypted credential storage, entity maps, and full sync/webhook retry logs. |
| **Scope creep from ad-hoc property customizations** | High | Medium | Controlled via 13 per-company Feature Flags, configurable Charge Categories/Types, and versioned release milestones. |
| **Native mobile app store review delays** | Low | Medium | Responsive Tenant/Resident Web Portal already covers immediate self-service needs; submit native builds 2 weeks ahead of target launch. |

---

# 12. Milestones & Delivery Schedule

| Phase | Milestone | Original Target | Current Status (`v2.17.0` · Dec 2026) | Verified Exit Criteria |
|---|---|---|---|---|
| **Phase 1** | Core Platform Live | Month 3 | **Delivered** | Multi-tenant RLS, JWT/MFA/SSO, 4-layer RBAC + Property/Floor scoping, Feature Flags, Workflow Designer, Notifications, Document Vault, Global Search, Gemini AI Assistant live. |
| **Phase 2** | Leasing Operations Live | Month 6 | **Delivered** | Properties, Floor/Rental/Bulk Charges Rate Setup, Units & Shared Lighting Meters (`LT-0001`), General Excel Import, Tenants/KYC/Merge, Leases, CRM + Google Calendar, Parking, GL-style `TenantBrowser` & `ChargeTypeBrowser` live. |
| **Phase 3** | Finance Module Live | Month 9 | **Delivered** | Strict Invoice Types, Postpaid In-Arrears Schedules + Review/Confirm Lock, Automated Billing/Penalties/Overdue Crons, Multi-Currency, AR/Receipts/Credits/Refunds, AP, GL, Budgets/Assets, Banking & Stripe webhooks live. |
| **Phase 4** | Maintenance Ops Live | Month 12 | **Delivered** | Maintenance Tickets/Work Orders & SLA Monitor, Preventive Maintenance schedules & generator, Facility/CAM pools, Multi-store Inventory, Housekeeping, Security & Patrols live. |
| **Phase 5** | Tenant Experience & Mobility | Month 15 | **Web Portal Delivered** · Mobile Roadmap | Responsive Tenant/Resident Portal, Branding, Quick Actions, Access Cards, Visitor QR Passes/Blacklist, Facility Booking, and Community live; 4 React Native apps queued on roadmap. |
| **Phase 6** | Full Platform & Integrations | Month 18+ | **Delivered** | Shopping Mall (GTO/CAM/Footfall/Wayfinding), Condo (Smart Meters/Funds/AGM/Bylaws), BI & Anomaly Detection, 11 Enterprise Connectors (incl. V6 ERP), 30 Webhooks, 15 API Key Scopes, Cron Jobs Admin UI live. |

---

*— End of Product Development Specification —*  
*Version `2.17.0` · Updated December 8, 2026 · Confidential · Property Management System (PMS)*
