import { DIRECTIONS } from '../../shared/constants.js';
import { sha256Hex } from '../lib/crypto.js';
import {
  buildReferenceR2Key,
  cleanupR2Keys,
  putEvidenceObjectsToR2,
  sanitizeEvidenceRow
} from '../lib/evidence.js';
import { jsonError, jsonOk } from '../lib/http.js';
import {
  isValidAreaAcres,
  isValidGpsSource,
  isValidLatitude,
  isValidLongitude,
  isValidUuid,
  parseNumber,
  readAndValidateJpegFile
} from '../lib/validation.js';

export async function handleListFarms(env, user) {
  if (user.role !== 'farmer') {
    return jsonError(403, 'FORBIDDEN', 'Only farmers can list their registered farms.');
  }

  const { results } = await env.DB.prepare(
    `SELECT f.id, f.name, f.village, f.crop, f.area_acres, f.lat, f.lng,
            f.gps_source, f.policy_ref, f.created_at,
            (SELECT COUNT(*) FROM claims c WHERE c.farm_id = f.id) AS claim_count
     FROM farms f
     WHERE f.farmer_id = ?
     ORDER BY f.created_at DESC`
  )
    .bind(user.id)
    .all();

  return jsonOk({ farms: results || [] });
}

export async function handleGetFarm(env, user, farmId) {
  if (!isValidUuid(farmId)) {
    return jsonError(400, 'INVALID_ID', 'Valid farm UUID is required.');
  }

  const farm = await env.DB.prepare(
    `SELECT id, farmer_id, name, village, crop, area_acres, lat, lng, gps_source, policy_ref, created_at
     FROM farms WHERE id = ?`
  )
    .bind(farmId)
    .first();

  if (!farm) {
    return jsonError(404, 'NOT_FOUND', 'Farm not found.');
  }

  if (user.role !== 'farmer' || farm.farmer_id !== user.id) {
    return jsonError(403, 'FORBIDDEN', 'You do not have permission to view this farm.');
  }

  const { results: evidenceRows } = await env.DB.prepare(
    `SELECT id, farm_id, claim_id, direction, version, mime_type, size_bytes, created_at
     FROM evidence
     WHERE farm_id = ? AND claim_id IS NULL
     ORDER BY CASE direction WHEN 'North' THEN 1 WHEN 'East' THEN 2 WHEN 'South' THEN 3 ELSE 4 END`
  )
    .bind(farm.id)
    .all();

  return jsonOk({
    farm: {
      id: farm.id,
      name: farm.name,
      village: farm.village,
      crop: farm.crop,
      area_acres: farm.area_acres,
      lat: farm.lat,
      lng: farm.lng,
      gps_source: farm.gps_source,
      policy_ref: farm.policy_ref,
      created_at: farm.created_at
    },
    reference_photos: (evidenceRows || []).map(sanitizeEvidenceRow)
  });
}

