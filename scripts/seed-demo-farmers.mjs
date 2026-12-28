import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Miniflare } from 'miniflare';
import { chromium } from 'playwright';
import { evaluateDuplicateCheck, evaluateLocationCheck } from '../worker/lib/checks.js';
import { hashPassword, sha256Hex } from '../worker/lib/crypto.js';
import { buildClaimR2Key, buildReferenceR2Key } from '../worker/lib/evidence.js';
import { shiftDateYMD, getTodayIST } from '../worker/lib/validation.js';

/**
 * Local-only, non-destructive, idempotent seed script for 10 synthetic demo farmers,
 * 10 registered farms, 10 claims across all workflow statuses, and 81 synthetic JPEG
 * evidence files (80 initial N/E/S/W reference+claim + 1 East v2 replacement).
 */

function assertLocalOnly() {
  const args = process.argv.slice(2);
  if (args.some((a) => a === '--remote' || a === '--prod' || a === '--production')) {
    console.error('Refusing to run: seed-demo-farmers.mjs is strictly for local development only.');
    process.exit(1);
  }
  if (process.env.NODE_ENV === 'production' || process.env.CF_PAGES === '1') {
    console.error('Refusing to run in production environment.');
    process.exit(1);
  }
}

function loadDevVars() {
  const varsPath = resolve(process.cwd(), '.dev.vars');
  if (!existsSync(varsPath)) return {};
  const result = {};
  for (const line of readFileSync(varsPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    result[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return result;
}

function getVar(fileVars, key) {
  return process.env[key] || fileVars[key] || '';
}

function deterministicUuid(prefix, index) {
  const hex = String(index).padStart(12, '0');
  return `${prefix}-0000-4000-8000-${hex}`;
}

async function generateSyntheticJpeg(page, spec) {
  const dataUrl = await page.evaluate((s) => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');

    // Sky gradient
    const sky = ctx.createLinearGradient(0, 0, 0, 300);
    sky.addColorStop(0, s.isClaim ? '#5f6f7e' : '#8ec5e8');
    sky.addColorStop(1, s.isClaim ? '#8d9aa6' : '#d8ecf8');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 960, 300);

    // Field ground
    const ground = ctx.createLinearGradient(0, 300, 0, 640);
    ground.addColorStop(0, s.fieldTop);
    ground.addColorStop(1, s.fieldBottom);
    ctx.fillStyle = ground;
    ctx.fillRect(0, 300, 960, 340);

    // Crop rows
    ctx.strokeStyle = s.isClaim ? 'rgba(60, 45, 25, 0.45)' : 'rgba(20, 75, 30, 0.45)';
    ctx.lineWidth = 4;
    for (let i = -4; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(480 + i * 35, 300);
      ctx.lineTo(480 + i * 140, 640);
      ctx.stroke();
    }

    // Direction-specific fixed landmark so pairs visually align
    ctx.fillStyle = '#3e352c';
    if (s.direction === 'North') {
      // Road / marker post on horizon
      ctx.fillStyle = '#6c757d';
      ctx.fillRect(60, 290, 240, 38);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(72, 306, 216, 4);
    } else if (s.direction === 'East') {
      // Boundary tree
      ctx.fillStyle = '#5c4033';
      ctx.fillRect(740, 210, 26, 125);
      ctx.fillStyle = s.isClaim ? '#7c8a47' : '#2e6f40';
      ctx.beginPath();
      ctx.arc(753, 185, 62, 0, Math.PI * 2);
      ctx.fill();
    } else if (s.direction === 'South') {
      // Farm shed
      ctx.fillStyle = '#9c6644';
      ctx.fillRect(110, 220, 145, 95);
      ctx.fillStyle = '#6f1d1b';
      ctx.beginPath();
      ctx.moveTo(95, 220);
      ctx.lineTo(182, 168);
      ctx.lineTo(270, 220);
      ctx.closePath();
      ctx.fill();
    } else {
      // Irrigation bund / pole
      ctx.fillStyle = '#7f5539';
      ctx.fillRect(0, 330, 960, 22);
      ctx.fillStyle = '#343a40';
      ctx.fillRect(820, 180, 14, 160);
    }

    // Claim-specific visual cue
    if (s.isClaim) {
      ctx.fillStyle = 'rgba(30, 90, 150, 0.32)';
      if (s.cause.includes('flood') || s.cause.includes('rain')) {
        ctx.fillRect(0, 440, 960, 200);
      } else if (s.cause.includes('drought')) {
        ctx.fillStyle = 'rgba(180, 130, 50, 0.35)';
        ctx.fillRect(0, 310, 960, 330);
      } else {
        ctx.fillStyle = 'rgba(120, 90, 40, 0.25)';
        ctx.fillRect(0, 380, 960, 260);
      }
    }

    // Header badge
    ctx.fillStyle = 'rgba(24, 33, 23, 0.84)';
    ctx.fillRect(24, 24, 912, 74);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(`${s.direction.toUpperCase()} — ${s.kindLabel}`, 44, 62);
    ctx.font = '18px sans-serif';
    ctx.fillStyle = '#d8f3dc';
    ctx.fillText(`${s.farmName} | ${s.crop} | ${s.locationLabel}`, 44, 86);

    // Diagonal synthetic watermark
    ctx.save();
    ctx.translate(480, 360);
    ctx.rotate(-0.28);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.fillRect(-380, -30, 760, 56);
    ctx.fillStyle = '#8b1e1e';
    ctx.font = 'bold 25px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SYNTHETIC DEMO DATA — NOT REAL FARM EVIDENCE', 0, 8);
    ctx.restore();

    // Unique footer stamp
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.fillRect(24, 586, 912, 34);
    ctx.fillStyle = '#f8f9fa';
    ctx.font = '15px monospace';
    ctx.fillText(`Fixture ID: ${s.fixtureTag}`, 38, 608);

    return canvas.toDataURL('image/jpeg', 0.8);
  }, spec);

  return new Uint8Array(Buffer.from(dataUrl.split(',')[1], 'base64'));
}

