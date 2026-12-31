# Meridian BMS — Architecture & Deployment Guide

## Architecture Overview
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide icons.
- **Backend**: Express (`server.ts`) hosting Vite middleware in development and static assets in production, plus `/api/ai/analyze` with Firebase ID token verification and modular AI provider adapters (`server/ai/provider.ts`).
- **Database & Authentication**: Firebase Firestore (Enterprise Edition, explicit `firestoreDatabaseId`) and Google Sign-In (`signInWithPopup`).
- **Security**: Hardened multi-tenant Firestore security rules (`firestore.rules`) validated with `@firebase/eslint-plugin-security-rules`.

## Environment Variables
Configure the following in your deployment environment (or AI Studio **Settings > Secrets**):
- `GEMINI_API_KEY`: Server-only API key for the Gemini AI Business Intelligence Assistant (`gemini-helium` via `@google/genai` Interactions API). Never expose this to the client.
- `PORT`: Optional server port (defaults to `3000`).

## Scripts
- `npm run dev` — Starts Express + Vite dev server via `tsx server.ts`.
- `npm run lint` — Runs TypeScript type-checking (`tsc --noEmit`).
- `npm run lint:rules` — Lints `firestore.rules` with `@firebase/eslint-plugin-security-rules`.
- `npm run build` — Builds frontend bundle (`dist/`) and server bundle (`server.mjs`).
- `npm start` — Starts the production Express server (`node server.mjs`).
- `npx tsx --test src/lib/calculations.test.ts` — Runs deterministic unit tests for financial math, inventory valuation, CSV safety, and RBAC AI redaction.

## Security Review Notice
Before sharing broadly across a production enterprise:
1. Review `firestore.rules` carefully and adjust `isPlatformAdmin()` email or role rules to match your organization's governance policy.
2. Confirm Firebase Auth authorized domains include your production domain.
3. Schedule regular backups using **Settings > Export Backup (JSON)** alongside Firestore automated backups.
4. Keep `GEMINI_API_KEY` strictly server-side.
