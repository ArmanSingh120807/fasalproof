# FasalProof

FasalProof is an evidence-consistency and human-review MVP for agricultural crop damage claims, built with **HTML/CSS/JavaScript**, **Cloudflare Worker**, **Cloudflare D1**, and **private Cloudflare R2**.

> **MVP Scope & Safety Boundaries:** Farm registration creates a local evidence record and is **not** legal proof of land ownership. Supporting checks (location distance, SHA-256 repeated-file flags, Open-Meteo weather context, and optional consent-gated DeepSeek AI observations) never label a user fraudulent, calculate crop-loss percentages, auto-reject claims, or approve payouts. `Approval recommended` is a demo workflow status only.

## Prerequisites
- Node.js 20+ (with npm)
- Cloudflare Wrangler CLI (included in `devDependencies`)

## Local Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure local environment variables:
   ```bash
   cp .dev.vars.example .dev.vars
   ```
   Edit `.dev.vars` to set passwords for the two demo farmers and one demo officer (never commit `.dev.vars`).
3. Apply D1 migrations to the local database:
   ```bash
   npm run db:migrate:local
   ```
4. Seed the two demo farmer accounts and one officer account:
   ```bash
   npm run db:seed:local
   ```
5. Build the frontend and start the local Cloudflare Worker + D1 + R2 server:
   ```bash
   npm run dev
   ```
   Open `http://127.0.0.1:8787` in your browser.

## Useful Commands
- `npm test` — Run Vitest unit and Miniflare Worker/D1/R2 integration tests
- `npm run build` — Build frontend assets with Vite into `dist/`
- `npm run lint` — Run ESLint across `shared/`, `worker/`, `frontend/src/`, `scripts/`, and `tests/`
- `npm run db:migrate:local` — Apply SQL migrations in `migrations/` to local D1
- `npm run db:seed:local` — Seed two demo farmers and one demo officer from `.dev.vars`
- `npm run db:seed:demo-claims` — Seed synthetic demo farms/claims for hackathon rehearsals

## Documentation
- [Source Requirements](docs/source-requirements.md)
- [Architecture](docs/architecture.md)
- [Data Model](docs/data-model.md)
- [API Contract](docs/api-contract.md)
- [Status Machine](docs/status-machine.md)
- [Security & Privacy](docs/security-and-privacy.md)
- [Test Plan](docs/test-plan.md)
- [Deployment Guide](docs/deployment.md)
- [4-Minute Demo Script](docs/demo-script.md)
