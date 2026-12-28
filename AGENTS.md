# FasalProof — Persistent Agent Rules (`AGENTS.md`)

1. **Authoritative Specification:** `docs/FasalProof_Development_Flow.pdf` and `docs/source-requirements.md` are the source of truth for all product behavior, labels, status names, API routes, limits, and demo boundaries.
2. **Reference Stack:** Preserve **HTML, CSS, and modular JavaScript + Cloudflare Worker + D1 + private R2**. Never switch to Firebase, Supabase, a public bucket, or another database.
3. **Server-Side Authorization:** Enforce authentication and role/ownership checks in the Worker on every protected route. Never trust client-provided roles, user IDs, farm ownership, or claim statuses.
4. **Farmer Isolation:** Farmer A must never read Farmer B's farms, claims, evidence bytes, private storage keys, or identifying duplicate-match details.
5. **Separate Checks from Workflow Status:** Keep supporting check results (`location`, `duplicate`, `weather`, `ai`) strictly separate from `claims.status`. A failed, flagged, or unavailable check must never automatically reject a claim or block officer review.
6. **Strict Safety Boundaries:** Never claim legal land ownership proof, never label a user fraudulent, never compute or display a percentage of crop loss, and never auto-reject, auto-approve, issue insurance, file with an insurer, or approve payouts. `Approval recommended` is only a demo recommendation state.
7. **Private R2 & Immutable Evidence Versions:** Keep R2 private with zero public URLs. Never expose `r2_key` in API responses. Stream `/api/evidence/{id}` only after parent farm/claim authorization. Preserve all earlier evidence versions (`version = 1, 2, ...`).
8. **Secrets & Privacy:** Keep `DEEPSEEK_API_KEY` and demo seed credentials out of source control, browser bundles, logs, and API responses. Never commit `.dev.vars` or `.env`.
9. **Validation & Outputs:** Validate all external inputs (fields, IST incident dates, coordinates, JPEG magic bytes, 2 MiB limit) and strictly validate AI JSON output against the schema.
10. **Test-Gated Delivery:** Add unit and integration tests for every feature and run the test suite and build before finishing a phase. Do not add out-of-scope features (chatbot, multilingual UI, payments) without documenting the reason and asking first.
