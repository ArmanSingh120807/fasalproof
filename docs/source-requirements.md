# FasalProof — Source Requirements Specification

**Source Document:** `docs/FasalProof_Development_Flow.pdf` (MVP 1.0, pages 01–05)  
**Document Status:** Authoritative requirements baseline for Prompt 0. No application feature code was written in this phase.

---

## 1. Complete User Journeys (Order Shown in PDF)

### 1.1 Overall One Claim, Two Users Flow (PDF p. 01)
1. **01 — Farmer (Registration):** Sign in and register the farm. Take four photos from one standing point (`North`, `East`, `South`, `West`) to create a reference set for future claims. `[Specified]`
2. **02 — Farmer (Claim Submission):** Select the registered farm, describe the incident, and retake all four views from the same standing point and framing. Check the reference/claim pairs before submitting. `[Specified]`
3. **03 — Server (Persistence & Supporting Checks):** Save the claim and photos, then return a tracking ID (e.g. `FP-7A21D930`). Start location, duplicate-file, and weather checks. Optional AI comparison is available only after explicit consent. `[Specified]`
4. **04 — Officer (Review):** Open the officer queue, start review (`Under review`), compare each photo pair, read supporting checks, and record a reason/remark for the next action. `[Specified]`
5. **Post-Review Paths:**
   - **Request evidence (`Evidence requested`):** Officer specifies missing/unclear direction(s) and instructions. Farmer replaces the requested view(s) on the same claim; the same claim returns to `Under review`. `[Specified]`
   - **Request inspection (`Inspection required`):** Officer records reason and later records field notes, returning the claim to `Under review` when the visit is complete. `[Specified]`
   - **Recommend approval (`Approval recommended`):** Officer records the reason. The farmer sees the final demo status (`Approval recommended`). `[Specified]`

### 1.2 Farmer Journey (PDF pp. 01–02)
1. Sign in via server-enforced authentication. `[Specified / Implementation decision needed on auth mechanism]`
2. View **Dashboard** (registered farms count, total claims, needs action count, reviewed count; first-time `Register farm` CTA or returning user farm selection / local draft resume). `[Specified]`
3. **Register farm (`Farm details` + `Reference set`):** Enter farm metadata and coordinates (device GPS or manual), capture four distinct labelled photos (`North`, `East`, `South`, `West`) from one memorable standing point with fixed landmarks, preview/remove/replace, and save. `[Specified]`
4. **Report damage (`Incident` + `Retake photos`):** Choose a saved farm, enter incident date (no later than today in `Asia/Kolkata`), cause, optional notes, and optional device GPS + accuracy. View each saved reference photo above its matching upload slot, retake all four views, inspect the paired preview, and submit. `[Specified]`
5. **Offline / interrupted submission:** Form fields, selected farm, images, and a single `request UUID` are stored in browser IndexedDB. On the same browser, the farmer can restore the draft and manually retry using the same UUID without creating a duplicate receipt. A draft has no receipt or tracking code. `[Specified]`
6. **Receipt & Detail:** Only after server confirmation, display `Submitted` and a tracking code (e.g., `FP-7A21D930`). Open claim detail showing photos, check results, officer remarks, and timestamped history. `[Specified]`
7. **Follow-up:** When `Evidence requested`, view the highlighted officer note and requested direction(s), upload replacement photo(s) for the requested direction(s) on the same claim, and view the refreshed timeline. `[Specified]`

### 1.3 Officer Journey (PDF pp. 01, 03)
1. Sign in as a server-assigned officer. `[Specified]`
2. Open **Officer queue** (`GET /api/claims?view=officer`), search by tracking code, or filter by status. `[Specified]`
3. Open a `Submitted` claim and click **Start review** (with a required remark) to transition to `Under review`. `[Specified]`
4. Inspect the **Evidence panel**:
   - **Photo pairs:** Compare `North`, `East`, `South`, `West` (original reference vs. latest claim version) with zoom and access to earlier versions. `[Specified]`
   - **Supporting checks (separate from workflow status):** Location consistency, Repeated files, Weather context, and Optional AI (run only after consent). `[Specified]`
   - **History & remarks:** View append-only timestamped actor, time, action, and remarks. `[Specified]`
