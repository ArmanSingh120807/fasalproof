# FasalProof — Security and Privacy Threat Model

## Private presentation sign-in

The optional local launcher holds a 256-bit random key. Keep the HTML file private like a password. It posts the key over HTTPS to `/api/auth/presentation` and the Worker sets a two-hour HttpOnly cookie. The server checks the key, selected portal, demo email and PIN against a digest configured in the `PRESENTATION_ACCESS` Worker secret. Without the launcher a PIN grants no access. Sahayak uses the same farmer identity for assisted filing. Officer access still requires the officer identity in D1.

Use a private browser window on a trusted device. Open the launcher directly or enter a PIN for the prefilled account on the live site and choose the launcher file when prompted. The page reads only the activation key from the file and sends it to the live Worker. Tabs in the same browser profile check for a valid cookie with `GET /api/auth/presentation`. Switch workspaces from the menu and choose **End presentation** when finished to clear the cookie and sign out. Removing the Worker secret disables new PIN logins. Existing signed-in sessions expire within two hours. Never publish the launcher or include its contents in a build.

Optional public image search requires a separate, provider-specific officer confirmation. Store `SCRAPPA_API_KEY` or `GOOGLE_VISION_API_KEY` in Worker secrets and the ignored local environment only. Use synthetic photos for the demo. The service receives photo bytes which may contain metadata. The Worker never creates public evidence URLs or fetches suggested links. Only source domains and per-view outcomes are retained alongside the consent record. Manual Lens upload is a separate user action. Keep downloaded photos off shared devices.

## 1. Cross-Farmer Access (IDOR Prevention)
- **Threat:** Farmer A guesses Farmer B's farm UUID, claim UUID, or evidence UUID (`GET /api/farms/{id}`, `GET /api/claims/{id}`, `GET /api/evidence/{id}`, `POST /api/claims` with another farmer's `farm_id`).
- **Control:** Every farm, claim, and evidence query joins/checks `farmer_id === session.user.id` when `session.user.role === 'farmer'`. Unauthorized access returns `403 Forbidden`.

## 2. Officer Privilege Escalation
- **Threat:** A farmer or unauthenticated caller sends `?view=officer`, sets `role: "officer"` in request body/localStorage, or calls `POST /api/claims/{id}/review` or `/analyze`.
- **Control:** Role is loaded strictly from D1 `users.role` via verified session cookie on every request. Officer endpoints enforce `user.role === 'officer'` and return `403 Forbidden` otherwise. Public registration is disabled; officer accounts are created only via server-side seed/admin scripts.

## 3. Private Image Storage & Streaming
- **Threat:** Public bucket URLs or leaked R2 object keys allow unauthenticated image scraping.
- **Control:** R2 bucket `EVIDENCE_BUCKET` is bound privately with no public domain. `r2_key` is never serialized in any API JSON response. `GET /api/evidence/{id}` verifies parent farm/claim access before streaming bytes with `X-Content-Type-Options: nosniff` and `Cache-Control: private, max-age=300`.

## 4. Session & Cookie Security
- **Control:** Session tokens are 32-byte CSPRNG values. Only `SHA-256(token)` is persisted in D1 `sessions`. Cookies use `HttpOnly; SameSite=Lax; Path=/` (and `Secure` over HTTPS). Passwords use PBKDF2-SHA256 (`100,000` iterations) with unique per-user 16-byte salts. Expired sessions are rejected and purged.

## 5. Upload & Input Validation
- **Threat:** Oversized payloads, non-image payloads (HTML/SVG XSS), fake extensions, duplicate identical files for farm reference set, invalid coordinates/dates.
- **Control:**
  - Server enforces `<= 2 MiB` (2,097,152 bytes) per file and checks JPEG magic bytes (`0xFF 0xD8 0xFF`), rejecting HTML/SVG/PNG/executables.
  - Farm registration verifies 4 distinct SHA-256 file hashes so one image cannot be silently reused across all 4 directions.
  - All SQL uses D1 parameterized `.bind(...)` statements.
  - All user-entered strings rendered in the DOM use `textContent` / safe escaping (never unsanitized `innerHTML`).

## 6. Duplicate Check Privacy
- **Threat:** Duplicate SHA-256 check leaks Farmer B's name, village, farm, tracking code, or photo to Farmer A or leaks another farmer's PII in logs.
- **Control:** Duplicate check output stores and returns only a privacy-safe boolean/state (`flagged` vs `none_found`) and category (`same_farm_reference`, `same_claim_other_direction`, `earlier_submission_match`) with zero cross-farmer IDs, tracking codes, names, or image links.

## 7. Secrets, AI Privacy & Logging
- **Control:** Each provider key (`GEMINI_API_KEY` or `DEEPSEEK_API_KEY`) is stored solely in Cloudflare Worker secrets (`.dev.vars` locally, gitignored). It is never exposed to Vite (`VITE_*` vars prohibited for secrets), browser bundles, API responses, or console logs. AI requests require explicit `consent=true` for the displayed recipient and send only the 4 photo pairs, `crop`, and `cause` (no email, phone, user ID, or policy ref). Logs redact cookies, tokens, passwords, and API keys.
