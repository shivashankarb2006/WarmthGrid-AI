# WarmthGrid AI — Security Overview

This document summarizes the implemented security architecture, controls verified in automated tests and live AWS configuration, and known remaining hardening opportunities.

---

## Authentication & Role Assignment

- **Amazon Cognito User Pool** is the default AppSync authorization mode (`userPool`). Unauthenticated public GraphQL access (`apiKey`) is disabled.
- **No self-elevation:** Public signup assigns only the `Donors` group inside the `post-confirmation` Lambda trigger. Privileged roles (`Admins`, `ShelterCoordinators`, `Volunteers`) cannot be selected client-side.
- **Role approval controls:** `reviewRoleApplication` requires the `Admins` group, verifies the target Cognito user's `sub` via `AdminGetUser`, and can assign only `Volunteers` or `ShelterCoordinators` (never `Admins`).
- **Owner identity standardization:** Every `ownerDefinedIn` authorization rule explicitly binds `.identityClaim('sub')` and stores bare Cognito `sub` values (never usernames, emails, or `sub::username`).

---

## Authorization & Data Isolation

- **Frontend guards are UX only:** `ProtectedRoute`, `RoleRoute`, and `AdminRoute` improve navigation; AppSync and Lambda enforce the authoritative security boundary.
- **Minimal `selectionSet` projections:** All 7 `client.models.*.list()` helpers in `src/lib/api.ts` explicitly omit Admin-only and cross-owner fields (`CollectionCentre.adminUserId`, `Shelter.reassignment*`, `ShelterRequest.createdByUserId`, `Allocation.approvedByUserId`, `Delivery.assignedVolunteerUserId`, `Delivery.shelterCoordinatorUserId`).
- **Cross-shelter & cross-donor isolation:**
  - Donors can read only their own `Donation` rows (`donorUserId == sub`) and cannot cancel or register under another Donor's ID.
  - Shelter Coordinators read masked operational inventory (`listOperationalDonations`) with individual donor names withheld; direct access to other shelters' records is blocked.
  - Volunteers read only their own profile and assigned deliveries; `getMyAssignedDeliveryManifest` verifies active assignment, `Volunteer.userId == sub`, and `activeDeliveryId == delivery.id`.
- **Disabled direct mutations:** Direct client writes are disabled on `Donation` (`create`), `ShelterRequest` (`create`, `update`), `Allocation` (`create`), `Delivery` (`create`), `ActivityLog`, `RoleApplication`, `SupportTicket`, `SupportMessage`, and `Notification`.
- **VTL pipeline guards:** **40** AppSync pipeline guards (34 filter guards + 6 immutable input guards, including `DonationStateMutationGuard` blocking direct client edits to `donorUserId`, `quantityTotal`, `quantityAvailable`, `status`, `centreId`, and `category`; `Allocation.status`; and `Volunteer.userId`).
- **Global `ActivityLog` privacy:** Coordinator reassignment no longer writes raw Cognito `sub` IDs into `ActivityLog.title`; support requests omit private ticket `subject` text; donation status updates omit raw free-text `notes`.
- **Lambda safety & atomicity:** `support-operations` uses a factory export so AWS Lambda's 2nd `Context` argument can never be misbound as an `EmailTransport`, sends email strictly post-commit, guards non-admin replies against concurrent `Closed` tickets, maps `'skipped_duplicate'` to `'not_applicable'`, and writes `ActivityLog` atomically with `SupportTicket` updates (`user-operations` does the same for `User.isActive`). `allocation-engine` validates allocatable `Donation.status` and updates it atomically (`allocated`/`depleted`) using `crypto.randomInt` tracking codes. `dispatch-delivery` fences `Volunteer.userId` and `CollectionCentre.capacityMax`. `shared/notifications.ts` sanitizes `linkPath` against backslashes/control chars and swallows transient write failures. `shared/volunteerCapacity.ts` uses `Object.hasOwn`.
- **Remaining security hardening note:** `adminSetUserActiveStatus` updates DynamoDB `User.isActive` atomically with `ActivityLog` but does not yet disable the Cognito user or enforce caller `isActive` across every Lambda (requires additive IAM permissions for Cognito `ListUsers`/`AdminDisableUser`/`AdminEnableUser`/`AdminUserGlobalSignOut` and user-table reads across handlers).
- **DynamoDB integrity:** Multi-step state changes use optimistic conditions and atomic `TransactWriteItems` chunks. Shelter coordinator reassignment uses atomic locking, ownership version fencing, and strongly consistent `BatchGetItem` verification.

---

## Cognito Dual-Channel MFA & OTP Controls (Local Frontend Complete; Server Pending)

