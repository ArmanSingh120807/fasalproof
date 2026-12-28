# FasalProof — Data Model (Cloudflare D1 / SQLite)

## 1. Entity Relationship Overview
- `users` 1---* `sessions`
- `users` (farmer) 1---* `farms`
- `farms` 1---* `claims`
- `farms` 1---* `evidence` (`claim_id IS NULL` for reference photos)
- `claims` 1---* `evidence` (`claim_id IS NOT NULL` for claim photos, multi-version)
- `claims` 1---* `claim_checks` (`location`, `duplicate`, `weather`, `ai`)
- `claims` 1---* `claim_history` (append-only timeline)

## 2. Tables, Columns, Types, Constraints & Indexes

### 2.1 `users`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | UUID v4 |
| `email` | `TEXT` | `NOT NULL UNIQUE` | Lowercased login identifier |
| `name` | `TEXT` | `NOT NULL` | Display name |
| `role` | `TEXT` | `NOT NULL CHECK(role IN ('farmer', 'officer'))` | Server-assigned only |
| `password_hash` | `TEXT` | `NOT NULL` | `pbkdf2$100000$<salt_hex>$<hash_hex>` |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |

### 2.2 `sessions`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | UUID v4 |
| `user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Owner |
| `token_hash` | `TEXT` | `NOT NULL UNIQUE` | SHA-256 hex of raw cookie token |
| `expires_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC expiration |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC |

Indexes: `idx_sessions_user_id ON sessions(user_id)`, `idx_sessions_expires_at ON sessions(expires_at)`.

### 2.3 `farms`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | Full client UUID v4 (idempotency key) |
| `farmer_id` | `TEXT` | `NOT NULL REFERENCES users(id)` | Owner |
| `name` | `TEXT` | `NOT NULL` | Farm name |
| `village` | `TEXT` | `NOT NULL` | Village name |
| `crop` | `TEXT` | `NOT NULL` | Crop name |
| `area_acres` | `REAL` | `NOT NULL CHECK(area_acres >= 0.01 AND area_acres <= 10000)` | Acres |
| `lat` | `REAL` | `NOT NULL CHECK(lat >= -90 AND lat <= 90)` | Latitude |
| `lng` | `REAL` | `NOT NULL CHECK(lng >= -180 AND lng <= 180)` | Longitude |
| `gps_source` | `TEXT` | `NOT NULL CHECK(gps_source IN ('device', 'manual'))` | Source label |
| `policy_ref` | `TEXT` | `NULL` | Optional policy reference |
| `request_fingerprint` | `TEXT` | `NOT NULL` | Canonical hash for idempotency conflict check |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC |

Indexes: `idx_farms_farmer_id ON farms(farmer_id, created_at DESC)`.

### 2.4 `claims`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | Full client UUID v4 (idempotency key) |
| `tracking_code` | `TEXT` | `NOT NULL UNIQUE` | `FP-` + first 8 uppercase hex chars of UUID (e.g., `FP-7A21D930`) |
| `farm_id` | `TEXT` | `NOT NULL REFERENCES farms(id)` | Registered farm |
| `farmer_id` | `TEXT` | `NOT NULL REFERENCES users(id)` | Redundant denormalized owner verified against `farm.farmer_id` |
| `incident_date` | `TEXT` | `NOT NULL` | `YYYY-MM-DD` validated `<= today` in `Asia/Kolkata` |
| `cause` | `TEXT` | `NOT NULL CHECK(cause IN ('heavy rainfall','flood or waterlogging','hailstorm','drought','wind or storm','other'))` | Incident cause |
| `description` | `TEXT` | `NULL` | Optional farmer notes |
| `lat` | `REAL` | `NULL` | Optional claim GPS latitude |
| `lng` | `REAL` | `NULL` | Optional claim GPS longitude |
| `gps_source` | `TEXT` | `NULL CHECK(gps_source IS NULL OR gps_source IN ('device', 'manual'))` | Source if coords present |
| `accuracy_m` | `REAL` | `NULL CHECK(accuracy_m IS NULL OR accuracy_m >= 0)` | Reported GPS accuracy in metres |
| `status` | `TEXT` | `NOT NULL CHECK(status IN ('Submitted','Under review','Evidence requested','Inspection required','Approval recommended'))` | Workflow status |
| `requested_directions` | `TEXT` | `NULL` | JSON array of requested directions when `Evidence requested` |
| `request_fingerprint` | `TEXT` | `NOT NULL` | Canonical hash for idempotency conflict check |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC |

