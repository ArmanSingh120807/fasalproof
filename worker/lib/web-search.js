import { DIRECTIONS } from '../../shared/constants.js';
import { arrayBufferToBase64 } from './ai.js';

export function webProvider(env) {
  if (env.SCRAPPA_API_KEY?.trim()) return 'Scrappa';
  if (env.GOOGLE_VISION_API_KEY?.trim()) return 'Google Cloud Vision';
  return null;
}

// Record domains only. Never navigate to, embed or fetch provider-suggested URLs.
function domain(item) {
  try {
    const url = new URL(item.url);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
        url.hostname.includes('.') && url.hostname.length<=253) return url.hostname;
  } catch { /* Ignore unusable links. */ }
  return null;
}

export function readWebMatches(response, direction) {
  const web = response?.webDetection;
  if (response?.error || !web || typeof web!=='object' || Array.isArray(web) ||
      !['fullMatchingImages','partialMatchingImages','pagesWithMatchingImages','webEntities','bestGuessLabels','visuallySimilarImages']
        .some(key=>Array.isArray(web[key]))) return {direction,state:'unavailable'};
  const pages = web.pagesWithMatchingImages ?? [];
  if (!Array.isArray(pages)) return {direction,state:'unavailable'};
  for (const [field,state] of [['fullMatchingImages','full'],['partialMatchingImages','partial']]) {
    const direct = web[field] ?? [];
    if (!Array.isArray(direct)) return {direction,state:'unavailable'};
    const matches = pages.filter(p=>Array.isArray(p?.[field]) && p[field].length);
    const domains = [...new Set([...matches,...direct].map(domain).filter(Boolean))].slice(0,3);
    if (domains.length) return {direction,state,domains};
    if (direct.length || matches.length) return {direction,state:'unavailable'};
  }
  // Visually similar crops are not evidence of a reused photograph.
  return {direction,state:'none_found'};
}

export function readLensMatches(data,direction) {
  if (data?.error || !Array.isArray(data?.exact_matches) ||
      data.search_parameters?.type!=='exact_matches') return {direction,state:'unavailable'};
  if (!data.exact_matches.length) return {direction,state:'none_found'};
  const domains = [...new Set(data.exact_matches.map(hit=>domain({url:hit?.link || hit?.url})).filter(Boolean))].slice(0,3);
  return domains.length ? {direction,state:'full',domains} : {direction,state:'unavailable'};
}

async function lensUpload(env,pair,direction) {
  try {
    const file = await env.EVIDENCE_BUCKET.get(pair.latest.r2_key);
    const body = new FormData();
    body.set('image',new Blob([await file.arrayBuffer()],{type:'image/jpeg'}),'photo.jpg');
    body.set('type','exact_matches');
    const res = await (env.__VISION_FETCH__ || fetch)('https://scrappa.co/api/google/lens',{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(50000),
      headers:{'x-api-key':env.SCRAPPA_API_KEY.trim()},body
    });
    if (res.ok) return readLensMatches(await res.json(),direction);
  } catch { /* Timeouts and missing photos leave this view open for a retry. */ }
  return {direction,state:'unavailable'};
}

export async function searchWeb(pairs,env,prior) {
  const provider = webProvider(env);
  const request = env.__VISION_FETCH__ || fetch;
  const scan = async dirs => {
    try {
      const requests = await Promise.all(dirs.map(async dir=>{
        const image = await env.EVIDENCE_BUCKET.get(pairs[dir].latest.r2_key);
        return {image:{content:arrayBufferToBase64(await image.arrayBuffer())},
          features:[{type:'WEB_DETECTION',maxResults:8}]};
      }));
      const res = await request('https://vision.googleapis.com/v1/images:annotate',{
        method:'POST',redirect:'manual',signal:AbortSignal.timeout(18000),
        headers:{'Content-Type':'application/json','X-Goog-Api-Key':env.GOOGLE_VISION_API_KEY.trim()},
        body:JSON.stringify({requests})
      });
      if (!res.ok) throw new Error('Web search unavailable');
      const {responses} = await res.json();
      if (!Array.isArray(responses) || responses.length!==dirs.length) throw new Error('Incomplete result');
      return dirs.map((dir,i)=>readWebMatches(responses[i],dir));
    } catch { return dirs.map(direction=>({direction,state:'unavailable'})); }
  };
  const saved = prior?.provider===provider ? prior.views.filter(v=>v.state!=='unavailable') : [];
  const pending = DIRECTIONS.filter(dir=>!saved.some(v=>v.direction===dir));
  const fresh = provider==='Scrappa'
    ? await Promise.all(pending.map(dir=>lensUpload(env,pairs[dir],dir)))
    : (await Promise.all([pending.slice(0,2),pending.slice(2)].filter(group=>group.length).map(scan))).flat();
  const views = DIRECTIONS.map(dir=>[...saved,...fresh].find(v=>v.direction===dir));
  const found = views.some(v=>['full','partial'].includes(v.state));
  const incomplete = views.some(v=>v.state==='unavailable');
  return {provider,views,incomplete,state:found?'flagged':incomplete?'unavailable':'none_found',checked_at:new Date().toISOString()};
}
