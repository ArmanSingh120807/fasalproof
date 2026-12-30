# FasalProof

FasalProof is an evidence-consistency and human-review MVP for agricultural crop damage claims, built with **HTML/CSS/JavaScript**, **Cloudflare Worker**, **Cloudflare D1**, and **private Cloudflare R2**.

> **MVP Scope & Safety Boundaries:** Farm registration creates a local evidence record and is **not** legal proof of land ownership. Supporting checks (location distance, SHA-256 repeated-file flags, Open-Meteo weather context, and optional consent-gated photo comparison) never label a user fraudulent, calculate crop-loss percentages, auto-reject claims, or approve payouts. `Approval recommended` is a demo workflow status only.

## Prerequisites
- Node.js 20+ (with npm)
- Cloudflare Wrangler CLI (included in `devDependencies`)

## Local Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure local environment variables:
   ```bash
   cp .dev.vars.example .dev.vars
   ```
   Edit `.dev.vars` to set passwords for the two demo farmers and one demo officer (never commit `.dev.vars`).
3. Apply D1 migrations to the local database:
   ```bash
   npm run db:migrate:local
   ```
4. Seed the two demo farmer accounts and one officer account:
   ```bash
   npm run db:seed:local
   ```
5. Build the frontend and start the local Cloudflare Worker + D1 + R2 server:
   ```bash
   npm run dev
   ```
   Open `http://127.0.0.1:8787` in your browser.

## Try the policy and officer workflow

1. For an existing installation, run `npm run db:migrate:local` once to add the `farm_policies` table. Keep your existing `.dev.vars` and accounts.
2. Open [Register farm](http://localhost:8787/farms/new) as a farmer. Choose **Try sample** or download the fictional [Sunrise Farm policy](frontend/public/fasalproof-sample.pdf) and select **Upload PDF**. Check all nine editable fields and add four distinct reference photos, one for each compass direction.
3. Choose **Report damage** on a saved farm. Add the incident date, cause and four matching views. The Worker checks location, repeated files and weather. Missing checks leave manual review available.
4. Use the top-right menu for Officer or Sahayak. Sahayak works in the farmer's session with the farmer's permission. Sign in as an officer to review claims. **Follow up** prioritizes inspections and active reports at least 24 hours old. This is a demo reminder. **Check evidence** highlights repeated files, location discrepancies, replaced evidence or unclear comparisons. The queue sorts oldest first within each group.

PDF import reads labelled English text from the first five pages on the device. The limit is 5 MiB. Enter missing or scanned information manually. Saving the farm uploads the document to private R2. The farmer and authorized officers reviewing a submitted claim can download it through the Worker.

### Present the demo

1. Choose **Try sample** on Register farm. Check the fictional policy details, select **Add all 4 samples** and save. Individual **Add sample photo** buttons fill one compass direction at a time.
2. Choose **Report damage** on that farm. Select heavy rainfall, choose **Use sample location**, add the damage views and submit. Keep the tracking code for the officer.
3. Switch to Officer from the corner menu, sign in and open the matching report. The five evidence items are photo pairs, PDF, report coordinates, weather data and no repeated files. A sample pin is approximate. Repeating the demo can trigger file matches. The rating never changes workflow status.
4. The sample JPEGs and policy are public demo assets. Uploaded records stay private. The Worker identifies these exact images by their hashes. See the [image prompts](docs/presentation-photos.md) for the four scenes.

### Enable photo comparison

Add `GEMINI_API_KEY` to `.dev.vars` in the project root and restart `npm run dev`. The officer sees the provider before consenting. Use only synthetic demo data with [Gemini](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite). Google may review free-tier inputs. For [DeepSeek Vision](https://api-docs.deepseek.com/guides/vision/), leave Gemini blank and set `DEEPSEEK_API_KEY`. The Worker never switches providers after an error.

The Worker sends four labelled photo pairs, crop and reported cause after officer consent. The policy PDF stays private. Responses are validated before storage, reused for unchanged photos and invalidated by replacements. Manual review works without a key. See [deployment](docs/deployment.md) for hosted secrets.

### Review web matches and reported damage

Open a claim as an officer. Under **Repeated files (SHA-256)**, exact duplicates in FasalProof and public demo images are checked locally. For wider search, set `SCRAPPA_API_KEY` in the ignored `.dev.vars` for local use and run `npx wrangler secret put SCRAPPA_API_KEY` for a hosted Worker. [Scrappa pricing](https://scrappa.co/pricing) lists a free tier after email verification. Each successful [Lens upload](https://scrappa.co/docs/google-lens-api/google-lens-upload) uses one credit. Alternatively, leaving Scrappa unset and configuring `GOOGLE_VISION_API_KEY` enables [Cloud Vision Web Detection](https://docs.cloud.google.com/vision/docs/detecting-web), which may incur charges.

Check the named recipient and confirm permission before selecting **Search the web**. Use synthetic demo photos. Scrappa receives up to four damage photos for Google Lens exact matches. Cloud Vision can also identify partial copies. Only source domains are shown. A missing result says nothing about originality. Manual Lens searches are available without a key and stay outside the automated check.

With separate consent, **Run AI comparison** checks visible changes against the stated cause. The Worker compares recognized English symptoms in the notes with the AI observations locally. Try “Standing water in the East. Flattened plants in the North.” Unknown wording, negations and unclear views may require manual review.

Weather support uses [Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api) at the farm pin. The three-day screen uses the [IMD heavy rainfall reference](https://mausam.imd.gov.in/imd_latest/contents/pdf/pubbrochures/Heavy%20Rainfall%20Warning%20Services.pdf) of 64.5 mm in a day and a demo threshold of 20 mm over three days for partial support. Today's totals are provisional. Low local rainfall cannot rule out flooding. For drought, the 30 completed days before the incident are compared with the median for corresponding periods in the preceding five years. At most half the median is strong support and below four fifths is partial. A median below 10 mm or missing history is inconclusive. These are demo rules, not official weather findings or insurer criteria.

## Useful Commands

Push changes to `main` to run the [GitHub deployment workflow](https://github.com/ArmanSingh120807/fasalproof/actions/workflows/deploy.yml). See [Cloudflare setup](docs/deployment.md#4-deploy-worker--assets) for the required repository secrets and migration steps.

- `npm test` — Run Vitest unit and Miniflare Worker/D1/R2 integration tests
- `npm run build` — Build frontend assets with Vite into `dist/`
- `npm run lint` — Run ESLint across `shared/`, `worker/`, `frontend/src/`, `scripts/`, and `tests/`
- `npm run db:migrate:local` — Apply SQL migrations in `migrations/` to local D1
- `npm run db:seed:local` — Seed two demo farmers and one demo officer from `.dev.vars`
- `npm run db:seed:demo-claims` — Seed synthetic demo farms/claims for hackathon rehearsals

## Documentation
- [Source Requirements](docs/source-requirements.md)
- [Architecture](docs/architecture.md)
- [Data Model](docs/data-model.md)
- [API Contract](docs/api-contract.md)
- [Status Machine](docs/status-machine.md)
- [Security & Privacy](docs/security-and-privacy.md)
- [Test Plan](docs/test-plan.md)
- [Deployment Guide](docs/deployment.md)
- [4-Minute Demo Script](docs/demo-script.md)
