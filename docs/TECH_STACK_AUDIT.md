# FasalProof — Complete Technology Stack and Code Quality Audit

**Project Directory:** `C:\Users\Arman Singh\Desktop\fasalproof`  
**Audit Date:** 2026-12-28  
**Audit Scope:** Full read-only technical inspection of configuration, dependencies, frontend, Worker backend, D1 database, R2 storage, external integrations, tests, and build outputs. Zero application source files were modified during this audit.

---

## 1. Complete Technology Inventory

### Runtime & Production Stack (Zero third-party npm runtime dependencies)
- **Frontend:** Semantic HTML5 (`frontend/index.html`), custom CSS3 with CSS variables (`frontend/src/styles/main.css`), and Vanilla Modular JavaScript (ES2024 modules under `frontend/src/`).
- **Browser Web APIs Used:** `fetch` (same-origin cookie auth), `History` API (`pushState` / `popstate`), `IndexedDB` (offline/interrupted claim draft persistence), `Canvas 2D` + `createImageBitmap` (client JPEG resizing `<= 1400 px`), `crypto.subtle` (client-side SHA-256 duplicate warning), `navigator.geolocation` (GPS capture), `Intl.DateTimeFormat` (`Asia/Kolkata` calendar date).
- **Backend Runtime:** Cloudflare Workers (`worker/index.js`, `wrangler.jsonc` with `assets` binding `ASSETS` and `run_worker_first: true`).
- **Backend Web/Worker APIs:** Web `Request` / `Response` / `FormData`, Web Crypto API (`PBKDF2` + `SHA-256` + `crypto.getRandomValues` + `crypto.randomUUID`), `AbortSignal.timeout`.
- **Database:** Cloudflare D1 (SQLite) via `env.DB` binding (`migrations/0001_initial.sql`).
- **Object Storage:** Private Cloudflare R2 via `env.EVIDENCE_BUCKET` binding.
- **External APIs (Server-Side Only):**
  - **Open-Meteo** (`api.open-meteo.com/v1/forecast` and `archive-api.open-meteo.com/v1/archive`) for 3-day `Asia/Kolkata` weather context.
  - **DeepSeek API** (`api.deepseek.com/chat/completions`, `deepseek-chat`) for optional, consent-gated 4-pair image comparison via `DEEPSEEK_API_KEY` Worker secret.

### Build, Development & Test Tooling (`devDependencies` in `package.json`)
- **Vite** (`vite@^6.1.0`, resolved `6.4.6`) — Static bundler (`frontend/` -> `dist/`).
- **Wrangler** (`wrangler@^3.109.0`, resolved `3.114.17`) — Local dev server, D1 migration runner, and deployment CLI.
- **Miniflare** (`miniflare@^3.20250214.0`, resolved `3.20250718.3`) — Local D1/R2/Worker emulator for integration tests and seed scripts.
- **Vitest** (`vitest@^3.0.5`, resolved `3.2.7`) — Unit, integration, and security audit test runner.
- **Playwright** (`playwright@^1.50.0`, resolved `1.66.1`) — Chromium end-to-end and multi-viewport responsive UI test runner.
- **ESLint** (`eslint@^9.18.0` + `@eslint/js@^9.18.0`, resolved `9.39.5`, + `globals@^15.15.0`, resolved `15.15.0`) — Flat-config linter (`eslint.config.js`).

---

## 2. Frontend Architecture (`PASS`)

- **Structure:** Cleanly modularized across `frontend/src/main.js` (SPA router & auth bootstrap), `frontend/src/lib/` (`api.js`, `drafts.js`, `image.js`, `ui.js`), `frontend/src/components/` (`checks-panel.js`), and `frontend/src/views/` (`login.js`, `farmer-dashboard.js`, `farm-register.js`, `farm-detail.js`, `claim-submit.js`, `claim-detail.js`, `officer-queue.js`, `officer-review.js`).
- **Routing & State:** Lightweight `History.pushState` + `popstate` router (`renderRoute()`), with in-memory `currentUser` populated solely from `GET /api/me` (never trusted from `localStorage`).
- **XSS & DOM Safety:** All dynamic nodes are built via `el()` using `document.createElement` and `document.createTextNode` (`ui.js`). Zero `innerHTML` usage with user data.
- **Client Image Processing:** `resizeImageToJpeg()` (`frontend/src/lib/image.js`) uses `createImageBitmap` / `Image` + `<canvas>` to scale longest edge to `<= 1400 px` and encode JPEG (`<= 2 MiB` step-down quality).
- **Offline Drafts:** `frontend/src/lib/drafts.js` persists claim fields, image blobs, and the client UUID v4 in IndexedDB (`fasalproof-drafts`), cleanly handling quota/permission errors.

