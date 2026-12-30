import { ALLOWED_OFFICER_TRANSITIONS, DIRECTIONS } from '../../shared/constants.js';
import { comparisonProvider, runPhotoComparison } from '../lib/ai.js';
import { getPolicySummary } from './farms.js';
import { planReview, reviewOrder } from '../lib/review.js';
import { sampleHashes } from '../lib/sample-hashes.js';
import { compareNotes } from '../lib/agreement.js';
import { searchWeb, webProvider } from '../lib/web-search.js';
import {
  evaluateDuplicateCheck,
  evaluateLocationCheck,
  fetchWeatherContext,
  upsertClaimCheck
} from '../lib/checks.js';
import { sha256Hex } from '../lib/crypto.js';
import {
  buildClaimR2Key,
  cleanupR2Keys,
  putEvidenceObjectsToR2,
  sanitizeEvidenceRow
} from '../lib/evidence.js';
import { jsonError, jsonOk, parseJsonBody } from '../lib/http.js';
import {
  isValidCause,
  isValidClaimStatus,
  isValidDirection,
  isValidGpsSource,
  isValidIncidentDateIST,
  isValidLatitude,
  isValidLongitude,
  isValidUuid,
  makeTrackingCode,
  parseNumber,
  readAndValidateJpegFile
} from '../lib/validation.js';

// The built-in samples are tagged by file contents. Repeat checks still run.
const sampleDigests = JSON.stringify(sampleHashes);

function parseJsonSafe(str, fallback = null) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

async function loadClaimEvidencePairs(db, farmId, claimId, includeR2Key = false) {
  const { results } = await db
    .prepare(
      `SELECT id, farm_id, claim_id, direction, version, r2_key, mime_type, size_bytes, created_at
       FROM evidence
       WHERE (farm_id = ? AND claim_id IS NULL) OR claim_id = ?
       ORDER BY direction ASC, version ASC`
    )
    .bind(farmId, claimId)
    .all();

  const pairs = {};
  for (const dir of DIRECTIONS) {
    pairs[dir] = { reference: null, latest: null, versions: [] };
  }

  for (const row of results || []) {
    const bucket = pairs[row.direction];
    if (!bucket) continue;
    const item = includeR2Key
      ? { ...sanitizeEvidenceRow(row), r2_key: row.r2_key }
      : sanitizeEvidenceRow(row);
    if (row.claim_id === null) {
      bucket.reference = item;
    } else {
      bucket.versions.push(item);
      bucket.latest = item;
    }
  }
  return pairs;
}

async function loadClaimChecksMap(db, claimId, officer = false) {
  const { results } = await db
    .prepare(
      `SELECT check_type, state, summary, payload_json, consented_by, consented_at, updated_at
       FROM claim_checks WHERE claim_id = ?`
    )
    .bind(claimId)
    .all();

  const map = {
    location: { state: 'pending', summary: 'Location check pending.', payload: {}, updated_at: null },
    duplicate: { state: 'pending', summary: 'Repeated-file check pending.', payload: {}, updated_at: null },
    weather: { state: 'pending', summary: 'Weather context pending.', payload: {}, updated_at: null },
    ai: {
      state: 'not_run',
      summary: 'Optional AI comparison has not been run. Requires explicit consent.',
      payload: {},
      consented_at: null,
      updated_at: null
    }
  };

  for (const row of results || []) {
    map[row.check_type] = {
      state: row.state,
      summary: row.summary,
      payload: parseJsonSafe(row.payload_json, {}),
      consented_at: row.consented_at || null,
      updated_at: row.updated_at
    };
  }
  if (!officer) delete map.duplicate.payload.web;
  return map;
}

async function loadClaimHistory(db, claimId) {
  const { results } = await db
    .prepare(
      `SELECT h.id, h.actor_role, u.name AS actor_name, h.action, h.from_status, h.to_status,
              h.requested_directions, h.remark, h.created_at
       FROM claim_history h
       JOIN users u ON u.id = h.actor_id
       WHERE h.claim_id = ?
       ORDER BY h.created_at ASC, h.rowid ASC`
    )
    .bind(claimId)
    .all();

  return (results || []).map((row) => ({
    id: row.id,
    actor_name: row.actor_name,
    actor_role: row.actor_role,
    action: row.action,
    from_status: row.from_status,
    to_status: row.to_status,
    requested_directions: parseJsonSafe(row.requested_directions, null),
    remark: row.remark,
    created_at: row.created_at
  }));
}

