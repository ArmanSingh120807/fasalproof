# FasalProof — API Contract

All endpoints live under `/api` on the same origin as the frontend. Every response uses `application/json` except `GET /api/evidence/{id}` (image bytes). Error responses follow:
```json
{ "error": { "code": "ERROR_CODE", "message": "Human-readable safe message", "details": {} } }
```

## 1. Authentication & Identity

### `POST /api/auth/login`
- **Auth:** Public
- **Body (JSON):** `{ "email": "string", "password": "string" }`
- **Responses:**
  - `200 OK`: Sets `HttpOnly; SameSite=Lax; Path=/` cookie `fp_session`. Returns `{ "user": { "id", "email", "name", "role" } }`.
  - `401 Unauthorized`: Invalid credentials.

### `POST /api/auth/logout`
- **Auth:** Optional/Authenticated
- **Behavior:** Deletes session hash from D1 and clears `fp_session` cookie.
- **Response:** `200 OK` `{ "ok": true }`.

### `GET /api/me`
- **Auth:** Required
- **Response:**
  - `200 OK`: `{ "id": "...", "email": "...", "name": "...", "role": "farmer" | "officer" }`
  - `401 Unauthorized`: `{ "error": { "code": "UNAUTHENTICATED", "message": "Sign in required." } }`

---

## 2. Farms

### `GET /api/farms`
- **Auth:** `farmer` only (`403` for officer or unauthenticated)
- **Response:** `200 OK` `{ "farms": [ { "id", "name", "village", "crop", "area_acres", "lat", "lng", "gps_source", "policy_ref", "created_at" } ] }`

### `POST /api/farms`
- **Auth:** `farmer` only
- **Content-Type:** `multipart/form-data`
- **Fields:**
  - `id`: UUID v4 (required, idempotency key)
  - `name`, `village`, `crop`: non-empty strings
  - `area`: number strictly `0.01` to `10000`
  - `lat` (`-90..90`), `lng` (`-180..180`), `gps_source` (`device` | `manual`)
  - `policy`: optional string
  - `photo_North`, `photo_East`, `photo_South`, `photo_West`: 4 distinct JPEG files, each `<= 2 MiB` (2,097,152 bytes)
- **Responses:**
  - `201 Created` (or `200 OK` on idempotent retry): `{ "farm": { ... }, "evidence": [ { "id", "direction", "version", "url" } ] }`
  - `400 Bad Request`: Validation error (missing direction, identical photos across directions, area out of bounds, invalid JPEG, `> 2 MiB`).
  - `409 Conflict`: Same UUID reused with different payload.

### `GET /api/farms/{id}`
- **Auth:** `farmer` owning `{id}` (`403` if owned by another farmer)
- **Response:** `200 OK` `{ "farm": { ... }, "reference_photos": [ { "id", "direction", "version", "mime_type", "size_bytes", "created_at", "url": "/api/evidence/{id}" } ] }`

---

## 3. Claims

### `GET /api/claims`
- **Auth:**
  - Without `?view=officer`: `farmer` (returns only own claims)
  - With `?view=officer`: `officer` only (`403` if farmer passes `?view=officer`)
- **Query Params (officer view):** `status` (optional exact status filter), `q` (optional tracking code search)
- **Response:** `200 OK` `{ "claims": [ { "id", "tracking_code", "farm_id", "farm_name", "village", "crop", "incident_date", "cause", "status", "checks_summary", "created_at", "updated_at" } ] }`

### `POST /api/claims`
- **Auth:** `farmer` owning `farm_id`
- **Content-Type:** `multipart/form-data`
- **Fields:**
  - `id`: UUID v4 (required, idempotency key)
  - `farm_id`: UUID of farmer's registered farm
  - `incident_date`: `YYYY-MM-DD`, must be `<= today` in `Asia/Kolkata`
  - `cause`: `heavy rainfall` | `flood or waterlogging` | `hailstorm` | `drought` | `wind or storm` | `other`
  - `description`: optional string
  - `lat`, `lng`: optional numbers (both present or both absent)
  - `gps_source`: `device` | `manual` (required if `lat/lng` provided)
  - `accuracy`: optional non-negative number (metres)
  - `photo_North`, `photo_East`, `photo_South`, `photo_West`: 4 JPEG files, each `<= 2 MiB`