---

## 3. Backend Architecture (`PASS` with `WARNING` on file size)

- **Routing & Auth:** `worker/index.js` acts as a lightweight same-origin router: `/api/*` paths enforce `requireAuth(request, env, allowedRoles)` (`worker/lib/auth.js`), while non-API paths fall back to `env.ASSETS.fetch(request)`.
- **Validation & Responses:** Centralized JSON response helpers (`jsonOk`, `jsonError` in `worker/lib/http.js`) and strict input/file validators (`worker/lib/validation.js` — UUID v4, IST calendar dates, JPEG SOI magic bytes `0xFF 0xD8 0xFF`, `<= 2 MiB` size limit, area `0.01–10,000`).
- **Auth & Sessions:** `worker/lib/crypto.js` implements PBKDF2-SHA256 (`100,000` iterations, 16-byte random salt, constant-time compare). `worker/lib/auth.js` stores only `SHA-256(token)` in D1 `sessions` and issues `HttpOnly; SameSite=Lax; Path=/` cookies (`Secure` on HTTPS or `X-Forwarded-Proto: https`).
- **Maintainability Observation (`WARNING`):** `worker/routes/claims.js` is `892` lines long and handles list queries, claim detail assembly, claim creation, evidence replacement, officer review, weather retry, and AI triggers in one file.

---

## 4. Database and Storage Architecture (`PASS` with `WARNING` on N+1 queries)

- **Schema & Migrations (`migrations/0001_initial.sql`):** Single declarative SQLite migration defining `users`, `sessions`, `farms`, `claims`, `evidence`, `claim_checks`, and `claim_history` with foreign keys, `CHECK` constraints, and partial unique indexes (`idx_evidence_farm_dir_ref`, `idx_evidence_claim_dir_ver`).
- **Atomicity & Rollback:** `POST /api/farms`, `POST /api/claims`, and `POST /api/claims/{id}/evidence` upload objects to private R2 first, then commit D1 rows via `env.DB.batch([...])`, deleting uploaded R2 keys via `cleanupR2Keys()` if D1 fails.
- **Private R2 & Versioning:** R2 object keys (`farms/...`, `claims/...`) exist only in D1 `evidence.r2_key` and are stripped by `sanitizeEvidenceRow()`. `GET /api/evidence/{id}` verifies parent farm/claim ownership or officer role before streaming bytes. Replacement evidence inserts `version = max + 1` without touching earlier versions.
- **Query Performance Observation (`WARNING`):**
  - `attachChecksSummary()` (`worker/routes/claims.js:198-229`) executes 1 query per claim row (`SELECT check_type, state FROM claim_checks WHERE claim_id = ?` inside a `for` loop), creating an N+1 query pattern on queue/dashboard loads.
  - `evaluateDuplicateCheck()` (`worker/lib/checks.js:98-118`) executes 1 `SELECT ... FROM evidence WHERE e.sha256 = ?` query per uploaded photo (4 sequential queries on claim create).

---

## 5. Dependency Usage Report

| Package (`package.json`) | Installed Version | Used In Source? | Assessment | Notes |
|---|---|---|---|---|
| `vite` | `6.4.6` | Yes (`vite.config.js`, `npm run build`) | **PASS** | Properly configured to bundle `frontend/` -> `dist/`. |
| `wrangler` | `3.114.17` | Yes (`scripts/seed-local.mjs`, E2E, `npm run dev`) | **WARNING** | `npm audit` flags transitive `esbuild`/`sharp`/`miniflare` CVEs; `wrangler` warns v3.114.17 is behind v4. |
| `miniflare` | `3.20250718.3` | Yes (`tests/helpers/test-env.js`, seed scripts) | **WARNING** | Dev-only dependency; `npm audit` flags transitive `undici`, `@fastify/busboy`, `ws`, `zod` CVEs. |
| `vitest` | `3.2.7` | Yes (`vitest.config.js`, `tests/*.test.js`) | **WARNING** | Dev-only; `npm audit` flags transitive `tinypool`/`@vitest/mocker` CVEs; `hookTimeout` hits 10s limit under CPU load. |
| `playwright` | `1.66.1` | Yes (`tests/e2e/*.mjs`, `scripts/seed-demo-farmers.mjs`) | **PASS** | Used actively for mobile/desktop E2E tests and synthetic canvas JPEG generation. |
| `eslint` + `@eslint/js` | `9.39.5` | Yes (`eslint.config.js`, `npm run lint`) | **PASS** | Flat config linting all JS/MJS directories cleanly. |
| `globals` | `15.15.0` | Yes (`eslint.config.js`) | **PASS** | Supplies Node, service worker, and browser globals to ESLint. |
| Production `dependencies` | *(none)* | — | **PASS** | Zero third-party runtime npm packages shipped to Worker or browser. |

