import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildClaimFormData,
  buildFarmFormData,
  createTestHarness,
  makeJpegBlob
} from './helpers/test-env.js';

describe('Farms, Claims, Private R2 Evidence & Officer Review Workflow', () => {
  let h;

  beforeEach(async () => {
    h = await createTestHarness();
  });

  afterEach(async () => {
    await h.dispose();
  });

  it('validates farm area bounds, distinct photos, non-JPEG rejection, and 2 MiB size limit', async () => {
    const cookie = await h.loginAs(h.users.farmerA);

    // Area out of range
    const badArea = await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: buildFarmFormData(crypto.randomUUID(), { area: 0.005 })
    });
    expect(badArea.status).toBe(400);

    // Duplicate identical photo across two directions
    const dupPhoto = makeJpegBlob('same-file');
    const dupRes = await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: buildFarmFormData(crypto.randomUUID(), {
        photo_North: dupPhoto,
        photo_East: dupPhoto
      })
    });
    expect(dupRes.status).toBe(400);
    expect((await dupRes.json()).error.code).toBe('DUPLICATE_REFERENCE_PHOTO');

    // Non-JPEG file
    const svgFile = new File(['<svg></svg>'], 'bad.jpg', { type: 'image/jpeg' });
    const badMime = await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: buildFarmFormData(crypto.randomUUID(), { photo_West: svgFile })
    });
    expect(badMime.status).toBe(400);

    // Oversized > 2 MiB file
    const bigFile = makeJpegBlob('too-big', 2 * 1024 * 1024 + 100);
    const tooBig = await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: buildFarmFormData(crypto.randomUUID(), { photo_South: bigFile })
    });
    expect(tooBig.status).toBe(400);
  });

  it('persists farm with claim_id=null, enforces UUID idempotency, and isolates Farmer A from Farmer B', async () => {
    const cookieA = await h.loginAs(h.users.farmerA);
    const cookieB = await h.loginAs(h.users.farmerB);
    const farmId = crypto.randomUUID();
    const fd = buildFarmFormData(farmId);

    const createRes = await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: fd
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.reference_photos).toHaveLength(4);
    expect(JSON.stringify(created)).not.toContain('r2_key');
    expect(JSON.stringify(created)).not.toContain('farms/');

    // Verify D1 evidence rows have claim_id IS NULL
    const refRows = await h.db
      .prepare('SELECT id, claim_id FROM evidence WHERE farm_id = ?')
      .bind(farmId)
      .all();
    expect(refRows.results).toHaveLength(4);
    for (const r of refRows.results) {
      expect(r.claim_id).toBeNull();
    }

    // Retry with same UUID returns original receipt without duplicating rows
    const retryRes = await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: fd
    });
    expect(retryRes.status).toBe(200);
    expect((await retryRes.json()).idempotent).toBe(true);

    // Same UUID with conflicting payload returns 409
    const conflictRes = await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildFarmFormData(farmId, { name: 'Changed Name' })
    });
    expect(conflictRes.status).toBe(409);

    // Farmer B cannot read Farmer A's farm or evidence bytes
    const bFarmRes = await h.callApi(`/api/farms/${farmId}`, { headers: { Cookie: cookieB } });
    expect(bFarmRes.status).toBe(403);

    const evId = created.reference_photos[0].id;
    const bImgRes = await h.callApi(`/api/evidence/${evId}`, { headers: { Cookie: cookieB } });
    expect(bImgRes.status).toBe(403);

    // Farmer A CAN stream their own evidence bytes
    const aImgRes = await h.callApi(`/api/evidence/${evId}`, { headers: { Cookie: cookieA } });
    expect(aImgRes.status).toBe(200);
    expect(aImgRes.headers.get('Content-Type')).toBe('image/jpeg');
  });

  it('blocks future incident date, missing photo, supports idempotent claim retry, and runs full officer + replacement lifecycle', async () => {
    const cookieA = await h.loginAs(h.users.farmerA);
    const cookieB = await h.loginAs(h.users.farmerB);
    const officerCookie = await h.loginAs(h.users.officer);

    const farmId = crypto.randomUUID();
    await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildFarmFormData(farmId)
    });

    // Future date blocked
    const futureRes = await h.callApi('/api/claims', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildClaimFormData(crypto.randomUUID(), farmId, { incident_date: '2099-01-01' })
    });
    expect(futureRes.status).toBe(400);
    expect((await futureRes.json()).error.code).toBe('INVALID_INCIDENT_DATE');

    // Missing photo blocked
    const missingPhotoRes = await h.callApi('/api/claims', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildClaimFormData(crypto.randomUUID(), farmId, { photo_East: null })
    });
    expect(missingPhotoRes.status).toBe(400);

    // Valid claim submission + idempotent retry twice
    const claimId = crypto.randomUUID();
    const claimFd = buildClaimFormData(claimId, farmId, {
      lat: 19.8763,
      lng: 75.3434,
      gps_source: 'device',
      accuracy: 12
    });
    const sub1 = await h.callApi('/api/claims', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: claimFd
    });
    expect(sub1.status).toBe(201);
    const body1 = await sub1.json();
    expect(body1.claim.status).toBe('Submitted');
    expect(body1.claim.tracking_code).toMatch(/^FP-[A-F0-9]{8}$/);

    const sub2 = await h.callApi('/api/claims', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: claimFd
    });
    expect(sub2.status).toBe(200);
    const body2 = await sub2.json();
    expect(body2.claim.tracking_code).toBe(body1.claim.tracking_code);

    const claimCount = await h.db.prepare('SELECT COUNT(*) AS cnt FROM claims').first();
    expect(claimCount.cnt).toBe(1);

    // Farmer B cannot read Farmer A's claim
    expect((await h.callApi(`/api/claims/${claimId}`, { headers: { Cookie: cookieB } })).status).toBe(403);

    // Officer cannot jump straight from Submitted -> Approval recommended
    const skipRes = await h.callApi(`/api/claims/${claimId}/review`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Approval recommended', remark: 'Skipping' })
    });
    expect(skipRes.status).toBe(409);

    // Officer cannot act without non-empty remark
    const noRemarkRes = await h.callApi(`/api/claims/${claimId}/review`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Under review', remark: '   ' })
    });
    expect(noRemarkRes.status).toBe(400);

    // Officer starts review
    const startRes = await h.callApi(`/api/claims/${claimId}/review`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Under review', remark: 'Opening evidence pairs.' })
    });
    expect(startRes.status).toBe(200);
    expect((await startRes.json()).claim.status).toBe('Under review');

    // Officer requests East photo
    const reqEvRes = await h.callApi(`/api/claims/${claimId}/review`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'Evidence requested',
        requested_directions: ['East'],
        remark: 'East view is blurry; please retake showing the boundary tree.'
      })
    });
    expect(reqEvRes.status).toBe(200);
    expect((await reqEvRes.json()).claim.status).toBe('Evidence requested');

    // Farmer cannot upload unrequested North direction
    const badDirFd = new FormData();
    badDirFd.set('photo_North', makeJpegBlob('wrong-dir'));
    const badDirRes = await h.callApi(`/api/claims/${claimId}/evidence`, {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: badDirFd
    });
    expect(badDirRes.status).toBe(400);

    // Farmer replaces East; v1 East stays accessible and claim returns to Under review
    const oldEastId = body1.evidence_pairs.East.latest.id;
    const northIdBefore = body1.evidence_pairs.North.latest.id;
    const southIdBefore = body1.evidence_pairs.South.latest.id;
    const westIdBefore = body1.evidence_pairs.West.latest.id;

    const replaceFd = new FormData();
    replaceFd.set('photo_East', makeJpegBlob('clear-east-v2'));
    const replaceRes = await h.callApi(`/api/claims/${claimId}/evidence`, {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: replaceFd
    });
    expect(replaceRes.status).toBe(200);
    const replaced = await replaceRes.json();
    expect(replaced.claim.status).toBe('Under review');
    expect(replaced.evidence_pairs.East.versions).toHaveLength(2);
    expect(replaced.evidence_pairs.East.latest.version).toBe(2);
    // Other directions remain completely unchanged
    expect(replaced.evidence_pairs.North.versions).toHaveLength(1);
    expect(replaced.evidence_pairs.North.latest.id).toBe(northIdBefore);
    expect(replaced.evidence_pairs.South.versions).toHaveLength(1);
    expect(replaced.evidence_pairs.South.latest.id).toBe(southIdBefore);
    expect(replaced.evidence_pairs.West.versions).toHaveLength(1);
    expect(replaced.evidence_pairs.West.latest.id).toBe(westIdBefore);

    // Old East v1 is still readable via /api/evidence/{id} for Farmer A & Officer, denied for Farmer B
    const oldImgRes = await h.callApi(`/api/evidence/${oldEastId}`, {
      headers: { Cookie: officerCookie }
    });
    expect(oldImgRes.status).toBe(200);
    const newEastId = replaced.evidence_pairs.East.latest.id;
    expect(
      (await h.callApi(`/api/evidence/${oldEastId}`, { headers: { Cookie: cookieB } })).status
    ).toBe(403);
    expect(
      (await h.callApi(`/api/evidence/${newEastId}`, { headers: { Cookie: cookieB } })).status
    ).toBe(403);

    // Officer recommends approval
    const recRes = await h.callApi(`/api/claims/${claimId}/review`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'Approval recommended',
        remark: 'All four pairs match fixed landmarks and storm damage is visible.'
      })
    });
    expect(recRes.status).toBe(200);
    const finalClaim = await recRes.json();
    expect(finalClaim.claim.status).toBe('Approval recommended');
    expect(finalClaim.history.length).toBe(5);
  });

  it('rolls back partial R2 objects on mid-upload failure without corrupting D1', async () => {
    const cookieA = await h.loginAs(h.users.farmerA);
    const farmId = crypto.randomUUID();

    // Inject failing R2 put on 3rd photo via env.EVIDENCE_BUCKET wrapper
    const realBucket = h.env.EVIDENCE_BUCKET;
    let putCount = 0;
    h.env.EVIDENCE_BUCKET = {
      get: (...args) => realBucket.get(...args),
      delete: (...args) => realBucket.delete(...args),
      list: (...args) => realBucket.list(...args),
      put: async (...args) => {
        putCount += 1;
        if (putCount === 3) {
          throw new Error('Simulated R2 outage mid-batch');
        }
        return realBucket.put(...args);
      }
    };

    const failRes = await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildFarmFormData(farmId)
    });
    expect(failRes.status).toBe(500);
    const failBody = await failRes.json();
    expect(failBody.error.code).toBe('PERSISTENCE_FAILED');
    // Never leak internal error messages
    expect(JSON.stringify(failBody)).not.toContain('Simulated R2 outage');

    // Verify 0 orphan R2 objects and 0 farm/evidence rows in D1
    const r2List = await h.bucket.list();
    expect(r2List.objects).toHaveLength(0);
    const farmCount = await h.db.prepare('SELECT COUNT(*) AS cnt FROM farms').first();
    const evCount = await h.db.prepare('SELECT COUNT(*) AS cnt FROM evidence').first();
    expect(farmCount.cnt).toBe(0);
    expect(evCount.cnt).toBe(0);
  });
});
