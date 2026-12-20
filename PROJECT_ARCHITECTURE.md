# WarmthGrid AI — Project Architecture

## System Overview

WarmthGrid AI is an AWS-powered winter-relief coordination platform connecting donors, collection centres, shelters and volunteers through a unified donation, inventory and delivery management system. See [AWS_ARCHITECTURE.md](AWS_ARCHITECTURE.md) and the editable vector diagram at [docs/diagrams/warmthgrid-aws-architecture.svg](docs/diagrams/warmthgrid-aws-architecture.svg) for exact direct AppSync→DynamoDB vs. Lambda resolver paths.

Hosted on AWS Amplify Hosting and backed by AWS Amplify Gen 2 in `ap-south-1`. Amazon Cognito authenticates users and supplies RBAC group claims; AWS AppSync provides the GraphQL boundary with field-level authorization and 40 custom VTL pipeline guards; AWS Lambda runs trusted transactional workflows; Amazon DynamoDB stores operational, audit, support, and notification records.

```mermaid
flowchart TB
  User["Browser Client (React 19 + TypeScript + Vite 8)"]
  Host["AWS Amplify Hosting (Static SPA CDN + Security Headers)"]
  Auth["Amazon Cognito User Pool (Admins / Donors / Volunteers / ShelterCoordinators)"]
  API["AWS AppSync GraphQL (User Pool Default + VTL Pipeline Guards)"]
  Lambdas["10 AWS Lambda Functions (nodejs22.x)"]
  DB["13 Amazon DynamoDB Tables (PAY_PER_REQUEST)"]
  SES["Amazon SES (Implemented, Unconfigured Sandbox)"]

  User -->|HTTPS + SPA fallback| Host
  User -->|SRP Sign-In / JWT| Auth
  Auth -->|Post-Confirmation Trigger| Lambdas
  User -->|GraphQL + Cognito JWT| API
  API -->|Authorized Model Reads| DB
  API -->|34 Lambda Data Sources| Lambdas
  Lambdas -->|Least-Privilege IAM / Transactions| DB
  Lambdas -->|Role Approval Group Assignment| Auth
  Lambdas -.->|Optional, skipped_unconfigured| SES
```

*Note: All internal AWS account IDs, API IDs, User Pool IDs, and endpoint URLs are intentionally omitted from public documentation and stored only in the Git-ignored runtime `amplify_outputs.json`.*

---

## Frontend Architecture

- `src/app/` — `AuthContext` (session restoration, cross-tab sync, password reset, safe redirects), `WarmthGridContext` (operational centres & dev-only demo mode), `RoleApplicationsContext`, and `router.tsx` (lazy-loaded route chunks with `ProtectedRoute`, `RoleRoute`, and `AdminRoute`).
- `src/pages/` — Landing, Auth (`/login`, `/register`, `/confirm`), role dashboards (`/dashboard`, `/admin`), Donor flows (`/donations`, `/request-access`, `/my-applications`), Coordinator flows (`/shelters`, `/inventory`), Volunteer/Delivery flows (`/volunteers`, `/deliveries`), Admin console (`/admin/applications`, `/admin/users`, `/admin/centres`, `/admin/activity`, `/admin/support`), Smart Allocation (`/allocation`), Analytics (`/analytics`), Support (`/support`), Notifications (`/notifications`), and Account/Profile (`/profile`, `/account`).
- `src/components/` — Reusable UI primitives, `SidebarNav`, `ProfileDropdown`, `NotificationBell` (viewport-safe mobile popover), and AWS-powered operational panels (`OperationalDashboardPanel`, `OperationalAnalyticsPanel`, `OperationalDonationInventory` with dual-role toggle, `OperationalAllocationPanel`, `OperationalDeliveryPanel` with assigned volunteer `View Manifest` modal wired to `getMyAssignedDeliveryManifest`).
- `src/lib/api.ts` — Typed Amplify Data client using **explicit minimal `selectionSet` projections** on all 7 `client.models.*.list()` helpers so non-Admin roles never request Admin-only or cross-owner fields.
- `src/lib/apiErrors.ts` — User-facing error translation preserving diagnostics in dev/console while presenting safe messages in the UI.
- `vite.config.ts` — Manual Rolldown vendor chunk splitting (`vendor-react`, `vendor-amplify-core`, `vendor-icons`) plus route-level lazy loading.

