import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Miniflare } from 'miniflare';
import { hashPassword } from '../../worker/lib/crypto.js';
import worker from '../../worker/index.js';

const MIGRATION_SQL = readdirSync('migrations').filter(file => file.endsWith('.sql')).sort()
  .map(file => readFileSync(resolve('migrations', file), 'utf8')).join('\n');

export async function createTestHarness() {
  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok"); } }',
    d1Databases: { DB: 'test-db' },
    r2Buckets: { EVIDENCE_BUCKET: 'test-r2' }
  });

  const db = await mf.getD1Database('DB');
  const bucket = await mf.getR2Bucket('EVIDENCE_BUCKET');

  // Strip SQL line comments before splitting into statements
  const cleanedSql = MIGRATION_SQL.replace(/--.*$/gm, '');
  const statements = cleanedSql
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const stmt of statements) {
    await db.prepare(stmt).run();
  }

  const now = new Date().toISOString();
  const farmerA = {
    id: '11111111-1111-4111-8111-111111111101',
    email: 'farmer.a@test.local',
    name: 'Farmer A',
    role: 'farmer',
    password: 'PasswordA123!'
  };
  const farmerB = {
    id: '11111111-1111-4111-8111-111111111102',
    email: 'farmer.b@test.local',
    name: 'Farmer B',
    role: 'farmer',
    password: 'PasswordB123!'
  };
  const officer = {
    id: '11111111-1111-4111-8111-111111111199',
    email: 'officer@test.local',
    name: 'Officer One',
    role: 'officer',
    password: 'OfficerPassword123!'
  };

  for (const u of [farmerA, farmerB, officer]) {
    const pwHash = await hashPassword(u.password);
    await db
      .prepare(
        'INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(u.id, u.email, u.name, u.role, pwHash, now)
      .run();
  }

  const env = {
    DB: db,
    EVIDENCE_BUCKET: bucket,
    DEEPSEEK_API_KEY: '',
    __FETCH_IMPL__: async () => new Response('offline', { status: 503 }),
    __DEEPSEEK_FETCH__: async () => new Response('offline', { status: 503 })
  };

  async function callApi(path, init = {}) {
    const req = new Request(`http://localhost${path}`, init);
    return worker.fetch(req, env);
  }

  async function loginAs(user) {
    const res = await callApi('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: user.password })
    });
    const setCookie = res.headers.get('Set-Cookie') || '';
    const cookiePair = setCookie.split(';')[0];
    return cookiePair;
  }

  return {
    mf,
    db,
    bucket,
    env,
    users: { farmerA, farmerB, officer },
    callApi,
    loginAs,
    async dispose() {
      await mf.dispose();
    }
  };
}

export function makeJpegBlob(tag = 'img-1', extraBytes = 0) {
  const payload = new TextEncoder().encode(`JPEG_TAG_${tag}`);
  const bytes = new Uint8Array(4 + payload.length + extraBytes + 2);
  // JPEG SOI + APP0 marker
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  bytes.set(payload, 4);
  bytes[bytes.length - 2] = 0xff;
  bytes[bytes.length - 1] = 0xd9;
  return new File([bytes], `${tag}.jpg`, { type: 'image/jpeg' });
}

export function buildFarmFormData(id, overrides = {}) {
  const fd = new FormData();
  fd.set('id', id);
  fd.set('name', overrides.name ?? 'North Plot');
  fd.set('village', overrides.village ?? 'Kharifpur');
  fd.set('crop', overrides.crop ?? 'Soybean');
  fd.set('area', String(overrides.area ?? 2.5));
  fd.set('lat', String(overrides.lat ?? 19.8762));
  fd.set('lng', String(overrides.lng ?? 75.3433));
  fd.set('gps_source', overrides.gps_source ?? 'device');
  if (overrides.policy !== undefined) fd.set('policy', overrides.policy);

  fd.set('photo_North', overrides.photo_North ?? makeJpegBlob(`${id}-N`));
  fd.set('photo_East', overrides.photo_East ?? makeJpegBlob(`${id}-E`));
  fd.set('photo_South', overrides.photo_South ?? makeJpegBlob(`${id}-S`));
  fd.set('photo_West', overrides.photo_West ?? makeJpegBlob(`${id}-W`));
  return fd;
}

export function buildClaimFormData(id, farmId, overrides = {}) {
  const fd = new FormData();
  fd.set('id', id);
  fd.set('farm_id', farmId);
  fd.set('incident_date', overrides.incident_date ?? '2026-12-27');
  fd.set('cause', overrides.cause ?? 'heavy rainfall');
  if (overrides.description !== undefined) fd.set('description', overrides.description);
  if (overrides.lat !== null && overrides.lat !== undefined) fd.set('lat', String(overrides.lat));
  if (overrides.lng !== null && overrides.lng !== undefined) fd.set('lng', String(overrides.lng));
  if (overrides.gps_source) fd.set('gps_source', overrides.gps_source);
  if (overrides.accuracy !== undefined && overrides.accuracy !== null) {
    fd.set('accuracy', String(overrides.accuracy));
  }

  if (overrides.photo_North !== null) {
    fd.set('photo_North', overrides.photo_North ?? makeJpegBlob(`${id}-claim-N`));
  }
  if (overrides.photo_East !== null) {
    fd.set('photo_East', overrides.photo_East ?? makeJpegBlob(`${id}-claim-E`));
  }
  if (overrides.photo_South !== null) {
    fd.set('photo_South', overrides.photo_South ?? makeJpegBlob(`${id}-claim-S`));
  }
  if (overrides.photo_West !== null) {
    fd.set('photo_West', overrides.photo_West ?? makeJpegBlob(`${id}-claim-W`));
  }
  return fd;
}