---

## 6. React.js Usage Report (`PASS`)

- **Is React installed?** **No.** Neither `react` nor `react-dom` appears in `package.json` or `package-lock.json`.
- **Are React components, JSX, or TSX present?** **No.** `frontend/` contains only `.html`, `.css`, and `.js` files (`1` HTML, `1` CSS, `14` JS modules).
- **How does Vite build the app?** Vite bundles the Vanilla ES-module application (`frontend/src/main.js` entry) into `dist/index.html` (`0.69 kB`), `dist/assets/index-*.css` (`8.79 kB` / `2.44 kB` gzip), and `dist/assets/index-*.js` (`52.75 kB` / `15.39 kB` gzip).
- **Why the current architecture works without React:** FasalProof has 8 focused screens with straightforward top-down renders, form submissions, and IndexedDB persistence. A small `el()` DOM helper (`frontend/src/lib/ui.js`) provides safe `textContent` escaping and reusable components (`statusChip`, `checkBadge`, `renderPhotoPairViewer`, `renderTimeline`) with a ~15.4 kB gzipped JS footprint ideal for rural mobile connections and matching the PDF's explicit `HTML, CSS and JavaScript` stack.
- **Recommendation:** **Do not migrate to React.** Migration would add bundle weight, build complexity, and rewrite risk without solving any problem the current modular Vanilla JS architecture struggles with.

---

## 7. Security Observations

| Finding | Classification | Details |
|---|---|---|
| Zero runtime npm supply-chain exposure | **PASS** | Production browser bundle and Worker execute zero third-party npm packages. |
| Server-enforced auth, PBKDF2, SHA-256 sessions | **PASS** | Role authority comes strictly from D1 `users`; `HttpOnly; SameSite=Lax` cookies; raw tokens never stored. |
| Cross-farmer & private R2 isolation | **PASS** | Parent ownership verified on `/api/farms/{id}`, `/api/claims/{id}`, `/api/evidence/{id}`; `r2_key` never serialized. |
| Secret & error isolation | **PASS** | `DEEPSEEK_API_KEY` stays in Worker secrets; `tests/audit.test.js` verifies no secrets in `dist/`; 500 handlers hide internal error details. |
| `npm audit` devDependency vulnerabilities | **WARNING** | `npm audit` reported **11 vulnerabilities (2 moderate, 7 high, 2 critical)** exclusively in dev/test tooling (`miniflare`, `wrangler`, `vitest` chains). Not shipped to production Worker or browser, but dev machines should treat test inputs as trusted. |
| Login brute-force throttling | **WARNING** | `/api/auth/login` has no rate limiting or account lockout yet (acceptable for controlled hackathon demo; add Cloudflare Rate Limiting before public launch). |

---

## 8. Performance Observations

| Area | Classification | Details |
|---|---|---|
| Vite production bundle size | **PASS** | `52.75 kB` JS (`15.39 kB` gzip) + `8.79 kB` CSS (`2.44 kB` gzip) — fast initial load on 3G/mobile. |
| Client image compression | **PASS** | Canvas resize to `<= 1400 px` longest edge + adaptive JPEG quality (`0.85 -> 0.50`) reduces multi-megapixel phone photos to ~20–300 KB before upload. |
| Lazy loading on photo pairs | **PASS** | `renderPairSlot()` sets `loading: 'lazy'` on paired images (`ui.js:244`). *(Note: `farm-detail.js:70` omits `loading: 'lazy'`, minor since only 4 images).* |
| N+1 query in `attachChecksSummary` | **WARNING** | `worker/routes/claims.js:198-229` queries `claim_checks` once per claim in a loop (`1 + N` queries). |
| Object URL revocation in `claim-detail.js` | **WARNING** | `frontend/src/views/claim-detail.js:160` creates blob preview URLs on replacement file selection without calling `URL.revokeObjectURL()` on re-selection. |
| Vitest Miniflare hook contention | **WARNING** | `tests/helpers/test-env.js` spawns a fresh `Miniflare` (`workerd`) in every `beforeEach`; under concurrent CPU load (`task-240`, `task-249`), `npm test` failed with `Hook timed out in 10000ms` (whereas when CPU was idle in `task-220`, all `16/16` tests passed in `17.94s`). |