5. Take an allowed action from `Under review` (always with a non-empty remark):
   - `Evidence requested` (with one or more directions and instructions),
   - `Inspection required` (with a reason; later record field notes and return to `Under review`),
   - `Approval recommended` (with a reason; ends the demo workflow). `[Specified]`

---

## 2. Farmer Screens, Fields, Validations, Actions, and States

### 2.1 Sign-In Screen `[Implementation decision needed on exact login UI fields]`
- **Fields:** Credential fields required by the server-enforced auth mechanism (no client-selectable role override).
- **Actions:** Sign in, sign out.
- **States:** Loading (submitting), Error (invalid credentials / API unavailable / session expired).

### 2.2 Farmer Dashboard (PDF p. 02)
- **Displayed Metrics:** Registered farms count, Total claims count, Needs action count, Reviewed count (sourced from backend API). `[Specified]`
- **Actions:**
  - First-time user: Prominent `Register farm` action. `[Specified]`
  - Returning user: Select a saved farm to view details or start a claim; `Register farm`; `Resume local draft` (when IndexedDB has an unsent draft); open existing claims. `[Specified]`
- **States:**
  - **Empty:** Zero farms -> `Register farm` prompt. `[Specified]`
  - **Loading:** Skeleton/spinner while fetching `/api/farms` and `/api/claims`. `[Implementation decision needed]`
  - **Error:** Clear banner/retry if API fails or session expires. `[Implementation decision needed]`
  - **Offline / Local Draft:** Banner showing local `Draft` (clearly labeled as having no receipt) with resume/retry option. `[Specified]`

### 2.3 Register Farm — Farm Details & Reference Set (PDF pp. 02, 04)
- **Fields:**
  - `id`: Client-generated full UUID v4 for idempotency. `[Specified]`
  - `name`: Farm name (required). `[Specified]`
  - `village`: Village name (required). `[Specified]`
  - `crop`: Crop name (required). `[Specified]`
  - `area`: Area in acres, numeric, strictly `0.01` to `10,000`. `[Specified]`
  - `lat`, `lng`: Coordinates (required for farm registration). `[Specified]`
  - `gps_source`: `device` (GPS capture) or `manual` (manual entry). Manual pins must be labeled as approximate and never imply legal ownership. `[Specified]`
  - `policy`: Optional policy reference. `[Specified]`
  - `photo_North`, `photo_East`, `photo_South`, `photo_West`: Four distinct photo files. `[Specified]`
- **Validations & Image Processing:**
  - All four directions required; must be 4 distinct files (cannot silently reuse one file across directions). `[Specified]`
  - Guidance: stand at a memorable spot, face North, East, South, West in turn, include fixed landmarks (road, shed, tree). `[Specified]`
  - Client resizes each photo to JPEG with longest edge `<= 1400 px`; server enforces `<= 2 MiB` per file. `[Specified]`
  - Preview, remove, or replace each photo before saving. `[Specified]`
- **States:** Uploading progress indicator, recoverable error state on failure, confirmation only after server persists both D1 metadata and R2 objects. `[Specified]`

### 2.4 Farm Detail Screen (PDF pp. 02, 04)
- **Content:** Farm metadata (`name`, `village`, `crop`, `area`, coordinates + `gps_source` label, optional `policy`), plus the 4 labelled reference photos (`North`, `East`, `South`, `West`). `[Specified]`
- **Actions:** Start a damage claim for this farm; navigate back to dashboard. `[Specified]`

### 2.5 Report Damage — Incident & Retake Photos (PDF pp. 02, 04)
- **Fields:**
  - `id`: Client-generated full UUID v4 persisted across retries. `[Specified]`
  - `farm_id`: Selected saved farm (required). `[Specified]`
  - `incident_date`: Calendar date no later than today in `Asia/Kolkata` (enforced client & server). `[Specified]`
  - `cause`: Required enum — `heavy rainfall`, `flood or waterlogging`, `hailstorm`, `drought`, `wind or storm`, `other`. `[Specified]`
  - `description`: Optional notes. `[Specified]`
  - `lat`, `lng`, `accuracy`, `gps_source`: Device GPS with accuracy when available; coordinates may be absent on claim submission. `[Specified]`
  - `photo_North`, `photo_East`, `photo_South`, `photo_West`: Required for a new claim. `[Specified]`
