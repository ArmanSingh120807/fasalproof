import { sha256Hex, timingSafeEqual } from './crypto.js';
import { jsonError, jsonOk, parseCookies } from './http.js';

const cookieName = 'fp_presenter';
const duration = 2 * 60 * 60;
const roles = { farmer: 'farmer', sahayak: 'farmer', officer: 'officer' };

// Only the private launch file has the random key. A numeric PIN alone never
// authorizes a session, and a portal name cannot assign a database role.
function settings(env) {
  try {
    const config = JSON.parse(env.PRESENTATION_ACCESS);
    return Number.isSafeInteger(config.expires) && config.expires > Date.now() &&
      /^[a-f0-9]{64}$/.test(config.keyHash) ? config : null;
  } catch { return null; }
}

function cookie(request, value, ttl) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return cookieName+'='+value+'; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age='+ttl+secure;
}

export const clearPresentation = request => cookie(request, '', 0);

async function verifiedKey(request,config) {
  if (!config) return null;
  const key = parseCookies(request.headers.get('Cookie'))[cookieName];
  if (!/^[a-f0-9]{64}$/.test(key)) return null;
  return timingSafeEqual(await sha256Hex(key),config.keyHash) ? key : null;
}

export async function presentationStatus(request,env) {
  return jsonOk({active:Boolean(await verifiedKey(request,settings(env)))});
}

export async function startPresentation(request, env) {
  const config = settings(env);
  const denied = () => jsonError(403,'PRESENTATION_UNAVAILABLE','The private presentation shortcut is invalid or expired.');
  if (!config || !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded') ||
      Number(request.headers.get('Content-Length')) > 256) return denied();
  const key = new URLSearchParams(await request.text()).get('key');
  if (!/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(await sha256Hex(key),config.keyHash)) return denied();
  const ttl = Math.min(duration, Math.floor((config.expires - Date.now()) / 1000));
  if (ttl <= 0) return denied();
  if (request.headers.get('Accept') === 'application/json') {
    if (request.headers.get('Origin') !== new URL(request.url).origin) return denied();
    return jsonOk({active:true},200,{'Set-Cookie':cookie(request,key,ttl)});
  }
  return new Response(null,{status:303,headers:{
    Location:'/login#presentation', 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer',
    'Set-Cookie':cookie(request,key,ttl)
  }});
}

export async function presentationTTL(request,env,user,body) {
  const config = settings(env);
  const {portal,password} = body;
  const origin = request.headers.get('Origin');
  if (!config || origin !== new URL(request.url).origin ||
      typeof portal !== 'string' || !Object.hasOwn(roles,portal) ||
      roles[portal] !== user.role || !/^\d$/.test(password)) return 0;
  const key = await verifiedKey(request,config);
  const expected = config.pins?.[portal];
  if (!key || typeof expected !== 'string') return 0;
  const digest = await sha256Hex(JSON.stringify([key,portal,user.email,password]));
  if (!timingSafeEqual(digest,expected)) return 0;
  return Math.max(0,Math.min(duration, Math.floor((config.expires - Date.now()) / 1000)));
}
