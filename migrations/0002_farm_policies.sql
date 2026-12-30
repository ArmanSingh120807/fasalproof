CREATE TABLE farm_policies (
  farm_id TEXT PRIMARY KEY REFERENCES farms(id),
  r2_key TEXT NOT NULL UNIQUE,
  plot TEXT,
  season TEXT,
  sha256 TEXT NOT NULL
);