---

## 9. Unused Dependencies, Scripts & Verification Run Results

- **Unused npm dependencies:** **None (`PASS`).** All 8 packages in `package.json` (`@eslint/js`, `eslint`, `globals`, `miniflare`, `playwright`, `vite`, `vitest`, `wrangler`) are actively referenced.
- **Unreferenced scripts (`WARNING`):** `scripts/seed-demo-farmers.mjs` and `tests/e2e/verify-demo-dataset.mjs` exist on disk (added separately at 22:25–22:26) without npm script aliases in `package.json`; they appear to be standalone 10-farmer demo dataset scripts.

### Verification Commands Executed (Without Modifying Code)
| Command | Result | Observation |
|---|---|---|
| `npm ls --depth=0` | **PASS** | All 8 devDependencies installed and resolved cleanly. |
| `npm run build` | **PASS** | `vite build` succeeded (`18 modules`, `52.75 kB` JS, `8.79 kB` CSS). |
| `npm run lint` | **PASS** | `eslint` exited `0` with zero errors/warnings. |
| `npm audit` | **WARNING** | Exited `1` reporting 11 devDependency vulnerabilities (`2 moderate, 7 high, 2 critical` in `wrangler`/`miniflare`/`vitest` trees; 0 production runtime deps affected). |
| `npm test` (standalone run `task-249`) | **FAIL (flaky timeout)** | 9/16 passed; 7 failed with `Hook timed out in 10000ms` / `Test timed out in 15000ms` while `beforeEach` spawned parallel `Miniflare` (`workerd`) instances alongside an active `wrangler dev` daemon. (Note: earlier isolated run `task-220` passed `16/16` in `17.94s`). |

---

## 10. Recommendations for Improvement

1. **Stabilize Vitest + Miniflare execution (`vitest.config.js` / `test-env.js`)**  
   - *Benefit:* Eliminates flaky `10000ms` hook timeouts during `npm test` by adding `hookTimeout: 30000` and reusing one `Miniflare` instance per test file (resetting tables in `beforeEach` via `DELETE`).  
   - *Effort:* Low (~20 mins).  
   - *Risk:* Low (must ensure `DELETE` order respects foreign keys so test isolation stays 100% deterministic).

2. **Eliminate the N+1 query in `attachChecksSummary()` (`worker/routes/claims.js`)**  
   - *Benefit:* Reduces `GET /api/claims` and `?view=officer` from `1 + N` D1 queries to `2` queries (one `claims` query + one `WHERE claim_id IN (...)` query), keeping officer queues fast as claims scale.  
   - *Effort:* Low (~15 mins).  
   - *Risk:* Low (pure read query refactor; easily verified by existing `farms-claims.test.js` and `browser-playtest.mjs`).

3. **Split `worker/routes/claims.js` into focused modules**  
   - *Benefit:* Breaks the 892-line file into `claim-queries.js`, `claim-submissions.js`, and `claim-review.js`, improving readability and merge safety.  
   - *Effort:* Low–Medium (~30 mins).  
   - *Risk:* Low (internal imports only; zero API contract change).

4. **Revoke object URLs in `claim-detail.js` replacement previews**  
   - *Benefit:* Prevents minor browser memory retention if a farmer selects multiple replacement photos before uploading.  
   - *Effort:* Very Low (~5 mins).  
   - *Risk:* Negligible.

5. **Upgrade `wrangler`, `miniflare`, and `vitest` major versions post-hackathon**  
   - *Benefit:* Clears all 11 `npm audit` devDependency advisories and removes the Wrangler v3 compatibility-date warning.  
   - *Effort:* Medium (~1–2 hours, requires re-testing Miniflare/Wrangler v4 APIs).  
   - *Risk:* Medium (breaking CLI/config changes right before a demo; do **not** upgrade mid-hackathon without full E2E re-verification).