export async function handleListClaims(request, env, user) {
  const url = new URL(request.url);
  const view = url.searchParams.get('view');
  const statusFilter = url.searchParams.get('status');
  const query = (url.searchParams.get('q') || '').trim();

  if (view === 'officer') {
    if (user.role !== 'officer') {
      return jsonError(403, 'FORBIDDEN', 'Only authorized officers can access the review queue.');
    }

    const conditions = [];
    const binds = [];

    if (statusFilter && statusFilter !== 'All') {
      if (!isValidClaimStatus(statusFilter)) {
        return jsonError(400, 'INVALID_STATUS', 'Invalid status filter.');
      }
      conditions.push('c.status = ?');
      binds.push(statusFilter);
    }

    if (query) {
      conditions.push('UPPER(c.tracking_code) LIKE ?');
      binds.push(`%${query.toUpperCase()}%`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.tracking_code, c.farm_id, c.incident_date, c.cause, c.status,
              c.requested_directions, c.created_at, c.updated_at,
              f.name AS farm_name, f.village, f.crop, f.area_acres,
              u.name AS farmer_name, f.policy_ref,
              EXISTS (SELECT 1 FROM farm_policies WHERE farm_id=f.id) AS has_pdf,
              (c.lat IS NOT NULL AND c.lng IS NOT NULL) AS has_pin,
              (SELECT COUNT(DISTINCT direction) FROM evidence
               WHERE farm_id=f.id AND claim_id IS NULL) AS reference_count,
              (SELECT COUNT(DISTINCT direction) FROM evidence WHERE claim_id=c.id) AS report_count,
              EXISTS (SELECT 1 FROM evidence WHERE farm_id=f.id AND (claim_id IS NULL OR claim_id=c.id)
                AND sha256 IN (SELECT value FROM json_each(?))) AS demo_photos,
              (SELECT json_group_object(check_type, state) FROM claim_checks WHERE claim_id=c.id) AS states_json,
              (SELECT json_extract(payload_json, '$.web.state') FROM claim_checks
               WHERE claim_id=c.id AND check_type='duplicate') AS web_state,
              (SELECT json_extract(payload_json, '$.observations.cause_match.level') FROM claim_checks
               WHERE claim_id=c.id AND check_type='ai' AND state='available') AS cause_level,
              (SELECT json_extract(payload_json, '$.notes_match.level') FROM claim_checks
               WHERE claim_id=c.id AND check_type='ai' AND state='available') AS notes_level,
              (SELECT json_extract(payload_json, '$.agreement.level') FROM claim_checks
               WHERE claim_id=c.id AND check_type='weather' AND state='available') AS weather_level,
              (SELECT json_extract(payload_json, '$.observations.unclear_views')
               FROM claim_checks WHERE claim_id=c.id AND check_type='ai' AND state='available') AS unclear_json
       FROM claims c
       JOIN farms f ON f.id = c.farm_id
       JOIN users u ON u.id = c.farmer_id
       ${whereSql}
       ORDER BY c.updated_at DESC`
    )
      .bind(sampleDigests,...binds)
      .all();

    const claims = attachChecksSummary(results || []);
    claims.sort(reviewOrder);
    return jsonOk({ claims });
  }

  if (user.role !== 'farmer') {
    return jsonError(403, 'FORBIDDEN', 'Officers must request ?view=officer for the review queue.');
  }

  const { results } = await env.DB.prepare(
    `SELECT c.id, c.tracking_code, c.farm_id, c.incident_date, c.cause, c.status,
            c.requested_directions, c.created_at, c.updated_at,
            f.name AS farm_name, f.village, f.crop, f.area_acres,
            (SELECT json_group_object(check_type, state) FROM claim_checks WHERE claim_id=c.id) AS states_json
     FROM claims c
     JOIN farms f ON f.id = c.farm_id
     WHERE c.farmer_id = ?
     ORDER BY c.created_at DESC`
  )
    .bind(user.id)
    .all();

  const claims = attachChecksSummary(results || []);
  return jsonOk({ claims });
}

function attachChecksSummary(claimRows) {
  const now = Date.now();
  return claimRows.map(c => {
    const checksSummary = parseJsonSafe(c.states_json, {});
    return {
      id: c.id,
      tracking_code: c.tracking_code,
      farm_id: c.farm_id,
      farm_name: c.farm_name,
      village: c.village,
      crop: c.crop,
      area_acres: c.area_acres,
      farmer_name: c.farmer_name || undefined,
      ...(c.farmer_name !== undefined && { review: planReview(
        {...c, unclear_views: parseJsonSafe(c.unclear_json, [])}, checksSummary, now) }),
      incident_date: c.incident_date,
      cause: c.cause,
      status: c.status,
      requested_directions: parseJsonSafe(c.requested_directions, null),
      checks_summary: checksSummary,
      created_at: c.created_at,
      updated_at: c.updated_at
    };
  });
}

export async function handleGetClaim(env, user, claimId) {
  if (!isValidUuid(claimId)) {
    return jsonError(400, 'INVALID_ID', 'Valid claim UUID is required.');
  }

  const row = await env.DB.prepare(
    `SELECT c.id, c.tracking_code, c.farm_id, c.farmer_id, c.incident_date, c.cause,
            c.description, c.lat, c.lng, c.gps_source, c.accuracy_m, c.status,
            c.requested_directions, c.created_at, c.updated_at,
            f.name AS farm_name, f.village, f.crop, f.area_acres,
            f.lat AS farm_lat, f.lng AS farm_lng, f.gps_source AS farm_gps_source, f.policy_ref
     FROM claims c
     JOIN farms f ON f.id = c.farm_id
     WHERE c.id = ?`
  )
    .bind(claimId)
    .first();

  if (!row) {
    return jsonError(404, 'NOT_FOUND', 'Claim not found.');
  }

  if (user.role === 'farmer' && row.farmer_id !== user.id) {
    return jsonError(403, 'FORBIDDEN', 'You do not have permission to view this claim.');
  }

  const evidence_pairs = await loadClaimEvidencePairs(env.DB, row.farm_id, row.id, false);
  const checks = await loadClaimChecksMap(env.DB, row.id, user.role==='officer');
  const history = await loadClaimHistory(env.DB, row.id);
  const policyDocument = await getPolicySummary(env.DB, row.farm_id);
  let review;
  if (user.role === 'officer') {
    const demo = await env.DB.prepare(
      `SELECT id FROM evidence WHERE farm_id=? AND (claim_id IS NULL OR claim_id=?)
       AND sha256 IN (SELECT value FROM json_each(?))`
    ).bind(row.farm_id, row.id, sampleDigests).all();
    const demoIds = new Set(demo.results.map(item=>item.id));
    checks.duplicate.payload.publicSamples = DIRECTIONS.filter(d=>demoIds.has(evidence_pairs[d].latest?.id));
    const pairs = Object.values(evidence_pairs);
    review = planReview({
      ...row, demo_photos: demoIds.size>0, has_pdf: Boolean(policyDocument),
      has_pin: row.lat !== null && row.lng !== null,
      reference_count: pairs.filter(pair=>pair.reference).length,
      report_count: pairs.filter(pair=>pair.latest).length,
      web_state:checks.duplicate.payload.web?.state,
      cause_level:checks.ai.state==='available' ? checks.ai.payload.observations?.cause_match?.level : null,
      notes_level:checks.ai.state==='available' ? checks.ai.payload.notes_match?.level : null,
      weather_level:checks.weather.payload.agreement?.level,
      unclear_views: checks.ai.payload?.observations?.unclear_views
    }, Object.fromEntries(Object.entries(checks).map(([key, check]) => [key, check.state])));
  }

  return jsonOk({
    claim: {
      id: row.id,
      tracking_code: row.tracking_code,
      farm_id: row.farm_id,
      incident_date: row.incident_date,
      cause: row.cause,
      description: row.description,
      lat: row.lat,
      lng: row.lng,
      gps_source: row.gps_source,
      accuracy_m: row.accuracy_m,
      status: row.status,
      requested_directions: parseJsonSafe(row.requested_directions, null),
      created_at: row.created_at,
      updated_at: row.updated_at,
      ...(review && { review }),
      farm: {
        id: row.farm_id,
        name: row.farm_name,
        village: row.village,
        crop: row.crop,
        area_acres: row.area_acres,
        lat: row.farm_lat,
        lng: row.farm_lng,
        gps_source: row.farm_gps_source,
        policy_ref: row.policy_ref,
        policy_document: policyDocument
      }
    },
    evidence_pairs,
    ...(user.role === 'officer' && { ai_provider: comparisonProvider(env),
      web_provider:webProvider(env),
      ai_configured: Boolean(env.GEMINI_API_KEY?.trim() || env.DEEPSEEK_API_KEY?.trim()) }),
    checks,
    history
  });
}

export async function handleCreateClaim(request, env, user) {
  if (user.role !== 'farmer') {
    return jsonError(403, 'FORBIDDEN', 'Only farmers can submit claims.');
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError(400, 'INVALID_FORM', 'Multipart form data is required.');
  }

  const id = String(formData.get('id') || '').trim();
  const farmId = String(formData.get('farm_id') || '').trim();
  const incidentDate = String(formData.get('incident_date') || '').trim();
  const cause = String(formData.get('cause') || '').trim();
  const rawDescription = formData.get('description');
  const description = rawDescription ? String(rawDescription).trim() : null;

  const lat = parseNumber(formData.get('lat'));
  const lng = parseNumber(formData.get('lng'));
  const rawGpsSource = formData.get('gps_source');
  const gpsSource = rawGpsSource ? String(rawGpsSource).trim() : null;
  const accuracy = parseNumber(formData.get('accuracy'));

  if (!isValidUuid(id)) {
    return jsonError(400, 'INVALID_ID', 'A valid UUID v4 request id is required.');
  }
  if (!isValidUuid(farmId)) {
    return jsonError(400, 'INVALID_FARM_ID', 'A valid farm UUID is required.');
  }
  if (!isValidIncidentDateIST(incidentDate)) {
    return jsonError(
      400,
      'INVALID_INCIDENT_DATE',
      'Incident date must be a valid date no later than today in India (Asia/Kolkata).'
    );
  }
  if (!isValidCause(cause)) {
    return jsonError(400, 'INVALID_CAUSE', 'Select a valid incident cause.');
  }

  const hasLat = lat !== null;
  const hasLng = lng !== null;
  if (hasLat !== hasLng) {
    return jsonError(400, 'INVALID_COORDINATES', 'Provide both latitude and longitude or omit both.');
  }
  if (hasLat && (!isValidLatitude(lat) || !isValidLongitude(lng))) {
    return jsonError(400, 'INVALID_COORDINATES', 'Claim coordinates are out of range.');
  }
  if (hasLat) {
    const resolvedSource = gpsSource || 'device';
    if (!isValidGpsSource(resolvedSource)) {
      return jsonError(400, 'INVALID_GPS_SOURCE', 'gps_source must be device or manual.');
    }
  }
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0)) {
    return jsonError(400, 'INVALID_ACCURACY', 'GPS accuracy must be a non-negative number.');
  }

  const farm = await env.DB.prepare(
    'SELECT id, farmer_id, name, village, crop, area_acres, lat, lng, gps_source FROM farms WHERE id = ?'
  )
    .bind(farmId)
    .first();

  if (!farm) {
    return jsonError(404, 'FARM_NOT_FOUND', 'Selected farm was not found.');
  }
  if (farm.farmer_id !== user.id) {
    return jsonError(403, 'FORBIDDEN', 'You can submit claims only for your own farms.');
  }

  const photoItems = [];
  for (const dir of DIRECTIONS) {
    const file = formData.get(`photo_${dir}`);
    const parsed = await readAndValidateJpegFile(file, `photo_${dir}`);
    if (parsed.error) {
      return jsonError(400, 'INVALID_PHOTO', parsed.error);
    }
    const hash = await sha256Hex(parsed.bytes);
    const evidenceId = crypto.randomUUID();
    photoItems.push({
      id: evidenceId,
      direction: dir,
      version: 1,
      sha256: hash,
      r2_key: buildClaimR2Key(id, dir, 1, evidenceId),
      mime_type: parsed.mimeType,
      size_bytes: parsed.sizeBytes,
      bytes: parsed.bytes
    });
  }

  const effectiveGpsSource = hasLat ? gpsSource || 'device' : null;
  const fingerprint = await sha256Hex(
    JSON.stringify({
      farmId,
      incidentDate,
      cause,
      description: description || null,
      lat,
      lng,
      gpsSource: effectiveGpsSource,
      accuracy,
      hashes: photoItems.map((p) => `${p.direction}:${p.sha256}`)
    })
  );

  const existing = await env.DB.prepare(
    `SELECT id, tracking_code, farm_id, farmer_id, incident_date, cause, description,
            lat, lng, gps_source, accuracy_m, status, request_fingerprint, created_at, updated_at
     FROM claims WHERE id = ?`
  )
    .bind(id)
    .first();

  if (existing) {
    if (existing.farmer_id !== user.id || existing.request_fingerprint !== fingerprint) {
      return jsonError(409, 'IDEMPOTENCY_CONFLICT', 'Claim UUID already exists with a different payload.');
    }
    const pairs = await loadClaimEvidencePairs(env.DB, existing.farm_id, existing.id, false);
    const checks = await loadClaimChecksMap(env.DB, existing.id);
    return jsonOk(
      {
        claim: {
          id: existing.id,
          tracking_code: existing.tracking_code,
          farm_id: existing.farm_id,
          incident_date: existing.incident_date,
          cause: existing.cause,
          description: existing.description,
          lat: existing.lat,
          lng: existing.lng,
          gps_source: existing.gps_source,
          accuracy_m: existing.accuracy_m,
          status: existing.status,
          created_at: existing.created_at,
          updated_at: existing.updated_at
        },
        evidence_pairs: pairs,
        checks,
        idempotent: true
      },
      200
    );
  }

  const trackingCode = makeTrackingCode(id);
  const nowIso = new Date().toISOString();
  let uploadedKeys = [];

  try {
    const r2Res = await putEvidenceObjectsToR2(env.EVIDENCE_BUCKET, photoItems);
    uploadedKeys = r2Res.uploadedKeys;

    const stmts = [
      env.DB.prepare(
        `INSERT INTO claims (
          id, tracking_code, farm_id, farmer_id, incident_date, cause, description,
          lat, lng, gps_source, accuracy_m, status, requested_directions, request_fingerprint,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', NULL, ?, ?, ?)`
      ).bind(
        id,
        trackingCode,
        farmId,
        user.id,
        incidentDate,
        cause,
        description || null,
        lat,
        lng,
        effectiveGpsSource,
        accuracy,
        fingerprint,
        nowIso,
        nowIso
      ),
      env.DB.prepare(
        `INSERT INTO claim_history (
          id, claim_id, actor_id, actor_role, action, from_status, to_status,
          requested_directions, remark, created_at
        ) VALUES (?, ?, ?, 'farmer', 'submitted', NULL, 'Submitted', NULL, ?, ?)`
      ).bind(crypto.randomUUID(), id, user.id, 'Claim submitted by farmer.', nowIso)
    ];

    for (const p of photoItems) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
        ).bind(
          p.id,
          farmId,
          id,
          p.direction,
          p.sha256,
          p.r2_key,
          p.mime_type,
          p.size_bytes,
          user.id,
          nowIso
        )
      );
    }

    await env.DB.batch(stmts);
  } catch {
    await cleanupR2Keys(env.EVIDENCE_BUCKET, uploadedKeys);
    return jsonError(500, 'PERSISTENCE_FAILED', 'Unable to save claim and evidence photos.');
  }

  // Supporting checks run independently and must never block claim persistence
  const locationCheck = evaluateLocationCheck(farm, {
    lat,
    lng,
    gps_source: effectiveGpsSource,
    accuracy_m: accuracy
  });
  const duplicateCheck = await evaluateDuplicateCheck(env.DB, farmId, id, user.id, photoItems);
  const weatherCheck = await fetchWeatherContext(
    farm,
    incidentDate,
    env.__FETCH_IMPL__ || fetch, cause
  );

  await upsertClaimCheck(env.DB, id, locationCheck);
  await upsertClaimCheck(env.DB, id, duplicateCheck);
  await upsertClaimCheck(env.DB, id, weatherCheck);

  const pairs = await loadClaimEvidencePairs(env.DB, farmId, id, false);
  const checks = await loadClaimChecksMap(env.DB, id);

  return jsonOk(
    {
      claim: {
        id,
        tracking_code: trackingCode,
        farm_id: farmId,
        incident_date: incidentDate,
        cause,
        description: description || null,
        lat,
        lng,
        gps_source: effectiveGpsSource,
        accuracy_m: accuracy,
        status: 'Submitted',
        created_at: nowIso,
        updated_at: nowIso
      },
      evidence_pairs: pairs,
      checks
    },
    201
  );
}

