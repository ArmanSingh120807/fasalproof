# FasalProof — Synthetic Demo Dataset Guide

> **Disclaimer:** Every farmer, farm, coordinate, policy ID, weather fixture, and photo in this dataset is **100% synthetic demonstration data**. Synthetic coordinates do not establish legal land ownership or real property boundaries, and synthetic photos are watermarked `SYNTHETIC DEMO DATA — NOT REAL FARM EVIDENCE`.

## 1. Local Seeding Commands

1. Ensure `.dev.vars` exists (copied from `.dev.vars.example`) with local-only passwords set for `SEED_FARMER_A_PASSWORD`, `SEED_FARMER_B_PASSWORD`, `SEED_OFFICER_PASSWORD`, and `SEED_DEMO_FARMER_PASSWORD`.
2. Apply migrations and run the idempotent demo dataset seed:
   ```bash
   npm run db:migrate:local
   npm run db:seed:demo-farmers
   ```
3. Re-running `npm run db:seed:demo-farmers` is safe and idempotent: it preserves existing accounts and non-demo records without creating duplicates, and refuses `--remote` or production environments.

## 2. Demo Accounts (Credentials Stored Locally Only)

Local login credentials are stored outside Git in `.dev.vars` and `docs/LOCAL_DEMO_CREDENTIALS.md` (both excluded via `.gitignore`). Never commit passwords to Git or embed them in frontend bundles.

- **Officer account (retained):** `anita.officer@fasalproof.demo` (Anita Verma)
- **Existing Farmer accounts (retained):** `ravi.farmer@fasalproof.demo`, `meena.farmer@fasalproof.demo`
- **8 Additional Farmer accounts:** `suresh.pawar@fasalproof.demo`, `kavita.shinde@fasalproof.demo`, `ganesh.more@fasalproof.demo`, `asha.deshmukh@fasalproof.demo`, `nitin.chavan@fasalproof.demo`, `pooja.bhosale@fasalproof.demo`, `prakash.gaikwad@fasalproof.demo`, `sunita.kadam@fasalproof.demo`

## 3. Ten Synthetic Farmers, Farms & Claims

| # | Farmer (Email) | Location | Crop | Area (ac) | Tracking Code | Cause | Workflow Status | Verification Scenario |
|---|---|---|---|---|---|---|---|---|
| 1 | Ravi Patil (`ravi.farmer@fasalproof.demo`) | Kharifpur, Pune (Demo) | Wheat | 3.2 | `FP-DEMO0101` | `heavy rainfall` | `Submitted` | Location `within_range` (~18 m, acc 14 m, device GPS); newly submitted |
| 2 | Meena Jadhav (`meena.farmer@fasalproof.demo`) | Pimpalgaon, Nashik (Demo) | Onion | 2.5 | `FP-DEMO0102` | `flood or waterlogging` | `Under review` | Location `within_range`; officer desk review started |
| 3 | Suresh Pawar (`suresh.pawar@fasalproof.demo`) | Wai, Satara (Demo) | Soybean | 5.0 | `FP-DEMO0103` | `hailstorm` | `Evidence requested` | Location `uncertain` (GPS accuracy 185 m > 150 m); pending `East` evidence request |
| 4 | Kavita Shinde (`kavita.shinde@fasalproof.demo`) | Shirol, Kolhapur (Demo) | Sugarcane | 4.0 | `FP-DEMO0104` | `wind or storm` | `Inspection required` | Location `outside_range` (~1.3 km); officer requested field inspection |
| 5 | Ganesh More (`ganesh.more@fasalproof.demo`) | Miraj, Sangli (Demo) | Tomato | 1.8 | `FP-DEMO0105` | `heavy rainfall` | `Under review` | Replacement `East v2` already uploaded (`East v1` preserved); returned to `Under review` |
| 6 | Asha Deshmukh (`asha.deshmukh@fasalproof.demo`) | Bhusawal, Jalgaon (Demo) | Banana | 3.6 | `FP-DEMO0106` | `drought` | `Under review` | Manual pin (`approximate`) + **intentional duplicate SHA-256** (`flagged`) on `South` |
| 7 | Nitin Chavan (`nitin.chavan@fasalproof.demo`) | Pandharpur, Solapur (Demo) | Cotton | 6.5 | `FP-DEMO0107` | `drought` | `Approval recommended` | Location `within_range`; completed demo approval recommendation |
| 8 | Pooja Bhosale (`pooja.bhosale@fasalproof.demo`) | Achalpur, Amravati (Demo) | Soybean | 2.2 | `FP-DEMO0108` | `other` | `Submitted` | Missing claim GPS (`unavailable`) + synthetic weather outage (`unavailable`) |
| 9 | Prakash Gaikwad (`prakash.gaikwad@fasalproof.demo`) | Katol, Nagpur (Demo) | Orange | 7.5 | `FP-DEMO0109` | `hailstorm` | `Approval recommended` | Full `Inspection required` -> `Under review` (field notes) -> `Approval recommended` |
| 10 | Sunita Kadam (`sunita.kadam@fasalproof.demo`) | Shahapur, Thane (Demo) | Rice | 1.4 | `FP-DEMO0110` | `flood or waterlogging` | `Evidence requested` | Location `outside_range` (~920 m) + multi-direction request (`North`, `West`) |

## 4. Synthetic Evidence & Intentional Duplicate Test Case
- **Total Evidence Objects:** 40 farm reference photos (`claim_id = NULL`, `North`, `East`, `South`, `West`) + 40 initial claim photos (`v1`, 4 directions each) + 1 replacement `East v2` on `FP-DEMO0105` (Ganesh More) = **81 private R2 JPEG objects** (`960x640`, `< 2 MiB`, visibly watermarked `SYNTHETIC DEMO DATA — NOT REAL FARM EVIDENCE`).
- **Intentional Duplicate-File Scenario:** Claim `FP-DEMO0106` (Farmer 6: **Asha Deshmukh**, `asha.deshmukh@fasalproof.demo`) uses the exact JPEG bytes from Farmer 3 (**Suresh Pawar**)'s `North` reference photo as its `South` claim photo. `evaluateDuplicateCheck` flags `FP-DEMO0106` with `duplicate.state = "flagged"` while withholding Suresh Pawar's name, farm, and tracking code per privacy rules.
- **Check Fixtures vs Live Services:** `location` and `duplicate` checks are computed by `worker/lib/checks.js` against the seeded records. `weather` checks are synthetic fixtures (`source: "Synthetic demo fixture..."`) so offline/local demos render weather tables reliably (and `Retry weather lookup` calls live Open-Meteo). Optional AI (`ai`) is left `not_run` and never runs without explicit officer consent.
