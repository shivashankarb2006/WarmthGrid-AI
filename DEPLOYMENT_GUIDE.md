# WarmthGrid AI — Deployment Guide

This guide documents how the deployed AWS Amplify Gen 2 backend and static Amplify Hosting frontend are configured and updated without requiring a GitHub push or custom domain purchase.

---

## Deployed Topology

- **Region:** `ap-south-1` (Mumbai)
- **Backend:** AWS Amplify Gen 2 (`amplify/backend.ts`) managing Amazon Cognito, AWS AppSync GraphQL, 10 `nodejs22.x` Lambda functions, and 13 `PAY_PER_REQUEST` DynamoDB tables.
- **Frontend Hosting:** AWS Amplify Hosting (`WEB` static platform, branch `main`, `PRODUCTION` stage, manual prebuilt `dist/` upload).
- **Public URL:** [https://main.d1mulxif115bss.amplifyapp.com](https://main.d1mulxif115bss.amplifyapp.com)

---

## Manual Frontend Redeployment (No GitHub Required)

1. Confirm `amplify_outputs.json` targets the intended live backend environment (do not commit it; do not regenerate against an unintended environment).
2. Run validation and build the production bundle:
   ```powershell
   npx tsc -b --noEmit
   npm.cmd run lint
   node --test tests/*.test.mjs
   npm.cmd run build
   ```
3. Package the contents of `dist/` (at the ZIP root, using POSIX forward-slash `/` entry paths — prefer Python `zipfile` over Windows PowerShell `Compress-Archive` so Linux/CDN extraction preserves asset paths).
4. Create a manual deployment job in AWS Amplify Hosting (`aws amplify create-deployment`), upload the ZIP via HTTP `PUT` (`curl.exe -fsS -X PUT -H "Content-Type: application/zip" -T <zipPath> <zipUploadUrl>`), and start the job (`aws amplify start-deployment`).
5. Poll `aws amplify get-job` until `summary.status` equals `SUCCEED`.
6. Open the public URL and verify `/`, `/login`, direct refresh on nested routes, and browser console/network logs.

---

## SPA Fallback & Security Headers

The Amplify Hosting app is configured with:

- **SPA rewrite rule (HTTP `200`):** Rewrites all extensionless client-side routes (e.g., `/login`, `/donations`, `/admin/centres`, `/support`) to `/index.html` while serving static assets (`.js`, `.css`, `.svg`, `.json`, fonts, images) directly.
- **Security response headers:**
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`

---

## Cost Profile

- **Amplify Hosting (Manual Prebuilt Static ZIP):** Pay-as-you-go with `$0/month` fixed fee and **0 build minutes consumed** (because `dist/` is built locally). Free Tier covers 5 GB stored and 15 GB served per month; beyond Free Tier, rates are `$0.023/GB-month` stored and `$0.15/GB` served. The current zipped bundle is ~`0.28 MB` (`~$0.000006/month` storage outside Free Tier).
- **Backend Services:** DynamoDB `PAY_PER_REQUEST`, Lambda, Cognito, and CloudWatch operate on usage-based pricing (currently within Always Free limits at low traffic).
- **Estimated December 2026 account spend:** `$0.00 USD` (verified `2026-12-20`).

---

## Amazon SES (Personal Gmail Option — Read-Only Verified `2026-12-20`)

Outbound email notifications and Cognito developer email delivery remain intentionally unconfigured (`skipped_unconfigured` in app notifications; Cognito remains on `COGNITO_DEFAULT`).

### Latest Read-Only SES State (`ap-south-1`)
- **Account status:** Sandbox (`ProductionAccessEnabled: false`, `SendingEnabled: true`, `EnforcementStatus: HEALTHY`)
- **Sending quota & rate:** `200` emails / 24 hours, `1` email / second (`0` sent in last 24 hours)
- **Verified identities:** `0`
- **Configuration sets:** `0` (`[]`)
- **Account suppression list:** Enabled automatically for `BOUNCE` and `COMPLAINT`
- **Dedicated IP auto-warmup:** Enabled (account default; not needed for low-volume sandbox/transactional email)

### Step-by-Step: Verify a Personal Gmail Address (No Domain Owned)
*Do not invent or commit your Gmail address.* Perform these steps in the AWS Console (`ap-south-1`):
1. Open **Amazon SES** → verify region selector shows **Asia Pacific (Mumbai) `ap-south-1`**.
2. Go to **Configuration → Identities → Create identity**.
3. Choose **Email address**.
4. Enter `<your-gmail-address>` and click **Create identity**.
5. Open your Gmail inbox, find the AWS SES verification email, and click the confirmation link.
6. Confirm the identity status changes to **Verified** in the SES console (`list-email-identities` returns `Count >= 1` and `VerifiedForSendingStatus: true`).

> **Important caveats for personal Gmail senders:**
> - **Sandbox restriction:** Verifying a sender Gmail address does **not** remove SES sandbox limits. In sandbox mode, SES can deliver **only** to verified recipient email addresses (including test inboxes you also verify).
> - **DMARC/SPF deliverability:** Sending `From: <your-gmail-address>` through Amazon SES fails domain-level SPF/DMARC alignment for `gmail.com`, which can cause messages to land in spam or be rejected by strict receivers. That is acceptable for controlled sandbox/hackathon testing, whereas reliable production delivery should use an owned custom domain with DKIM, SPF, and DMARC configured.

### Truthful SES Production-Access Request Draft (Template)
Submit manually via **Amazon SES → Account dashboard → Request production access** only when you are ready to send to unverified recipients (replace bracketed placeholders with real values — never invent numbers):

- **Mail type:** `TRANSACTIONAL`
- **Website URL:** `https://main.d1mulxif115bss.amplifyapp.com`
- **Use case description (draft):**
  > WarmthGrid AI is a winter-relief coordination platform hosted on AWS Amplify Hosting with Amazon Cognito authentication (`ap-south-1`). We plan to send strictly transactional authentication emails (optional Email OTP MFA codes, account verification, and password reset via Amazon Cognito) and opt-in workflow notifications (donation status updates, role-application decisions, and support replies) to registered users who explicitly consent during signup. Expected volume: `<expected-daily-or-monthly-volume>` emails per month. Account-level suppression for `BOUNCE` and `COMPLAINT` is enabled, and we will monitor delivery metrics in CloudWatch / SES reputation dashboards to pause sending if bounce or complaint rates rise. Non-essential notification emails will include opt-out/unsubscribe controls (or can remain in-app only). We do not send unsolicited marketing or purchased-list emails.
- **Preferred contact language:** English

### Cognito SES Integration Checkpoints (Apply Only After Identity Verification)
1. Capture the verified SES identity ARN in `ap-south-1` (do not commit personal emails or ARNs to public docs).
2. Configure Cognito `EmailConfiguration` to `DEVELOPER` (`fromEmail: '<your-verified-gmail>'`, `fromName: 'WarmthGrid AI'`, region `ap-south-1`, `sourceArn: '<verified-ses-identity-arn>'`). Check whether a configuration set is desired for bounce/complaint event tracking (`0` currently exist).
3. Verify existing **signup verification**, **password reset**, and **`1:verified_email` account recovery** continue to deliver cleanly to a controlled verified test inbox *before* enabling Email MFA.
4. Keep `multifactor.mode: 'OPTIONAL'` (never `REQUIRED`) so the `2` existing confirmed users are never locked out.

---

## Cognito Dual-Channel MFA (Email OTP & SMS OTP) — Staged Deployment Plan

**Current Production Status:** Local frontend MFA challenge handling is complete and deployed to Amplify Hosting job `3` (`2026-12-20`). **`amplify/auth/resource.ts` and the live Cognito User Pool remain unchanged (`MfaConfiguration: OFF`, `EnabledMfas: []`)** until AWS prerequisites below are completed and explicitly approved.

### Prerequisites Verified Read-Only (`2026-12-20`)
1. **Cognito User Pool Tier:** Already **`ESSENTIALS`** (Email OTP MFA is supported with no tier upgrade required).
2. **Existing Users:** `4` total (`3` confirmed with verified email addresses, `1` unconfirmed, `1` unverified phone number; `Admins: 1`, `Donors: 3`, `Volunteers: 0`, `ShelterCoordinators: 0`). `MfaConfiguration` is **`OFF`**; `AccountRecoverySetting` is **`1:verified_email`**. App Client `AuthSessionValidity` is `3` minutes (`USER_SRP_AUTH`, `ALLOW_CUSTOM_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH`, `PreventUserExistenceErrors: ENABLED`, no client secret).
3. **Email OTP (Amazon SES in `ap-south-1`):** Sandbox (`ProductionAccessEnabled: false`), `0` verified identities, `0` configuration sets, `BOUNCE`/`COMPLAINT` suppression enabled, `COGNITO_DEFAULT` email sending active.
4. **SMS OTP (Amazon SNS / AWS End User Messaging SMS in `ap-south-1`):**
   - No Cognito SMS IAM role (`SnsCallerArn` absent).
   - SNS SMS: `IsInSandbox: true`, `0` verified/pending phones, `MonthlySpendLimit: $1`.
   - AWS End User Messaging (`pinpoint-sms-voice-v2`): `ACCOUNT_TIER: SANDBOX`, `TEXT_MESSAGE_MONTHLY_SPEND_LIMIT: $1`, `0` verified destination numbers.
   - Standard Cognito MFA sends **one preferred factor per login** (`EMAIL` *or* `SMS`), not both simultaneously.
5. **Account Recovery & Deletion Protection Safety:**
   - Because `AccountRecoverySetting` is `1:verified_email` only and `0` users have verified phone numbers, keep `multifactor.mode: 'OPTIONAL'` (never `REQUIRED`) and do not shift recovery onto unavailable SMS.
   - User Pool `DeletionProtection` is currently **`INACTIVE`**. Enabling `DeletionProtection: ACTIVE` prevents accidental pool deletion with zero impact on sign-in or token refresh (rollback sets it back to `INACTIVE`). Apply only after explicit approval.

### India SMS Compliance (TRAI / DLT) & Cost Guardrails
Sending production SMS to recipients in India via AWS End User Messaging SMS / Amazon SNS requires complying with **TRAI DLT** regulations:
1. **Principal Entity (PE) Registration:** Register your organization/legal entity on an Indian telecom DLT portal (e.g., Airtel, Jio, VilPower, PingConnect).
2. **Telemarketer (TM) Chain:** Add AWS partner telemarketers (e.g., Karix / Sinch, per current AWS End User Messaging India documentation) to your DLT Telemarketer Chain.
3. **Header / Sender ID:** Register a 3–6 character alphanumeric transactional header (promotional headers require 6 characters).
4. **Content Template:** Pre-register exact OTP message templates (matching variables, spaces, and punctuation strictly — mismatches are blocked by Indian carriers).
5. **Message Classification:** Classify OTP messages accurately as transactional / service-implicit as required by TRAI DLT rules and pass the required Entity ID / Template ID metadata.
6. **Mandatory Region (`ap-south-1` or `ap-south-2`):** Local India DLT routes are supported only in `ap-south-1` (Mumbai) and `ap-south-2` (Hyderabad). Using other regions falls back to International Long-Distance Operator (ILDO) routes, loses your registered Sender ID, and costs substantially more.
7. **Pricing Reference (`ap-south-1` → India `IN`):** Approximate reference rates from official AWS documentation/guidance are `~$0.004/SMS` via DLT-compliant local routes vs. `~$0.071+/SMS` (~18× higher) via ILDO non-DLT routes — verify live rates on the AWS End User Messaging Pricing page before exiting sandbox.
8. **Do not increase the `$1/month` spend limit**, attach the IAM role, or enable SMS MFA until DLT compliance, sandbox exit, and verified destination testing are completed and approved.

### Least-Privilege Cognito SMS IAM Role Template (Do NOT Create/Attach Until Approved)
Trust policy (`cognito-idp.amazonaws.com` + `sts:ExternalId`):
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CognitoSMSTrustPolicy",
      "Effect": "Allow",
      "Principal": { "Service": "cognito-idp.amazonaws.com" },
      "Action": "sts:AssumeRole",
      "Condition": {
        "StringEquals": {
          "sts:ExternalId": "<unique-external-id-matching-cognito-sms-config>"
        }
      }
    }
  ]
}
```
Permissions policy (minimum required `sns:Publish` action):
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowCognitoSmsPublish",
      "Effect": "Allow",
      "Action": ["sns:Publish"],
      "Resource": "*"
    }
  ]
}
```
*(In standard AWS Cognito SMS direct-publish configurations, `sns:Publish` targets phone numbers rather than a fixed SNS topic ARN, so `"Resource": "*"` is required by AWS; mitigate abuse via the monthly SMS spend limit, CloudWatch alarms, and Cognito throttling.)*

