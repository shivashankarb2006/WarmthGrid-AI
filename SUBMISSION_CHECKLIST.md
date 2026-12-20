# Winter Hacks 2026 — Submission Checklist

**Live Application URL:** [https://main.d1mulxif115bss.amplifyapp.com](https://main.d1mulxif115bss.amplifyapp.com)

---

## 1. Source Code & Quality
- [x] Complete React 19 + TypeScript 6 + Vite 8 + Tailwind CSS 4 frontend preserved and polished.
- [x] Role-based navigation, lazy route loading, Rolldown vendor chunk splitting (`index` chunk ~`20.7 kB` gzip).
- [x] Explicit minimal `selectionSet` projections on all 7 `client.models.*.list()` helpers (fixes Donor `CollectionCentre.adminUserId` error and 4 latent cross-role risks).
- [x] `OperationalDonationInventory` decoupled via `Promise.allSettled`.
- [x] Frontend TypeScript, backend TypeScript, ESLint, **84 automated tests** (incl. 18 mocked/pure MFA tests & 4 finalization regressions), and production build verified (see [TESTING_REPORT.md](TESTING_REPORT.md)).
- [x] Production dependencies (`npm audit --omit=dev`): **0 vulnerabilities**.
- [x] Production `dist/` bundle scanned: **0 hardcoded credentials, account IDs, or demo fixtures**.

## 2. Backend & Cloud Deployment
- [x] AWS Amplify Gen 2 backend deployed in `ap-south-1`.
- [x] 13/13 DynamoDB tables `ACTIVE` (`PAY_PER_REQUEST`).
- [x] 10/10 `nodejs22.x` application Lambda functions `Active` (with `resolveAppSyncFieldName` deployed).
- [x] 34/34 AppSync `AWS_LAMBDA` data sources wired.
- [x] Amazon Cognito User Pool with `Admins`, `Donors`, `ShelterCoordinators`, `Volunteers` groups.
- [x] Live data preserved (approx. `ItemCount`: `CollectionCentre: 1`, `RoleApplication: 2`, `User: 3`; zero synthetic seed records).

## 3. Public Hosting
- [x] AWS Amplify Hosting app deployed in `ap-south-1` via manual prebuilt `dist/` ZIP (no GitHub push required, no domain purchased).
- [x] SPA fallback rewrite (`200 → /index.html`) configured for client-side routes.
- [x] Security headers configured (`HSTS`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
- [x] Live public URL verified (job `5`, HTTP `200`, all 5 security headers; pre-job 4 `1920`/`1366`/`768`/`390`/`360` responsive audit uncovered 2 header issues fixed in job `4` and retained in job `5`).
- [x] Cognito MFA frontend (`EMAIL` / `SMS` / selection / setup / masked OTP / 60s cooldown / phone verification / MFA preferences) deployed safely to existing Amplify Hosting app (job `5`) with honest server-disabled status while Cognito `MfaConfiguration` remains `OFF`.
- [ ] Complete AWS SES sender verification + production access (Email OTP) and SNS/End User Messaging SMS setup (SMS OTP) before enabling `OPTIONAL` MFA in production.

## 4. Authentication & Authorization
- [x] Public signup assigns `Donors` only (no self-elevation).
- [x] Forgot/reset password, session restoration, cross-tab sync, and safe account switching implemented.
- [x] 40 AppSync VTL pipeline guards (incl. `DonationStateMutationGuard`) and field-level auth protect Admin-only and cross-owner fields.
- [x] Live Donor workflow manually verified by project owner (centres, registration, records, history, tracking).
- [ ] Complete live browser smoke tests with approved `Volunteers` and `ShelterCoordinators` accounts (0 currently provisioned in Cognito).

## 5. Documentation & Pitch Materials
- [x] `README.md` refreshed with live URL and accurate deployed state (no internal AWS IDs).
- [x] `PROJECT_ARCHITECTURE.md` refreshed with Mermaid diagram, 13 models, and 10 Lambdas.
- [x] `AWS_ARCHITECTURE.md` and editable SVG diagram (`docs/diagrams/warmthgrid-aws-architecture.svg`) created with 15–20s narration and exact direct-DDB vs. Lambda paths.
- [x] `DEPLOYMENT_GUIDE.md` maintained (manual hosting steps, SES personal-Gmail guide & prod-access draft, India DLT/SMS plan & IAM role template, DeletionProtection note).
- [x] `SECURITY_OVERVIEW.md` maintained (auth/data isolation, MFA controls, SES suppression check, bundle scan, dependency audit).
- [x] `TESTING_REPORT.md` maintained (84/84 automated + live AWS + role matrix + manual 4-role test procedure).
- [x] `HACKATHON_DEMO.md` updated with timestamped `< 3:00` YouTube demo script and 5–7 minute runbook.
- [x] `HACKATHON_PITCH.md` updated (innovations, achievements, 80 tests, impact, and roadmap).
- [x] `docs/architecture.md` aligned with live deployed state.

## 6. Pending Manual / Submission Metadata Items
- [x] Public GitHub repository URL (`https://github.com/shivashankarb2006/WarmthGrid-AI`) synchronized with latest local verified changes.
- [ ] Attach team name, registration details, and published YouTube demo link (`< 3:00`, public/unlisted, verified incognito) in the official submission portal (`https://www.wemakedevs.org/hackathons/winter-hacks/submit`).
- [ ] Capture and attach authenticated screenshots from your signed-in Admin and Donor sessions if required by the submission portal.
- [ ] *(Optional / post-hackathon)* Verify a personal Gmail or owned domain sender identity in Amazon SES (`ap-south-1`), submit SES production access, and evaluate enabling `OPTIONAL` Email MFA and Cognito `DeletionProtection`.
- [ ] Rehearse and record the `< 3:00` script in [HACKATHON_DEMO.md](HACKATHON_DEMO.md).

## Disclosed Limitations
- Deterministic rule-based allocation (not generative/predictive AI).
- Outbound email via SES inactive (sandbox mode, no verified sender); in-app notifications & support active.
- No live GPS telemetry, SMS/push alerts, QR sign-off, or live weather API integration.
- No collection-centre inactive/archived enum status (`open` / `near_capacity` only).
- `getMyAssignedDeliveryManifest` UI modal, Admin `Shelter` creation + `reassignShelterCoordinator`, and Admin `Volunteer` profile creation are now wired; collection-centre archive status remains pending.
- Dev-only transitive advisories exist in Amplify CLI/CDK tooling (not bundled into `dist/`); runtime deps have 0 vulnerabilities.
