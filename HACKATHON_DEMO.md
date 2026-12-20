# WarmthGrid AI — Hackathon Demo Runbook

**Live Public URL:** [https://main.d1mulxif115bss.amplifyapp.com](https://main.d1mulxif115bss.amplifyapp.com)

## Before Presenting (2-Minute Checklist)

1. Open the live URL on desktop and verify the landing page loads cleanly over HTTPS.
2. Have authorized test accounts ready for **Admin** and **Donor** (plus optional approved Volunteer / Shelter Coordinator accounts if demonstrating those roles live). Never show passwords, MFA codes, or tokens on screen.
3. Confirm genuine records exist (do **not** fabricate impact numbers or claim demo records are live AWS data).
4. Optional backup: run `npm.cmd run dev` locally with **Local Demo Mode** if venue Wi-Fi drops, and clearly announce it is simulated browser-local data.

---

## Under-3-Minute YouTube Demo Script (WeMakeDevs Winter Hacks 2026)

*Target length: **2:45** (strictly under the **3:00** YouTube maximum). Upload as **Public** or **Unlisted** and verify the link opens in a signed-out/incognito window before submitting.*

| Time | Beat | Screen / Action | Spoken Script (Concise) |
| --- | --- | --- | --- |
| **0:00–0:20** | **1. Problem & Solution** | Landing page (`/`) | "Every winter, donors give coats and blankets while shelters face overnight shortages—yet disconnected spreadsheets cause overflows, slow deliveries, and weak privacy. WarmthGrid AI turns donated warmth into delivered warmth in one role-based AWS web app." |
| **0:20–0:35** | **2. Live Website** | Show HTTPS URL bar (`main.d1mulxif115bss.amplifyapp.com`), scroll hero + mobile view | "This is the live production build hosted on AWS Amplify Hosting in Mumbai (`ap-south-1`), with HTTPS, SPA routing, and HTTP security headers." |
| **0:35–1:00** | **3. Role-Based Security** | Visit `/donations` signed out → redirects to `/login`; show `/register` | "Signed-out users are redirected to Cognito sign-in. Public signup assigns only the `Donors` group in a post-confirmation Lambda—users can never self-assign Admin, Coordinator, or Volunteer access. Elevated roles go through an Admin-reviewed application workflow." |
| **1:00–1:30** | **4. AWS Architecture** | Show [docs/diagrams/warmthgrid-aws-architecture.svg](docs/diagrams/warmthgrid-aws-architecture.svg) | *(18s narration)* "WarmthGrid AI runs on AWS Amplify Gen 2 in Mumbai. Users load our React app from Amplify Hosting and sign in through Amazon Cognito, which enforces four role groups. Authorized reads go through AppSync directly to DynamoDB with field-level auth and 40 VTL guards, while all sensitive workflows—donations, deterministic allocation, delivery dispatch, and role approvals—run in 10 Lambda functions committing atomic transactions across 13 DynamoDB tables." |
| **1:30–2:10** | **5. Real Working Workflow** | Signed-in **Admin** (`/admin/centres`, `/admin/applications`) → **Donor** (`/donations` loading live centre, donation tracking/history, `/support` or `/notifications`) | "Here in the live Admin console, I register real collection centres and review role applications. Switching to a Donor account, `/donations` loads active centres using minimal GraphQL projections that hide Admin-only metadata. Donors register supplies atomically, track their own history after refresh, and use in-app support and notifications." |
| **2:10–2:30** | **6. What Makes It Useful** | Flash `/allocation` & `/inventory` privacy concept (or docs summary if empty) | "Operational views mask individual donor names server-side, shelter records are isolated by bare Cognito `sub`, and Smart Allocation uses transparent, deterministic scoring—urgency, proximity, inventory fit, and weather exposure—instead of a black box." |
| **2:30–2:45** | **7. Honest Limitations & Close** | End on landing page + GitHub URL | "To be transparent: no generative AI runs at runtime, no live GPS/weather feeds are claimed, Email/SMS OTP MFA is built in the frontend while SES/SMS remain in sandbox awaiting setup, and Volunteer/Coordinator live tests need approved accounts. Source and docs are public on GitHub—thank you!" |

*Recording rule: hide passwords, MFA codes, browser autofill popups, and any AWS Console account/pool IDs. Never claim fabricated relief deliveries or beneficiary totals.*

---

## Live Demo Sequence (5–7 Minutes)

### 1. Problem & Overview (30 seconds)
Open `/` on the live URL. Introduce the tagline — *Turning donated warmth into delivered warmth* — and explain how fragmented spreadsheets slow winter relief between donors, collection centres, shelters, and volunteers. Point out the role-based AWS architecture (Cognito, AppSync, Lambda, DynamoDB) and honest capability labels.

### 2. Authentication & Security Boundary (30 seconds)
Navigate directly to `/donations` while signed out to show immediate redirect to `/login`. Explain that public self-registration (`/register`) creates **Donors only** via the post-confirmation Lambda trigger — users cannot self-assign privileged roles.

### 3. Admin Collection-Centre Management (60 seconds)
1. Sign in as **Admin** (lands on `/admin`).
2. Highlight the Admin Overview cards and live operational snapshot.
3. Open **Collection Centre Management** (`/admin/centres`) and show the registered collection centre with capacity bar.
4. Briefly show **Admin Applications** (`/admin/applications`), **User Management** (`/admin/users`), and **Activity Feed** (`/admin/activity`).

### 4. Donor Donation Registration & Tracking (90 seconds)
1. Sign out (or use a second browser profile) and sign in as **Donor**.
2. Open **My Donations** (`/donations`) — show the live collection centre loaded without exposing Admin-only metadata (`adminUserId`).
3. Click **Register Donation**, fill in a genuine winter supply batch, review the confirmation step, and submit (only if creating a real test entry).
4. Show the new record immediately across **Overview**, **History**, and **Tracking**, refresh the browser to prove DynamoDB persistence, and show that unallocated donations can be cancelled cleanly by their owner.

### 5. Shelter Operations & Masked Inventory (45 seconds)
Explain (or sign in as a **Shelter Coordinator**) how `/inventory` masks individual donor names server-side via `listOperationalDonations`, while `/shelters` scopes shelter requests strictly to the assigned coordinator using bare Cognito `sub` ownership and reassignment fencing.

### 6. Volunteer Delivery & Smart Allocation (60 seconds)
Show `/allocation` (deterministic, explainable rule-based scoring — urgency, proximity, inventory fit, weather exposure — never misrepresented as generative AI) and `/deliveries` / `/volunteers` (atomic assignment, capacity checks, and completion transitions).

### 7. In-App Notifications & Support (30 seconds)
Open the **Notification Bell** (`/notifications`) and **Support & Messages** (`/support` or Admin `/admin/support`). Mention honestly that outbound Amazon SES email delivery is intentionally left unconfigured in sandbox mode while in-app notifications and support conversations are active.

### 8. Impact & Honest Close (30 seconds)
Open `/analytics` (Admin) to show live totals derived from DynamoDB. Close by summarizing the three innovations (end-to-end role-scoped AWS workflow, explainable allocation, defense-in-depth authorization) and honest limitations (no live GPS/SMS/QR/weather feeds yet).

---

## Disclosures to State Clearly

- Smart Allocation is **deterministic rule-based scoring**, not generative/predictive AI.
- Outbound **email via Amazon SES** and **Cognito Email/SMS MFA** are implemented in frontend/shared code but remain inactive server-side (Cognito `ESSENTIALS` tier with `MFA: OFF`, SES sandbox with `0` verified identities, SNS/End User Messaging SMS sandbox with `$1` cap and no IAM caller role). In-app notifications and support conversations are active.
- Live operational counts reflect genuine DynamoDB entries only — zero seeded fake impact totals.
- Volunteer and Shelter Coordinator end-to-end live testing requires approved accounts assigned to those Cognito groups.
