# WarmthGrid AI — Testing Report

**Date:** `2026-12-20`

## Automated Verification Summary

*(Final run executed after the latest code updates; results recorded in the execution log below.)*

| Suite / Check | Command | Scope | Status |
| --- | --- | --- | --- |
| Frontend TypeScript | `npx tsc -b --noEmit` | All React/TS modules & MFA challenge types | **PASS** (exit 0) |
| Backend TypeScript | `npx tsc --noEmit -p amplify/tsconfig.json` | Amplify schema & 10 Lambda handlers | **PASS** (exit 0) |
| ESLint | `npm.cmd run lint` | Code quality, hooks, and TS lint rules | **PASS** (exit 0, 0 errors/warnings) |
| Unit / Auth / Synthesis / Regression Tests | `node --test tests/*.test.mjs` | 84 tests across 9 test files (incl. 18 MFA + 4 finalization regressions) | **PASS — 84/84** (`11.02s`) |
| Production Build | `npm.cmd run build` | Vite 8 Rolldown bundle & asset check | **PASS** (`716ms`; `index-CrALHdKj.js` `131.76 kB` / `22.87 kB` gzip) |
| Production Dependency Audit | `npm.cmd audit --omit=dev` | Runtime dependencies | **PASS — 0 vulnerabilities** |
| Secret & Demo Bundle Scan | Node scan across `dist/` (46 files) & source | Keys, account IDs, Gmail literals, `DEMO_*` constants | **PASS — 0 matches** |

### Test Files (80 Tests Total)
1. `tests/auth-and-contracts.test.mjs` — Role-based redirects, `AuthPage` / `AuthContext`, role navigation, `apiErrors`, donation quantity invariants, and secret scan.
2. `tests/donor-access-regression.test.mjs` — 7 regression tests covering Donor collection-centre access (`selectionSet` omitting `adminUserId`), own-donation scoping, cross-Donor isolation, Admin-only rejections, Admin centre management, atomic `registerDonation`, and invalid/unauthorized rejections.
3. `tests/frontend-security-contracts.test.mjs` — Route guards, dev-only demo mode, sign-out cleanup, Admin centre route checks, and GraphQL error formatting.
4. `tests/lambda-workflows.test.mjs` — Identity validation, `resolveAppSyncFieldName` top-level `event.fieldName` compatibility across AppSync Lambdas, `stageAllocation`, `registerDonation`, `submitShelterRequest`, `assignVolunteerToDelivery`, `completeDelivery`, `postConfirmation`, coordinator reassignment lock/fencing + strongly consistent verification, and manifest checks.
5. `tests/master-features.test.mjs` — Email template escaping, `sendNotificationEmail` (`skipped_unconfigured` & dedupe), `userOperations`, `supportOperations`, `notificationOperations`, and `cancelMyDonation`.
6. `tests/mfa-auth.test.mjs` — 18 mocked/pure tests covering Email OTP & SMS OTP challenges, invalid/expired codes, 60s resend cooldown & in-memory-only credentials, MFA selection/setup/TOTP fallback, unverified phone/email guards, phone-overwrite regression guard, delivery/network/throttle errors, session gating, all 4 role routes, logout cleanup, password recovery, and optional E.164 registration validation. *(Mocked tests do NOT prove live Email or SMS delivery.)*
7. `tests/role-applications.test.mjs` — Schema bounds, atomic pending locks, verified Cognito email check, Admin-only review assigning only `Volunteers`/`ShelterCoordinators`, cursor validation.
8. `tests/schema-authorization.test.mjs` — Synthesized CDK/GraphQL SDL assertions (`identityClaim: "sub"`, disabled unsafe mutations/subscriptions, 40 VTL pipeline guards incl. `DonationStateMutationGuard`, least-privilege IAM & exact GSI policies).
9. `tests/finalization-regressions.test.mjs` — 4 regression tests verifying `support-operations` Lambda `Context` safety & ticket-subject redaction & post-commit email guard, `allocation-engine` `Donation.status` lifecycle & condition fencing, `volunteerCapacity` `Object.hasOwn` & `notifications` `linkPath`/best-effort swallow, and frontend finalization contracts (`LandingPage`, `BrandMark`, `getMyAssignedDeliveryManifest`, `NotificationBell`, `AdminApplicationsPage`, cancelled exclusion, WCAG AA `--color-ink-subtle`).

