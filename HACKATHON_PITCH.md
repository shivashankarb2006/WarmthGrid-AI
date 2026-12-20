# WarmthGrid AI — Hackathon Pitch

**Tagline:** Turning donated warmth into delivered warmth.

**Live Application:** [https://main.d1mulxif115bss.amplifyapp.com](https://main.d1mulxif115bss.amplifyapp.com)

---

## The Problem

Every winter, generous donors give coats, blankets, and thermal kits while shelters face acute overnight shortages. Yet coordination between donors, collection centres, shelters, and volunteer couriers still breaks down across spreadsheets, phone trees, and siloed chat groups — causing overflow at some drop-off points, unfulfilled urgent shelter needs, and zero reliable audit trail.

## Target Users

1. **Donors** who want transparent drop-off capacity and tracking for their donations.
2. **Shelter Coordinators** who need a privacy-safe view of available supplies and a reliable way to request and monitor deliveries.
3. **Volunteers** who need scoped, capacity-checked delivery assignments and clear completion workflows.
4. **Administrators / NGO Leads** who govern centre capacity, approve trusted role requests, allocate stock transparently, and oversee audit logs.

## Our Solution

WarmthGrid AI is an AWS-powered winter-relief coordination platform connecting donors, collection centres, shelters and volunteers through a unified donation, inventory and delivery management system. Built with React, TypeScript, and AWS Amplify Gen 2, it unifies donation intake, shelter onboarding and requests, explainable rule-based matching (with Available/Required/Recommended/Shortfall visibility and Staged Allocation History), volunteer dispatch, delivery manifests, in-app notifications, and support conversations inside one responsive, role-aware application.

---

## Three Strongest Innovations

1. **Defense-in-Depth Humanitarian Privacy:** Individual donor names are masked from operational views, role access requests cannot self-elevate, global `ActivityLog` omits raw user `sub` and support ticket subjects, and minimal GraphQL `selectionSet` projections plus 40 AppSync VTL pipeline guards protect Admin-only and cross-owner attributes.
2. **Explainable Deterministic Allocation:** Instead of an opaque black-box score, WarmthGrid AI computes transparent priority scores based on shelter urgency, proximity, inventory fit, and weather exposure — allowing NGOs to inspect every factor before staging an atomic allocation.
3. **Transactional Relief Integrity:** Collection-centre capacity, donation availability, shelter request fulfillment, volunteer assignment, and coordinator reassignment fencing all execute inside atomic DynamoDB transactions with optimistic concurrency checks — preventing double-allocation and lost supplies.

## Three Strongest Technical Achievements

1. **Production-Style Serverless AWS Architecture:** 13 active DynamoDB tables, 10 `nodejs22.x` Lambda functions, 34 AppSync Lambda data sources, Amazon Cognito RBAC, and live AWS Amplify Hosting with SPA fallback and security headers — built at `$0.00` current monthly spend.
2. **Real Ownership & Concurrency Guarantees:** Bare Cognito `sub` claim standardization, atomic `activeLock` role-application deduplication, lock/fencing coordinator reassignment with strongly consistent `BatchGetItem` verification, and resilient frontend `Promise.allSettled` loading.
3. **Verified Engineering Quality:** 84 automated unit, workflow, MFA, security, regression, and CDK/GraphQL synthesis tests; zero production dependency vulnerabilities; zero secrets or demo fixtures in the production bundle; and route-level lazy loading with Rolldown vendor chunk splitting.

## Three Strongest Social-Impact Benefits

1. **Faster, Better-Matched Warmth:** Connects verified donor supplies directly to urgent shelter requests and available drop-off capacity rather than ad-hoc piles.
2. **Dignity & Trust for Donors and Shelters:** Gives donors clear status tracking while protecting donor PII and isolating each shelter's records from unrelated organizations.
3. **Accountable NGO Operations:** Provides a chronological audit trail, controlled role onboarding (Volunteer and Shelter Coordinator approval workflow), and built-in support conversations without requiring expensive SaaS licenses.

---

## Scalability & Future Scope

The serverless AWS Amplify Gen 2 architecture scales horizontally on `PAY_PER_REQUEST` DynamoDB and Lambda without idle server costs. Planned future enhancements include:
- Verified Amazon SES sender identity and production access for outbound email notifications and Cognito Email OTP MFA (User Pool is already on `ESSENTIALS` tier; frontend challenge handling is deployed and ready).
- SNS/End User Messaging SMS configuration (IAM role, India DLT/sender-ID compliance, sandbox exit) for optional SMS OTP MFA.
- Live weather API ingestion for automated cold-snap urgency scoring.
- Mobile-friendly QR handoff confirmation, optional GPS tracking, and historical time-series impact analytics.
- Collection-centre active/archived lifecycle status and optional Cognito MFA enforcement for Admins.

*Honest note: No beneficiary counts or quantified delivery savings are claimed until supported by real operational data.*