- **Exclusive Cognito verification:** OTP challenges (`CONFIRM_SIGN_IN_WITH_EMAIL_CODE`, `CONFIRM_SIGN_IN_WITH_SMS_CODE`, `CONFIRM_SIGN_IN_WITH_TOTP_CODE`, `CONTINUE_SIGN_IN_WITH_MFA_SELECTION`, `CONTINUE_SIGN_IN_WITH_MFA_SETUP_SELECTION`, `CONTINUE_SIGN_IN_WITH_EMAIL_SETUP`, `CONTINUE_SIGN_IN_WITH_TOTP_SETUP`) are verified exclusively through `aws-amplify/auth` `confirmSignIn`. No custom plaintext OTP storage, frontend bypass flags, or hardcoded codes exist.
- **Zero persistent credential/OTP storage:** Pending MFA resend credentials live strictly in an in-memory React ref (`pendingCredentialsRef`) inside `AuthProvider`, never in `localStorage`, `sessionStorage`, URLs, logs, or error messages, and are cleared immediately on completion, cancellation, sign-out, or unmount.
- **Masked destinations:** `maskEmail` and `maskPhoneNumber` ensure full emails and phone numbers are never displayed on OTP screens.
- **Safe resend & throttling:** Resend uses a 60-second cooldown, disables repeated submissions while verifying, and re-initiates `signIn` honestly (standard Cognito has no standalone MFA resend endpoint).
- **Phone attribute integrity:** `AccountPage.tsx` no longer silently overwrites `phone_number` during general profile edits; phone updates require E.164 validation, explicit confirmation before replacing an already-verified number, and Cognito SMS OTP attribute verification (`confirmUserAttribute`).
- **Session gate:** `AuthContext` never populates `user` or grants route access until `confirmSignIn` returns `isSignedIn: true` and Cognito tokens hydrate via `refreshSession()`.
- **Current production status (`2026-12-20`):** Live Cognito pool is `ESSENTIALS` tier with `MfaConfiguration: OFF`, `EmailSendingAccount: COGNITO_DEFAULT`, `0` SES identities / `0` configuration sets (SES sandbox, `BOUNCE` + `COMPLAINT` account suppression enabled), no SNS caller role, and SNS/End User Messaging SMS in sandbox (`$1` limit, `0` verified numbers). `AccountPage` honestly displays MFA as disabled server-side and disables SMS phone verification until AWS SMS is configured. Neither real Email OTP nor real SMS OTP delivery has been executed yet.
- **Additional verified hardening observations:** Cognito App Client has `PreventUserExistenceErrors: ENABLED`, `ClientHasSecret: False`, `AuthSessionValidity: 3` minutes, `USER_SRP_AUTH` enabled; AppSync currently has `AWS_IAM` additional auth mode (rejected for Identity Pool IAM by VTL guards), `logConfig: false`, `xrayEnabled: false`, `wafWebAclArn: false`; User Pool `DeletionProtection: INACTIVE` (safe to enable to guard against accidental deletion with zero login impact, pending owner approval).

---

## Secrets, Frontend Bundle, & Headers

- **No hardcoded credentials:** `src/` and `dist/` scans returned **0 matches** for AWS access keys, session keys, private keys, account IDs, or bundled demo fixtures.
- **Public documentation hygiene:** Account IDs, API IDs, User Pool IDs, and internal endpoints are excluded from public docs.
- **Amplify Hosting HTTP security headers:** `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.
- **Unsafe DOM scan:** `src/` returned **0 occurrences** of `dangerouslySetInnerHTML`, `eval(`, `innerHTML`, or `console.log(`.

---

## Dependency Security Audit (`2026-12-20`)

- **Production runtime (`npm audit --omit=dev`):** **0 vulnerabilities**.
- **Development/build tooling (`npm audit`):** 53 transitive advisories (`4` critical, `38` high, `11` moderate), concentrated inside `@aws-amplify/backend`, `@aws-amplify/backend-cli`, and GraphQL codegen dependencies. These packages are **not** bundled into the browser `dist/` output and were **not** force-downgraded (because `npm audit fix --force` proposes breaking downgrades to `@aws-amplify/backend@0.5.1`). Monitor upstream Amplify Gen 2 releases to upgrade safely.

---

## Remaining Hardening Recommendations

- Enable Cognito MFA (optional or required for `Admins`).
- Enable DynamoDB Point-in-Time Recovery (PITR) for production workloads.
- Enable AppSync request logging, X-Ray tracing, and finite CloudWatch log retention policies.
- Consider removing the unused `AWS_IAM` additional auth mode if no external IAM client requires it, or keeping it strictly limited to backend service principals (already enforced by VTL guards rejecting Identity Pool IAM).
- Add a verified `Content-Security-Policy` header after testing against Cognito, AppSync, and font origins.
