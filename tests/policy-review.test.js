import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { extractFields } from '../frontend/src/lib/policy.js';
import { planReview, reviewOrder } from '../worker/lib/review.js';
import { sampleHashes } from '../worker/lib/sample-hashes.js';
import { samplePin } from '../frontend/src/lib/presentation.js';
import { sha256Hex } from '../worker/lib/crypto.js';
import { DIRECTIONS, MAX_IMAGE_BYTES } from '../shared/constants.js';
import { buildFarmFormData, buildClaimFormData, createTestHarness } from './helpers/test-env.js';

const pdf = readFileSync('frontend/public/fasalproof-sample.pdf');

it('reads the actual sample and leaves conflicting crops for manual entry', async () => {
  const {getDocument} = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({data:new Uint8Array(pdf),verbosity:0});
  try {
    const page = await (await task.promise).getPage(1);
    const fields = extractFields((await page.getTextContent()).items.map(item=>item.str));
    expect(fields).toEqual({policy:'DEMO-FP-2026-041',name:'Sunrise Farm',village:'Kharifpur',
      season:'Rabi 2026-27',plot:'42/B',crop:'Wheat',area:'3.20',lat:samplePin.lat.toFixed(6),lng:samplePin.lng.toFixed(6)});
    expect(extractFields(['Crop: Corn', 'Crop: Rice','Area (ha)','1'])).toEqual({area:'2.47'});
  } finally { await task.destroy(); }
});

it('rates five evidence criteria independently of workflow and AI availability', () => {
  const claim = {status:'Submitted',has_pdf:1,has_pin:1,reference_count:4,report_count:4};
  const checks = {weather:'available',duplicate:'none_found',location:'approximate',ai:'unavailable'};
  expect(planReview(claim,checks).rating.score).toBe(5);
  const flagged = planReview({...claim,has_pin:0},{...checks,duplicate:'flagged'});
  expect(flagged.rating.score).toBe(3);
  expect(flagged.reasons).toContain('Compare repeated files');
  expect(claim.status).toBe('Submitted');
});

it('submits all eight presentation JPEGs and labels the officer queue and detail consistently',async () => {
  const h = await createTestHarness();
  try {
    const farmer = await h.loginAs(h.users.farmerA);
    const officer = await h.loginAs(h.users.officer);
    const id = crypto.randomUUID(), claim = crypto.randomUUID();
    const pin = {...samplePin,gps_source:'manual'};
    const farm = buildFarmFormData(id,pin);
    farm.set('policy_pdf',new File([pdf],'demo.pdf',{type:'application/pdf'}));
    const report = buildClaimFormData(claim,id,pin);
    const hashes = new Set();
    for (const [kind,fd] of [['reference',farm],['damage',report]]) {
      for (const dir of DIRECTIONS) {
        const bytes = readFileSync('frontend/public/demo/'+kind+'-'+dir.toLowerCase()+'.jpg');
        expect(bytes.length).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
        hashes.add(await sha256Hex(bytes));
        fd.set('photo_'+dir,new File([bytes],dir+'.jpg',{type:'image/jpeg'}));
      }
    }
    expect(hashes.size).toBe(8);
    expect(hashes).toEqual(new Set(sampleHashes));
    for (const [path,body] of [['farms',farm],['claims',report]]) {
      expect((await h.callApi('/api/'+path,{method:'POST',headers:{Cookie:farmer},body})).status).toBe(201);
    }
    const get = async path => (await h.callApi(path,{headers:{Cookie:officer}})).json();
    const result = await get('/api/claims/'+claim);
    expect(result.checks.location.state).toBe('approximate');
    expect(result.claim.review.demoPhotos).toBe(true);
    expect(result.claim.review.rating.score).toBe(4);
    const queue = await get('/api/claims?view=officer&status=Submitted&q='+result.claim.tracking_code);
    expect(queue.claims[0].review).toEqual(result.claim.review);
  } finally { await h.dispose(); }
});

it('ranks follow-ups and evidence issues while keeping all states accessible', () => {
  const now = Date.now();
  const entry = (status, checks, age=0) => {
    const claim = {status,created_at:new Date(now-age).toISOString()};
    return { ...claim, review:planReview(claim, checks, now) };
  };
  const rows = [entry('Approval recommended',{}),entry('Submitted',{ai:'unavailable'}),
    entry('Evidence requested',{duplicate:'flagged'}),entry('Submitted',{location:'outside_range'}),
    entry('Under review',{},86400000),entry('Inspection required',{})];
  expect(rows.sort(reviewOrder).map(c=>c.review.rank)).toEqual([0,0,1,2,3,4]);
  expect(rows[0].status).toBe('Under review');
});

it('keeps PDFs private and version-safe, and exposes a review plan only to officers', async () => {
  const h = await createTestHarness();
  try {
    const farmer = await h.loginAs(h.users.farmerA);
    const other = await h.loginAs(h.users.farmerB);
    const officer = await h.loginAs(h.users.officer);
    const id = crypto.randomUUID();
    const url = '/api/farms/'+id+'/policy';
    const fetchAs = (path,Cookie,body) => h.callApi(path,{headers:{Cookie}, method:body?'POST':'GET',body});
    const form = buildFarmFormData(id,{policy:'DEMO-FP-2026-041'});
    form.set('policy_pdf',new File(['invalid'],'bad.pdf',{type:'application/pdf'}));
    expect((await fetchAs('/api/farms', farmer, form)).status).toBe(400);
    form.set('policy_pdf',new File([pdf],'test.pdf',{type:'application/pdf'}));
    form.set('plot','42/B');
    expect((await fetchAs('/api/farms',farmer,form)).status).toBe(201);
    expect((await fetchAs('/api/farms',farmer,form)).status).toBe(200);
    form.set('plot','different');
    expect((await fetchAs('/api/farms',farmer,form)).status).toBe(409);
    expect((await h.callApi(url)).status).toBe(401);
    expect((await fetchAs(url,other)).status).toBe(404);
    expect((await fetchAs(url,officer)).status).toBe(404);
    expect(Buffer.from(await (await fetchAs(url,farmer)).arrayBuffer()).equals(pdf)).toBe(true);
    const claim = crypto.randomUUID();
    expect((await fetchAs('/api/claims',farmer,buildClaimFormData(claim,id))).status).toBe(201);
    expect((await fetchAs(url,officer)).status).toBe(200);
    const detail = await (await fetchAs('/api/claims/'+claim,officer)).json();
    expect(detail.claim.farm.policy_document.plot).toBe('42/B');
    expect(JSON.stringify(detail)).not.toContain('r2_key');
    expect((await (await fetchAs('/api/claims?view=officer',officer)).json()).claims[0].review).toEqual(detail.claim.review);
    expect((await (await fetchAs('/api/claims',farmer)).json()).claims[0].review).toBeUndefined();
  } finally { await h.dispose(); }
});
