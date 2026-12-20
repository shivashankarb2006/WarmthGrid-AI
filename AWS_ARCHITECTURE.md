# WarmthGrid AI — AWS Architecture

**Central Innovation:** WarmthGrid AI is an AWS-powered winter-relief coordination platform connecting donors, collection centres, shelters and volunteers through a unified donation, inventory and delivery management system.

---

## 1. Visual Architecture Diagram

An editable vector diagram suitable for slides and demo recordings is stored at [docs/diagrams/warmthgrid-aws-architecture.svg](docs/diagrams/warmthgrid-aws-architecture.svg).

```mermaid
flowchart TB
  subgraph Client["Users & Browser Client"]
    Users["Donors · Shelter Coordinators · Volunteers · Admins"]
    SPA["React 19 + TypeScript + Vite 8 SPA"]
  end

  subgraph Edge["AWS Amplify Hosting (ap-south-1)"]
    Host["Static CDN · HTTPS · SPA Fallback · Security Headers"]
  end

  subgraph AuthLayer["Identity & Access"]
    Cognito["Amazon Cognito User Pool (ESSENTIALS · 4 RBAC Groups · MFA: OFF)"]
    PostConf["Lambda: post-confirmation (Cognito Trigger)"]
  end

  subgraph APILayer["AWS AppSync GraphQL (userPool default)"]
    AppSync["GraphQL Schema + Field-Level Auth + 40 VTL Pipeline Guards"]
    DirectDDB["Authorized Model Resolvers (direct AppSync → DynamoDB)"]
    LambdaDS["34 AWS_LAMBDA Data Sources"]
  end

  subgraph Compute["9 AppSync AWS Lambda Functions (nodejs22.x)"]
    L1["donation-operations · allocation-engine · dispatch-delivery"]
    L2["shelter-operations · activity-feed · role-applications"]
    L3["user-operations · support-operations · notification-operations"]
  end

  subgraph Storage["Data Persistence (PAY_PER_REQUEST)"]
    DDB["13 Amazon DynamoDB Tables + GSIs + TransactWriteItems"]
  end

  subgraph Optional["Inactive / Sandbox Only"]
    SES["Amazon SES (sandbox · 0 verified identities)"]
    SMS["SNS / End User Messaging SMS (sandbox · $1 cap · no IAM role)"]
  end

  Users --> SPA
  SPA -->|HTTPS static assets| Host
  SPA -->|SRP sign-in / JWT| Cognito
  Cognito -->|ConfirmSignUp trigger| PostConf
  PostConf -->|PutItem User + AdminAddUserToGroup Donors| DDB
  SPA -->|GraphQL + Cognito JWT| AppSync
  AppSync --> DirectDDB
  DirectDDB -->|Scoped reads & Admin CRUD| DDB
  AppSync --> LambdaDS
  LambdaDS --> L1 & L2 & L3
  L1 & L2 & L3 -->|Least-privilege IAM + Transactions| DDB
  L2 -->|Admin-approved group only| Cognito
  L3 -.->|skipped_unconfigured| SES
  Cognito -.->|not configured| SMS
```

*All internal AWS account IDs, API IDs, User Pool IDs, and endpoint URLs are excluded from public documentation and live only in Git-ignored `amplify_outputs.json`.*

---

## 2. Exact Request Paths (Not All Requests Use Lambda)

WarmthGrid AI uses **two distinct AppSync resolver paths**, matching the actual schema in [amplify/data/resource.ts](amplify/data/resource.ts) and [amplify/data/filterGuard.ts](amplify/data/filterGuard.ts):

