import { it,expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { compareNotes } from '../worker/lib/agreement.js';
import { rainMatch,droughtMatch,fetchDroughtMatch } from '../worker/lib/weather-match.js';
import { readWebMatches,readLensMatches } from '../worker/lib/web-search.js';
import { shiftDateYMD } from '../worker/lib/validation.js';
import { buildClaimFormData, buildFarmFormData, createTestHarness, makeJpegBlob } from './helpers/test-env.js';

it('compares only recognized signs and respects directions, uncertainty and negation',()=>{
  const observations = {unclear_views:['South'],signs_by_direction:{
    North:['wilting'],West:['standing water'],South:['dry soil'],East:[]}};
  const match = text=>compareNotes(text,observations).level;
  expect(match('West field flooded. Wilting in north.')).toBe('strong');
  expect(match('Wilting in East and North')).toBe('partial');
  expect(match('Standing water in North')).toBe('weak');
  expect(match('Dry soil in South')).toBe('unclear');
  expect(match('No wilting or standing water. Maybe dry soil.')).toBe('unclear');
  expect(match('')).toBe('unclear');
});

it('uses the incident window, keeps today provisional and cannot dismiss a flood from dry weather',()=>{
  const date='2026-08-02';
  const weather=(amounts,cause,today='2026-08-03')=>rainMatch(amounts.map((precipitation_mm,i)=>({
    date:shiftDateYMD(date,i-2),precipitation_mm})),date,cause,today);
  const flood='flood or waterlogging';
  expect(weather([0,0,80],flood).level).toBe('strong');
  expect(weather([0,0,80],flood,date)).toMatchObject({retry:true,level:'unclear'});
  expect(weather([0,0,0],flood).level).toBe('unclear');
  expect(weather([0,0,0],'heavy rainfall').level).toBe('weak');
  expect(weather([0,0,null],flood)).toMatchObject({retry:true,level:'unclear'});
  expect(weather([0,0,80],'pest').level).toBe('unclear');
});

it('compares 30 completed days to the previous five seasons and handles missing or normally dry periods',async()=>{
  const urls=[];
  const result=await fetchDroughtMatch({lat:18,lng:74},'2026-03-01',async url=>{
    const params=new URL(url).searchParams;
    urls.push(params);
    const time=Array.from({length:30},(_,i)=>shiftDateYMD(params.get('start_date'),i));
    return Response.json({daily:{time,precipitation_sum:Array(30).fill(urls.length===1?1:4)}});
  });
  expect(urls).toHaveLength(6);
  expect(urls[2].get('end_date')).toBe('2024-02-29');
  expect(result.level).toBe('strong');
  expect(result.summary).toContain('120 mm');
  expect(droughtMatch(1,[4,2,1,120,150],'2026-04-01').level).toBe('unclear');
  expect(droughtMatch(80,[100,100,100,120,150],'2026-04-01').level).toBe('weak');
  expect(droughtMatch(1,[100,80],'2026-04-01').retry).toBe(true);
  expect((await fetchDroughtMatch({},'2026-03-01',async()=>Response.json({daily:{}}))).retry).toBe(true);
});

const lensData = exact_matches=>({search_parameters:{type:'exact_matches'},exact_matches,
  visual_matches:[{link:'https://similar.example.org'}]});
it('discards untrusted links and similar-looking fields',()=>{
  expect(readWebMatches({webDetection:{}},'North').state).toBe('unavailable');
  expect(readWebMatches({webDetection:{pagesWithMatchingImages:[{url:'https://example.org/secret',
    partialMatchingImages:[{}]}]}},'East')).toEqual({direction:'East',state:'partial',domains:['example.org']});
  expect(readLensMatches(lensData([]),'North').state).toBe('none_found');
  expect(readLensMatches(lensData([{link:'javascript:alert(1)'}]),'North').state).toBe('unavailable');
  expect(readLensMatches({exact_matches:[]},'North').state).toBe('unavailable');
});

it.each(['Scrappa','Google Cloud Vision'])('limits %s search to consenting officers and current damage versions',async provider=>{
  const h=await createTestHarness();
  try {
    const farmer=await h.loginAs(h.users.farmerA);
    const officer=await h.loginAs(h.users.officer);
    const id=crypto.randomUUID(), farm=crypto.randomUUID(), path='/api/claims/'+id;
    const post=(route,Cookie,body)=>h.callApi(route,{method:'POST',headers:{Cookie},body});
    const sample = new File([readFileSync('frontend/public/demo/damage-east.jpg')],'sample.jpg',{type:'image/jpeg'});
    await post('/api/farms',farmer,buildFarmFormData(farm));
    await post('/api/claims',farmer,buildClaimFormData(id,farm,{description:'private notes',photo_East:sample}));
    const get=async(Cookie,url=path)=>(await h.callApi(url,{headers:{Cookie}})).json();
    const action=(route,Cookie,body)=>h.callApi(path+route,{method:'POST',headers:{Cookie,'Content-Type':'application/json'},
      body:JSON.stringify(body)});
    const run=(Cookie,consent=true,service=provider)=>action('/web-search',Cookie,{consent,provider:service});
    expect((await run(farmer)).status).toBe(403);
    expect((await run(officer,false)).status).toBe(400);
    expect((await run(officer)).status).toBe(503);
    const lens=provider==='Scrappa';
    h.env[lens?'SCRAPPA_API_KEY':'GOOGLE_VISION_API_KEY']='test-web-key';
    expect((await run(officer,true,'wrong')).status).toBe(409);
    const calls=[];
    const url='https://photos.example.org/farm?secret=xyz';
    h.env.__VISION_FETCH__=async (target,init)=>{
      calls.push({target,init});
      if (lens) {
        if (calls.length===2) return new Response('',{status:503});
        return Response.json(lensData(calls.length===1?[{link:url}]:[]));
      }
      return Response.json({responses:[{webDetection:{fullMatchingImages:[{url}]}},
        {webDetection:{visuallySimilarImages:[{url}]}}]});
    };
    const first=await (await run(officer)).json();
    expect(first.web).toMatchObject({state:'flagged',incomplete:lens,provider});
    expect(JSON.stringify(first)).not.toMatch(/secret=|test-web-key|r2_key/);
    expect(JSON.stringify(first)).toContain('photos.example.org');
    expect((await (await run(officer)).json()).web).toMatchObject({state:'flagged',incomplete:false});
    await run(officer);
    expect(calls).toHaveLength(lens?5:2);
    for (const {target,init} of calls) {
      expect(init.redirect).toBe('manual');
      if (lens) {
        expect(target).toBe('https://scrappa.co/api/google/lens');
        expect([...init.body.keys()]).toEqual(['image','type']);
        expect(init.body.get('image').name).toBe('photo.jpg');
        expect(init.body.get('type')).toBe('exact_matches');
      } else {
        expect(JSON.parse(init.body).requests).toHaveLength(2);
        expect(init.body).not.toMatch(/private notes|test-web-key|r2_key/);
      }
    }
    const detail=await get(officer);
    expect(detail.web_provider).toBe(provider);
    expect(detail.checks.duplicate.state).toBe('none_found');
    expect(detail.checks.duplicate.payload.publicSamples).toEqual(['East']);
    expect(detail.claim.status).toBe('Submitted');
    expect((await get(officer,'/api/claims?view=officer')).claims[0].review.signals.web).toBe('flagged');
    expect(JSON.stringify(await get(farmer))).not.toMatch(/photos.example.org|web_provider|"web":/);
    await action('/review',officer,{status:'Under review',remark:'Inspect images.'});
    await action('/review',officer,{status:'Evidence requested',requested_directions:['East'],remark:'Please add a new East view.'});
    const replacement=new FormData();
    replacement.set('photo_East',makeJpegBlob('replacement'));
    expect((await post(path+'/evidence',farmer,replacement)).status).toBe(200);
    const updated=await get(officer);
    expect(updated.checks.duplicate.payload.web).toBeUndefined();
    expect(updated.checks.duplicate.payload.publicSamples).toEqual([]);
    expect(updated.evidence_pairs.East.versions).toHaveLength(2);
  } finally {await h.dispose();}
});
