-- FasalProof MVP 1.0 Initial D1 Schema

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('farmer', 'officer')),
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS farms (
  id TEXT PRIMARY KEY,
  farmer_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  village TEXT NOT NULL,
  crop TEXT NOT NULL,
  area_acres REAL NOT NULL CHECK(area_acres >= 0.01 AND area_acres <= 10000),
  lat REAL NOT NULL CHECK(lat >= -90 AND lat <= 90),
  lng REAL NOT NULL CHECK(lng >= -180 AND lng <= 180),
  gps_source TEXT NOT NULL CHECK(gps_source IN ('device', 'manual')),
  policy_ref TEXT,
  request_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_farms_farmer_id ON farms(farmer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  tracking_code TEXT NOT NULL UNIQUE,
  farm_id TEXT NOT NULL REFERENCES farms(id),
  farmer_id TEXT NOT NULL REFERENCES users(id),
  incident_date TEXT NOT NULL,
  cause TEXT NOT NULL CHECK(cause IN (
    'heavy rainfall',
    'flood or waterlogging',
    'hailstorm',
    'drought',
    'wind or storm',
    'other'
  )),
  description TEXT,
  lat REAL,
  lng REAL,
  gps_source TEXT CHECK(gps_source IS NULL OR gps_source IN ('device', 'manual')),
  accuracy_m REAL CHECK(accuracy_m IS NULL OR accuracy_m >= 0),
  status TEXT NOT NULL CHECK(status IN (
    'Submitted',
    'Under review',
    'Evidence requested',
    'Inspection required',
    'Approval recommended'
  )),
  requested_directions TEXT,
  request_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_claims_farmer_id ON claims(farmer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claims(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_tracking ON claims(tracking_code);

CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL REFERENCES farms(id),
  claim_id TEXT REFERENCES claims(id),
  direction TEXT NOT NULL CHECK(direction IN ('North', 'East', 'South', 'West')),
  version INTEGER NOT NULL CHECK(version >= 1),
  sha256 TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes > 0 AND size_bytes <= 2097152),
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_evidence_farm_dir_ref
  ON evidence(farm_id, direction, version) WHERE claim_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_evidence_claim_dir_ver
  ON evidence(claim_id, direction, version) WHERE claim_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_evidence_sha256 ON evidence(sha256);

CREATE TABLE IF NOT EXISTS claim_checks (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  check_type TEXT NOT NULL CHECK(check_type IN ('location', 'duplicate', 'weather', 'ai')),
  state TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  consented_by TEXT REFERENCES users(id),
  consented_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(claim_id, check_type)
);

CREATE TABLE IF NOT EXISTS claim_history (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES claims(id),
  actor_id TEXT NOT NULL REFERENCES users(id),
  actor_role TEXT NOT NULL CHECK(actor_role IN ('farmer', 'officer')),
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  requested_directions TEXT,
  remark TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_claim_history_claim ON claim_history(claim_id, created_at ASC);
