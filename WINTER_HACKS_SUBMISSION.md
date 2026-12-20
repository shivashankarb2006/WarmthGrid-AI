# Winter Hacks 2026 — Project Submission Writeup

### Project title
WarmthGrid AI

### Tagline
An AWS-powered platform coordinating winter relief donations, collection centres, shelters and volunteers.

### Problem
During winter and cold-snap periods, donations of coats, blankets, thermal innerwear, and heating kits often arrive without shared visibility into collection-centre storage capacity, urgent shelter shortages, or volunteer delivery availability. When organizations rely on disconnected spreadsheets and chat messages, supplies accumulate in the wrong locations, urgent shelter needs wait longer, donor information is harder to protect, and there is no reliable audit trail from drop-off to handoff.

### Solution
WarmthGrid AI is an AWS-powered winter-relief coordination platform connecting donors, collection centres, shelters and volunteers through a unified donation, inventory and delivery management system. Built with React, TypeScript, Vite, Tailwind CSS, and AWS Amplify Gen 2, it brings donation registration, centre capacity tracking, shelter onboarding/requests, explainable rule-based matching (Available / Required / Recommended / Shortfall + Staged Allocation History), delivery manifests, in-app notifications, and support conversations into one secure application powered by live AWS services.

### Key features
- **Role-based access:** Server-enforced authorization for `Admins`, `Donors`, `ShelterCoordinators`, and `Volunteers`. Public signup creates `Donors` only; Donors apply for elevated operational roles through a controlled Admin-reviewed application workflow (`/request-access` → `/admin/applications`).
- **Collection-centre management:** Admins register and edit collection centres, operating hours, lead contacts, and maximum unit capacities (`/admin/centres`) with live utilization tracking (`open` / `near_capacity`).
- **Donation registration and inventory:** Donors view active centres and register winter supply batches with quantity and capacity checks, updating `CollectionCentre.capacityUsed` atomically. Unallocated donations can be cancelled cleanly by their owner.
- **Donation tracking:** Donors follow their own batches across Overview, History, and Tracking tabs (`/donations`) while cross-Donor access is strictly blocked.
- **Shelter inventory:** Shelter Coordinators submit/edit requests for their assigned shelters (`/shelters`) and inspect operational inventory (`/inventory`) with individual donor names masked server-side.
- **Volunteer delivery management:** Admins assign available volunteers within vehicle capacity limits; assigned volunteers and Admins track and complete deliveries atomically (`/volunteers`, `/deliveries`).
- **Allocation recommendations:** Admins compare live supply against open shelter demand (`/allocation`) using deterministic, explainable scoring (urgency, proximity, inventory fit, weather exposure) and stage allocations atomically to prevent over-allocation.
- **Support tickets:** Authenticated users submit categorized tickets and exchange threaded messages (`/support`), managed by Admins with status updates and assignment (`/admin/support`).
- **Notifications:** Per-user in-app notification bell and inbox (`/notifications`) for workflow updates and Admin announcements.
- **Admin operations:** Centralized Admin console (`/admin`) covering user activation/deactivation (`/admin/users`), role applications, collection centres, donation status updates, audit logs (`/admin/activity`), and live operational totals (`/analytics`).

### AWS implementation
- **Amazon Cognito:** Manages email/password authentication, email confirmation, forgot/reset password, and four RBAC groups (`Admins`, `Donors`, `ShelterCoordinators`, `Volunteers`). A `post-confirmation` Lambda trigger creates the DynamoDB `User` profile (bare Cognito `sub`) and assigns only `Donors`.
- **AWS AppSync GraphQL:** Exposes the Amplify Data API defaulting to `userPool` authentication, enforcing field-level authorization and 40 custom VTL pipeline guards (34 filter guards + 6 immutable input guards) to block probing of restricted fields and unauthorized writes. Frontend `client.models.*.list()` helpers use explicit minimal `selectionSet` projections so non-Admin roles never request Admin-only or cross-owner attributes.
- **AWS Lambda (`nodejs22.x`):** Ten deployed application functions execute validated workflows — `post-confirmation`, `donation-operations`, `allocation-engine`, `dispatch-delivery`, `shelter-operations`, `activity-feed`, `role-applications`, `user-operations`, `support-operations`, and `notification-operations` — wired across 34 AppSync `AWS_LAMBDA` data sources.
- **Amazon DynamoDB (`PAY_PER_REQUEST`):** Thirteen active tables store operational, identity, audit, application, support, and notification records using secondary indexes, optimistic conditions, and atomic `TransactWriteItems` updates (including lock/fencing coordinator reassignment verified with strongly consistent `BatchGetItem`).
- **AWS Amplify Gen 2:** Defines Cognito auth, AppSync schema, Lambda functions, scoped IAM permissions, and DynamoDB resources as versioned TypeScript infrastructure-as-code.
- **AWS Amplify Hosting:** Serves the compiled React SPA over HTTPS in `ap-south-1` with SPA fallback rewrites (`200 → /index.html`) and HTTP security headers (`HSTS`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).