async function main() {
  assertLocalOnly();

  const wranglerState = resolve(process.cwd(), '.wrangler/state/v3');
  if (!existsSync(wranglerState)) {
    console.error('Local Wrangler state not found. Run `npm run db:migrate:local` first.');
    process.exit(1);
  }

  const fileVars = loadDevVars();
  const farmerAPass = getVar(fileVars, 'SEED_FARMER_A_PASSWORD');
  const farmerBPass = getVar(fileVars, 'SEED_FARMER_B_PASSWORD');
  const officerPass = getVar(fileVars, 'SEED_OFFICER_PASSWORD');
  const demoFarmerPass = getVar(fileVars, 'SEED_DEMO_FARMER_PASSWORD') || farmerAPass;

  if (!farmerAPass || !farmerBPass || !officerPass || !demoFarmerPass) {
    console.error(
      'Missing passwords in .dev.vars or environment (SEED_FARMER_A_PASSWORD, SEED_FARMER_B_PASSWORD, SEED_OFFICER_PASSWORD, SEED_DEMO_FARMER_PASSWORD).'
    );
    process.exit(1);
  }
  for (const val of [farmerAPass, farmerBPass, officerPass, demoFarmerPass]) {
    if (val.includes('replace-with')) {
      console.error('Replace placeholder passwords in .dev.vars before running seed-demo-farmers.mjs.');
      process.exit(1);
    }
  }

  const wranglerCfg = JSON.parse(readFileSync(resolve(process.cwd(), 'wrangler.jsonc'), 'utf8'));
  const d1Id = wranglerCfg?.d1_databases?.[0]?.database_id || '00000000-0000-0000-0000-000000000000';
  const r2Name = wranglerCfg?.r2_buckets?.[0]?.bucket_name || 'fasalproof-evidence-private';

  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok"); } }',
    d1Databases: { DB: d1Id },
    d1Persist: resolve(wranglerState, 'd1'),
    r2Buckets: { EVIDENCE_BUCKET: r2Name },
    r2Persist: resolve(wranglerState, 'r2')
  });

  const browser = await chromium.launch({ headless: true });

  try {
    const db = await mf.getD1Database('DB');
    const bucket = await mf.getR2Bucket('EVIDENCE_BUCKET');
    const page = await browser.newPage();

    const todayIST = getTodayIST();
    const nowIso = new Date().toISOString();

    const officer = {
      id: '11111111-1111-4111-8111-111111111199',
      email: (getVar(fileVars, 'SEED_OFFICER_EMAIL') || 'anita.officer@fasalproof.demo').toLowerCase(),
      name: getVar(fileVars, 'SEED_OFFICER_NAME') || 'Anita Verma',
      role: 'officer',
      password: officerPass
    };

    const officerPwHash = await hashPassword(officer.password);
    await db
      .prepare(
        `INSERT INTO users (id, email, name, role, password_hash, created_at)
         VALUES (?, ?, ?, 'officer', ?, ?)
         ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = 'officer', password_hash = excluded.password_hash`
      )
      .bind(officer.id, officer.email, officer.name, officerPwHash, nowIso)
      .run();

    const officerRow = await db
      .prepare('SELECT id, name FROM users WHERE email = ?')
      .bind(officer.email)
      .first();

    const farmersSpec = [
      {
        idx: 1,
        userId: '11111111-1111-4111-8111-111111111101',
        email: (getVar(fileVars, 'SEED_FARMER_A_EMAIL') || 'ravi.farmer@fasalproof.demo').toLowerCase(),
        password: farmerAPass,
        name: 'Ravi Patil',
        village: 'Kharifpur, Pune (Demo)',
        farmName: '[Demo] Ravi Wheat Plot — Pune',
        crop: 'Wheat',
        area: 3.2,
        farmLat: 18.5204,
        farmLng: 73.8567,
        farmGpsSource: 'device',
        policy: 'DEMO-PNQ-001',
        trackingCode: 'FP-DEMO0101',
        daysAgo: 2,
        cause: 'heavy rainfall',
        description: '[Demo] Unseasonal heavy rainfall flattened wheat stalks near east bund.',
        claimLat: 18.5205,
        claimLng: 73.8568,
        claimGpsSource: 'device',
        accuracy: 14,
        status: 'Submitted',
        scenario: 'Within GPS range; newly submitted'
      },
      {
        idx: 2,
        userId: '11111111-1111-4111-8111-111111111102',
        email: (getVar(fileVars, 'SEED_FARMER_B_EMAIL') || 'meena.farmer@fasalproof.demo').toLowerCase(),
        password: farmerBPass,
        name: 'Meena Jadhav',
        village: 'Pimpalgaon, Nashik (Demo)',
        farmName: '[Demo] Meena Onion Farm — Nashik',
        crop: 'Onion',
        area: 2.5,
        farmLat: 19.9975,
        farmLng: 73.7898,
        farmGpsSource: 'device',
        policy: 'DEMO-NSK-002',
        trackingCode: 'FP-DEMO0102',
        daysAgo: 3,
        cause: 'flood or waterlogging',
        description: '[Demo] Standing water across onion beds after canal overflow.',
        claimLat: 19.9976,
        claimLng: 73.7899,
        claimGpsSource: 'device',
        accuracy: 18,
        status: 'Under review',
        scenario: 'Within GPS range; under active officer review'
      },
      {
        idx: 3,
        userId: deterministicUuid('22222222', 3),
        email: 'suresh.pawar@fasalproof.demo',
        password: demoFarmerPass,
        name: 'Suresh Pawar',
        village: 'Wai, Satara (Demo)',
        farmName: '[Demo] Suresh Soybean Plot — Satara',
        crop: 'Soybean',
        area: 5.0,
        farmLat: 17.6805,
        farmLng: 74.0183,
        farmGpsSource: 'device',
        policy: 'DEMO-STR-003',
        trackingCode: 'FP-DEMO0103',
        daysAgo: 4,
        cause: 'hailstorm',
        description: '[Demo] Hailstorm shredded soybean canopy; low GPS accuracy in cloud cover.',
        claimLat: 17.6809,
        claimLng: 74.0186,
        claimGpsSource: 'device',
        accuracy: 185,
        status: 'Evidence requested',
        requestedDirections: ['East'],
        scenario: 'GPS accuracy > 150 m (uncertain); pending East evidence request'
      },
      {
        idx: 4,
        userId: deterministicUuid('22222222', 4),
        email: 'kavita.shinde@fasalproof.demo',
        password: demoFarmerPass,
        name: 'Kavita Shinde',
        village: 'Shirol, Kolhapur (Demo)',
        farmName: '[Demo] Kavita Sugarcane Field — Kolhapur',
        crop: 'Sugarcane',
        area: 4.0,
        farmLat: 16.705,
        farmLng: 74.2433,
        farmGpsSource: 'device',
        policy: 'DEMO-KOP-004',
        trackingCode: 'FP-DEMO0104',
        daysAgo: 5,
        cause: 'wind or storm',
        description: '[Demo] High gust winds lodged tall sugarcane rows; claim uploaded from village road.',
        claimLat: 16.715,
        claimLng: 74.25,
        claimGpsSource: 'device',
        accuracy: 15,
        status: 'Inspection required',
        scenario: 'Location outside range (~1.3 km); inspection requested'
      },
      {
        idx: 5,
        userId: deterministicUuid('22222222', 5),
        email: 'ganesh.more@fasalproof.demo',
        password: demoFarmerPass,
        name: 'Ganesh More',
        village: 'Miraj, Sangli (Demo)',
        farmName: '[Demo] Ganesh Tomato Plot — Sangli',
        crop: 'Tomato',
        area: 1.8,
        farmLat: 16.8524,
        farmLng: 74.5815,
        farmGpsSource: 'device',
        policy: 'DEMO-SGL-005',
        trackingCode: 'FP-DEMO0105',
        daysAgo: 6,
        cause: 'heavy rainfall',
        description: '[Demo] Heavy rain damaged tomato stakes; farmer already uploaded clearer East v2.',
        claimLat: 16.8525,
        claimLng: 74.5816,
        claimGpsSource: 'device',
        accuracy: 12,
        status: 'Under review',
        hasReplacementEast: true,
        scenario: 'Replacement East v2 uploaded (v1 retained); returned to Under review'
      },
      {
        idx: 6,
        userId: deterministicUuid('22222222', 6),
        email: 'asha.deshmukh@fasalproof.demo',
        password: demoFarmerPass,
        name: 'Asha Deshmukh',
        village: 'Bhusawal, Jalgaon (Demo)',
        farmName: '[Demo] Asha Banana Orchard — Jalgaon',
        crop: 'Banana',
        area: 3.6,
        farmLat: 21.0077,
        farmLng: 75.5626,
        farmGpsSource: 'manual',
        policy: 'DEMO-JLG-006',
        trackingCode: 'FP-DEMO0106',
        daysAgo: 7,
        cause: 'drought',
        description: '[Demo] Prolonged dry spell; includes intentional duplicate-file test on South view.',
        claimLat: 21.0079,
        claimLng: 75.5628,
        claimGpsSource: 'manual',
        accuracy: null,
        status: 'Under review',
        duplicateSouthFromFarmer3North: true,
        scenario: 'Manual pin (approximate) + intentional duplicate SHA-256 on South'
      },
      {
        idx: 7,
        userId: deterministicUuid('22222222', 7),
        email: 'nitin.chavan@fasalproof.demo',
        password: demoFarmerPass,
        name: 'Nitin Chavan',
        village: 'Pandharpur, Solapur (Demo)',
        farmName: '[Demo] Nitin Cotton Farm — Solapur',
        crop: 'Cotton',
        area: 6.5,
        farmLat: 17.6599,
        farmLng: 75.9064,
        farmGpsSource: 'device',
        policy: 'DEMO-SLP-007',
        trackingCode: 'FP-DEMO0107',
        daysAgo: 9,
        cause: 'drought',
        description: '[Demo] Moisture stress across cotton bolls during flowering.',
        claimLat: 17.6601,
        claimLng: 75.9066,
        claimGpsSource: 'device',
        accuracy: 20,
        status: 'Approval recommended',
        scenario: 'Within GPS range; Approval recommended'
      },
      {
        idx: 8,
        userId: deterministicUuid('22222222', 8),
        email: 'pooja.bhosale@fasalproof.demo',
        password: demoFarmerPass,
        name: 'Pooja Bhosale',
        village: 'Achalpur, Amravati (Demo)',
        farmName: '[Demo] Pooja Soybean Plot — Amravati',
        crop: 'Soybean',
        area: 2.2,
        farmLat: 20.9374,
        farmLng: 77.7796,
        farmGpsSource: 'device',
        policy: 'DEMO-AMT-008',
        trackingCode: 'FP-DEMO0108',
        daysAgo: 1,
        cause: 'other',
        description: '[Demo] Unseasonal pest + localized mist damage; claim submitted without GPS.',
        claimLat: null,
        claimLng: null,
        claimGpsSource: null,
        accuracy: null,
        status: 'Submitted',
        scenario: 'Missing claim GPS (unavailable)'
      },
      {
        idx: 9,
        userId: deterministicUuid('22222222', 9),
        email: 'prakash.gaikwad@fasalproof.demo',
        password: demoFarmerPass,
        name: 'Prakash Gaikwad',
        village: 'Katol, Nagpur (Demo)',
        farmName: '[Demo] Prakash Orange Orchard — Nagpur',
        crop: 'Orange',
        area: 7.5,
        farmLat: 21.1458,
        farmLng: 79.0882,
        farmGpsSource: 'device',
        policy: 'DEMO-NGP-009',
        trackingCode: 'FP-DEMO0109',
        daysAgo: 11,
        cause: 'hailstorm',
        description: '[Demo] Hailstorm bruised maturing citrus orchard; completed field inspection.',
        claimLat: 21.146,
        claimLng: 79.0884,
        claimGpsSource: 'device',
        accuracy: 16,
        status: 'Approval recommended',
        viaInspection: true,
        scenario: 'Full inspection cycle completed -> Approval recommended'
      },
      {
        idx: 10,
        userId: deterministicUuid('22222222', 10),
        email: 'sunita.kadam@fasalproof.demo',
        password: demoFarmerPass,
        name: 'Sunita Kadam',
        village: 'Shahapur, Thane (Demo)',
        farmName: '[Demo] Sunita Rice Paddy — Thane',
        crop: 'Rice',
        area: 1.4,
        farmLat: 19.2183,
        farmLng: 72.9781,
        farmGpsSource: 'device',
        policy: 'DEMO-THN-010',
        trackingCode: 'FP-DEMO0110',
        daysAgo: 2,
        cause: 'flood or waterlogging',
        description: '[Demo] Submerged paddy terraces; officer requested North and West views.',
        claimLat: 19.225,
        claimLng: 72.983,
        claimGpsSource: 'device',
        accuracy: 12,
        status: 'Evidence requested',
        requestedDirections: ['North', 'West'],
        scenario: 'Outside GPS range + multi-direction evidence request (North, West)'
      }
    ];

    const dirs = ['North', 'East', 'South', 'West'];
    const paletteByIdx = [
      ['#5b8c3e', '#3a6b24'],
      ['#6a994e', '#386641'],
      ['#4f772d', '#31572c'],
      ['#52b788', '#2d6a4f'],
      ['#6c9a3b', '#416422'],
      ['#74a846', '#457021'],
      ['#7f9141', '#4f5d24'],
      ['#588157', '#344e41'],
      ['#4a7c59', '#2b5438'],
      ['#4ea854', '#26692b']
    ];

    let farmer3NorthRefBytes = null;
    let newFarmersInsertedOrUpdated = 0;
    let newFarmsCreated = 0;
    let newClaimsCreated = 0;
    let r2ObjectsPut = 0;

    for (const f of farmersSpec) {
      const pwHash = await hashPassword(f.password);
      await db
        .prepare(
          `INSERT INTO users (id, email, name, role, password_hash, created_at)
           VALUES (?, ?, ?, 'farmer', ?, ?)
           ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = 'farmer', password_hash = excluded.password_hash`
        )
        .bind(f.userId, f.email, f.name, pwHash, nowIso)
        .run();

      const actualUser = await db
        .prepare('SELECT id, name FROM users WHERE email = ?')
        .bind(f.email)
        .first();
      const farmerId = actualUser.id;
      newFarmersInsertedOrUpdated += 1;

      const farmId = deterministicUuid('33333333', f.idx);
      const claimId = deterministicUuid('44444444', f.idx);
      const [fieldTop, fieldBottom] = paletteByIdx[f.idx - 1];

      const existingFarm = await db.prepare('SELECT id FROM farms WHERE id = ?').bind(farmId).first();
      if (!existingFarm) {
        await db
          .prepare(
            `INSERT INTO farms (id, farmer_id, name, village, crop, area_acres, lat, lng, gps_source, policy_ref, request_fingerprint, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            farmId,
            farmerId,
            f.farmName,
            f.village,
            f.crop,
            f.area,
            f.farmLat,
            f.farmLng,
            f.farmGpsSource,
            f.policy,
            `demo-farm-${f.idx}`,
            nowIso
          )
          .run();
        newFarmsCreated += 1;

        for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
          const dir = dirs[dIdx];
          const bytes = await generateSyntheticJpeg(page, {
            direction: dir,
            isClaim: false,
            kindLabel: 'REFERENCE v1',
            farmName: f.farmName,
            crop: f.crop,
            locationLabel: f.village,
            cause: '',
            fieldTop,
            fieldBottom,
            fixtureTag: `FARM-${f.idx}-${dir}-V1`
          });
          if (f.idx === 3 && dir === 'North') {
            farmer3NorthRefBytes = bytes;
          }
          const evId = deterministicUuid('55555555', f.idx * 10 + dIdx + 1);
          const hash = await sha256Hex(bytes);
          const r2Key = buildReferenceR2Key(farmId, dir, evId);
          await bucket.put(r2Key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
          r2ObjectsPut += 1;
          await db
            .prepare(
              `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
               VALUES (?, ?, NULL, ?, 1, ?, ?, 'image/jpeg', ?, ?, ?)`
            )
            .bind(evId, farmId, dir, hash, r2Key, bytes.byteLength, farmerId, nowIso)
            .run();
        }
      } else if (f.idx === 3 && !farmer3NorthRefBytes) {
        // Retrieve Farmer 3's North reference bytes from R2 in case farm already existed
        const existingRef3 = await db
          .prepare("SELECT r2_key FROM evidence WHERE farm_id = ? AND claim_id IS NULL AND direction = 'North'")
          .bind(farmId)
          .first();
        if (existingRef3) {
          const obj = await bucket.get(existingRef3.r2_key);
          if (obj) farmer3NorthRefBytes = new Uint8Array(await obj.arrayBuffer());
        }
      }

      const existingClaim = await db.prepare('SELECT id FROM claims WHERE id = ?').bind(claimId).first();
      if (!existingClaim) {
        const incidentDate = shiftDateYMD(todayIST, -f.daysAgo);
        await db
          .prepare(
            `INSERT INTO claims (
              id, tracking_code, farm_id, farmer_id, incident_date, cause, description,
              lat, lng, gps_source, accuracy_m, status, requested_directions, request_fingerprint,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            claimId,
            f.trackingCode,
            farmId,
            farmerId,
            incidentDate,
            f.cause,
            f.description,
            f.claimLat,
            f.claimLng,
            f.claimGpsSource,
            f.accuracy,
            f.status,
            f.requestedDirections ? JSON.stringify(f.requestedDirections) : null,
            `demo-claim-${f.idx}`,
            nowIso,
            nowIso
          )
          .run();
        newClaimsCreated += 1;

        const uploadedEvidenceItems = [];
        for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
          const dir = dirs[dIdx];
          let bytes;
          if (f.duplicateSouthFromFarmer3North && dir === 'South' && farmer3NorthRefBytes) {
            // Intentional duplicate-file test scenario
            bytes = farmer3NorthRefBytes;
          } else {
            bytes = await generateSyntheticJpeg(page, {
              direction: dir,
              isClaim: true,
              kindLabel: 'CLAIM v1',
              farmName: f.farmName,
              crop: f.crop,
              locationLabel: f.village,
              cause: f.cause,
              fieldTop,
              fieldBottom,
              fixtureTag: `CLAIM-${f.idx}-${dir}-V1`
            });
          }
          const evId = deterministicUuid('66666666', f.idx * 10 + dIdx + 1);
          const hash = await sha256Hex(bytes);
          const r2Key = buildClaimR2Key(claimId, dir, 1, evId);
          await bucket.put(r2Key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
          r2ObjectsPut += 1;
          await db
            .prepare(
              `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
               VALUES (?, ?, ?, ?, 1, ?, ?, 'image/jpeg', ?, ?, ?)`
            )
            .bind(evId, farmId, claimId, dir, hash, r2Key, bytes.byteLength, farmerId, nowIso)
            .run();

          uploadedEvidenceItems.push({ id: evId, direction: dir, sha256: hash });
        }

        // Optional v2 replacement photo for Farmer 5 (Ganesh More)
        if (f.hasReplacementEast) {
          const eastV2Bytes = await generateSyntheticJpeg(page, {
            direction: 'East',
            isClaim: true,
            kindLabel: 'CLAIM v2 (REPLACEMENT)',
            farmName: f.farmName,
            crop: f.crop,
            locationLabel: f.village,
            cause: f.cause,
            fieldTop,
            fieldBottom,
            fixtureTag: `CLAIM-${f.idx}-East-V2`
          });
          const evV2Id = deterministicUuid('77777777', f.idx * 10 + 2);
          const hashV2 = await sha256Hex(eastV2Bytes);
          const r2KeyV2 = buildClaimR2Key(claimId, 'East', 2, evV2Id);
          await bucket.put(r2KeyV2, eastV2Bytes, { httpMetadata: { contentType: 'image/jpeg' } });
          r2ObjectsPut += 1;
          await db
            .prepare(
              `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
               VALUES (?, ?, ?, 'East', 2, ?, ?, 'image/jpeg', ?, ?, ?)`
            )
            .bind(evV2Id, farmId, claimId, hashV2, r2KeyV2, eastV2Bytes.byteLength, farmerId, nowIso)
            .run();
          uploadedEvidenceItems.push({ id: evV2Id, direction: 'East', sha256: hashV2 });
        }

        // Append valid claim_history sequence matching status-machine.md
        const historyEvents = [
          {
            actorId: farmerId,
            actorRole: 'farmer',
            action: 'submitted',
            from: null,
            to: 'Submitted',
            dirs: null,
            remark: '[Demo] Claim submitted by farmer with four directional views.',
            offsetSec: 1
          }
        ];

        if (f.status !== 'Submitted') {
          historyEvents.push({
            actorId: officerRow.id,
            actorRole: 'officer',
            action: 'start_review',
            from: 'Submitted',
            to: 'Under review',
            dirs: null,
            remark: '[Demo] Officer opened desk review of all four photo pairs.',
            offsetSec: 2
          });
        }
        if (f.status === 'Evidence requested') {
          historyEvents.push({
            actorId: officerRow.id,
            actorRole: 'officer',
            action: 'request_evidence',
            from: 'Under review',
            to: 'Evidence requested',
            dirs: JSON.stringify(f.requestedDirections),
            remark: `[Demo] Please retake clearer ${f.requestedDirections.join(', ')} view(s) showing the fixed landmark.`,
            offsetSec: 3
          });
        } else if (f.status === 'Inspection required') {
          historyEvents.push({
            actorId: officerRow.id,
            actorRole: 'officer',
            action: 'request_inspection',
            from: 'Under review',
            to: 'Inspection required',
            dirs: null,
            remark: '[Demo] Claim GPS falls outside rough farm radius; scheduling local field visit.',
            offsetSec: 3
          });
        } else if (f.hasReplacementEast) {
          historyEvents.push({
            actorId: officerRow.id,
            actorRole: 'officer',
            action: 'request_evidence',
            from: 'Under review',
            to: 'Evidence requested',
            dirs: JSON.stringify(['East']),
            remark: '[Demo] East view appeared dark; please upload a clearer daylight photo.',
            offsetSec: 3
          });
          historyEvents.push({
            actorId: farmerId,
            actorRole: 'farmer',
            action: 'evidence_replaced',
            from: 'Evidence requested',
            to: 'Under review',
            dirs: JSON.stringify(['East']),
            remark: '[Demo] Replaced East v2 in clear daylight. Earlier v1 preserved.',
            offsetSec: 4
          });
        } else if (f.viaInspection) {
          historyEvents.push({
            actorId: officerRow.id,
            actorRole: 'officer',
            action: 'request_inspection',
            from: 'Under review',
            to: 'Inspection required',
            dirs: null,
            remark: '[Demo] Requesting on-site orchard check for hail bruising.',
            offsetSec: 3
          });
          historyEvents.push({
            actorId: officerRow.id,
            actorRole: 'officer',
            action: 'inspection_completed',
            from: 'Inspection required',
            to: 'Under review',
            dirs: null,
            remark: '[Demo] Field visit completed; orchard boundaries and hail damage confirmed.',
            offsetSec: 4
          });
          historyEvents.push({
            actorId: officerRow.id,
            actorRole: 'officer',
            action: 'recommend_approval',
            from: 'Under review',
            to: 'Approval recommended',
            dirs: null,
            remark: '[Demo] Evidence pairs and field inspection notes support demo recommendation.',
            offsetSec: 5
          });
        } else if (f.status === 'Approval recommended') {
          historyEvents.push({
            actorId: officerRow.id,
            actorRole: 'officer',
            action: 'recommend_approval',
            from: 'Under review',
            to: 'Approval recommended',
            dirs: null,
            remark: '[Demo] All four directional pairs and checks align for demo recommendation.',
            offsetSec: 3
          });
        }

        const baseMs = Date.now() - f.daysAgo * 3600 * 1000;
        for (const ev of historyEvents) {
          const ts = new Date(baseMs + ev.offsetSec * 1000).toISOString();
          await db
            .prepare(
              `INSERT INTO claim_history (
                id, claim_id, actor_id, actor_role, action, from_status, to_status,
                requested_directions, remark, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              crypto.randomUUID(),
              claimId,
              ev.actorId,
              ev.actorRole,
              ev.action,
              ev.from,
              ev.to,
              ev.dirs,
              ev.remark,
              ts
            )
            .run();
        }

        // Run REAL location & duplicate evaluation logic from worker/lib/checks.js
        const locCheck = evaluateLocationCheck(
          {
            lat: f.farmLat,
            lng: f.farmLng,
            area_acres: f.area,
            gps_source: f.farmGpsSource
          },
          {
            lat: f.claimLat,
            lng: f.claimLng,
            gps_source: f.claimGpsSource,
            accuracy_m: f.accuracy
          }
        );

        const dupCheck = await evaluateDuplicateCheck(
          db,
          farmId,
          claimId,
          farmerId,
          uploadedEvidenceItems
        );

        // Synthetic weather test fixture (explicitly distinguished from live Open-Meteo API)
        const d2 = shiftDateYMD(incidentDate, -2);
        const d1 = shiftDateYMD(incidentDate, -1);
        const weatherState = f.idx === 8 ? 'unavailable' : 'available';
        const weatherPayload =
          weatherState === 'available'
            ? {
                source: 'Synthetic demo fixture (not live Open-Meteo)',
                timezone: 'Asia/Kolkata',
                window_start: d2,
                window_end: incidentDate,
                units: { precipitation_mm: 'mm', wind_max_kmh: 'km/h', temp_c: '°C' },
                days: [
                  { date: d2, precipitation_mm: 4.2, wind_max_kmh: 19.5, temp_max_c: 30.1, temp_min_c: 20.4 },
                  { date: d1, precipitation_mm: 36.8, wind_max_kmh: 42.0, temp_max_c: 26.8, temp_min_c: 19.1 },
                  { date: incidentDate, precipitation_mm: 52.4, wind_max_kmh: 48.6, temp_max_c: 25.2, temp_min_c: 18.6 }
                ]
              }
            : {
                source: 'Synthetic demo fixture (simulated outage)',
                timezone: 'Asia/Kolkata',
                window_start: d2,
                window_end: incidentDate,
                days: []
              };
        const weatherSummary =
          weatherState === 'available'
            ? `Synthetic weather fixture for ${d2} to ${incidentDate} (Asia/Kolkata).`
            : 'Synthetic outage fixture: weather temporarily unavailable; manual review remains open.';

        await db
          .prepare(
            `INSERT INTO claim_checks (id, claim_id, check_type, state, summary, payload_json, updated_at)
             VALUES (?, ?, 'location', ?, ?, ?, ?)`
          )
          .bind(
            crypto.randomUUID(),
            claimId,
            locCheck.state,
            locCheck.summary,
            JSON.stringify(locCheck.payload),
            nowIso
          )
          .run();

        await db
          .prepare(
            `INSERT INTO claim_checks (id, claim_id, check_type, state, summary, payload_json, updated_at)
             VALUES (?, ?, 'duplicate', ?, ?, ?, ?)`
          )
          .bind(
            crypto.randomUUID(),
            claimId,
            dupCheck.state,
            dupCheck.summary,
            JSON.stringify(dupCheck.payload),
            nowIso
          )
          .run();

        await db
          .prepare(
            `INSERT INTO claim_checks (id, claim_id, check_type, state, summary, payload_json, updated_at)
             VALUES (?, ?, 'weather', ?, ?, ?, ?)`
          )
          .bind(
            crypto.randomUUID(),
            claimId,
            weatherState,
            weatherSummary,
            JSON.stringify(weatherPayload),
            nowIso
          )
          .run();
      }
    }

    const counts = await db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM users WHERE role = 'farmer') AS farmers,
           (SELECT COUNT(*) FROM users WHERE role = 'officer') AS officers,
           (SELECT COUNT(*) FROM farms) AS farms,
           (SELECT COUNT(*) FROM claims) AS claims,
           (SELECT COUNT(*) FROM evidence) AS evidence_rows,
           (SELECT COUNT(*) FROM evidence WHERE claim_id IS NULL) AS ref_rows,
           (SELECT COUNT(*) FROM evidence WHERE claim_id IS NOT NULL) AS claim_ev_rows`
      )
      .first();

    console.log(
      `Seeded/verified demo dataset: processed=${newFarmersInsertedOrUpdated} farmers, created=${newFarmsCreated} farms, ${newClaimsCreated} claims, ${r2ObjectsPut} R2 JPEGs.`
    );
    console.log('Current D1 totals:', JSON.stringify(counts));
  } finally {
    await browser.close();
    await mf.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