export async function handleCreateFarm(request, env, user) {
  if (user.role !== 'farmer') {
    return jsonError(403, 'FORBIDDEN', 'Only farmers can register farms.');
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError(400, 'INVALID_FORM', 'Multipart form data is required.');
  }

  const id = String(formData.get('id') || '').trim();
  const name = String(formData.get('name') || '').trim();
  const village = String(formData.get('village') || '').trim();
  const crop = String(formData.get('crop') || '').trim();
  const area = parseNumber(formData.get('area'));
  const lat = parseNumber(formData.get('lat'));
  const lng = parseNumber(formData.get('lng'));
  const gpsSource = String(formData.get('gps_source') || '').trim();
  const rawPolicy = formData.get('policy');
  const policyRef = rawPolicy ? String(rawPolicy).trim() : null;

  if (!isValidUuid(id)) {
    return jsonError(400, 'INVALID_ID', 'A valid UUID v4 request id is required.');
  }
  if (!name || name.length > 120) {
    return jsonError(400, 'INVALID_NAME', 'Farm name is required (max 120 characters).');
  }
  if (!village || village.length > 120) {
    return jsonError(400, 'INVALID_VILLAGE', 'Village is required (max 120 characters).');
  }
  if (!crop || crop.length > 80) {
    return jsonError(400, 'INVALID_CROP', 'Crop is required (max 80 characters).');
  }
  if (!isValidAreaAcres(area)) {
    return jsonError(400, 'INVALID_AREA', 'Area must be between 0.01 and 10,000 acres.');
  }
  if (!isValidLatitude(lat) || !isValidLongitude(lng)) {
    return jsonError(400, 'INVALID_COORDINATES', 'Valid farm latitude and longitude are required.');
  }
  if (!isValidGpsSource(gpsSource)) {
    return jsonError(400, 'INVALID_GPS_SOURCE', 'gps_source must be device or manual.');
  }

  const photoItems = [];
  const seenHashes = new Set();

  for (const dir of DIRECTIONS) {
    const file = formData.get(`photo_${dir}`);
    const parsed = await readAndValidateJpegFile(file, `photo_${dir}`);
    if (parsed.error) {
      return jsonError(400, 'INVALID_PHOTO', parsed.error);
    }
    const hash = await sha256Hex(parsed.bytes);
    if (seenHashes.has(hash)) {
      return jsonError(
        400,
        'DUPLICATE_REFERENCE_PHOTO',
        'All four reference photos (North, East, South, West) must be distinct files.'
      );
    }
    seenHashes.add(hash);

    const evidenceId = crypto.randomUUID();
    photoItems.push({
      id: evidenceId,
      direction: dir,
      version: 1,
      sha256: hash,
      r2_key: buildReferenceR2Key(id, dir, evidenceId),
      mime_type: parsed.mimeType,
      size_bytes: parsed.sizeBytes,
      bytes: parsed.bytes
    });
  }

  const fingerprint = await sha256Hex(
    JSON.stringify({
      name,
      village,
      crop,
      area,
      lat,
      lng,
      gpsSource,
      policyRef: policyRef || null,
      hashes: photoItems.map((p) => `${p.direction}:${p.sha256}`)
    })
  );

  const existing = await env.DB.prepare(
    `SELECT id, farmer_id, name, village, crop, area_acres, lat, lng, gps_source, policy_ref, request_fingerprint, created_at
     FROM farms WHERE id = ?`
  )
    .bind(id)
    .first();

  if (existing) {
    if (existing.farmer_id !== user.id || existing.request_fingerprint !== fingerprint) {
      return jsonError(409, 'IDEMPOTENCY_CONFLICT', 'Farm UUID already exists with a different payload.');
    }
    const { results: existingPhotos } = await env.DB.prepare(
      `SELECT id, farm_id, claim_id, direction, version, mime_type, size_bytes, created_at
       FROM evidence WHERE farm_id = ? AND claim_id IS NULL
       ORDER BY CASE direction WHEN 'North' THEN 1 WHEN 'East' THEN 2 WHEN 'South' THEN 3 ELSE 4 END`
    )
      .bind(existing.id)
      .all();

    return jsonOk(
      {
        farm: {
          id: existing.id,
          name: existing.name,
          village: existing.village,
          crop: existing.crop,
          area_acres: existing.area_acres,
          lat: existing.lat,
          lng: existing.lng,
          gps_source: existing.gps_source,
          policy_ref: existing.policy_ref,
          created_at: existing.created_at
        },
        reference_photos: (existingPhotos || []).map(sanitizeEvidenceRow),
        idempotent: true
      },
      200
    );
  }

  const nowIso = new Date().toISOString();
  let uploadedKeys = [];
  try {
    const r2Res = await putEvidenceObjectsToR2(env.EVIDENCE_BUCKET, photoItems);
    uploadedKeys = r2Res.uploadedKeys;

    const stmts = [
      env.DB.prepare(
        `INSERT INTO farms (id, farmer_id, name, village, crop, area_acres, lat, lng, gps_source, policy_ref, request_fingerprint, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id,
        user.id,
        name,
        village,
        crop,
        area,
        lat,
        lng,
        gpsSource,
        policyRef || null,
        fingerprint,
        nowIso
      )
    ];

    for (const p of photoItems) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO evidence (id, farm_id, claim_id, direction, version, sha256, r2_key, mime_type, size_bytes, uploaded_by, created_at)
           VALUES (?, ?, NULL, ?, 1, ?, ?, ?, ?, ?, ?)`
        ).bind(p.id, id, p.direction, p.sha256, p.r2_key, p.mime_type, p.size_bytes, user.id, nowIso)
      );
    }

    await env.DB.batch(stmts);
  } catch {
    await cleanupR2Keys(env.EVIDENCE_BUCKET, uploadedKeys);
    return jsonError(500, 'PERSISTENCE_FAILED', 'Unable to save farm and reference photos.');
  }

  return jsonOk(
    {
      farm: {
        id,
        name,
        village,
        crop,
        area_acres: area,
        lat,
        lng,
        gps_source: gpsSource,
        policy_ref: policyRef || null,
        created_at: nowIso
      },
      reference_photos: photoItems.map((p) =>
        sanitizeEvidenceRow({
          id: p.id,
          farm_id: id,
          claim_id: null,
          direction: p.direction,
          version: 1,
          mime_type: p.mime_type,
          size_bytes: p.size_bytes,
          created_at: nowIso
        })
      )
    },
    201
  );
}