## Live AWS Verification (`2026-12-20`)

- **Infrastructure:** 19 CloudFormation stacks, 13 `ACTIVE` DynamoDB tables, 10 `nodejs22.x` application Lambda functions, 34 AppSync `AWS_LAMBDA` data sources, 4 Cognito groups (`Admins: 1`, `Donors: 3`, `ShelterCoordinators: 0`, `Volunteers: 0`; `4` total users: `3` confirmed with verified email, `1` unconfirmed, `1` unverified phone number).
- **Backend deployment (`warmthgrid-m3`, `2026-12-20T10:21:59–10:22:10Z`):** Non-destructive Amplify sandbox update completed in `119.76s` (`SAME_POOL_AND_API: true`), updating **8** `nodejs22.x` Lambda functions (`allocation-engine`, `dispatch-delivery`, `donation-operations`, `notification-operations`, `role-applications`, `shelter-operations`, `support-operations`, `user-operations`) and AppSync VTL pipeline guards (`40` total incl. `DonationStateMutationGuard`). Untouched `post-confirmation` and `activity-feed` remained unchanged.
- **Live Data Counts (approximate `describe-table` `ItemCount`, post-deploy):** `ActivityLog: 1`, `CollectionCentre: 1`, `Donation: 1`, `RoleApplication: 2`, `User: 3`, remaining 8 tables `0` (all `13/13` tables `ACTIVE`; zero synthetic/fake records seeded).
- **Resolver Inspection:** Verified live `Query.listCollectionCentres` pipeline order, `CollectionCentreAdminUserIdDataResolverFn` restricting `adminUserId` to `Admins`, `CollectionCentreRestrictedFilterGuard` blocking non-Admin `adminUserId` filters, and `QuerylistDonationsauth0Function` scoping `Donation` reads to `donorUserId == sub`.
- **SES Status (`ap-south-1`):** Sandbox mode (`ProductionAccessEnabled: false`, `SendingEnabled: true`, `EnforcementStatus: HEALTHY`, `Max24HourSend: 200`, `MaxSendRate: 1`, `SentLast24Hours: 0`, `EmailIdentities: 0`, `ConfigurationSets: 0`, account suppression enabled for `BOUNCE` and `COMPLAINT`).
- **CloudWatch (`donationoperationslambda`):** Confirmed the prior `event.info.fieldName` `TypeError` stopped after the `resolveAppSyncFieldName` redeploy; no unexpected runtime crash caused the Donor `Unauthorized` error.

## Role Verification Matrix

| Role | Verification Method | Status |
| --- | --- | --- |
| **Donor** | Manually verified authenticated end-to-end by project owner (`CollectionCentre` list, `Register Donation`, Records, History, Tracking) + 7 automated regression tests + live resolver checks | **PASS** |
| **Admin** | Collection-centre registration manually verified by owner; Admin routes, user management, applications, support, analytics, and allocations covered by automated tests & live resolver checks (full multi-entity browser smoke test pending operational seed records) | **PARTIAL** |
| **Volunteer** | Backend auth, manifest ownership, availability, and completion covered by automated tests; **0** Volunteer accounts currently in Cognito for live browser testing | **PARTIAL (untested live)** |
| **Shelter Coordinator** | Backend auth, shelter ownership, masked inventory, and reassignment fencing covered by automated tests; **0** Coordinator accounts currently in Cognito for live browser testing | **PARTIAL (untested live)** |

## Public Endpoint & Responsive Verification (`2026-12-20`, Pre-Job 4 Audit + Job `4` Deploy)