- **UI & Actions:**
  - Display each saved farm reference photo directly above its matching upload slot. `[Specified]`
  - Ask farmer to return to the same spot and framing and retake North, East, South, West. `[Specified]`
  - Paired preview step before submission. `[Specified]`
  - Save draft (`form fields`, `images`, `request UUID`) to IndexedDB for offline/interrupted recovery; manual retry using same UUID. `[Specified]`
- **States:** Draft (`Draft` badge, no receipt), Submitting, Failed/Retryable (keeps same UUID in IndexedDB), Submitted (shows receipt & tracking code like `FP-7A21D930` only after server confirmation). `[Specified]`

### 2.6 Claim Receipt & Claim Detail / Follow-up (PDF pp. 02, 04)
- **Content:** Tracking code (e.g. `FP-7A21D930`), workflow status chip (`Submitted`, `Under review`, `Evidence requested`, `Inspection required`, `Approval recommended`), incident details, paired photos (reference + claim versions), supporting check states (including pending/unavailable), officer remarks, and timestamped history timeline. `[Specified]`
- **Follow-up Action (when `Evidence requested`):**
  - Highlight officer remark/note and requested direction(s). `[Specified]`
  - Upload replacement photo(s) for one or more requested directions on the same claim (`POST /api/claims/{id}/evidence`). `[Specified]`
  - Refresh timeline and status (`Under review`) after upload. `[Specified]`

---

## 3. Officer Screens, Queue Filters, Evidence View, Actions, and Remarks

### 3.1 Officer Queue Screen (PDF pp. 03–04)
- **Route:** `GET /api/claims?view=officer` (authorized officers only). `[Specified]`
- **Controls:** Search by tracking code; filter by workflow status (`All`, `Submitted`, `Under review`, `Evidence requested`, `Inspection required`, `Approval recommended`). `[Specified]`
- **Queue Rows:** Tracking code, farm/crop/village summary, incident date/cause, workflow status, supporting check summary chips (without hiding/blocking claims on failed/unavailable checks). `[Specified]`

### 3.2 Officer Claim Review & Evidence Panel (PDF pp. 03–04)
- **Photo Pairs Viewer (shared component):**
  - Displays `North`, `East`, `South`, `West` side by side: original farm reference vs. latest claim version. `[Specified]`
  - Supports zoom / open full view. `[Specified]`
  - Keeps all earlier claim evidence versions accessible with clear direction + version labels. `[Specified]`
  - Notes explicitly that direction labels originate from the user and are not AI-verified. `[Specified]`
