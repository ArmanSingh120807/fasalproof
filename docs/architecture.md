# FasalProof — System Architecture

## 1. Overview & Reference Stack
FasalProof is an evidence-consistency and human-review MVP built strictly on the reference stack:
- **Frontend:** HTML, CSS, and modular JavaScript (built with Vite into `./dist` for production/wrangler serving).
- **API & App Server:** Cloudflare Worker (`worker/index.js`) handling `/api/*` and serving static frontend assets via Wrangler `ASSETS` binding on the **same origin**.
- **Database:** Cloudflare D1 (`DB` binding, SQLite) with numbered SQL migrations in `./migrations/`.
- **Object Storage:** Private Cloudflare R2 (`EVIDENCE_BUCKET` binding) with zero public bucket access.
- **External Services (Server-Side Only):**
  - Open-Meteo Archive/Forecast API (weather context in `Asia/Kolkata`, non-blocking).
  - Gemini or DeepSeek via a Worker secret (optional, consent-gated, non-blocking).

## 2. Text Architecture Diagram

```text
+-------------------------------------------------------------------+
|                        Browser (Mobile / Desktop)                 |
|  - HTML/CSS/JS SPA (Vite bundle)                                  |
|  - Client image resize (<=1400 px longest edge, JPEG)             |
|  - IndexedDB draft store (fields, blobs, request UUID)            |
+---------------------------------+---------------------------------+
                                  | Same-Origin HTTPS (Cookie: fp_session)
                                  v
+-------------------------------------------------------------------+
|                   Cloudflare Worker (wrangler.jsonc)              |
|                                                                   |
|  1. Static Assets (non-/api/*) ---> env.ASSETS (./dist)           |
|  2. API Router (/api/*)                                           |
|     - Auth/Session Middleware (SHA-256 token lookup in D1)        |
|     - Role Guard (farmer vs officer, server-assigned only)        |
|     - Validation, Idempotency (UUID), Haversine, SHA-256          |
|     - Private Image Streaming (/api/evidence/{id})                |
+-------+-------------------------+------------------------+--------+
        |                         |                        |
        v                         v                        v
+---------------+       +-------------------+    +------------------+
| Cloudflare D1 |       | Private R2 Bucket |    | External APIs    |
| (env.DB)      |       | (EVIDENCE_BUCKET) |    | (Non-blocking)   |
| - users       |       | - No public URL   |    | - Open-Meteo     |
| - sessions    |       | - Keys hidden     |    | - AI comparison  |
| - farms       |       |   from browser    |    |   (secret key +  |
| - claims      |       +-------------------+    |    consent=true) |
| - evidence    |                                +------------------+
| - claim_checks|
| - claim_history
+---------------+
```

## 3. Explicit Architecture Decisions

### 3.1 Authentication & Server-Enforced Role Assignment
- **Mechanism:** Email + password sign-in (`POST /api/auth/login`) verified against PBKDF2-SHA256 password hashes stored in D1 `users`.
- **Session Cookie:** Random 32-byte token generated with `crypto.getRandomValues`, sent as an `HttpOnly`, `SameSite=Lax`, `Path=/` cookie (`fp_session`; `Secure` when served over HTTPS). D1 `sessions` stores only `SHA-256(token)`.
- **Role Authority:** `users.role` is strictly `'farmer'` or `'officer'`. Roles are assigned only via trusted seed/admin scripts and read from D1 on every request by `/api/me` and auth middleware. Client-supplied roles or user IDs are never trusted.
- **Demo Seeding:** `scripts/seed-local.mjs` seeds two farmer accounts and one officer account from local environment variables (`.dev.vars` / env), never embedding real production passwords in source control.

### 3.2 Same-Origin Frontend + `/api` Routing
- Configured via Wrangler Static Assets (`assets.directory = "./dist"`, `assets.binding = "ASSETS"`, `assets.run_worker_first = ["/api/*"]`, `assets.not_found_handling = "single-page-application"`).
- All `/api/*` paths execute the Worker API directly; all page routes serve the SPA from `env.ASSETS` on the exact same origin, allowing `HttpOnly` `SameSite=Lax` cookies without CORS token exposure.

### 3.3 D1 Migrations & Local Development
- Schema migrations live in `migrations/0001_initial.sql`, etc., applied locally via `npx wrangler d1 migrations apply fasalproof-db --local`.
- `npm run dev` builds the frontend (or watches) and starts `npx wrangler dev` with local D1 and local R2 persistence.

### 3.4 Private R2 Binding & Authorized Streaming
- `EVIDENCE_BUCKET` has no public domain or `r2.dev` access.
- Evidence objects use server-generated internal keys (`farms/{farm_id}/ref/{direction}/v{version}-{uuid}.jpg` or `claims/{claim_id}/{direction}/v{version}-{uuid}.jpg`).
- API responses expose only `evidence.id` and `/api/evidence/{id}` URLs — never `r2_key`.
- `GET /api/evidence/{id}` resolves the parent farm/claim in D1, checks ownership (`farmer`) or reviewer role (`officer`), fetches from `EVIDENCE_BUCKET`, and streams bytes with `X-Content-Type-Options: nosniff`.

### 3.5 Request UUID Idempotency
- Clients generate a full UUID v4 (`id`) before submission and store it in IndexedDB across retries.
- On `POST /api/farms` and `POST /api/claims`, the server computes a deterministic payload fingerprint (normalized text fields + sorted direction SHA-256 hashes).
- If `id` exists in D1 for the same `farmer_id`:
  - Matching fingerprint -> returns the original persisted receipt (`id`, `tracking_code`, `status`) without duplicating rows or R2 files.
  - Mismatched fingerprint (or different owner) -> returns `409 Conflict`.

### 3.6 Multi-File Upload Atomicity & Cleanup
1. Validate all metadata fields and all 4 JPEG files (`<= 2 MiB` each, valid JPEG magic bytes) before writing anything.
2. Compute SHA-256 hashes of all 4 files in memory and check idempotency.
3. Upload the 4 R2 objects, tracking each uploaded key. If any `put` fails, delete already-uploaded keys from R2 and return `500`.
4. Commit D1 records atomically using `env.DB.batch([...])`. If D1 commit fails, check whether a concurrent duplicate UUID request won; otherwise delete all 4 newly uploaded R2 keys and return an error.
5. Return `201 Created` (with tracking code) only after both R2 and D1 succeed.

### 3.7 Independence of Supporting Checks from Workflow Status
- `claims.status` stores solely the human workflow state (`Submitted`, `Under review`, `Evidence requested`, `Inspection required`, `Approval recommended`).
- `claim_checks` stores independent supporting check records (`location`, `duplicate`, `weather`, `ai`). Failed, unavailable, flagged, or missing checks never mutate `claims.status` and never hide or block claims from officers.

## 4. Trust Boundaries
1. **Browser <-> Worker:** Untrusted input boundary. All form fields, coordinates, dates, directions, MIME types, file sizes, and cookies are validated in the Worker.
2. **Worker <-> D1 / R2:** Trusted internal bindings inside Cloudflare Worker runtime. All SQL uses parameterized `.bind(...)` queries.
3. **Worker <-> External APIs (Open-Meteo, Gemini, DeepSeek):** Untrusted external network boundary. Enforced timeouts (`AbortSignal.timeout`), strict JSON schema validation, secret isolation (`GEMINI_API_KEY` or `DEEPSEEK_API_KEY`), and graceful degradation to `unavailable`.
