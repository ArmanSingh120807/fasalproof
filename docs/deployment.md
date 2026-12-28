# FasalProof — Cloudflare Deployment Guide

This guide covers deploying FasalProof onto **Cloudflare Workers (with Static Assets)**, **Cloudflare D1**, and **private Cloudflare R2**. Do not deploy or create billable resources until you have reviewed the exact commands below.

## 1. Prerequisites
- Cloudflare account with Wrangler authenticated (`npx wrangler login`)
- Node.js 20+ and `npm install` completed
- Production frontend build generated (`npm run build`)

## 2. Create Cloudflare Resources (Manual Approval Required)
1. **Create D1 database:**
   ```bash
   npx wrangler d1 create fasalproof-db
   ```
   Copy the returned `database_id` into `wrangler.jsonc` under `d1_databases[0].database_id`.

2. **Create private R2 bucket:**
   ```bash
   npx wrangler r2 bucket create fasalproof-evidence-private
   ```
   Leave public bucket access (`r2.dev` / custom public domains) **disabled**. All images are served exclusively through `GET /api/evidence/{id}` after parent ownership/role verification.

3. **Apply D1 migrations to remote:**
   ```bash
   npx wrangler d1 migrations apply fasalproof-db --remote
   ```

## 3. Secrets & Configuration
- **Optional DeepSeek AI key:** Set via Wrangler secret (never commit to `wrangler.jsonc` or `.dev.vars`):
  ```bash
  npx wrangler secret put DEEPSEEK_API_KEY
  ```
  If omitted, optional AI comparison gracefully reports `AI unavailable` while leaving manual review fully operational.
- **Account seeding:** Do **not** seed production with default demo passwords. Provision production/demo accounts using explicit environment secrets or an isolated admin seed run.

## 4. Deploy Worker & Assets
```bash
npm run build
npx wrangler deploy
```

## 5. Rollback & Recovery Considerations
- Keep D1 migrations append-only (`0001_initial.sql`, `0002_...`). Export a D1 backup before running future schema changes (`npx wrangler d1 export fasalproof-db --remote --output=backup.sql`).
- Earlier R2 evidence versions are never overwritten, preserving full audit history.
- Worker deployments can be rolled back immediately via `npx wrangler rollback`.

## 6. Deployment Readiness Checklist
- [ ] R2 bucket `fasalproof-evidence-private` has no public URL or custom domain.
- [ ] `DEEPSEEK_API_KEY` is stored only as a Worker secret (or omitted).
- [ ] `.dev.vars` is excluded from source control (`.gitignore`).
- [ ] `npm test`, `npm run build`, and `npm run lint` pass cleanly.
- [ ] Controlled demo accounts use non-default passwords and synthetic data only.