export async function handleReplaceEvidence(request, env, user, claimId) {
  if (user.role !== 'farmer') {
    return jsonError(403, 'FORBIDDEN', 'Only the claim owner farmer can upload replacement evidence.');
  }
  if (!isValidUuid(claimId)) {
    return jsonError(400, 'INVALID_ID', 'Valid claim UUID is required.');
  }

  const claim = await env.DB.prepare(
    'SELECT id, farm_id, farmer_id, status, requested_directions FROM claims WHERE id = ?'
  )
    .bind(claimId)
    .first();

  if (!claim) {
    return jsonError(404, 'NOT_FOUND', 'Claim not found.');
  }
  if (claim.farmer_id !== user.id) {
    return jsonError(403, 'FORBIDDEN', 'You do not have permission to modify this claim.');
  }
  if (claim.status !== 'Evidence requested') {
    return jsonError(
      409,
      'INVALID_STATE',
      'Replacement evidence can only be uploaded when status is Evidence requested.'
    );
  }

  const requestedDirs = parseJsonSafe(claim.requested_directions, []);
  if (!Array.isArray(requestedDirs) || requestedDirs.length === 0) {
    return jsonError(409, 'INVALID_STATE', 'No requested directions are recorded on this claim.');
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError(400, 'INVALID_FORM', 'Multipart form data is required.');
  }

  // Reject uploads for unrequested directions
  for (const dir of DIRECTIONS) {
    const file = formData.get(`photo_${dir}`);
    if (file && !requestedDirs.includes(dir)) {
      return jsonError(
        400,
        'UNREQUESTED_DIRECTION',
        `Direction ${dir} was not requested. Requested directions: ${requestedDirs.join(', ')}.`
      );
    }
  }

  const replacements = [];
  for (const dir of requestedDirs) {
    const file = formData.get(`photo_${dir}`);
    if (!file) continue;
    const parsed = await readAndValidateJpegFile(file, `photo_${dir}`);
    if (parsed.error) {
      return jsonError(400, 'INVALID_PHOTO', parsed.error);
    }
    const maxRow = await env.DB.prepare(
      'SELECT COALESCE(MAX(version), 0) AS max_ver FROM evidence WHERE claim_id = ? AND direction = ?'
    )
      .bind(claim.id, dir)
      .first();
    const nextVersion = Number(maxRow?.max_ver || 0) + 1;
    const evidenceId = crypto.randomUUID();
    const hash = await sha256Hex(parsed.bytes);

    replacements.push({
      id: evidenceId,
      direction: dir,
      version: nextVersion,
      sha256: hash,
      r2_key: buildClaimR2Key(claim.id, dir, nextVersion, evidenceId),
      mime_type: parsed.mimeType,
      size_bytes: parsed.sizeBytes,
      bytes: parsed.bytes
    });
  }

  if (replacements.length === 0) {
    return jsonError(
      400,
      'MISSING_PHOTO',
      `Upload at least one requested photo (${requestedDirs.join(', ')}).`
    );
  }

  const rawNote = formData.get('note');
  const noteText = rawNote ? String(rawNote).trim() : '';
  const replacedList = replacements.map((r) => `${r.direction} v${r.version}`).join(', ');
  const remark = noteText
    ? `Replaced ${replacedList}. Note: ${noteText}`
    : `Farmer uploaded replacement evidence for ${replacedList}.`;

  const nowIso = new Date().toISOString();
  let uploadedKeys = [];
  try {
    const r2Res = await putEvidenceObjectsToR2(env.EVIDENCE_BUCKET, replacements);
    uploadedKeys = r2Res.uploadedKeys;

    const stmts = [
      env.DB.prepare(
        `UPDATE claims
         SET status = 'Under review', requested_directions = NULL, updated_at = ?
         WHERE id = ?`
      ).bind(nowIso, claim.id),
      env.DB.prepare(
        `INSERT INTO claim_history (
          id, claim_id, actor_id, actor_role, action, from_status, to_status,
          requested_directions, remark, created_at
        ) VALUES (?, ?, ?, 'farmer', 'evidence_replaced', 'Evidence requested', 'Under review', ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        claim.id,
        user.id,
        JSON.stringify(replacements.map((r) => r.direction)),
        remark,
        nowIso
      ),
      env.DB.prepare(
        `UPDATE claim_checks
         SET state = 'stale',
             summary = 'Previous AI comparison is stale because claim evidence changed. Re-run with consent if needed.',
             updated_at = ?
         WHERE claim_id = ? AND check_type = 'ai'`
      ).bind(nowIso, claim.id),
      env.DB.prepare(
        `UPDATE claim_checks SET payload_json=json_remove(payload_json,'$.web'), consented_at=NULL,consented_by=NULL
         WHERE claim_id=? AND check_type='duplicate'`
      ).bind(claim.id)
    ];

    for (const r of replacements) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          r.id,
          claim.farm_id,
          claim.id,
          r.direction,
          r.version,
          r.sha256,
          r.r2_key,
          r.mime_type,
          r.size_bytes,
          user.id,
          nowIso
        )
      );
    }

    await env.DB.batch(stmts);
  } catch {
    await cleanupR2Keys(env.EVIDENCE_BUCKET, uploadedKeys);
    return jsonError(500, 'PERSISTENCE_FAILED', 'Unable to save replacement evidence.');
  }

  // Keep repeat flags on unchanged directions as well as the replacement views.
  const { results: latest } = await env.DB.prepare(
    `SELECT e.id,e.direction,e.sha256 FROM evidence e WHERE e.claim_id=? AND
       e.version=(SELECT MAX(v.version) FROM evidence v WHERE v.claim_id=e.claim_id AND v.direction=e.direction)`
  ).bind(claim.id).all();
  const dupCheck = await evaluateDuplicateCheck(
    env.DB,
    claim.farm_id,
    claim.id,
    user.id,
    latest
  );
  await upsertClaimCheck(env.DB, claim.id, dupCheck);

  return handleGetClaim(env, user, claim.id);
}

export async function handleReviewClaim(request, env, user, claimId) {
  if (user.role !== 'officer') {
    return jsonError(403, 'FORBIDDEN', 'Only officers can perform claim review actions.');
  }
  if (!isValidUuid(claimId)) {
    return jsonError(400, 'INVALID_ID', 'Valid claim UUID is required.');
  }

  const body = await parseJsonBody(request);
  if (!body) {
    return jsonError(400, 'INVALID_JSON', 'JSON request body is required.');
  }

  const nextStatus = String(body.status || '').trim();
  const remark = typeof body.remark === 'string' ? body.remark.trim() : '';

  if (!remark) {
    return jsonError(400, 'REMARK_REQUIRED', 'A non-empty remark is required for every officer action.');
  }
  if (!isValidClaimStatus(nextStatus)) {
    return jsonError(400, 'INVALID_STATUS', 'Invalid target workflow status.');
  }

  const claim = await env.DB.prepare('SELECT id, status FROM claims WHERE id = ?')
    .bind(claimId)
    .first();

  if (!claim) {
    return jsonError(404, 'NOT_FOUND', 'Claim not found.');
  }

  const allowedNext = ALLOWED_OFFICER_TRANSITIONS[claim.status] || [];
  if (!allowedNext.includes(nextStatus)) {
    return jsonError(
      409,
      'INVALID_TRANSITION',
      `Transition from "${claim.status}" to "${nextStatus}" is not permitted.`
    );
  }

  let requestedDirs = null;
  if (nextStatus === 'Evidence requested') {
    if (!Array.isArray(body.requested_directions) || body.requested_directions.length === 0) {
      return jsonError(
        400,
        'DIRECTIONS_REQUIRED',
        'Select at least one direction (North, East, South, West) when requesting evidence.'
      );
    }
    const deduped = [];
    for (const dir of body.requested_directions) {
      if (!isValidDirection(dir)) {
        return jsonError(400, 'INVALID_DIRECTION', `Invalid direction: ${dir}`);
      }
      if (!deduped.includes(dir)) deduped.push(dir);
    }
    requestedDirs = deduped;
  }

  const actionMap = {
    'Submitted->Under review': 'start_review',
    'Under review->Evidence requested': 'request_evidence',
    'Under review->Inspection required': 'request_inspection',
    'Under review->Approval recommended': 'recommend_approval',
    'Inspection required->Under review': 'inspection_completed'
  };
  const action = actionMap[`${claim.status}->${nextStatus}`] || 'review_action';
  const nowIso = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare(
      'UPDATE claims SET status = ?, requested_directions = ?, updated_at = ? WHERE id = ?'
    ).bind(nextStatus, requestedDirs ? JSON.stringify(requestedDirs) : null, nowIso, claim.id),
    env.DB.prepare(
      `INSERT INTO claim_history (
        id, claim_id, actor_id, actor_role, action, from_status, to_status,
        requested_directions, remark, created_at
      ) VALUES (?, ?, ?, 'officer', ?, ?, ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      claim.id,
      user.id,
      action,
      claim.status,
      nextStatus,
      requestedDirs ? JSON.stringify(requestedDirs) : null,
      remark,
      nowIso
    )
  ]);

  return handleGetClaim(env, user, claim.id);
}

export async function handleRetryWeather(env, user, claimId) {
  if (!isValidUuid(claimId)) {
    return jsonError(400, 'INVALID_ID', 'Valid claim UUID is required.');
  }

  const row = await env.DB.prepare(
    `SELECT c.id, c.farmer_id, c.incident_date, c.cause, f.lat, f.lng
     FROM claims c JOIN farms f ON f.id = c.farm_id
     WHERE c.id = ?`
  )
    .bind(claimId)
    .first();

  if (!row) {
    return jsonError(404, 'NOT_FOUND', 'Claim not found.');
  }
  if (user.role === 'farmer' && row.farmer_id !== user.id) {
    return jsonError(403, 'FORBIDDEN', 'You do not have permission to access this claim.');
  }

  const weatherCheck = await fetchWeatherContext(
    { lat: row.lat, lng: row.lng },
    row.incident_date,
    env.__FETCH_IMPL__ || fetch, row.cause
  );
  await upsertClaimCheck(env.DB, row.id, weatherCheck);

  return jsonOk({ check: weatherCheck });
}

export async function handleAnalyzeClaim(request, env, user, claimId) {
  if (user.role !== 'officer') {
    return jsonError(403, 'FORBIDDEN', 'Only officers can trigger optional AI comparison.');
  }
  if (!isValidUuid(claimId)) {
    return jsonError(400, 'INVALID_ID', 'Valid claim UUID is required.');
  }

  const body = await parseJsonBody(request);
  if (!body || body.consent !== true) {
    return jsonError(
      400,
      'CONSENT_REQUIRED',
      'Explicit consent (consent: true) is required before running optional AI comparison.'
    );
  }

  const row = await env.DB.prepare(
    `SELECT c.id, c.farm_id, c.cause, c.description, f.crop
     FROM claims c JOIN farms f ON f.id = c.farm_id
     WHERE c.id = ?`
  )
    .bind(claimId)
    .first();

  if (!row) {
    return jsonError(404, 'NOT_FOUND', 'Claim not found.');
  }

  const provider = comparisonProvider(env);
  if ((body.provider ?? 'DeepSeek') !== provider) {
    return jsonError(409, 'PROVIDER_CHANGED', 'Reload to confirm the current AI provider before sharing photos.');
  }
  const pairs = await loadClaimEvidencePairs(env.DB, row.farm_id, row.id, true);
  const evidenceCount = DIRECTIONS.reduce((sum, dir) => sum + pairs[dir].versions.length, 0);
  const consentedAt = new Date().toISOString();
  const previous = (await loadClaimChecksMap(env.DB, row.id)).ai;
  if (previous.state === 'available' && previous.payload?.evidenceCount === evidenceCount &&
      previous.payload.observations?.cause_match && previous.payload.provider===provider) {
    return jsonOk({ check: previous });
  }
  const gemini = provider === 'Gemini';
  const aiCheck = await runPhotoComparison({
    provider,
    apiKey: gemini ? env.GEMINI_API_KEY : env.DEEPSEEK_API_KEY,
    crop: row.crop,
    cause: row.cause,
    pairs,
    bucket: env.EVIDENCE_BUCKET,
    fetchImpl: (gemini ? env.__GEMINI_FETCH__ : env.__DEEPSEEK_FETCH__) || fetch
  });

  aiCheck.payload.evidenceCount = evidenceCount;
  aiCheck.payload.provider = provider;
  if (aiCheck.state==='available') {
    aiCheck.payload.notes_match = compareNotes(row.description,aiCheck.payload.observations);
  }
  const written = await upsertClaimCheck(env.DB, row.id, aiCheck, {
    userId: user.id,
    consentedAt, evidenceCount
  });
  if (!written.meta.changes) return jsonError(409, 'EVIDENCE_CHANGED', 'Photos changed. Reload before comparing again.');

  return jsonOk({ check: aiCheck });
}

export async function handleWebSearch(request,env,user,claimId) {
  if (user.role!=='officer') return jsonError(403,'FORBIDDEN','Only officers can search for public matches.');
  if (!isValidUuid(claimId)) return jsonError(400,'INVALID_ID','Valid claim UUID required.');
  const body = await parseJsonBody(request);
  if (body?.consent!==true || !body.provider) {
    return jsonError(400,'CONSENT_REQUIRED','Confirm the provider and permission to share the latest damage photos.');
  }
  const row = await env.DB.prepare('SELECT farm_id FROM claims WHERE id=?').bind(claimId).first();
  if (!row) return jsonError(404,'NOT_FOUND','Claim not found.');
  const provider = webProvider(env);
  if (!provider) return jsonError(503,'NOT_CONFIGURED','Web search is not connected.');
  if (body.provider!==provider) return jsonError(409,'PROVIDER_CHANGED','Reload to confirm the web search provider.');
  const pairs = await loadClaimEvidencePairs(env.DB,row.farm_id,claimId,true);
  const count = DIRECTIONS.reduce((total,dir)=>total+pairs[dir].versions.length,0);
  const prior = (await loadClaimChecksMap(env.DB,claimId,true)).duplicate.payload.web;
  const current = prior?.evidenceCount===count && prior.provider===provider ? prior : null;
  if (current && !current.incomplete) return jsonOk({web:current});
  const consentedAt = new Date().toISOString();
  const web = {...await searchWeb(pairs,env,current),evidenceCount:count};
  const saved = await env.DB.prepare(
    `UPDATE claim_checks SET payload_json=json_set(payload_json,'$.web',json(?)),
      consented_by=?, consented_at=?, updated_at=?
      WHERE claim_id=? AND check_type='duplicate' AND (SELECT COUNT(*) FROM evidence WHERE claim_id=?)=?`
  ).bind(JSON.stringify(web),user.id,consentedAt,web.checked_at,claimId,claimId,count).run();
  if (!saved.meta.changes) return jsonError(409,'EVIDENCE_CHANGED','Reload before checking the latest photos.');
  return jsonOk({web});
}
