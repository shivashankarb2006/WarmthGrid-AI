# WarmthGrid AI

**Turning donated warmth into delivered warmth.**

An AWS-powered platform coordinating winter relief donations, collection centres, shelters, and volunteers.

- **Live Application:** [https://main.d1mulxif115bss.amplifyapp.com](https://main.d1mulxif115bss.amplifyapp.com)
- **Source Repository:** [https://github.com/shivashankarb2006/WarmthGrid-AI](https://github.com/shivashankarb2006/WarmthGrid-AI)
- **Hackathon:** WeMakeDevs Winter Hacks 2026 (Winter & Festive-Season Solutions)

---

## 1. Problem Statement

Every winter, community donors contribute coats, blankets, thermal wear, and heating kits while shelters face urgent overnight shortages. Yet donations, collection-centre storage capacity, shelter requests, and volunteer delivery availability are often tracked across disconnected spreadsheets, phone calls, and chat threads. That fragmentation causes storage overflows, mismatched supplies, delayed deliveries, poor privacy around donor and shelter records, and no dependable audit trail.

## 2. Target Users

- **Donors:** Individuals, community drives, and corporate contributors who want to check open drop-off capacity, register donations cleanly, and track status.
- **Collection-Centre & NGO Administrators:** Operators who register centres, monitor capacity, verify role requests, run allocations, manage users, review audit logs, and respond to support tickets.
- **Shelter Coordinators:** Shelter representatives who submit supply requests, view privacy-safe operational stock, and track incoming deliveries for their assigned shelters only.
- **Volunteers:** Delivery helpers who manage availability, review assigned runs, and confirm completion within vehicle capacity limits.

## 3. Proposed Solution

WarmthGrid AI unifies the winter-relief workflow inside one responsive, role-aware web application backed by AWS Amplify Gen 2. Every sensitive read and state transition is enforced server-side across Amazon Cognito groups, AWS AppSync field-level authorization, VTL pipeline guards, AWS Lambda transactional handlers, and Amazon DynamoDB.

---

## 4. Key Features

- **Role-Based Authentication & Onboarding:** Email sign-in, Donor self-registration (with optional E.164 phone number), email confirmation (`/confirm`), forgot/reset password flow, session restoration, cross-tab sync, safe account switching, and local **Cognito MFA challenge handling** (`EMAIL` OTP, `SMS` OTP, MFA method selection, setup prompts, and `TOTP` fallback) via Amazon Cognito. Public signup assigns `Donors` only; privileged roles cannot be self-selected. *(Server-side Cognito MFA activation remains pending AWS SES/SMS prerequisites and approval — live production currently reports `mfa_configuration: NONE`.)*
- **Controlled Role Applications:** Donors can apply for `Volunteer` or `ShelterCoordinator` access (`/request-access`) and track progress (`/my-applications`). Admins review submissions (`/admin/applications`), and approval assigns only the matching existing Cognito group.
- **Collection-Centre Management (Admin):** Create and update centres, operating hours, lead names, and capacity limits (`/admin/centres`), with capacity utilization bars and status (`open` / `near_capacity`).
- **Donation Registration & Tracking (Donor / Admin):** Check available centre capacity, register donations with review confirmation, view records/history/tracking tabs (`/donations`), and cancel unallocated donations atomically.
- **Shelter Requests & Masked Inventory (Coordinator / Admin):** Manage requests strictly for assigned shelters (`/shelters`) and inspect operational inventory (`/inventory`) with individual donor names masked server-side.
- **Explainable Rule-Based Allocation (Admin):** Compare live supply vs. open shelter demand (`/allocation`) with per-card Available / Required / Recommended / Shortfall indicators, unmatched insufficient-stock warnings, deterministic scoring factors (urgency, proximity, inventory fit, weather exposure — never ML), atomic staging, and persisted Staged Allocation History.
- **Admin Shelter & Volunteer Onboarding:** Register partner shelters, assign/reassign coordinators via `reassignShelterCoordinator` (`/shelters`), and create linked volunteer profiles with vehicle capacity limits (`/deliveries`, `/volunteers`).
- **Volunteer Dispatch & Delivery Tracking (Volunteer / Coordinator / Admin):** Assign available volunteers within vehicle capacity, toggle availability, unassign (Admin), and confirm delivery completions atomically (`/volunteers`, `/deliveries`).
- **In-App Notifications & Support Conversations:** Per-user notification bell and inbox (`/notifications`), threaded support tickets (`/support`, `/admin/support`), and Admin announcements (`/admin/users`).
- **Audit Log & Admin Operations:** Chronological backend `ActivityLog` feed (`/admin/activity`), live operational totals (`/analytics`), and user activation/deactivation (`/admin/users`).

---

## 5. How WarmthGrid AI Works

1. **Authenticate:** Users sign in through Amazon Cognito. A `post-confirmation` Lambda creates the user profile and places new signups strictly into the `Donors` group.
2. **Prepare Centres:** An Admin registers active collection centres with maximum unit capacities.
3. **Register & Track Donations:** Donors load open centres (using explicit minimal GraphQL `selectionSet` projections omitting Admin-only metadata) and submit donations through `registerDonation`, which atomically writes the `Donation`, increments `CollectionCentre.capacityUsed`, and logs an `ActivityLog` event.
4. **Request & Match Supplies:** Shelter Coordinators submit requests for assigned shelters. Admins run `generateAllocationRecommendations` and stage matches atomically via `stageAllocation`, creating linked `Allocation` and `Delivery` records while preventing over-allocation.
5. **Dispatch & Deliver:** Admins assign available volunteers within capacity limits; volunteers or Admins confirm delivery completion atomically, updating centre capacity and volunteer counters.
6. **Communicate & Audit:** Support tickets, notifications, and audit events keep all participants informed inside the app.

---

## 6. Technology Stack

- **Frontend:** React 19, TypeScript 6, Vite 8 (Rolldown code splitting), Tailwind CSS 4, React Router 7, Lucide React
- **AWS Cloud & Backend:** AWS Amplify Gen 2, Amazon Cognito User Pools, AWS AppSync GraphQL, AWS Lambda (`nodejs22.x`), Amazon DynamoDB (`PAY_PER_REQUEST`), AWS Amplify Hosting
- **Quality & Tooling:** ESLint 10, TypeScript strict mode, Node.js native test runner (`node --test`)

---

## 7. AWS Architecture

See [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md) for the full Mermaid diagram, 13 DynamoDB models, 10 Lambda functions, and authorization matrix.

```text
Browser Client (React 19 + TypeScript + Vite 8)
  ├── AWS Amplify Hosting (Static SPA CDN + SPA fallback + HTTP security headers)
  ├── Amazon Cognito User Pool (Auth & 4 RBAC groups)
  └── AWS AppSync GraphQL (default userPool auth, field-level auth, 40 VTL guards)
        ├── Authorized DynamoDB reads (minimal selectionSet projections)
        └── 34 AWS_LAMBDA data sources → 10 nodejs22.x Lambda functions
              ├── Transactional reads/writes → 13 PAY_PER_REQUEST DynamoDB tables
              ├── Controlled group assignment → Amazon Cognito (role approval only)
              └── Optional email templates → Amazon SES (sandbox, unconfigured)
```

---

## 8. Role-Based Functionality

| Role | Primary Routes | Verified Scope |
| --- | --- | --- |
| **Donor** | `/dashboard`, `/donations`, `/request-access`, `/my-applications`, `/support`, `/notifications`, `/profile` | Own donations only; read-only open centres; role requests; support & notifications |
| **Shelter Coordinator** | `/dashboard`, `/shelters`, `/inventory`, `/deliveries`, `/my-applications`, `/support`, `/notifications`, `/profile` | Assigned shelters/requests only; donor names masked in inventory |
| **Volunteer** | `/dashboard`, `/deliveries`, `/volunteers`, `/my-applications`, `/support`, `/notifications`, `/profile` | Own profile & assigned deliveries only; availability & completion |
| **Admin** | `/admin`, `/admin/applications`, `/admin/users`, `/admin/centres`, `/admin/activity`, `/admin/support`, `/donations`, `/shelters`, `/allocation`, `/volunteers`, `/deliveries`, `/analytics`, `/notifications`, `/profile` | Full governance, centre management, role reviews, allocation staging, dispatch, audit logs |

---

## 9. Screenshots

Only genuine screenshots captured from the real running application are included — no fabricated or mock impact screenshots are shown.

| Mobile Landing Page | Cognito Sign-In Page |
| --- | --- |
| ![WarmthGrid AI mobile landing page](docs/screenshots/landing-page-mobile.png) | ![WarmthGrid AI sign-in page](docs/screenshots/login-page.png) |

*(Additional screenshots to capture manually after signing in:)*

- <!-- Placeholder: Desktop Landing page screenshot --> **Desktop Landing Page** — *Manual capture pending*
- <!-- Placeholder: Admin dashboard screenshot --> **Admin Dashboard** — *Manual capture pending (requires Admin sign-in)*
- <!-- Placeholder: Collection-centre management screenshot --> **Collection-Centre Management** — *Manual capture pending (requires Admin sign-in)*
- <!-- Placeholder: Donor dashboard & donation registration screenshot --> **Donor Dashboard & Donation Registration** — *Manual capture pending (requires Donor sign-in)*
- <!-- Placeholder: Donation history and tracking screenshot --> **Donation History & Tracking** — *Manual capture pending (requires Donor sign-in)*
- <!-- Placeholder: Shelter management screenshot --> **Shelter Management** — *Manual capture pending (requires Admin or Shelter Coordinator sign-in)*

*(See [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md) for the rendered Mermaid architecture diagram.)*

---

## 10. Local Installation, Environment & Commands

### Prerequisites

- Node.js compatible with Vite 8 and `package-lock.json`
- npm
- A Git-ignored `amplify_outputs.json` generated from your own AWS Amplify Gen 2 backend (never commit credentials or place AWS keys in `VITE_*` variables)

### Install & Run

```powershell
npm.cmd ci
npm.cmd run dev
```

No `.env` file is required by the frontend. Runtime AWS configuration is read exclusively from `amplify_outputs.json`.

### Development, Verification & Build Commands

```powershell
npx tsc -b --noEmit                          # Frontend TypeScript check
npx tsc --noEmit -p amplify/tsconfig.json    # Backend TypeScript check
npm.cmd run lint                             # ESLint check
node --test tests/*.test.mjs                 # 84 automated unit/auth/MFA/synthesis/regression tests
npm.cmd run build                            # Production bundle into dist/
npm.cmd audit --omit=dev                     # Production dependency vulnerability audit
```

### Optional Development-Only Local Demo Mode

On the Vite dev server only (`import.meta.env.DEV`), Local Demo Mode previews UI flows using browser-local sample data without calling AWS. Demo fixtures are excluded from production builds (`dist/`).

### Provisioning the First Admin Account

Public signup creates `Donors` only. An authorized AWS operator can add an existing Cognito user to the existing `Admins` group:

```powershell
.\scripts\provision-admin.ps1 -UserPoolId '<your-user-pool-id>' -Username '<existing-cognito-username>'
```

The user must sign out and sign back in to refresh Cognito group claims.

---

## 11. Deployment Overview

- **Backend:** Deployed with AWS Amplify Gen 2 in `ap-south-1` (`13` active DynamoDB tables, `10` active `nodejs22.x` Lambda functions, `34` AppSync Lambda data sources, `4` Cognito groups).
- **Frontend Hosting:** Prebuilt static `dist/` deployed manually to AWS Amplify Hosting (`ap-south-1`) with SPA rewrite rules (`200 → /index.html`) and HTTP security headers (`HSTS`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).
- See [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) for the exact repeatable deployment steps.

---

## 12. AI Tools Disclosure

AI-assisted development tools were used during planning, implementation review, debugging, test authoring, and documentation drafting, with all changes verified through TypeScript checks, ESLint, automated tests, live AWS configuration inspection, and manual testing where noted:

- **Antigravity** (agentic IDE assistant) — code inspection, targeted fixes, regression test authoring, Amplify Hosting deployment automation, security scanning, and documentation drafting.
- **ChatGPT** — architectural planning, prompt formulation, and hackathon preparation support.

No AI model is called at runtime inside WarmthGrid AI's application backend; Smart Allocation uses deterministic rule-based scoring.

---

## 13. Known Limitations

- **Rule-based allocation:** Smart Allocation computes deterministic, explainable scores (not generative or predictive AI).
- **Volunteer & Shelter Coordinator live testing:** Automated backend, authorization, and synthesis tests pass, and both Donor and Admin centre-creation flows were manually verified; however, `0` Cognito accounts are currently assigned to `Volunteers` or `ShelterCoordinators`, so authenticated end-to-end live testing for those two roles remains pending.
- **Outbound email (SES) inactive:** Email templates and sending code exist and return `skipped_unconfigured`. Amazon SES remains in sandbox mode with no verified sender identity; in-app notifications and support tickets are the active channels.
- **Real-world deployment scope:** WarmthGrid AI is a hackathon prototype with genuine cloud infrastructure; no real-world beneficiary distribution, user growth, or relief impact figures are claimed.
- **Planned future features not yet built:** Demand forecasting, live GPS/route tracking, geographic maps, SMS/push notifications, QR delivery sign-off, live weather APIs, historical time-series analytics, and a collection-centre inactive/archived status. *(`getMyAssignedDeliveryManifest` UI modal, Admin `Shelter` creation + `reassignShelterCoordinator`, and Admin `Volunteer` profile creation are now implemented.)*
- **Cognito MFA (Email OTP & SMS OTP) pending cloud enablement:** Frontend OTP verification, challenge selection, masked destinations, 60-second resend cooldown, and profile phone-verification / MFA preference controls are implemented and unit-tested locally. The live Cognito User Pool is already on the `ESSENTIALS` tier, but MFA remains `OFF` pending Amazon SES sender verification + sandbox exit (for Email OTP), SNS/End User Messaging SMS IAM role + India DLT compliance + sandbox exit (for SMS OTP), and explicit deployment approval. Neither real Email OTP nor real SMS OTP delivery has been tested yet.
- **Dev-tooling advisories:** Production runtime dependencies (`npm audit --omit=dev`) have **0 vulnerabilities**. Transitive advisories exist inside dev/build-time Amplify CLI/CDK dependencies (not bundled into `dist/`); see [SECURITY_OVERVIEW.md](SECURITY_OVERVIEW.md).

---

## 14. Credits & Licences

- Built by **Shivashankara B** ([shivashankarb2006](https://github.com/shivashankarb2006)) for **WeMakeDevs Winter Hacks 2026**.
- **Demo video and presentation collaborator:** **Sheik Ahmed** ([Ahmed-coder874](https://github.com/Ahmed-coder874)) — demo video production and presentation support. Contact: [sheikahmedmuzammil@gmail.com](mailto:sheikahmedmuzammil@gmail.com).
- Built with open-source libraries including React, TypeScript, Vite, Tailwind CSS, React Router, Lucide React, and AWS Amplify (each governed by its respective upstream license).
- **Repository License:** No `LICENSE` file is currently included in this repository (default copyright / all rights reserved applies until the repository owner adds an explicit license such as MIT).

---

## Documentation Index

- [WINTER_HACKS_SUBMISSION.md](WINTER_HACKS_SUBMISSION.md) — Concise judge-ready hackathon writeup
- [SUBMISSION_METADATA.md](SUBMISSION_METADATA.md) — Submission metadata & pending manual fields
- [AWS_ARCHITECTURE.md](AWS_ARCHITECTURE.md) — Exact AppSync direct vs. Lambda paths, editable SVG diagram, and 15–20s narration
- [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md) — Mermaid architecture diagram, 13 tables, 10 Lambdas, data flows
- [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) — Amplify Hosting manual deployment, SPA routing, headers, cost notes
- [SECURITY_OVERVIEW.md](SECURITY_OVERVIEW.md) — Auth rules, field-level guards, scans, dependency audit
- [TESTING_REPORT.md](TESTING_REPORT.md) — Automated tests, live AWS verification, role matrix
- [HACKATHON_DEMO.md](HACKATHON_DEMO.md) — 5–7 minute demo runbook
- [HACKATHON_PITCH.md](HACKATHON_PITCH.md) — Pitch summary
- [SUBMISSION_CHECKLIST.md](SUBMISSION_CHECKLIST.md) — Final readiness checklist
