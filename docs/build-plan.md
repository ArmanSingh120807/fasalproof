# FasalProof — Build Plan & Dependency Graph

## 1. Phase Sequence & Dependency Graph

```text
[Phase 0: Source Requirements] -> [Phase 1: Architecture & Contracts]
                                         |
                                         v
                               [Phase 2: Repo Scaffold]
                                         |
                                         v
                        [Phase 3: D1 Schema, Auth & Sessions]
                                         |
                                         v
                     [Phase 4: Core API & Private R2 Evidence]
                                         |
            +----------------------------+----------------------------+
            v                                                         v
[Phase 5: Frontend Shell & Auth]                           [Phase 9: Location, Dup, Weather]
            |                                                         |
            v                                                         |
[Phase 6: Farm Registration UI]                                       |
            |                                                         |
            v                                                         |
[Phase 7: Claim Submission & IndexedDB]                               |
            |                                                         |
            v                                                         |
[Phase 8: Officer Review, Evidence Request & History] <---------------+
            |
            v
[Phase 10: Optional DeepSeek AI Comparison]
            |
            v
[Phase 11: Full Acceptance & Security Audit]
            |
            v
[Phase 12: Browser Playtest (Mobile & Desktop)]
            |
            v
[Phase 13: Demo Prep & Deployment Docs]
```

## 2. Phase Definitions of Done

- **Phase 2 (Scaffold):** `AGENTS.md`, `package.json`, `wrangler.jsonc`, Vite frontend shell, Worker `/api/health`, `.gitignore`, `.dev.vars.example`, `README.md`. Build and health test pass.
- **Phase 3 (Schema & Auth):** D1 migration applied locally, PBKDF2 + SHA-256 session auth, `POST /api/auth/login|logout`, `GET /api/me`, dev seed script (2 farmers + 1 officer), auth/cross-user tests pass.
- **Phase 4 (Core API & R2):** `GET/POST /api/farms`, `GET /api/farms/{id}`, `GET/POST /api/claims`, `GET /api/claims/{id}`, `GET /api/evidence/{id}` with private R2 streaming, UUID idempotency, atomic cleanup, and full API test suite passing.
- **Phase 5 (Frontend Shell):** Responsive agriculture-focused UI, sign-in, role-gated navigation, farmer dashboard counts from API, officer queue shell with search/status filter.
- **Phase 6 (Farm Registration):** Device GPS + manual coords, 4 distinct photo slots, client 1400 px JPEG resize, upload progress, farm detail view.
- **Phase 7 (Claim Submission & Drafts):** IST date check, 6 causes, reference-above-claim paired upload & preview, IndexedDB draft persistence + UUID retry, receipt only after server confirmation.
- **Phase 8 (Officer Review & Follow-up):** `/review` and `/evidence` APIs + UI, shared 4-pair zoomable viewer + version history, required remarks, `Evidence requested` -> farmer replacement -> `Under review`, `Inspection required` -> field notes -> `Under review`, `Approval recommended`.
- **Phase 9 (Deterministic Checks):** Haversine location check, privacy-safe SHA-256 duplicate check, Open-Meteo weather context + `/weather` retry.
- **Phase 10 (Optional AI):** Consent-gated `/analyze`, `DEEPSEEK_API_KEY` secret isolation, strict schema validation, stale invalidation on evidence replacement.
- **Phase 11–13 (Hardening, Browser Playtest, Demo):** All 13 acceptance scenarios verified, clean local migration + unit/integration tests + mobile/desktop browser playtest + `docs/deployment.md` & `docs/demo-script.md`.

## 3. Risks & Mitigations
- **Risk:** Open-Meteo or DeepSeek outage during demo -> **Mitigation:** Non-blocking checks, explicit retry & `unavailable` states; full manual review never depends on external APIs.
- **Risk:** Partial multi-file upload leaving orphan R2 objects -> **Mitigation:** Upload tracking + cleanup rollback before returning error; idempotent UUID retries.
- **Risk:** Local dev PATH / Wrangler D1+R2 quirks on Windows -> **Mitigation:** Verify local `wrangler` & Vitest Miniflare setup early in Phases 2–3.