---

## Data Model (13 DynamoDB Tables)

| Model | Purpose | Key Access Boundary |
| --- | --- | --- |
| `User` | Profile & active status (`role`, `ownerId`, `isActive`, linked entity IDs) | Owner reads safe profile; protected fields & list/status updates are Admin-only |
| `CollectionCentre` | Storage hubs, capacity (`capacityUsed`/`capacityMax`), hours, status (`open`/`near_capacity`) | Readable by all 4 groups (`adminUserId` is **Admins-only**); mutations Admin-only |
| `Donation` | Donated winter supply batches, unit/drop-off metadata, availability, cancellation state | Owner (`donorUserId == sub`) read-only + Admin read/update/delete; direct `create` disabled |
| `Shelter` | Shelter locations, occupancy, overnight temp, verification, coordinator reassignment lock/fencing | Coordinator owner (`coordinatorUserId == sub`) + Admins; 6 `reassignment*` fields Admins-only |
| `ShelterRequest` | Shelter supply requests and fulfillment counters | Coordinator owner (`shelterCoordinatorUserId == sub`) + Admins; `createdByUserId` Admins-only; direct `create`/`update` disabled |
| `Volunteer` | Volunteer vehicle, max capacity, availability, active delivery link, completed count | Volunteer owner (`userId == sub`) + Admins; operational fields mutated only via Lambda |
| `Allocation` | Rule-based pairings between requests and donations with scoring breakdown | Coordinator owner + Admins; `approvedByUserId` Admins-only; direct `create` disabled |
| `Delivery` | Tracking code, pickup centre, target shelter, assigned volunteer, status (`pending`/`assigned`/`completed`) | Assigned Volunteer owner, Shelter Coordinator owner, + Admins; owner IDs isolated per role; direct `create` disabled |
| `ActivityLog` | Chronological audit trail with mandatory `actorUserId` | Admin direct read only; sanitized feed exposed to authenticated roles via `listActivityFeed` |
| `RoleApplication` | Donor applications for `Volunteer` / `ShelterCoordinator` plus `activeLock` dedupe records | Lambda-managed only; Admin direct read; applicants read own records via `listMyRoleApplications` |
| `SupportTicket` | In-app support conversations, status, assigned admin | Lambda-managed only; Admin direct read; owners read own via `listMySupportRequests` |
| `SupportMessage` | Threaded messages attached to a `SupportTicket` | Lambda-managed only; authorization enforced by `getSupportConversation` / `replySupportRequest` |
| `Notification` | Per-user in-app notifications, unread state, email delivery status | Lambda-managed only; users read/mark own notifications via `notificationOperations` |

---

## Backend Functions (10 Active `nodejs22.x` Lambdas)

1. **`post-confirmation`** — Cognito trigger creating the initial `User` profile (bare `sub`, `__typename: 'User'`, idempotent `attribute_not_exists(id)`) and adding new users strictly to `Donors`.
2. **`donation-operations`** — `registerDonation`, `cancelMyDonation`, `adminUpdateDonationStatus`, `listOperationalDonations` (masks individual donor names for operational reads).
3. **`allocation-engine`** — `generateAllocationRecommendations` (deterministic scoring: urgency, proximity, inventory fit, weather exposure) and `stageAllocation` (Admin-only atomic transaction preventing over-allocation).
4. **`dispatch-delivery`** — `assignVolunteerToDelivery`, `completeDelivery`, `unassignDeliveryVolunteer`, `setVolunteerAvailability`, and `getMyAssignedDeliveryManifest` (strict volunteer ownership & capacity verification).
5. **`shelter-operations`** — `submitShelterRequest`, `editShelterRequest`, and `reassignShelterCoordinator` (lock/fencing, chunked updates, strongly consistent base-table `BatchGetItem` verification).
6. **`activity-feed`** — `listActivityFeed` returning sanitized chronological activity entries (omitting actor/entity IDs for non-Admins).
7. **`role-applications`** — `submitRoleApplication`, `listMyRoleApplications`, `adminListRoleApplications`, `reviewRoleApplication` (verifies Cognito email & `sub`, enforces single pending lock, assigns only `Volunteers` or `ShelterCoordinators`).
8. **`user-operations`** — `getMyProfile`, `updateMyProfile`, `syncMyVerifiedEmail`, `adminListUsers`, `adminSetUserActiveStatus`.
9. **`support-operations`** — `createSupportRequest`, `listMySupportRequests`, `adminListSupportRequests`, `getSupportConversation`, `replySupportRequest`, `adminUpdateSupportStatus`.
10. **`notification-operations`** — `listMyNotifications`, `markNotificationRead`, `markAllNotificationsRead`, `adminCreateAnnouncement`.