| Path | AWS Components | Operations |
| --- | --- | --- |
| **Direct AppSync → DynamoDB** | AppSync VTL pipeline guards (`34` filter guards + `6` mutation input guards) + field-level Cognito auth | Authorized reads on `CollectionCentre`, `Shelter`, `Donation` (own/Admin), `ShelterRequest`, `Allocation`, `Delivery`, `Volunteer`, `User`, and Admin-only reads on `ActivityLog`, `RoleApplication`, `SupportTicket`, `SupportMessage`, `Notification`; plus Admin direct CRUD on `CollectionCentre`, `Shelter` (create/edit non-lock fields), `Volunteer` (create/edit non-state fields) |
| **AppSync → Lambda → DynamoDB** (`34` data sources → `9` Lambdas) | Lambda caller identity/group/sub verification, optimistic `ConditionExpression`, `TransactWriteItems` | Donations (`registerDonation`, `cancelMyDonation`, `adminUpdateDonationStatus`, `listOperationalDonations`), Allocation (`generateAllocationRecommendations`, `stageAllocation`), Dispatch (`assignVolunteerToDelivery`, `completeDelivery`, `unassignDeliveryVolunteer`, `setVolunteerAvailability`, `getMyAssignedDeliveryManifest`), Shelters (`submitShelterRequest`, `editShelterRequest`, `reassignShelterCoordinator`), Feed (`listActivityFeed`), Role Apps (`submitRoleApplication`, `listMyRoleApplications`, `adminListRoleApplications`, `reviewRoleApplication`), Users (`getMyProfile`, `updateMyProfile`, `syncMyVerifiedEmail`, `adminListUsers`, `adminSetUserActiveStatus`), Support (`6` ops), Notifications (`4` ops) |
| **Cognito Trigger → Lambda** (`1` Lambda) | `postConfirmation` trigger (`PostConfirmation_ConfirmSignUp`) | Creates DynamoDB `User` record (`PutItem`, `attribute_not_exists(id)`, bare `sub`) and assigns **only** the `Donors` group |

---

## 3. Hosting & Core AWS Services

| Service | Configuration Verified (`ap-south-1`) | Current Status |
| --- | --- | --- |
| **AWS Amplify Hosting** | Existing `warmthgrid-ai` app (`main` branch), SPA fallback `200 → /index.html`, 5 HTTP security headers (`HSTS`, `nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`) | **Live** |
| **Amazon Cognito** | User Pool (`ESSENTIALS` tier), `4` RBAC groups (`Admins`, `Donors`, `ShelterCoordinators`, `Volunteers`), `1:verified_email` recovery, `MfaConfiguration: OFF`, `DeletionProtection: INACTIVE` | **Live** |
| **AWS AppSync** | GraphQL API, `userPool` default auth, field-level authorization, `40` VTL pipeline guards (`34` filter + `6` mutation input guards) | **Live** |
| **AWS Lambda** | `10` `nodejs22.x` functions (`9` AppSync + `1` Cognito trigger), least-privilege table & exact-GSI IAM grants | **Live** |
| **Amazon DynamoDB** | `13` `PAY_PER_REQUEST` tables with GSIs, conditional writes, and atomic `TransactWriteItems` | **Live** |
| **Amazon SES** | Sandbox (`ProductionAccessEnabled: false`, `0` verified identities, `BOUNCE`/`COMPLAINT` suppression active) | **Inactive (sandbox)** |
| **SNS / End User Messaging SMS** | Sandbox (`$1/mo` cap, no Cognito SMS IAM role, India TRAI/DLT not registered) | **Inactive (sandbox)** |

---

## 4. 15–20 Second Hackathon Demo Narration

> "WarmthGrid AI runs on AWS Amplify Gen 2 in Mumbai. Users load our React app from Amplify Hosting and sign in through Amazon Cognito, which enforces four role groups. Authorized reads go through AppSync directly to DynamoDB with field-level auth and 40 VTL guards, while all sensitive workflows—donations, deterministic allocation, delivery dispatch, and role approvals—run in 10 Lambda functions committing atomic transactions across 13 DynamoDB tables."

*(Reading time: ~18 seconds at a calm presentation pace.)*
