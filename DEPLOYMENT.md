# Meridian BMS 2.0 — Architecture, Security & Deployment Guide

## Architecture Overview
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide icons. Preserves the warm editorial light/dark design system and per-user appearance preferences.
- **Backend**: Express (`server.ts`) with security headers, sliding-window rate limiting, global JSON error handling, Vite middleware in development, static SPA serving in production, and live API documentation at `GET /api/docs`.
- **Core Operational Database & Authentication**: Firebase Firestore (explicit `firestoreDatabaseId`) and Google Sign-In (`signInWithPopup`).
- **SaaS Billing & Governance Repository (`server/billing/repository.ts`)**: Mutex-serialized transactional storage with idempotent schema migrations (`v1 → v2`), atomic tmp-write/rename commits, in-memory rollback on error, and SHA-256 checksummed backups under `data/backups/` (retaining the latest 10 snapshots).
- **Modular Multi-Provider AI Engine (`server/ai/provider.ts`, `server/ai/analytics.ts`)**:
  - **Gemini** (`gemini-3.5-flash-lite` fast, `gemini-helium` deep) — active when `GEMINI_API_KEY` is configured.
  - **OpenAI** (`gpt-4o-mini` / `gpt-4o`) — wired server-side, inactive unless `OPENAI_API_KEY` is set.
  - **Anthropic Claude** (`claude-3-5-haiku-latest` / `claude-3-5-sonnet-latest`) — wired server-side, inactive unless `ANTHROPIC_API_KEY` is set.
  - **Deterministic Analytics Layer**: Computes data confidence (`high` / `moderate` / `insufficient_data`), anomalies, 2× buffer inventory reorder plans, and clearly labeled conservative estimates directly from authorized records.

## Important: Billing Storage Durability & Starter Tier Projects
This project currently runs on a **Google-hosted Starter Tier** Firebase project (`strong-fastness-r61wv`). On Starter Tier projects, server-side Firestore access via `firebase-admin` requires Cloud IAM roles (`roles/datastore.user`) that are not available until the project is upgraded.

- **Current State**: SaaS billing, entitlements, audit logs, support requests, and Enterprise AI governance settings persist safely on single-instance runtime storage using `TransactionalBillingRepository` (`activeBackend: file_transactional`, `durableMultiInstance: false`).
- **Upgrading for Multi-Instance Cloud Durability**:
  1. Upgrade the GCP project from Starter Tier (`https://docs.cloud.google.com/docs/starter-tier`) and attach Cloud Billing.
  2. Grant your runtime service account `roles/datastore.user` (or configure Application Default Credentials / Workload Identity in Cloud Run).
  3. Implement and enable a Firestore Admin repository adapter behind `BILLING_STORAGE_BACKEND=firestore` before scaling beyond one server instance.

## Integration Status Matrix
| Integration | Current Status | Requirement to Activate |
| --- | --- | --- |
| Firebase Auth & Firestore | Active | Configured via `firebase-applet-config.json` |
| Gemini AI Intelligence | Active | `GEMINI_API_KEY` secret |
| OpenAI (GPT-4o / Mini) | Wired, inactive | Add `OPENAI_API_KEY` secret |
| Anthropic (Claude 3.5) | Wired, inactive | Add `ANTHROPIC_API_KEY` secret |
| Flutterwave Payments | Sandbox | Replace with production `FLW_PUBLIC_KEY`, `FLW_SECRET_KEY`, `FLW_SECRET_HASH`, `FLW_ENV=production` |
| Google Pay Wallet | **Disabled** | Set `GOOGLE_PAY_ENABLED=true` **and** approve merchant status after Uganda eligibility & processor tokenization approval |
| Email / SMTP | Not connected | Add transactional email provider credentials |
| Object Storage (S3/GCS) | Not connected | Metadata & verified HTTPS links only |

## Backup & Restore
- Platform Super Administrators can create and verify SHA-256 checksummed snapshots from **Platform Admin → System & Backups** or via `POST /api/admin/saas/backups` and `POST /api/admin/saas/backups/restore`.
- Restoration verifies the recorded SHA-256 checksum before overwriting live state and records an audit log entry.
- Organization administrators should also export operational records periodically using **Settings → Export Backup (JSON)**.

## Environment Variables
See `.env.example` for the complete list of placeholders. **Never** commit real secret keys or expose server keys with a `VITE_` prefix.

## Verification & CI Commands
- `npm run lint` — TypeScript typecheck (`tsc --noEmit`).
- `npm run lint:rules` — Firestore security rules lint (`@firebase/eslint-plugin-security-rules`).
- `npx --yes tsx --test src/lib/calculations.test.ts src/lib/accounting.test.ts src/lib/theme.test.ts src/lib/saas.test.ts server/ai/analytics.test.ts server/billing/repository.test.ts server/security.test.ts` — Unit, repository, analytics, and security tests.
- `npm run build` — Production frontend & server build.
- `.github/workflows/ci.yml` runs all checks automatically on pushes/PRs to `main`.

## Production Launch Checklist
1. Switch Flutterwave from `sandbox` to `production` keys and verify webhook endpoint `POST /api/billing/webhooks/flutterwave` with `FLW_SECRET_HASH`.
2. Keep Google Pay disabled until formal merchant approval and processor tokenization are verified.
3. Have legal counsel review and finalize the draft Privacy Policy, Terms of Service, and Acceptable Use Policy before commercial launch.
4. Upgrade from Starter Tier before scaling horizontally across multiple server instances so SaaS billing runs on multi-instance cloud storage.
5. Configure centralized uptime alerting on `GET /api/health` and scheduled external backups.
6. Confirm Firebase Auth authorized domains include your production domain.
7. Optionally configure `OPENAI_API_KEY` and/or `ANTHROPIC_API_KEY` for Enterprise multi-provider AI routing.
