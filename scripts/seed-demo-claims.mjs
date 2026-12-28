import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Miniflare } from 'miniflare';

/**
 * Seeds synthetic demo farms & claims into the same local .wrangler state
 * used by `wrangler dev`. Run `npm run db:migrate:local` and `npm run db:seed:local` first.
 */
function makeSyntheticJpeg(label) {
  // Minimal valid JPEG with a distinct comment payload so SHA-256 differs per image
  const tag = new TextEncoder().encode(`SYNTHETIC_DEMO_${label}`);
  const bytes = new Uint8Array(4 + tag.length + 2);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xfe;
  bytes.set(tag, 4);
  bytes[bytes.length - 2] = 0xff;
  bytes[bytes.length - 1] = 0xd9;
  return bytes;
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function main() {
  const wranglerState = resolve(process.cwd(), '.wrangler/state/v3');
  if (!existsSync(wranglerState)) {
    console.error('Local Wrangler state not found. Run `npm run db:migrate:local` and `npm run db:seed:local` first.');
    process.exit(1);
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

  try {
    const db = await mf.getD1Database('DB');
    const bucket = await mf.getR2Bucket('EVIDENCE_BUCKET');

    const farmerA = await db
      .prepare("SELECT id FROM users WHERE role = 'farmer' ORDER BY created_at ASC LIMIT 1")
      .first();
    const officer = await db
      .prepare("SELECT id FROM users WHERE role = 'officer' LIMIT 1")
      .first();

    if (!farmerA || !officer) {
      console.error('Seed users missing. Run `npm run db:seed:local` first.');
      process.exit(1);
    }

    const now = new Date().toISOString();
    const farmId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01';
    const dirs = ['North', 'East', 'South', 'West'];

    const existingFarm = await db.prepare('SELECT id FROM farms WHERE id = ?').bind(farmId).first();
    if (!existingFarm) {
      await db
        .prepare(
          `INSERT INTO farms (id, farmer_id, name, village, crop, area_acres, lat, lng, gps_source, policy_ref, request_fingerprint, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          farmId,
          farmerA.id,
          '[Demo] Riverbend Soy Plot',
          'Kharifpur',
          'Soybean',
          3.2,
          19.8762,
          75.3433,
          'device',
          'DEMO-POL-101',
          'demo-farm-seed',
          now
        )
        .run();

      for (const dir of dirs) {
        const bytes = makeSyntheticJpeg(`farm-ref-${dir}`);
        const hash = await sha256(bytes);
        const evId = crypto.randomUUID();
        const key = `farms/${farmId}/ref/${dir}/v1-${evId}.jpg`;
        await bucket.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
        await db
          .prepare(
            `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
             VALUES (?, ?, NULL, ?, 1, ?, ?, 'image/jpeg', ?, ?, ?)`
          )
          .bind(evId, farmId, dir, hash, key, bytes.byteLength, farmerA.id, now)
          .run();
      }
    }

    // Claim 1: Happy-path Submitted claim
    const happyClaimId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
    const existsHappy = await db.prepare('SELECT id FROM claims WHERE id = ?').bind(happyClaimId).first();
    if (!existsHappy) {
      await db
        .prepare(
          `INSERT INTO claims (id, tracking_code, farm_id, farmer_id, incident_date, cause, description, lat, lng, gps_source, accuracy_m, status, requested_directions, request_fingerprint, created_at, updated_at)
           VALUES (?, 'FP-DEMO0001', ?, ?, '2026-12-26', 'heavy rainfall', '[Demo] Synthetic happy-path storm claim.', 19.8763, 75.3434, 'device', 18, 'Submitted', NULL, 'demo-claim-1', ?, ?)`
        )
        .bind(happyClaimId, farmId, farmerA.id, now, now)
        .run();

      for (const dir of dirs) {
        const bytes = makeSyntheticJpeg(`happy-${dir}`);
        const hash = await sha256(bytes);
        const evId = crypto.randomUUID();
        const key = `claims/${happyClaimId}/${dir}/v1-${evId}.jpg`;
        await bucket.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
        await db
          .prepare(
            `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
             VALUES (?, ?, ?, ?, 1, ?, ?, 'image/jpeg', ?, ?, ?)`
          )
          .bind(evId, farmId, happyClaimId, dir, hash, key, bytes.byteLength, farmerA.id, now)
          .run();
      }

      await db
        .prepare(
          `INSERT INTO claim_history (id, claim_id, actor_id, actor_role, action, from_status, to_status, requested_directions, remark, created_at)
           VALUES (?, ?, ?, 'farmer', 'submitted', NULL, 'Submitted', NULL, '[Demo] Synthetic claim submitted.', ?)`
        )
        .bind(crypto.randomUUID(), happyClaimId, farmerA.id, now)
        .run();

      await db
        .prepare(
          `INSERT INTO claim_checks (id, claim_id, check_type, state, summary, payload_json, updated_at)
           VALUES (?, ?, 'location', 'within_range', 'Within range (15 m from farm pin; rough threshold 82 m).', '{"distance_m":15,"threshold_radius_m":82}', ?)`
        )
        .bind(crypto.randomUUID(), happyClaimId, now)
        .run();
    }

    // Claim 2: Evidence requested (East) + uncertain GPS flag
    const followUpClaimId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02';
    const existsFollow = await db.prepare('SELECT id FROM claims WHERE id = ?').bind(followUpClaimId).first();
    if (!existsFollow) {
      await db
        .prepare(
          `INSERT INTO claims (id, tracking_code, farm_id, farmer_id, incident_date, cause, description, lat, lng, gps_source, accuracy_m, status, requested_directions, request_fingerprint, created_at, updated_at)
           VALUES (?, 'FP-DEMO0002', ?, ?, '2026-12-25', 'flood or waterlogging', '[Demo] Synthetic claim requesting clearer East view.', 19.8768, 75.3440, 'device', 180, 'Evidence requested', '["East"]', 'demo-claim-2', ?, ?)`
        )
        .bind(followUpClaimId, farmId, farmerA.id, now, now)
        .run();

      for (const dir of dirs) {
        const bytes = makeSyntheticJpeg(`followup-${dir}`);
        const hash = await sha256(bytes);
        const evId = crypto.randomUUID();
        const key = `claims/${followUpClaimId}/${dir}/v1-${evId}.jpg`;
        await bucket.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
        await db
          .prepare(
            `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
             VALUES (?, ?, ?, ?, 1, ?, ?, 'image/jpeg', ?, ?, ?)`
          )
          .bind(evId, farmId, followUpClaimId, dir, hash, key, bytes.byteLength, farmerA.id, now)
          .run();
      }

      await db
        .prepare(
          `INSERT INTO claim_history (id, claim_id, actor_id, actor_role, action, from_status, to_status, requested_directions, remark, created_at)
           VALUES (?, ?, ?, 'farmer', 'submitted', NULL, 'Submitted', NULL, '[Demo] Synthetic claim submitted.', ?)`
        )
        .bind(crypto.randomUUID(), followUpClaimId, farmerA.id, now)
        .run();
      await db
        .prepare(
          `INSERT INTO claim_history (id, claim_id, actor_id, actor_role, action, from_status, to_status, requested_directions, remark, created_at)
           VALUES (?, ?, ?, 'officer', 'start_review', 'Submitted', 'Under review', NULL, '[Demo] Starting review.', ?)`
        )
        .bind(crypto.randomUUID(), followUpClaimId, officer.id, now)
        .run();
      await db
        .prepare(
          `INSERT INTO claim_history (id, claim_id, actor_id, actor_role, action, from_status, to_status, requested_directions, remark, created_at)
           VALUES (?, ?, ?, 'officer', 'request_evidence', 'Under review', 'Evidence requested', '["East"]', '[Demo] East photo is blurry; retake showing boundary tree.', ?)`
        )
        .bind(crypto.randomUUID(), followUpClaimId, officer.id, now)
        .run();

      await db
        .prepare(
          `INSERT INTO claim_checks (id, claim_id, check_type, state, summary, payload_json, updated_at)
           VALUES (?, ?, 'location', 'uncertain', 'Uncertain (98 m from farm pin, threshold 244 m). Reported GPS accuracy (180 m) exceeds 150 m.', '{"distance_m":98,"threshold_radius_m":244,"accuracy_m":180}', ?)`
        )
        .bind(crypto.randomUUID(), followUpClaimId, now)
        .run();
    }

    console.log('Seeded synthetic demo farm & claims (FP-DEMO0001, FP-DEMO0002) into local Wrangler state.');
  } finally {
    await mf.dispose();
  }
}

// Keep unused import check clean if needed
void existsSync;
void readFileSync;
main();