- **Behavior:** Saves claim (`Submitted`), 4 evidence rows (`v1`), initial history, computes `location` + `duplicate` checks, attempts `weather` fetch (non-blocking).
- **Responses:**
  - `201 Created` (or `200 OK` on idempotent retry): `{ "claim": { "id", "tracking_code", "status": "Submitted", ... } }`
  - `400 Bad Request`: Future date in `Asia/Kolkata`, invalid cause, missing photo, `> 2 MiB`.
  - `403 Forbidden`: `farm_id` belongs to another farmer.
  - `409 Conflict`: UUID reused with different payload.

### `GET /api/claims/{id}`
- **Auth:** `farmer` (owner) OR `officer` (`403` for other farmers)
- **Response:** `200 OK`:
  - `claim`: `{ id, tracking_code, farm_id, farm: {...}, incident_date, cause, description, lat, lng, gps_source, accuracy_m, status, requested_directions, created_at, updated_at }`
  - `evidence_pairs`: `{ North: { reference, latest, versions: [...] }, East: ..., South: ..., West: ... }` (each item has `{ id, direction, version, mime_type, size_bytes, created_at, url }`, never `r2_key`)
  - `checks`: `{ location: {...}, duplicate: {...}, weather: {...}, ai: {...} }`
  - `history`: `[ { id, actor_name, actor_role, action, from_status, to_status, requested_directions, remark, created_at } ]`

---

## 4. Evidence Streaming & Follow-Up Actions

### `GET /api/evidence/{id}`
- **Auth:** `officer` OR `farmer` owning the parent farm/claim (`403` otherwise; `404` if nonexistent)
- **Response:** `200 OK` raw image bytes (`Content-Type: image/jpeg`, `Cache-Control: private, max-age=300`, `X-Content-Type-Options: nosniff`).

### `POST /api/claims/{id}/evidence`
- **Auth:** `farmer` owning claim `{id}` when `claim.status === 'Evidence requested'` (`409` if wrong status; `403` if not owner or if officer calls it)
- **Content-Type:** `multipart/form-data`
- **Fields:** One or more `photo_<Direction>` matching the `requested_directions` on the claim (only requested directions are accepted).
- **Behavior:** Stores new evidence version(s) in R2 & D1 without overwriting older versions, recomputes `duplicate` check, marks existing `ai` check `stale` (if present), transitions claim `Evidence requested` -> `Under review`, appends `claim_history`.

### `POST /api/claims/{id}/review`
- **Auth:** `officer` only (`403` for farmers)
- **Body (JSON):**
  ```json
  {
    "status": "Under review | Evidence requested | Inspection required | Approval recommended",
    "remark": "Non-empty required remark",
    "requested_directions": ["East"]
  }
  ```
- **Validation:** Enforces exact state machine (`docs/status-machine.md`), requires non-empty trimmed `remark`, requires `requested_directions` (subset of `North|East|South|West`, length `>= 1`) when `status === 'Evidence requested'`.

### `POST /api/claims/{id}/weather`
- **Auth:** `officer` OR `farmer` owning claim `{id}`
- **Behavior:** Retries Open-Meteo weather fetch for farm `(lat, lng)` across `[incident_date - 2 days, incident_date]` in `Asia/Kolkata`, updates `claim_checks` (`weather`).

### `POST /api/claims/{id}/analyze`
- **Auth:** `officer` only
- **Body (JSON):** `{ "consent": true, "provider": "Gemini" }`
- The officer claim detail includes `ai_configured` and `ai_provider`. Confirm the displayed provider with explicit consent. Missing consent returns 400. A changed recipient returns 409 before photo access. Legacy requests without `provider` consent only to DeepSeek.
- The Worker sends four pairs, crop and cause to the selected provider. A current comparison is reused. Invalid JSON, quota errors or unavailable providers leave manual review enabled.
- The result includes `observations.cause_match` and `observations.signs_by_direction`. The Worker derives `notes_match` locally and the weather check returns `agreement`. Ratings are `strong`, `partial`, `weak` or `unclear`. The officer queue and detail expose these levels in `claim.review.signals` independently of workflow status.

### `POST /api/claims/{id}/web-search`

- An officer supplies `{"consent":true,"provider":"Scrappa"}` using the current `web_provider` from officer detail. The alternative is `Google Cloud Vision`. Missing consent returns 400, a changed provider returns 409 and missing configuration returns 503.
- The Worker sends only the latest damage images directly to the named service, with no policy, notes or storage URLs. Scrappa processes the photos through Google Lens. Results reside under `checks.duplicate.payload.web` for officers only. A possible copy sets `web.state` to `flagged`. Similar images are ignored. Unavailable views remain retryable. Unchanged successful searches are cached and replacement evidence invalidates the check.
