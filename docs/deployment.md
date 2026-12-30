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
   Set `d1_databases[0].database_id` in `wrangler.jsonc` to the returned ID. Skip creation for the configured cloud database. The all-zero `preview_database_id` preserves the original Wrangler local database. Use `--local` for localhost and `--remote` for the hosted database. Avoid `--preview` and `dev --remote` with this local-only preview ID.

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
- Set the Gemini Worker secret for the hosted demo. Paste the key only into the secret prompt. Local `.dev.vars` entries do not deploy.
  ```bash
  npx wrangler secret put GEMINI_API_KEY
  ```
  Use only fictional data with Gemini. For DeepSeek instead, leave the Gemini secret unset and add `DEEPSEEK_API_KEY`. Manual review remains available without a key.
- **Account seeding:** Do **not** seed production with default demo passwords. Provision production/demo accounts using explicit environment secrets or an isolated admin seed run.

## 4. Deploy Worker & Assets

Pushing or merging into `main` on `ArmanSingh120807/fasalproof` starts [Deploy FasalProof](https://github.com/ArmanSingh120807/fasalproof/actions/workflows/deploy.yml). GitHub installs the locked dependencies, lints, builds and tests before deploying the existing `fasalproof` Worker and its static assets. It checks the [live revision](https://fasalproof.fasalproof-demo.workers.dev/deployment.txt) and the API health endpoint. The PC can be offline after pushing.

For one-time setup, save `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in [repository Actions secrets](https://github.com/ArmanSingh120807/fasalproof/settings/secrets/actions). Follow the [Cloudflare token guide](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) and limit the token to the target account and Worker where possible. Only trusted collaborators should have write access. Keep Gemini and Scrappa keys in Cloudflare Worker secrets. After adding or rotating a deployment token, select **Run workflow** on **main**.

The workflow never seeds accounts, resets data or runs remote migrations. Apply any required backward-compatible D1 migration before merging code that depends on it. Avoid enabling a second build trigger in the Cloudflare dashboard.

To deploy manually from an authenticated workstation, run the following commands. Only GitHub deployments publish a revision file.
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
- [ ] Hosted AI keys are stored only as Worker secrets.
- [ ] `.dev.vars` is excluded from source control (`.gitignore`).
- [ ] `npm test`, `npm run build`, and `npm run lint` pass cleanly.
- [ ] Controlled demo accounts use non-default passwords and synthetic data only.
