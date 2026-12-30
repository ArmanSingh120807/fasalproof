import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluateLocationCheck } from '../worker/lib/checks.js';
import { runPhotoComparison, validateAiComparisonSchema } from '../worker/lib/ai.js';
import {
  buildClaimFormData,
  buildFarmFormData,
  createTestHarness,
  makeJpegBlob
} from './helpers/test-env.js';

describe('Location, Duplicate, Weather & Optional AI Checks', () => {
  let h;

  beforeEach(async () => {
    h = await createTestHarness();
  });

  afterEach(async () => {
    await h.dispose();
  });

  it('evaluates all five location check states accurately', () => {
    const deviceFarm = { lat: 19.8762, lng: 75.3433, area_acres: 2.5, gps_source: 'device' };

    expect(evaluateLocationCheck(deviceFarm, { lat: null, lng: null }).state).toBe('unavailable');
    expect(
      evaluateLocationCheck(deviceFarm, {
        lat: 19.8762,
        lng: 75.3433,
        gps_source: 'device',
        accuracy_m: 200
      }).state
    ).toBe('uncertain');
    expect(
      evaluateLocationCheck(
        { ...deviceFarm, gps_source: 'manual' },
        { lat: 19.8762, lng: 75.3433, gps_source: 'device', accuracy_m: 15 }
      ).state
    ).toBe('approximate');
    expect(
      evaluateLocationCheck(deviceFarm, {
        lat: 19.8763,
        lng: 75.3434,
        gps_source: 'device',
        accuracy_m: 15
      }).state
    ).toBe('within_range');
    expect(
      evaluateLocationCheck(deviceFarm, {
        lat: 19.95,
        lng: 75.45,
        gps_source: 'device',
        accuracy_m: 10
      }).state
    ).toBe('outside_range');
  });

  it('flags cross-farmer duplicate SHA-256 without revealing the other farmer data', async () => {
    const cookieA = await h.loginAs(h.users.farmerA);
    const cookieB = await h.loginAs(h.users.farmerB);

    const sharedPhoto = makeJpegBlob('identical-bytes-photo');

    const farmBId = crypto.randomUUID();
    await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieB },
      body: buildFarmFormData(farmBId, {
        name: 'Secret Farm B',
        photo_North: sharedPhoto
      })
    });

    const farmAId = crypto.randomUUID();
    await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildFarmFormData(farmAId)
    });

    const claimAId = crypto.randomUUID();
    const res = await h.callApi('/api/claims', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildClaimFormData(claimAId, farmAId, { photo_North: sharedPhoto })
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.checks.duplicate.state).toBe('flagged');
    const serialized = JSON.stringify(body.checks.duplicate);
    expect(serialized).not.toContain(h.users.farmerB.id);
    expect(serialized).not.toContain(h.users.farmerB.name);
    expect(serialized).not.toContain('Secret Farm B');
    expect(serialized).not.toContain(farmBId);
  });

  it('handles weather outage gracefully and succeeds on retry', async () => {
    const cookieA = await h.loginAs(h.users.farmerA);
    const officerCookie = await h.loginAs(h.users.officer);

    const farmId = crypto.randomUUID();
    await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildFarmFormData(farmId)
    });

    const claimId = crypto.randomUUID();
    const createRes = await h.callApi('/api/claims', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildClaimFormData(claimId, farmId, { incident_date: '2026-12-26' })
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.checks.weather.state).toBe('unavailable');

    // Mock Open-Meteo success and retry
    h.env.__FETCH_IMPL__ = async () =>
      Response.json({
        daily: {
          time: ['2026-12-24', '2026-12-25', '2026-12-26'],
          precipitation_sum: [2.1, 48.5, 62.0],
          wind_speed_10m_max: [18.0, 44.2, 51.4],
          temperature_2m_max: [29.0, 25.4, 24.1],
          temperature_2m_min: [19.2, 18.0, 17.5]
        }
      });

    const retryRes = await h.callApi(`/api/claims/${claimId}/weather`, {
      method: 'POST',
      headers: { Cookie: officerCookie }
    });
    expect(retryRes.status).toBe(200);
    const retryBody = await retryRes.json();
    expect(retryBody.check.state).toBe('available');
    expect(retryBody.check.payload.days).toHaveLength(3);
    expect(retryBody.check.payload.agreement.level).toBe('partial');
  });

  it('limits Gemini uploads before private file reads and keeps manual review available', async () => {
    const file = {size_bytes:2 * 1024 * 1024};
    const pairs = Object.fromEntries(['North','East','South','West'].map(dir=>[dir,{reference:file,latest:file}]));
    const check = await runPhotoComparison({provider:'Gemini',apiKey:'test-only',pairs});
    expect(check).toMatchObject({state:'unavailable',payload:{reason:'image_limit'}});
  });

  it('does not follow provider redirects or expose upstream errors', async () => {
    const file = {r2_key:'private'};
    const pairs = Object.fromEntries(['North','East','South','West'].map(dir=>[dir,{reference:file,latest:file}]));
    const options = {provider:'Gemini',apiKey:'mock',pairs,bucket:{get:async()=>new Blob(['test'])}};
    let redirect;
    const check = await runPhotoComparison({...options,fetchImpl:async (_,init)=>{
      redirect = init.redirect;
      return new Response('upstream-secret',{status:307});
    }});
    expect(redirect).toBe('manual');
    expect(check.payload.reason).toBe('provider_http_307');
    expect(JSON.stringify(check)).not.toContain('upstream-secret');
    const invalid = await runPhotoComparison({...options,fetchImpl:async () =>
      Response.json({error:{details:[{reason:'API_KEY_INVALID'}]}},{status:400})});
    expect(invalid.payload.reason).toBe('unauthorized');
  });

  it('requires Gemini-specific consent and never retries with a second provider', async () => {
    const farmer = await h.loginAs(h.users.farmerA);
    const officer = await h.loginAs(h.users.officer);
    const farmId = crypto.randomUUID();
    const claimId = crypto.randomUUID();
    const path = '/api/claims/' + claimId;
    await h.callApi('/api/farms', {method:'POST', headers:{Cookie:farmer},
      body:buildFarmFormData(farmId,{policy:'private-reference'})});
    await h.callApi('/api/claims', {method:'POST', headers:{Cookie:farmer},
      body:buildClaimFormData(claimId, farmId,{description:'Standing water in East. Phone 9876543210.'})});
    const getClaim = async Cookie => (await h.callApi(path,{headers:{Cookie}})).json();
    const analyze = (Cookie,provider) => h.callApi(path+'/analyze',{
      method:'POST', headers:{Cookie,'Content-Type':'application/json'},
      body:JSON.stringify({consent:true,provider})
    });
    h.env.GEMINI_API_KEY = 'mock-key-gemini';
    h.env.DEEPSEEK_API_KEY = 'mock-key-deepseek';
    let otherCalls = 0;
    h.env.__DEEPSEEK_FETCH__ = async () => { otherCalls++; throw new Error(); };
    const calls = [];
    const observations = {
      cause_match:{level:'partial',reason:'Water is visible in the east.'},
      signs_by_direction:{North:[],East:['standing water'],South:[],West:[]},
      landmark_match:'Tree visible', visible_severity:'Standing water',
      direction_observations:{North:'Road',East:'Tree',South:'Unclear',West:'Fence'},
      limitations:'Different lighting', unclear_views:['South']
    };
    h.env.__GEMINI_FETCH__ = async (url,init) => {
      calls.push({url,init});
      if (calls.length === 1) return new Response('',{status:429});
      const reply = calls.length === 2 ? {...observations,visible_severity:'70%'} : observations;
      return Response.json({candidates:[{finishReason:'STOP',content:{parts:[
        {thought:true,text:'private reasoning'}, {text:JSON.stringify(reply)}
      ]}}]});
    };
    expect(await getClaim(officer)).toMatchObject({ai_provider:'Gemini',ai_configured:true});
    expect(await getClaim(farmer)).not.toHaveProperty('ai_provider');
    expect((await analyze(farmer,'Gemini')).status).toBe(403);
    expect((await analyze(officer,'DeepSeek')).status).toBe(409);
    expect((await analyze(officer)).status).toBe(409);
    expect(calls).toHaveLength(0);
    const run = async () => (await (await analyze(officer,'Gemini')).json()).check;
    expect((await run()).payload.reason).toBe('quota');
    expect((await run()).payload.reason).toBe('invalid_schema');
    expect((await run()).payload).toMatchObject({provider:'Gemini',observations});
    expect((await run()).state).toBe('available');
    expect(calls).toHaveLength(3);
    expect(otherCalls).toBe(0);
    const {url,init} = calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect(init.headers['x-goog-api-key']).toBe(h.env.GEMINI_API_KEY);
    expect(init.body).not.toMatch(/private-reference|mock-key|farmers?@|r2_key|Kharifpur|9876543210/);
    const parts = JSON.parse(init.body).contents[0].parts;
    expect(parts.filter(p=>p.inlineData?.mimeType==='image/jpeg')).toHaveLength(8);
    const detail = await getClaim(officer);
    expect(detail.checks.ai.payload.notes_match.level).toBe('strong');
    expect(detail.claim.review.signals.photo).toBe('partial');
    expect(detail.claim.status).toBe('Submitted');
    expect(detail.claim.review.reasons).toContain('Check unclear views — South');
    expect(JSON.stringify(detail)).not.toMatch(/mock-key|private reasoning/);
  });

  it('enforces AI consent, rejects forbidden outputs, handles missing key/errors, and marks AI stale on evidence replacement', async () => {
    const cookieA = await h.loginAs(h.users.farmerA);
    const officerCookie = await h.loginAs(h.users.officer);

    const farmId = crypto.randomUUID();
    await h.callApi('/api/farms', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildFarmFormData(farmId)
    });

    const claimId = crypto.randomUUID();
    await h.callApi('/api/claims', {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: buildClaimFormData(claimId, farmId)
    });

    // Reject missing consent
    const noConsent = await h.callApi(`/api/claims/${claimId}/analyze`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent: false })
    });
    expect(noConsent.status).toBe(400);

    // Missing DEEPSEEK_API_KEY yields unavailable without erroring out review
    const noKey = await h.callApi(`/api/claims/${claimId}/analyze`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent: true })
    });
    expect(noKey.status).toBe(200);
    expect((await noKey.json()).check.state).toBe('unavailable');

    // AI provider HTTP 500 or malformed JSON yields unavailable without blocking manual review
    h.env.DEEPSEEK_API_KEY = 'secret-test-key-never-leak';
    h.env.__DEEPSEEK_FETCH__ = async () => new Response('upstream error', { status: 500 });
    const aiOutage = await h.callApi(`/api/claims/${claimId}/analyze`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent: true })
    });
    expect(aiOutage.status).toBe(200);
    expect((await aiOutage.json()).check.state).toBe('unavailable');

    h.env.__DEEPSEEK_FETCH__ = async () =>
      Response.json({
        choices: [{ message: { content: 'NOT VALID JSON {{' } }]
      });
    const aiBadJson = await h.callApi(`/api/claims/${claimId}/analyze`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent: true })
    });
    expect(aiBadJson.status).toBe(200);
    expect((await aiBadJson.json()).check.state).toBe('unavailable');

    // Schema validator rejects crop-loss percentage
    expect(
      validateAiComparisonSchema({
        landmark_match: 'Tree matches',
        visible_severity: 'Estimated 75% crop loss observed',
        direction_observations: { North: 'a', East: 'b', South: 'c', West: 'd' },
        limitations: 'Lighting differs'
      })
    ).toBeNull();

    // Mock valid DeepSeek response
    const calls = [];
    h.env.__DEEPSEEK_FETCH__ = async (_url, options) => {
      calls.push(JSON.parse(options.body));
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                landmark_match: 'Road and boundary tree align across pairs.',
                cause_match:{level:'partial',reason:'Water is visible in the South view.'},
                signs_by_direction:{North:[],East:[],South:['standing water'],West:[]},
                unclear_views: ['East'],
                visible_severity: 'Standing water and lodged stems visible in East and South pairs.',
                direction_observations: {
                  North: 'Boundary fence matches reference.',
                  East: 'Lodged stalks near irrigation bund.',
                  South: 'Waterlogging visible in foreground.',
                  West: 'Canopy thinning near shed.'
                },
                limitations: 'Cloudy lighting and handheld angle shift; human review required.'
              })
            }
          }
        ]
      });

    };
    const aiRes = await h.callApi(`/api/claims/${claimId}/analyze`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent: true })
    });
    expect(aiRes.status).toBe(200);
    const aiBody = await aiRes.json();
    expect(aiBody.check.state).toBe('available');
    const queue = await (await h.callApi('/api/claims?view=officer', {headers:{Cookie:officerCookie}})).json();
    const queued = queue.claims.find(c => c.id === claimId);
    expect(queued.review.reasons).toContain('Check unclear views — East');
    expect(queued.status).toBe('Submitted');
    expect(validateAiComparisonSchema({...aiBody.check.payload.observations, unclear_views:['Southwest']})).toBeNull();
    expect(calls[0].model).toBe('deepseek-flash');
    expect(calls[0].messages.at(-1).content.filter(item=>item.type==='image_url')).toHaveLength(8);
    await h.callApi(`/api/claims/${claimId}/analyze`, {
      method:'POST', headers:{Cookie:officerCookie,'Content-Type':'application/json'}, body:JSON.stringify({consent:true})
    });
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(aiBody)).not.toContain('secret-test-key-never-leak');

    // Move to Under review -> Evidence requested -> replace East -> AI becomes stale
    await h.callApi(`/api/claims/${claimId}/review`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Under review', remark: 'Starting review.' })
    });
    await h.callApi(`/api/claims/${claimId}/review`, {
      method: 'POST',
      headers: { Cookie: officerCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'Evidence requested',
        requested_directions: ['East'],
        remark: 'Need clearer East view.'
      })
    });

    const repFd = new FormData();
    repFd.set('photo_East', makeJpegBlob('new-east-for-stale-test'));
    const repRes = await h.callApi(`/api/claims/${claimId}/evidence`, {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: repFd
    });
    expect(repRes.status).toBe(200);
    const repBody = await repRes.json();
    expect(repBody.checks.ai.state).toBe('stale');
  });
});
