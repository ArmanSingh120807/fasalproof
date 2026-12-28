import { jsonError } from './http.js';

export function buildReferenceR2Key(farmId, direction, evidenceId) {
  return `farms/${farmId}/ref/${direction}/v1-${evidenceId}.jpg`;
}

export function buildClaimR2Key(claimId, direction, version, evidenceId) {
  return `claims/${claimId}/${direction}/v${version}-${evidenceId}.jpg`;
}

export function sanitizeEvidenceRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    farm_id: row.farm_id,
    claim_id: row.claim_id ?? null,
    direction: row.direction,
    version: row.version,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
    created_at: row.created_at,
    url: `/api/evidence/${row.id}`
  };
}

export async function putEvidenceObjectsToR2(bucket, items) {
  const uploadedKeys = [];
  try {
    for (const item of items) {
      await bucket.put(item.r2_key, item.bytes, {
        httpMetadata: { contentType: item.mime_type }
      });
      uploadedKeys.push(item.r2_key);
    }
    return { uploadedKeys };
  } catch (err) {
    await cleanupR2Keys(bucket, uploadedKeys);
    throw err;
  }
}

export async function cleanupR2Keys(bucket, keys) {
  for (const key of keys) {
    try {
      await bucket.delete(key);
    } catch {
      // Best-effort rollback cleanup
    }
  }
}

export async function handleGetEvidence(request, env, user, evidenceId) {
  const row = await env.DB.prepare(
    `SELECT e.id, e.farm_id, e.claim_id, e.r2_key, e.mime_type, e.size_bytes,
            f.farmer_id AS farm_farmer_id,
            c.farmer_id AS claim_farmer_id
     FROM evidence e
     JOIN farms f ON f.id = e.farm_id
     LEFT JOIN claims c ON c.id = e.claim_id
     WHERE e.id = ?`
  )
    .bind(evidenceId)
    .first();

  if (!row) {
    return jsonError(404, 'NOT_FOUND', 'Evidence not found.');
  }

  const ownerId = row.claim_farmer_id || row.farm_farmer_id;
  if (user.role === 'farmer' && ownerId !== user.id) {
    return jsonError(403, 'FORBIDDEN', 'You do not have permission to view this evidence.');
  }
  if (user.role !== 'farmer' && user.role !== 'officer') {
    return jsonError(403, 'FORBIDDEN', 'Access denied.');
  }

  const object = await env.EVIDENCE_BUCKET.get(row.r2_key);
  if (!object) {
    return jsonError(404, 'NOT_FOUND', 'Evidence object unavailable.');
  }

  return new Response(object.body, {
    status: 200,
    headers: {
      'Content-Type': row.mime_type || 'image/jpeg',
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `inline; filename="evidence-${row.id}.jpg"`
    }
  });
}
