# FasalProof — Test Plan

## 1. Unit Tests (Vitest)
- **Date & Timezone (`Asia/Kolkata`):** Reject future `incident_date` relative to IST even when UTC date differs; accept today IST.
- **Location Check:** Haversine distance accuracy, rough radius `max(35, sqrt(area * 4046.86 / pi)) + accuracy`, states: `within_range`, `outside_range`, `approximate` (manual pin), `uncertain` (`>150 m`), `unavailable` (missing GPS).
- **Status Machine:** All 7 allowed transitions pass; invalid transitions (e.g. `Submitted -> Approval recommended`, `Approval recommended -> Under review`, missing remark, missing directions on `Evidence requested`) fail.
- **AI Schema Validator:** Valid structured DeepSeek JSON passes; malformed JSON, missing fields, or disallowed claims (crop-loss %, fraud verdict) are rejected as `unavailable`.
- **Password & Token Hashing:** PBKDF2 verification and SHA-256 session token hashing.

## 2. Backend Integration & Authorization Tests (Miniflare / Worker Fetch)
- Unauthenticated `GET /api/me`, `/api/farms`, `/api/claims`, `/api/evidence/{id}` return `401`.
- Role escalation attempt (`role: "officer"` in body/header or farmer calling `?view=officer` or `/review` or `/analyze`) returns `403`.
- Cross-farmer isolation: Farmer A cannot `GET /api/farms/{B}`, `GET /api/claims/{B}`, `GET /api/evidence/{B}`, or submit a claim on Farmer B's farm (`403`).
- Farm validation: area `< 0.01` or `> 10000`, missing direction, identical files across directions, `> 2 MiB` file, non-JPEG file rejected (`400`).
- Idempotency: `POST /api/farms` and `POST /api/claims` retried twice with identical UUID return original receipt without duplicate D1 rows or R2 objects; same UUID with changed payload returns `409`.
- Atomic cleanup: Simulated R2/D1 failure leaves zero orphaned R2 objects and returns error (no false receipt).
- Evidence versioning: Officer requests `East`; farmer submits `East` v2; `East` v1 remains readable via `/api/evidence/{v1_id}`; old AI check becomes `stale`; claim returns to `Under review`.
- Duplicate SHA-256 check: Cross-farmer reuse sets `flagged` without leaking Farmer B's ID, tracking code, or image.
- Outage resilience: Mocked Open-Meteo timeout/500 and missing/failing DeepSeek leave claim `Submitted` and officer review fully functional; weather retry succeeds when provider recovers.
- No R2 `r2_key` or `DEEPSEEK_API_KEY` anywhere in API JSON responses.

## 3. Browser & End-to-End Acceptance Tests (Playwright / Browser Subagent)
- Desktop (~1280px) & Mobile (~390px) viewports.
- Farmer journey: Sign in -> Register farm (4 resized JPEG reference photos) -> Submit claim with paired preview -> Interrupt upload / restore IndexedDB draft -> Retry with same UUID -> Verify receipt (`FP-...`).
- Officer journey: Sign in -> Queue search & filter -> Start review -> Compare 4 pairs & version history -> Check location/duplicate/weather/AI -> Request `East` with remark -> Farmer replaces `East` -> Officer adds inspection notes (or recommends approval) -> Farmer sees updated timeline.
- Verify zero console errors, accessible labels, focus outlines, and zero non-goal claims (no ownership proof, fraud verdict, crop-loss %, or payment approval).
