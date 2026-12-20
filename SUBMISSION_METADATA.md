# WarmthGrid AI — Submission Metadata

## Core Submission Fields

- **Project name:** WarmthGrid AI
- **Tagline:** An AWS-powered platform coordinating winter relief donations, collection centres, shelters and volunteers.
- **Hackathon:** WeMakeDevs Winter Hacks 2026
- **Category / theme:** Winter relief coordination (winter and festive-season solutions)
- **Repository URL:** https://github.com/shivashankarb2006/WarmthGrid-AI
- **Repository visibility:** Public
- **Live URL:** https://main.d1mulxif115bss.amplifyapp.com
- **Demo video:** PENDING — TO BE ADDED BY PROJECT OWNER. *(Requirement: YouTube public/unlisted video, under 3 minutes, visibly demonstrating AWS integration.)*
- **Official submission form:** https://www.wemakedevs.org/hackathons/winter-hacks/submit

## Participant & Team

- **Participant / Repository Owner:** Shivashankara B (`shivashankarb2006`)
- **Team name / members / registration code:** *Not stored in repository — complete directly in the WeMakeDevs portal using your actual registration details.*

## Technology Stack

- **Frontend:** React 19, TypeScript 6, Vite 8, Tailwind CSS 4, React Router 7, Lucide React
- **Backend & Infrastructure:** AWS Amplify Gen 2, AWS AppSync GraphQL, Amazon Cognito User Pools, AWS Lambda (`nodejs22.x`), Amazon DynamoDB (`PAY_PER_REQUEST`)
- **Hosting:** AWS Amplify Hosting (static SPA, `ap-south-1`, SPA fallback rewrites + HTTP security headers)
- **Testing & Quality:** Node.js test runner (`84/84` tests, incl. 18 mocked/pure MFA tests & 4 finalization regressions), ESLint 10, TypeScript strict checking

## AI Tools Disclosure

- **Antigravity:** Code inspection, targeted bug/authorization fixes, automated test authoring, security scanning, manual Amplify Hosting deployment, and documentation drafting.
- **ChatGPT:** Planning, prompt structuring, and hackathon preparation support.
- *Runtime note:* Smart Allocation uses deterministic rule-based scoring — no live generative AI API runs in production.

## Project Status

Publicly deployed and technically tested:
- AWS Amplify Gen 2 backend deployed (`13/13` DynamoDB tables `ACTIVE`, `10/10` application Lambdas deployed, `34` AppSync Lambda data sources, `4` Cognito groups).
- Public frontend live at `https://main.d1mulxif115bss.amplifyapp.com` (job `5`, verified HTTP `200` + security headers; `getMyAssignedDeliveryManifest` modal, Admin Shelter/Volunteer onboarding, enhanced Allocation explainability, and responsive header fixes deployed).
- Frontend/backend TypeScript, ESLint, `84/84` automated tests, production build, and `npm audit --omit=dev` (`0` vulnerabilities) all PASS.
- Cognito MFA frontend (`EMAIL` / `SMS` / selection / setup / masked OTP / 60s cooldown / phone verification / MFA preferences) deployed safely; server-side MFA remains `OFF` pending SES/SMS prerequisites and India DLT compliance.
- Authenticated **Donor** flow manually verified; **Admin** collection-centre creation manually verified.
- **Volunteer** and **Shelter Coordinator** live authenticated browser journeys remain untested (`0` Cognito accounts currently assigned to those groups).
- **Amazon SES** outbound email remains unconfigured (sandbox mode, `0` verified identities; in-app notifications and support tickets active).
- Timestamped `< 3:00` YouTube demo script ready in [HACKATHON_DEMO.md](HACKATHON_DEMO.md).

## Screenshot Status

| Screenshot | Status |
| --- | --- |
| 1. Landing page (mobile) | Captured genuinely at `docs/screenshots/landing-page-mobile.png` *(desktop landing manual capture recommended)* |
| 2. Login page | Captured genuinely at `docs/screenshots/login-page.png` |
| 3. Admin dashboard | Manual capture required (requires Admin sign-in) |
| 4. Collection-centre management | Manual capture required (requires Admin sign-in) |
| 5. Donor dashboard | Manual capture required (requires Donor sign-in) |
| 6. Donation registration | Manual capture required (requires Donor sign-in) |
| 7. Donation history and tracking | Manual capture required (requires Donor sign-in) |
| 8. Shelter management | Manual capture required (requires Admin or Shelter Coordinator sign-in) |
| 9. Application architecture | Mermaid diagram available in [PROJECT_ARCHITECTURE.md](PROJECT_ARCHITECTURE.md) |