Indexes: `idx_claims_farmer_id ON claims(farmer_id, created_at DESC)`, `idx_claims_status ON claims(status, updated_at DESC)`, `idx_claims_tracking ON claims(tracking_code)`.

### 2.5 `evidence`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | UUID v4 |
| `farm_id` | `TEXT` | `NOT NULL REFERENCES farms(id)` | Parent farm |
| `claim_id` | `TEXT` | `NULL REFERENCES claims(id)` | `NULL` for farm reference photos; claim UUID for claim photos |
| `direction` | `TEXT` | `NOT NULL CHECK(direction IN ('North','East','South','West'))` | User-labelled direction |
| `version` | `INTEGER` | `NOT NULL CHECK(version >= 1)` | Incremented on replacement; never overwritten |
| `sha256` | `TEXT` | `NOT NULL` | Server-computed hex SHA-256 of stored JPEG bytes |
| `r2_key` | `TEXT` | `NOT NULL UNIQUE` | Private R2 object key (never returned in API responses) |
| `mime_type` | `TEXT` | `NOT NULL` | `image/jpeg` |
| `size_bytes` | `INTEGER` | `NOT NULL CHECK(size_bytes > 0 AND size_bytes <= 2097152)` | Enforced `<= 2 MiB` |
| `uploaded_by` | `TEXT` | `NOT NULL REFERENCES users(id)` | Uploader user ID |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC |

Uniqueness & Indexes:
- `idx_evidence_farm_ref ON evidence(farm_id, direction, version) WHERE claim_id IS NULL`
- `UNIQUE INDEX idx_evidence_claim_dir_ver ON evidence(claim_id, direction, version) WHERE claim_id IS NOT NULL`
- `UNIQUE INDEX idx_evidence_farm_dir_ref ON evidence(farm_id, direction, version) WHERE claim_id IS NULL`
- `idx_evidence_sha256 ON evidence(sha256)` (used for privacy-safe duplicate lookup)

### 2.6 `claim_checks`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | UUID v4 |
| `claim_id` | `TEXT` | `NOT NULL REFERENCES claims(id) ON DELETE CASCADE` | Parent claim |
| `check_type` | `TEXT` | `NOT NULL CHECK(check_type IN ('location','duplicate','weather','ai'))` | Check category |
| `state` | `TEXT` | `NOT NULL` | e.g., `within_range`, `outside_range`, `approximate`, `uncertain`, `unavailable`, `flagged`, `none_found`, `available`, `stale`, `pending` |
| `summary` | `TEXT` | `NOT NULL` | Privacy-safe human-readable summary |
| `payload_json` | `TEXT` | `NOT NULL` | Structured JSON details (distances, weather series, AI observations, never cross-farmer PII) |
| `consented_by` | `TEXT` | `NULL REFERENCES users(id)` | Set for `ai` check when consent=true |
| `consented_at` | `TEXT` | `NULL` | ISO-8601 UTC |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC |

Uniqueness: `UNIQUE(claim_id, check_type)`.

### 2.7 `claim_history` (Append-Only)
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | UUID v4 |
| `claim_id` | `TEXT` | `NOT NULL REFERENCES claims(id)` | Parent claim |
| `actor_id` | `TEXT` | `NOT NULL REFERENCES users(id)` | Acting user |
| `actor_role` | `TEXT` | `NOT NULL CHECK(actor_role IN ('farmer','officer'))` | Role at action time |
| `action` | `TEXT` | `NOT NULL` | e.g. `submitted`, `start_review`, `request_evidence`, `request_inspection`, `recommend_approval`, `evidence_replaced`, `inspection_completed` |
| `from_status` | `TEXT` | `NULL` | Previous workflow status |
| `to_status` | `TEXT` | `NOT NULL` | New workflow status |
| `requested_directions` | `TEXT` | `NULL` | JSON array if `request_evidence` |
| `remark` | `TEXT` | `NOT NULL` | Required remark/note |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC |

Indexes: `idx_claim_history_claim ON claim_history(claim_id, created_at ASC)`.

## 3. Retention & Version Strategy
- Reference photos (`claim_id IS NULL`) remain immutable (`version = 1`) for the life of the farm.
- Claim photos start at `version = 1`. Each replacement (`POST /api/claims/{id}/evidence`) inserts `version = max(version) + 1` for the replaced direction(s) with a new `r2_key`. Earlier versions are never deleted or overwritten.