**Data flow:**  
`Browser (Amplify Hosting)` → signs in via `Amazon Cognito` (JWT with `sub` & `cognito:groups`) → calls `AWS AppSync GraphQL` → authorized model list queries read scoped `DynamoDB` fields via minimal `selectionSet`s, while mutations and sensitive queries invoke `AWS Lambda` → Lambdas validate caller identity/role/ownership and commit transactional updates to `DynamoDB` (and Cognito group assignment only during Admin-approved role reviews).

### Innovation
Most donation trackers stop at a pledge form or expose a single shared spreadsheet. WarmthGrid AI unites intake, shelter operations, dispatch, privacy-preserving inventory masking, and auditable role onboarding inside one least-privilege AWS system — paired with transparent rule-based allocation scores so coordinators see *why* a pairing is recommended instead of trusting a black box.

### Social impact
If adopted by NGOs, community drives, and shelter networks, WarmthGrid AI could improve visibility into where winter supplies are available, reduce mismatched drop-offs and capacity overflows, protect donor privacy, and provide a clear accountability trail from donation to shelter handoff. *No real-world relief distribution or beneficiary outcome totals are claimed yet; this project is currently a verified hackathon deployment.*

### Future scope
- **Demand forecasting:** Historical and seasonal forecasting once verified multi-season operational data exists.
- **Geographic coordination:** Map-based views and real distance/route calculations between collection centres and shelters.
- **Real-time delivery tracking:** Live GPS updates, push/SMS alerts, and QR handoff sign-off.
- **Email integration:** Verifying an Amazon SES sender identity and enabling production access for outbound emails (code is implemented and currently returns `skipped_unconfigured` in sandbox mode).
- **Advanced analytics:** Time-series historical dashboards, collection-centre archive/deactivation status, and a UI manifest modal wired to the existing `getMyAssignedDeliveryManifest` backend query.

### AI tools disclosure
AI-assisted development tools were used during development and submission preparation:
- **Antigravity** (agentic coding assistant) — used to inspect code, diagnose/fix authorization and compatibility issues, author regression tests, perform security/bundle scans, automate manual Amplify Hosting deployment, and draft documentation.
- **ChatGPT** — used for architectural planning, prompt structuring, and submission preparation guidance.

All code changes were verified with TypeScript checks, ESLint, 84 automated tests (including 18 mocked/pure Cognito MFA tests and 4 finalization regression tests), production builds, and live AWS configuration checks where noted. WarmthGrid AI does **not** run generative AI models inside the application backend; Smart Allocation is deterministic rule-based scoring.

### Verification note
Public deployment (Amplify Hosting job `5`), backend infrastructure, Donor end-to-end flow, and Admin collection-centre management are verified. Volunteer and Shelter Coordinator authenticated live journeys remain untested with live accounts because zero Cognito users are currently assigned to those groups. Cognito Email/SMS OTP MFA challenge UI is deployed, while server-side MFA remains `OFF` pending Amazon SES sender verification + production access (Email OTP) and SNS/End User Messaging IAM role + India DLT compliance + sandbox exit (SMS OTP).

### Live application
https://main.d1mulxif115bss.amplifyapp.com

### Source repository
https://github.com/shivashankarb2006/WarmthGrid-AI

### Demo video
PENDING — TO BE ADDED BY PROJECT OWNER.