- **Supporting Checks Panel (separate from workflow status):**
  - **Location:** Distance in metres, radius threshold, status (`within range`, `outside range`, `approximate`, `uncertain`, `unavailable`). `[Specified]`
  - **Repeated files:** Privacy-safe exact-reuse flag (never reveals another farmer's identity, tracking code, or image). `[Specified]`
  - **Weather:** Open-Meteo rainfall, wind, temperature for incident day and 2 preceding days (`Asia/Kolkata`), plus retry button (`POST /api/claims/{id}/weather`) if unavailable. `[Specified]`
  - **Optional AI:** Consent checkbox/action (`POST /api/claims/{id}/analyze` with `consent=true`); shows landmark match, visible severity, per-direction observations, and limitations; shows `AI unavailable` or stale banner when evidence changes. `[Specified]`
- **Allowed Actions & Required Remarks:**
  - From `Submitted`: **Start review** -> `Under review` (requires non-empty remark). `[Specified]`
  - From `Under review`:
    1. **Request evidence** -> `Evidence requested` (requires non-empty remark/instructions + 1 or more requested directions). `[Specified]`
    2. **Request inspection** -> `Inspection required` (requires non-empty remark/reason). `[Specified]`
    3. **Recommend approval** -> `Approval recommended` (requires non-empty remark/reason; final demo status, never `Approved` or payment). `[Specified]`
  - From `Inspection required`:
    - **Complete inspection / Resume review** -> `Under review` (requires non-empty field notes / remark). `[Specified]`
- **History / Timeline:** Append-only list showing actor, timestamp, action, previous/next status, requested directions (if any), and remark. `[Specified]`

---

## 4. Exact Claim Status Names & Allowed Transitions

Workflow status is **strictly separate** from supporting check results. A failed, flagged, or unavailable check must never automatically reject or block a claim. `[Specified]`

### Status Names
1. `Draft` — Client-local IndexedDB state only; not persisted on server; no receipt or tracking code. `[Specified]`
2. `Submitted` — Initial server-persisted status after farm claim + 4 photos succeed. `[Specified]`
3. `Under review` — Active officer evaluation state. `[Specified]`
4. `Evidence requested` — Officer requested replacement photo(s) for specific direction(s). `[Specified]`
5. `Inspection required` — Officer requested an in-person / field inspection visit. `[Specified]`
6. `Approval recommended` — Final demo recommendation state (never `Approved`, never triggers insurer filing or payment). `[Specified]`

### Allowed Transitions
- `(new submission)` -> `Submitted` (Farmer via `POST /api/claims` with 4 photos) `[Specified]`
- `Submitted` -> `Under review` (Officer via `POST /api/claims/{id}/review` with non-empty remark) `[Specified]`
- `Under review` -> `Evidence requested` (Officer via `POST /api/claims/{id}/review` with non-empty remark + >=1 direction) `[Specified]`
- `Under review` -> `Inspection required` (Officer via `POST /api/claims/{id}/review` with non-empty remark) `[Specified]`
- `Under review` -> `Approval recommended` (Officer via `POST /api/claims/{id}/review` with non-empty remark) `[Specified]`
- `Evidence requested` -> `Under review` (Farmer via `POST /api/claims/{id}/evidence` uploading requested direction(s)) `[Specified]`
- `Inspection required` -> `Under review` (Officer via `POST /api/claims/{id}/review` recording field notes/remark when visit is complete) `[Specified]`

All other transitions (including farmer attempting officer transitions, skipping `Under review`, or mutating `Approval recommended`) are forbidden. `[Specified]`

---

## 5. Evidence Directions, Pairing, and Version Retention

- **Directions:** Exactly four labelled directions: `North`, `East`, `South`, `West` (`photo_North`, `photo_East`, `photo_South`, `photo_West` in multipart payloads). `[Specified]`
- **Pairing:**
  - Farm registration stores 4 reference photos linked to `farm_id` with `claim_id = null` and `version = 1`. `[Specified]`
  - Claim submission stores 4 claim photos linked to `farm_id` and `claim_id` with `version = 1`. `[Specified]`
  - Each direction pairs the farm's reference photo (`claim_id = null`) with the claim's photos for that direction. `[Specified]`
- **Version Retention:**
  - Replacement evidence (`POST /api/claims/{id}/evidence`) creates a new version (`version = previous + 1`) for each replaced direction. `[Specified]`
  - Earlier versions are **never** overwritten or deleted in R2 or D1; officers and farmers can still inspect earlier versions. `[Specified]`
  - Uploading new evidence invalidates any prior AI comparison output as stale. `[Specified]`

---

## 6. Exact API Routes and Payload Requirements (PDF p. 04)

| Route | Method | Auth / Role | Request / Query / Payload | Response / Behavior |
|---|---|---|---|---|
| `/api/me` | `GET` | Authenticated user (or 401) | — | Returns minimal user identity and server-assigned role (`farmer` or `officer`). |
| `/api/farms` | `GET` | `farmer` (own farms) | — | List of farms owned by the authenticated farmer. |
| `/api/farms` | `POST` | `farmer` | Multipart: `id` (UUID), `name`, `village`, `crop`, `area` (0.01–10000), `lat`, `lng`, `gps_source` (`device`\|`manual`), optional `policy`, `photo_North`, `photo_East`, `photo_South`, `photo_West` (JPEG `<= 2 MiB` each). | Persists farm + 4 reference evidence records (`claim_id = null`) in D1 & private R2; idempotent on full UUID. |
| `/api/farms/{id}` | `GET` | `farmer` (owner only) | — | Farm details + 4 reference photos (metadata + evidence IDs, never raw R2 keys). |
| `/api/claims` | `GET` | `farmer` (own claims) or `officer` (`?view=officer`) | Optional `?view=officer`, `?status=`, `?q=` (tracking code). | Farmer receives own claims; Officer with `?view=officer` receives review queue. |
| `/api/claims` | `POST` | `farmer` (owner of `farm_id`) | Multipart: `id` (UUID), `farm_id`, `cause` (6 allowed values), `incident_date` (`<= today` in `Asia/Kolkata`), optional `description`, optional `lat`, `lng`, `gps_source`, `accuracy`, plus `photo_North`, `photo_East`, `photo_South`, `photo_West` (JPEG `<= 2 MiB` each). | Persists claim (`Submitted`) + 4 claim evidence records (`v1`) + initial history + triggers checks; returns tracking code (e.g., `FP-...`); idempotent on full UUID. |
| `/api/claims/{id}` | `GET` | `farmer` (owner) or `officer` | — | Claim details, paired photos + versions, supporting check results, officer remarks, append-only history. |
| `/api/evidence/{id}` | `GET` | `farmer` (parent owner) or `officer` | — | Verifies parent farm/claim ownership/role, then streams private R2 image bytes with safe headers. Never exposes R2 object key. |
| `/api/claims/{id}/weather` | `POST` | `officer` (or owner `[Implementation decision needed]`) | Optional empty JSON | Retries/fetches Open-Meteo weather context for farm coordinates (incident day + 2 prior days in `Asia/Kolkata`). |
| `/api/claims/{id}/analyze` | `POST` | `officer` (explicit consent) | JSON `{ "consent": true }` | Requires `consent === true`. Sends 4 photo pairs, crop, cause to DeepSeek (`DEEPSEEK_API_KEY`), validates structured output, stores result. |
| `/api/claims/{id}/review` | `POST` | `officer` | JSON `{ "action" / "status", "remark", "requested_directions"? }` | Validates allowed transition and non-empty `remark`; updates status and appends history row. |
| `/api/claims/{id}/evidence` | `POST` | `farmer` (owner, when `Evidence requested`) | Multipart with requested `photo_<Direction>` file(s) (JPEG `<= 2 MiB`) | Saves new evidence version(s), preserves old versions, marks old AI analysis stale, transitions claim to `Under review`, appends history. |

*(Auth endpoints such as `/api/auth/login` and `/api/auth/logout` are `[Implementation decision needed]` for Prompt 1 so `GET /api/me` and cookie/session security work end-to-end.)*

---

## 7. Supporting Checks Rules (Location, Repeated-File, Weather, Optional AI)

### 7.1 Location Consistency (PDF p. 03)
- **Distance:** Haversine distance in metres between registered farm `(lat, lng)` and claim `(lat, lng)`. `[Specified]`
- **Radius:** `max(35, sqrt(area_acres * 4046.86 / pi)) + reported_accuracy_m` (if claim GPS accuracy is provided; default 0 if omitted when coordinates exist `[Implementation decision needed]`). `[Specified]`
- **Labels / States:**
  - `within range`: distance `<=` threshold radius (and coordinates are device GPS with accuracy `<= 150 m`). `[Specified]`
  - `outside range`: distance `>` threshold radius (and coordinates are device GPS with accuracy `<= 150 m`). `[Specified]`
  - `approximate`: when farm or claim pin was entered manually (`gps_source = manual`). `[Specified]`
  - `uncertain`: when reported GPS accuracy `> 150 m`. `[Specified]`
  - `unavailable`: when claim GPS coordinates are missing. `[Specified]`
- **Safety boundary:** Never present as proof of identity or legal land ownership. `[Specified]`

### 7.2 Repeated-File Consistency (PDF p. 03)
- Compute **SHA-256** hash on the server from received/stored image bytes. `[Specified]`
- Compare against: (a) farm reference photos, (b) other directions on the same claim, (c) earlier claims across stored evidence. `[Specified]`
- **Output:** Flag exact reuse (`flagged` / `none_found`) for officer review. `[Specified]`
- **Privacy rule:** Never disclose another farmer's identity, farm, tracking code, or image when explaining a cross-farmer match. `[Specified]`
- **Safety boundary:** A duplicate flag is not a fraud finding. `[Specified]`

### 7.3 Weather Context (PDF p. 03)
- After claim submission, fetch **Open-Meteo** weather data for the registered farm's `(lat, lng)` using `Asia/Kolkata` timezone. `[Specified]`
- Time window: incident date and the **two preceding days** (3 calendar days total). `[Specified]`
- Display: rainfall, wind, and temperature with units and time/source coverage. `[Specified]`
- Failure handling: If Open-Meteo is unreachable/times out, store `unavailable` state and provide a retry button (`POST /api/claims/{id}/weather`). Manual review remains completely accessible. `[Specified]`

### 7.4 Optional AI Comparison — DeepSeek (PDF pp. 03–04)
- **Consent:** Runs **only** after explicit recorded consent (`consent=true`). `[Specified]`
- **Secret isolation:** `DEEPSEEK_API_KEY` stored only as a Cloudflare Worker secret; never in frontend bundles, source control, logs, or API responses. `[Specified]`
- **Payload minimization:** Send only the four labelled reference/claim photo pairs, `crop`, and `cause` (no unrelated farmer PII). `[Specified]`
- **Structured output:** Landmark-match observations, visible severity observations, per-direction observations (`North`, `East`, `South`, `West`), and limitations/uncertainty. `[Specified]`
- **Validation & Outage:** Validate response against strict schema before saving. Missing key, timeout, provider error, or invalid JSON/schema yields `unavailable` / invalid state without blocking manual review. `[Specified]`
- **Invalidation:** Whenever claim evidence is replaced, mark prior AI analysis as `stale` and require a new consented run. `[Specified]`
- **Safety boundary:** Never ask AI to infer legal ownership, identity, fraud, or crop-loss percentage; display as supporting observations with limitations, never as a decision. `[Specified]`

---

## 8. Storage, Privacy, Idempotency, and Authorization Requirements

1. **Stack:** HTML, CSS, JavaScript + Cloudflare Worker + D1 + private R2. `[Specified]`
2. **Server-Side Authorization:** Server assigns roles (`farmer`, `officer`); browser-supplied role or user ID is never trusted. Farmer A cannot access Farmer B's farms, claims, evidence bytes, or duplicate-match identities. `[Specified]`
3. **Private R2 Streaming:** R2 bucket has no public access. Object keys are never returned to the browser. `/api/evidence/{id}` authorizes parent farm/claim access before streaming bytes. `[Specified]`
4. **Image Constraints:** Browser resizes to JPEG with longest edge `<= 1400 px`; server enforces `<= 2 MiB` per file, MIME/content type, exact direction labels, and required fields. `[Specified]`
5. **Idempotency:** Farm and claim create requests carry a full client UUID v4 (`id`). Retries with the same UUID return the original receipt without creating duplicate rows or files; conflicting payload with the same UUID returns conflict (`409`). `[Specified]`
6. **Atomic / Recoverable Uploads:** No receipt is returned until both D1 rows and all required R2 objects succeed. Partial failures clean up orphaned objects/rows. `[Specified]`
7. **Append-Only Audit Trail:** Every status change and officer remark is appended to claim history with actor, timestamp, action, previous/next status, directions, and remark. `[Specified]`
8. **Timezone:** Incident date validation (`<= today`) and weather window use `Asia/Kolkata`. `[Specified]`

---

## 9. Acceptance Tests & Four-Minute Demo Sequence (PDF p. 05)

### Release / Acceptance Checks
1. **Validation / Retry:** Block a missing view and a future `incident_date` (in `Asia/Kolkata`). Interrupt an upload, restore the IndexedDB draft, retry twice with the same UUID, and confirm exactly one claim and one receipt. `[Specified]`
2. **Privacy / Outages:** Deny Farmer A's request for Farmer B's image (`/api/evidence/{id}`) and deny a farmer attempting `/review` or `?view=officer`. Disable AI and weather; confirm officer can still complete manual review. `[Specified]`
3. **History / Versioning:** Officer requests a clearer `East` view; farmer replaces only `East`; verify old `East` photo remains accessible, prior AI output is marked `stale`, and the same claim returns to `Under review`. `[Specified]`

### Four-Minute Demo Sequence (PDF p. 05)
- **Minute 1:** Farmer registers a farm and captures the four reference directions (`North`, `East`, `South`, `West`).
- **Minute 2:** Farmer submits a damage claim with paired evidence and receives a tracking code (e.g. `FP-7A21D930`).
- **Minute 3:** Officer opens the queue, compares the photo pairs, reviews supporting checks, and requests a clearer `East` view.
- **Minute 4:** Farmer replaces `East`, officer resumes review and recommends approval (`Approval recommended`), then show the farmer's updated timeline.

---

## 10. Explicit Non-Goals and Safety Boundaries

FasalProof is strictly an evidence-consistency and human-review platform for hackathon MVP demonstration. It **MUST NEVER**:
1. Claim or prove legal land ownership (farm registration creates a local record only; manual pins are labeled approximate).
2. Detect or label a person as fraudulent (duplicate-file flags and location mismatches are supporting review signals only).
3. Calculate or display a percentage of crop loss.
4. Automatically reject or automatically approve a claim based on location, duplicate-file, weather, or AI checks.
5. Issue insurance policies, file claims with an insurer, or approve/initiate payouts (`Approval recommended` is only a demo recommendation state, never `Approved` or payment).
6. Include out-of-scope features in the MVP: chatbot, multilingual UI/translation, payment processing, or external insurer integrations (PDF p. 05 explicitly defers chatbot and extra languages). `[Out of scope]`

---

## 11. Requirements Traceability Table

| Requirement ID | Source Page | Requirement | UI / API Component | Data Needed | Acceptance Test | Status |
|---|---|---|---|---|---|---|
| REQ-01 | p. 01, 04 | Server-assigned identity & role (`farmer`, `officer`); deny unauthenticated access | Sign-in UI, `GET /api/me`, auth middleware | `users`, `sessions`, role | Unauthenticated denied; farmer cannot elevate to officer | Specified (auth mechanism: Implementation decision needed) |
| REQ-02 | p. 02 | Farmer dashboard with counts, `Register farm`, farm select, draft resume | Farmer Dashboard UI, `GET /api/farms`, `GET /api/claims` | Farms list, claims list, local IndexedDB draft | Dashboard shows real API counts & empty/draft states | Specified |
| REQ-03 | p. 02, 04 | Register farm with metadata, area `0.01–10000`, `device`/`manual` coords, optional policy, 4 distinct views | Farm Registration UI, `POST /api/farms` | `id`, `name`, `village`, `crop`, `area`, `lat`, `lng`, `gps_source`, `policy`, 4 photos | Area bounds, missing/duplicate photos blocked; `claim_id=null` in D1 | Specified |
| REQ-04 | p. 02, 04 | Farm detail displays metadata & 4 labelled reference photos | Farm Detail UI, `GET /api/farms/{id}`, `GET /api/evidence/{id}` | Farm record, 4 reference evidence rows | Farmer sees own farm & 4 photos; Farmer B denied | Specified |
| REQ-05 | p. 02, 04 | Submit claim with `farm_id`, `incident_date <= today (Asia/Kolkata)`, 6 causes, optional notes/GPS, 4 paired photos | Claim Form UI, `POST /api/claims` | `id`, `farm_id`, `cause`, `incident_date`, `description`, `lat/lng/accuracy/gps_source`, 4 photos | Future date, invalid cause, missing direction blocked | Specified |
| REQ-06 | p. 02, 04, 05 | Client JPEG resize (`<=1400 px` longest edge) & server `<=2 MiB` limit | Client resizer, Worker multipart parser | Raw/resized image bytes | Oversized/invalid file rejected by server; resize verified | Specified |
| REQ-07 | p. 02, 04, 05 | Offline/interrupted draft in IndexedDB + UUID idempotency on create | IndexedDB draft store, `POST /api/farms`, `POST /api/claims` | Draft fields, image blobs, request UUID | Interrupt, restore draft, retry twice -> 1 claim & 1 receipt | Specified |
| REQ-08 | p. 02, 04 | Tracking code receipt shown only after server persistence (`FP-...`) | Claim Receipt & Detail UI, `POST /api/claims` | Claim UUID, tracking code, status `Submitted` | Receipt hidden until D1+R2 commit succeeds | Specified |
| REQ-09 | p. 03, 04 | Private R2 storage; stream `/api/evidence/{id}` after parent authorization; never expose R2 keys | Worker R2 binding, `GET /api/evidence/{id}` | R2 object key (server-only), parent farm/claim owner | Farmer A denied Farmer B's evidence ID; no R2 key in JSON | Specified |
| REQ-10 | p. 03, 04 | Officer queue with tracking code search and status filter (`?view=officer`) | Officer Queue UI, `GET /api/claims?view=officer` | Claims summary, tracking codes, statuses | Farmer denied `?view=officer`; officer can search/filter | Specified |
| REQ-11 | p. 03 | Shared 4-direction photo-pair viewer with zoom and version history | Photo-pair viewer component | Reference + claim evidence versions per direction | Reference vs latest shown; old versions remain viewable | Specified |
| REQ-12 | p. 01, 03, 04 | Exact workflow state machine + required non-empty remarks + append-only history | Officer review UI, `POST /api/claims/{id}/review` | Status, remark, directions, `claim_history` | Invalid transitions & blank remarks rejected; history appended | Specified |
| REQ-13 | p. 02, 03, 04, 05 | Evidence request & same-claim replacement (`POST /api/claims/{id}/evidence`) with version retention | Farmer follow-up UI, `POST /api/claims/{id}/evidence` | Requested directions, new photo(s), old versions | Replace East only; old East retained; status -> `Under review` | Specified |
| REQ-14 | p. 03 | Inspection required reason, field notes, and return to `Under review` | Officer inspection panel, `POST /api/claims/{id}/review` | Reason, field notes | Inspection notes saved and claim returns to `Under review` | Specified |
| REQ-15 | p. 03 | Location consistency check (Haversine, rough radius + accuracy, manual/uncertain/unavailable states) | Check engine, Check panel UI | Farm coords/area, claim coords/accuracy/gps_source | Within, outside, approximate, uncertain (`>150 m`), unavailable tested | Specified |
| REQ-16 | p. 03 | Repeated-file check using server SHA-256 without cross-farmer disclosure | Check engine, Check panel UI | SHA-256 hashes in D1 | Exact reuse flagged; zero Farmer B metadata leaked | Specified |
| REQ-17 | p. 03, 04 | Open-Meteo weather context (`Asia/Kolkata`, incident + 2 prior days) + retry | Weather service, `POST /api/claims/{id}/weather` | Farm coords, `incident_date` | Weather displayed; retry works; outage leaves review open | Specified |
| REQ-18 | p. 03, 04, 05 | Optional DeepSeek AI comparison with explicit `consent=true`, schema validation, stale invalidation | AI service, `POST /api/claims/{id}/analyze` | 4 photo pairs, crop, cause, `DEEPSEEK_API_KEY` | No-consent blocked; invalid/outage safe; replacement marks stale | Specified |
| REQ-19 | p. 01, 03, 05 | Non-goals: no fraud verdict, ownership proof, crop-loss %, auto-reject, payment, chatbot, i18n | All UI & API | — | Audit confirms none of the forbidden claims/actions exist | Out of scope (explicitly forbidden) |
