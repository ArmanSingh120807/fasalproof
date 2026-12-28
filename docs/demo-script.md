# FasalProof — Four-Minute Hackathon Demo Script

**Important Demo Framing:**  
State clearly at the start and end:
- Farm registration creates a local evidence record only — **not** legal proof of land ownership.
- Supporting checks (GPS distance, duplicate hash, Open-Meteo weather, optional DeepSeek AI) never auto-reject, detect fraud with certainty, or compute crop-loss percentage.
- `Approval recommended` is a demo workflow recommendation only — **not** an insurer approval, filing, or payout.

---

## Pre-Demo Setup (Local)
1. Copy `.dev.vars.example` to `.dev.vars` and set local demo passwords.
2. Apply migrations & seed synthetic accounts (`2` farmers, `1` officer):
   ```bash
   npm run db:migrate:local
   npm run db:seed:local
   ```
3. Optionally seed synthetic demo claims (one happy-path claim + one claim showing a check flag / evidence request):
   ```bash
   npm run db:seed:demo-claims
   ```
4. Start the local server:
   ```bash
   npm run dev
   ```

---

## Minute 1 — Farmer Registers Farm & Four Reference Views
1. Sign in as Farmer A (`ravi.farmer@fasalproof.demo`).
2. On the empty/dashboard view, click **Register farm**.
3. Enter farm details (name, village, crop, area in acres `0.01–10,000`, device GPS or manual approximate pin).
4. Capture/upload **four distinct photos** (`North`, `East`, `South`, `West`) from one memorable standing point showing fixed landmarks (road, shed, tree).
5. Save and show the farm appearing on the Farmer Dashboard and Farm Detail view.

## Minute 2 — Farmer Submits Damage Claim with Paired Evidence
1. Click **Report damage** for the registered farm.
2. Select an incident date (validated `<= today` in `Asia/Kolkata`), cause (e.g., `heavy rainfall`), optional notes, and optional GPS + accuracy.
3. Point out how each saved reference photo appears directly above its matching upload slot.
4. Attach the four retaken views, inspect the side-by-side **Paired preview**, and submit.
5. Highlight that the tracking code (e.g. `FP-7A21D930`) and `Submitted` status appear only after server persistence. *(Mention IndexedDB draft + same-UUID retry safety.)*

## Minute 3 — Officer Queue, Photo Pairs, Supporting Checks & Evidence Request
1. Sign out and sign in as Officer (`anita.officer@fasalproof.demo`).
2. In the **Officer review queue**, search by tracking code or filter by status and open the claim.
3. Enter a remark and click **Start review** (`Submitted` -> `Under review`).
4. Zoom into the four **Reference vs Claim** photo pairs and inspect the **Supporting checks** (Location consistency, SHA-256 duplicate check, Open-Meteo weather window, and optional consent-gated AI).
5. Select **East** and click **Request evidence** with a required remark (e.g. *"East photo is blurry; retake showing boundary tree."*).

## Minute 4 — Farmer Replaces East, Officer Recommends Approval & Timeline
1. Sign back in as Farmer A; open the claim showing the highlighted officer note and **Upload requested view**.
2. Replace **only East**; show that the claim returns to `Under review` and earlier `v1` East remains accessible in history.
3. Sign back in as Officer; open the claim, inspect `East v2` vs `v1`, enter a final remark, and click **Recommend approval (demo)** (`Approval recommended`).
4. Switch to Farmer A's view to show the complete append-only timeline and final demo status (`Approval recommended`).