- **Pre-Job 4 headless browser audit (all 5 requested viewports):** Verified `1920×1080`, `1366×768`, `768×1024`, `390×844`, and `360×800` across `/`, `/login` (incl. reload), `/register` (incl. reload), `/confirm`, `/donations → /login`, and `/nonexistent-qa-route`. Result: **HTTP 200, `0` console errors, `0` failed requests (`>= 400`), `0` broken images**. Discovered 2 header layout defects on `/` (`768×1024` brand tagline overlapping `"Problem"` nav link; `360×800` `"AI"` badge clipping near `"Sign In"`).
- **Job `5` live deployment & HTTP verification:** Fixed both header defects (`lg:flex` nav, `xl:` tagline, compact `BrandMark`, `shrink-0` link), added Admin Shelter/Volunteer onboarding UI and enhanced Smart Allocation explainability, deployed manual ZIP **job `5`** (`SUCCEED`, `298,100` bytes, `46` entries), and verified `curl.exe -sI` returns **HTTP 200** with `HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.
- **Authenticated browser verification:** Donor flow was manually verified earlier by the project owner; live Admin multi-entity, Volunteer, Shelter Coordinator, and real Email/SMS OTP MFA sign-in tests remain pending manual sign-in and AWS SES/SMS setup.

## Manual 4-Role End-to-End Test Procedure (Pending Volunteer & Coordinator Accounts)

Run these steps once dedicated Cognito test accounts exist in `Admins`, `Donors`, `ShelterCoordinators`, and `Volunteers` (never invent credentials or commit PII):

1. **Admin (`/admin`, `/admin/centres`, `/shelters`, `/deliveries`, `/allocation`, `/admin/applications`):**
   - Sign in → confirm redirect to `/admin`.
   - Open `/admin/centres` → confirm centre capacity bar and status update cleanly when editing `capacityMax >= capacityUsed`.
   - Open `/shelters` → click **Register Shelter** (create a test shelter) → click **Assign / Reassign Coordinator** → link an active `shelter_coordinator` user (verify `ownershipVersion` increments via Lambda).
   - Open `/deliveries` → click **Add Volunteer Profile** → link an active `volunteer` user within vehicle bounds (`ECargoBike` 1–40, `Hatchback` 1–60, `SUV` 1–100, `CargoVan` 1–250).
2. **Donor (`/dashboard`, `/donations`, `/support`, `/notifications`, `/profile`):**
   - Sign in → confirm redirect to `/dashboard`.
   - Open `/donations` → verify collection centres load without `adminUserId` errors → register a donation → verify it appears in Overview, History, and Tracking after reload, and test `Cancel` on an unallocated batch (confirm capacity releases).
3. **Shelter Coordinator (`/dashboard`, `/shelters`, `/inventory`, `/deliveries`):**
   - Sign in → confirm only assigned shelters appear on `/shelters` (no other shelters).
   - Submit a supply request (confirm blank `notes` is blocked inline) → edit quantity/notes → open `/inventory` and verify individual donor names remain masked server-side.
4. **Admin Allocation → Volunteer Assignment → Completion (`/allocation`, `/deliveries`):**
   - As Admin on `/allocation` → confirm Available / Required / Recommended / Shortfall cards, Insufficient Stock panel, and explainability weights match DynamoDB → click **Stage Allocation** → confirm record moves into **Staged Allocation History** and creates a `pending` delivery.
   - As Admin on `/deliveries` → assign an available volunteer with sufficient capacity → verify delivery status flips to `assigned`.
   - As Volunteer on `/deliveries` → click **View Manifest** (confirm `getMyAssignedDeliveryManifest` returns pickup centre & destination shelter addresses without coordinator/donor PII) → click **Confirm Delivery Complete** → confirm status becomes `completed`, centre `capacityUsed` decrements, and volunteer availability returns to `available`.
5. **Cross-Role Negative Checks:**
   - As Donor, confirm `/admin` and `/allocation` are blocked.
   - As Volunteer, confirm calling `getMyAssignedDeliveryManifest` for another volunteer's delivery ID returns `Unauthorized`.