Shared helpers in `amplify/functions/shared/` provide `resolveAppSyncFieldName` (supporting both `event.info.fieldName` and Amplify Gen 2's top-level `event.fieldName`), bare Cognito `sub` validation, positive-integer domain validation, cursor binding, audit logging, and optional SES email templating (`skipped_unconfigured` when unconfigured).

---

## Core Data Flows

### 1. Donation Workflow
1. Admin registers/updates a `CollectionCentre` (`capacityUsed: 0`, `status: 'open'`).
2. Donor opens `/donations`; `listOperationalCentres()` requests only the 9 non-sensitive fields (omitting `adminUserId`).
3. Donor submits the donation form → `registerDonation` Lambda validates group, centre, capacity, positive integer quantity, and executes a DynamoDB transaction writing `Donation`, incrementing `CollectionCentre.capacityUsed`, and appending an `ActivityLog` entry.
4. `OperationalDonationInventory` loads centres and donations independently with `Promise.allSettled`, so a centre-lookup failure never hides the Donor's donation records.

### 2. Allocation & Delivery Workflow
1. Shelter Coordinator submits/edits requests (`submitShelterRequest`, `editShelterRequest`).
2. Admin runs `generateAllocationRecommendations` and stages matches via `stageAllocation` (atomically reducing `Donation.quantityAvailable`, updating `ShelterRequest.quantityFulfilled`, creating `Allocation` and `Delivery`).
3. Admin assigns an available volunteer with sufficient vehicle capacity (`assignVolunteerToDelivery`); assigned volunteer (or Admin) completes the delivery (`completeDelivery`), releasing centre capacity and updating volunteer completion metrics atomically.

### 3. Support & Notification Workflow
1. Any authenticated user creates a ticket (`createSupportRequest`) and exchanges messages (`replySupportRequest`).
2. Admins filter tickets, assign an owner, reply, and update statuses (`/admin/support`).
3. Workflow events and Admin announcements write per-user `Notification` rows displayed in `NotificationBell` and `/notifications`. Outbound SES emails remain `skipped_unconfigured` until a sender identity is verified.

---

## Current Operational Snapshot

Verified read-only on `2026-12-20`:
- 13/13 DynamoDB tables `ACTIVE` (`PAY_PER_REQUEST`, approximate `describe-table` `ItemCount`: `ActivityLog: 1`, `CollectionCentre: 1`, `Donation: 1`, `RoleApplication: 2`, `User: 3`, remaining 8 tables currently `0` records; no synthetic seed records added).
- 10/10 application Lambda functions on `nodejs22.x` (`8` updated on `2026-12-20T10:22Z`); **40 AppSync VTL pipeline guards** (`34` filter + `6` immutable mutation input guards) wired across 19 CloudFormation stacks.
- Cognito User Pool: `ESSENTIALS` tier, `MfaConfiguration: OFF`, `EmailSendingAccount: COGNITO_DEFAULT`, `AccountRecoverySetting: 1:verified_email`, `DeletionProtection: INACTIVE`, `4` users (`3` confirmed with verified emails, `1` unconfirmed, `1` unverified phone number; `Admins: 1`, `Donors: 3`, `Volunteers: 0`, `ShelterCoordinators: 0`).
- SES (`ap-south-1`): sandbox (`ProductionAccessEnabled: false`, `EnforcementStatus: HEALTHY`, `200`/day quota, `1`/sec, `0` verified sender identities, `0` configuration sets, `BOUNCE`/`COMPLAINT` suppression enabled). SNS & End User Messaging SMS (`ap-south-1`): sandbox (`$1` monthly cap, `0` verified destination numbers, no Cognito SMS IAM role).
- Static frontend live on AWS Amplify Hosting (`ap-south-1`, deployment job `5`, compatible with `MFA: OFF` and ready for `OPTIONAL` Email/SMS MFA once AWS prerequisites are approved).