### Frontend Deployment Status
- Amplify Hosting app `warmthgrid-ai` (`main` branch, `https://main.d1mulxif115bss.amplifyapp.com`) runs manual prebuilt ZIP **job `4`** (`SUCCEED`, `2026-12-20T15:38+05:30`, `294,570` bytes, `46` POSIX entries).
- Safe compatibility: while `MfaConfiguration` is `OFF`, `AccountPage` honestly shows MFA as disabled on the server and disables SMS phone-verification submission until AWS SMS is configured.

### Staged Backend Configuration (DO NOT apply until approved)
```ts
// amplify/auth/resource.ts (staged example — apply only after SES/SMS prerequisites)
multifactor: {
  mode: 'OPTIONAL', // Safe migration: never jump straight to REQUIRED
  email: true,
  // sms: true, // Enable only after DLT registration, SMS IAM role, and sandbox exit
},
senders: {
  email: {
    fromEmail: '<verified-ses-sender>',
    fromName: 'WarmthGrid AI',
  },
  // sms: { snsCallerArn: '<cognito-sns-role-arn>', externalId: '<id>', snsRegion: 'ap-south-1' },
},
```

### Rollback Procedure
- Set `multifactor.mode` back to `'OFF'` (or restore previous Cognito MFA config via AWS Console/CLI) and redeploy `amplify/auth/resource.ts` if delivery failures block users.
- If reverting `EmailConfiguration`, switch back to `COGNITO_DEFAULT` in Cognito Console/CLI.
- Because the frontend handles `DONE` (no MFA) seamlessly, keeping `mode: 'OPTIONAL'` allows immediate rollback without breaking existing logins, registrations, or user accounts.

### Estimated Messaging Costs (`ap-south-1`)
- **Cognito Essentials:** Free up to `10,000` MAUs/month (then `~$0.015/MAU`).
- **Amazon SES:** `~$0.10` per `1,000` emails sent.
- **Amazon SNS / End User Messaging SMS:** Billed per delivered SMS based on destination carrier/route (`~$0.004/SMS` local DLT vs. `~$0.071+/SMS` ILDO reference; current monthly spend cap remains `$1.00`).
