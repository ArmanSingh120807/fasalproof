import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { Miniflare } from 'miniflare';

const PORT = 8793;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function assert(cond, msg) {
  if (!cond) throw new Error(`Dataset verification failed: ${msg}`);
}

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Timed out waiting for wrangler dev.');
}

async function apiLogin(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  assert(res.status === 200, `Login failed for ${email}: ${res.status}`);
  const cookie = (res.headers.get('Set-Cookie') || '').split(';')[0];
  assert(cookie.startsWith('fp_session='), `Missing session cookie for ${email}`);
  return cookie;
}

async function main() {
  // 1. Verify D1 & R2 counts directly
  const wranglerState = resolve(process.cwd(), '.wrangler/state/v3');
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

  let refIds = [];
  let claimEvIds = [];

  try {
    const db = await mf.getD1Database('DB');
    const bucket = await mf.getR2Bucket('EVIDENCE_BUCKET');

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

    assert(counts.farmers === 10, `Expected 10 farmers, got ${counts.farmers}`);
    assert(counts.officers === 1, `Expected 1 officer, got ${counts.officers}`);
    assert(counts.farms === 10, `Expected 10 farms, got ${counts.farms}`);
    assert(counts.claims === 10, `Expected 10 claims, got ${counts.claims}`);
    assert(counts.ref_rows === 40, `Expected 40 reference photos, got ${counts.ref_rows}`);
    assert(counts.claim_ev_rows === 41, `Expected 41 claim photos (40 v1 + 1 East v2), got ${counts.claim_ev_rows}`);

    // Verify every claim matches its farm owner
    const mismatches = await db
      .prepare(
        `SELECT c.id FROM claims c JOIN farms f ON f.id = c.farm_id WHERE c.farmer_id != f.farmer_id`
      )
      .all();
    assert((mismatches.results || []).length === 0, 'Found claim whose farmer_id != farm.farmer_id');

    // Verify every R2 object exists & starts with valid JPEG magic bytes
    const { results: evRows } = await db.prepare('SELECT id, r2_key, claim_id, size_bytes FROM evidence').all();
    for (const row of evRows) {
      const obj = await bucket.get(row.r2_key);
      assert(Boolean(obj), `Missing R2 object for key ${row.r2_key}`);
      const buf = new Uint8Array(await obj.arrayBuffer());
      assert(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff, `Invalid JPEG magic bytes on ${row.r2_key}`);
      assert(buf.byteLength < 2 * 1024 * 1024, `Image >= 2 MiB: ${row.r2_key}`);
      if (row.claim_id === null) refIds.push(row.id);
      else claimEvIds.push(row.id);
    }
  } finally {
    await mf.dispose();
  }

  // 2. Verify live Worker API authorization & visibility across all 10 farmers + 1 officer
  const wranglerCli = resolve(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
  const server = spawn(process.execPath, [wranglerCli, 'dev', '--port', String(PORT)], {
    stdio: 'pipe'
  });

  try {
    await waitForServer(BASE_URL);

    const accounts = [
      ['ravi.farmer@fasalproof.demo', process.env.SEED_FARMER_A_PASSWORD || 'FasalDemoFarmerA#2026'],
      ['meena.farmer@fasalproof.demo', process.env.SEED_FARMER_B_PASSWORD || 'FasalDemoFarmerB#2026'],
      ['suresh.pawar@fasalproof.demo', process.env.SEED_DEMO_FARMER_PASSWORD || 'FasalDemoFarmers#2026'],
      ['kavita.shinde@fasalproof.demo', process.env.SEED_DEMO_FARMER_PASSWORD || 'FasalDemoFarmers#2026'],
      ['ganesh.more@fasalproof.demo', process.env.SEED_DEMO_FARMER_PASSWORD || 'FasalDemoFarmers#2026'],
      ['asha.deshmukh@fasalproof.demo', process.env.SEED_DEMO_FARMER_PASSWORD || 'FasalDemoFarmers#2026'],
      ['nitin.chavan@fasalproof.demo', process.env.SEED_DEMO_FARMER_PASSWORD || 'FasalDemoFarmers#2026'],
      ['pooja.bhosale@fasalproof.demo', process.env.SEED_DEMO_FARMER_PASSWORD || 'FasalDemoFarmers#2026'],
      ['prakash.gaikwad@fasalproof.demo', process.env.SEED_DEMO_FARMER_PASSWORD || 'FasalDemoFarmers#2026'],
      ['sunita.kadam@fasalproof.demo', process.env.SEED_DEMO_FARMER_PASSWORD || 'FasalDemoFarmers#2026']
    ];

    const farmerClaims = [];
    const farmerCookies = [];

    for (const [email, pass] of accounts) {
      const cookie = await apiLogin(email, pass);
      farmerCookies.push(cookie);

      const farmsRes = await fetch(`${BASE_URL}/api/farms`, { headers: { Cookie: cookie } });
      assert(farmsRes.status === 200, `GET /api/farms failed for ${email}`);
      const farmsBody = await farmsRes.json();
      assert(farmsBody.farms.length === 1, `Expected 1 farm for ${email}, got ${farmsBody.farms.length}`);

      const claimsRes = await fetch(`${BASE_URL}/api/claims`, { headers: { Cookie: cookie } });
      assert(claimsRes.status === 200, `GET /api/claims failed for ${email}`);
      const claimsBody = await claimsRes.json();
      assert(claimsBody.claims.length === 1, `Expected 1 claim for ${email}, got ${claimsBody.claims.length}`);
      const claimId = claimsBody.claims[0].id;
      farmerClaims.push(claimId);

      const detailRes = await fetch(`${BASE_URL}/api/claims/${claimId}`, { headers: { Cookie: cookie } });
      assert(detailRes.status === 200, `GET /api/claims/${claimId} failed for ${email}`);
      const detail = await detailRes.json();
      for (const dir of ['North', 'East', 'South', 'West']) {
        assert(Boolean(detail.evidence_pairs[dir].reference), `Missing ref ${dir} for ${email}`);
        assert(Boolean(detail.evidence_pairs[dir].latest), `Missing claim ${dir} for ${email}`);
        const imgRes = await fetch(`${BASE_URL}${detail.evidence_pairs[dir].latest.url}`, {
          headers: { Cookie: cookie }
        });
        assert(imgRes.status === 200, `Image fetch failed for ${email} ${dir}`);
      }
    }

    // Cross-farmer isolation check (Farmer 1 cannot read Farmer 2's or Farmer 6's claim or evidence)
    const crossClaimRes = await fetch(`${BASE_URL}/api/claims/${farmerClaims[1]}`, {
      headers: { Cookie: farmerCookies[0] }
    });
    assert(crossClaimRes.status === 403, `Expected 403 cross-farmer claim access, got ${crossClaimRes.status}`);

    const crossEvRes = await fetch(`${BASE_URL}/api/evidence/${claimEvIds[10]}`, {
      headers: { Cookie: farmerCookies[0] }
    });
    assert(crossEvRes.status === 403, `Expected 403 cross-farmer evidence access, got ${crossEvRes.status}`);

    // Unauthenticated evidence fetch denied
    const unauthEv = await fetch(`${BASE_URL}/api/evidence/${refIds[0]}`);
    assert(unauthEv.status === 401, `Expected 401 unauth evidence access, got ${unauthEv.status}`);

    // Officer queue & detail verification
    const officerCookie = await apiLogin(
      'anita.officer@fasalproof.demo',
      process.env.SEED_OFFICER_PASSWORD || 'FasalDemoOfficer#2026'
    );
    const queueRes = await fetch(`${BASE_URL}/api/claims?view=officer`, {
      headers: { Cookie: officerCookie }
    });
    assert(queueRes.status === 200, `Officer queue failed: ${queueRes.status}`);
    const queue = await queueRes.json();
    assert(queue.claims.length === 10, `Expected 10 claims in officer queue, got ${queue.claims.length}`);

    // Verify Farmer 5 replacement history (East v1 + v2) and Farmer 6 duplicate flag (no PII leak)
    const c5 = queue.claims.find((c) => c.tracking_code === 'FP-DEMO0105');
    const c5Detail = await (
      await fetch(`${BASE_URL}/api/claims/${c5.id}`, { headers: { Cookie: officerCookie } })
    ).json();
    assert(c5Detail.evidence_pairs.East.versions.length === 2, 'Expected 2 East versions on FP-DEMO0105');

    const c6 = queue.claims.find((c) => c.tracking_code === 'FP-DEMO0106');
    const c6Detail = await (
      await fetch(`${BASE_URL}/api/claims/${c6.id}`, { headers: { Cookie: officerCookie } })
    ).json();
    assert(c6Detail.checks.duplicate.state === 'flagged', 'Expected duplicate check flagged on FP-DEMO0106');
    assert(!JSON.stringify(c6Detail.checks.duplicate).includes('Suresh'), 'Duplicate check leaked Farmer 3 identity');

    console.log('ALL 10 farmers, 10 farms, 10 claims, 81 R2 JPEGs, auth isolation, and officer queue checks PASSED!');
  } finally {
    server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
