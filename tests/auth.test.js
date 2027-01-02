import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness } from './helpers/test-env.js';
import { randomTokenHex,sha256Hex } from '../worker/lib/crypto.js';

describe('Authentication, Sessions & Role Enforcement', () => {
  let h;

  beforeEach(async () => {
    h = await createTestHarness();
  });

  afterEach(async () => {
    await h.dispose();
  });

  it('requires the private launcher, the matching portal, account and PIN, and expires demo access',async()=>{
    const key=randomTokenHex();
    const {farmerA,farmerB,officer}=h.users;
    const entry=(portal,user,pin)=>sha256Hex(JSON.stringify([key,portal,user.email,pin]));
    const config={expires:Date.now()+86400000,keyHash:await sha256Hex(key),pins:{
      farmer:await entry('farmer',farmerA,'7'),sahayak:await entry('sahayak',farmerA,'8'),
      officer:await entry('officer',officer,'9')
    }};
    const open=value=>h.callApi('/api/auth/presentation',{method:'POST',body:new URLSearchParams({key:value})});
    expect((await open(key)).status).toBe(403);
    h.env.PRESENTATION_ACCESS=JSON.stringify(config);
    expect((await open(randomTokenHex())).status).toBe(403);
    const start=await open(key);
    expect(start.status).toBe(303);
    expect(start.headers.get('Location')).toBe('/login#presentation');
    const grant=start.headers.get('Set-Cookie');
    expect(grant).toContain('HttpOnly');
    expect(grant).toContain('SameSite=Strict');
    const cookie=grant.split(';')[0];
    const active=async Cookie=>(await h.callApi('/api/auth/presentation',{headers:{Cookie}})).json();
    expect(await active('')).toEqual({active:false});
    expect(await active('fp_presenter='+randomTokenHex())).toEqual({active:false});
    expect(await active(cookie)).toEqual({active:true});
    const activate=Origin=>h.callApi('/api/auth/presentation',{method:'POST',
      headers:{Origin,Accept:'application/json'},body:new URLSearchParams({key})});
    expect((await activate('https://example.org')).status).toBe(403);
    const fromFile=await activate('http://localhost');
    expect(await fromFile.json()).toEqual({active:true});
    expect(fromFile.headers.get('Set-Cookie')).toContain('HttpOnly');
    expect(await active(fromFile.headers.get('Set-Cookie').split(';')[0])).toEqual({active:true});
    const login=(user,portal,password,Cookie=cookie,Origin='http://localhost',presentation=true)=>
      h.callApi('/api/auth/login',{method:'POST',headers:{Cookie,Origin,'Content-Type':'application/json'},
        body:JSON.stringify({email:user.email,portal,password,presentation,role:'officer'})});
    expect((await login(officer,'officer','9','')).status).toBe(401);
    expect((await login(officer,'officer','9',cookie,'https://example.org')).status).toBe(401);
    expect((await login(officer,'officer','9',cookie,'http://localhost',false)).status).toBe(401);
    expect((await login(farmerA,'farmer','8')).status).toBe(401);
    expect((await login(farmerB,'farmer','7')).status).toBe(401);
    expect((await login(farmerA,'officer','9')).status).toBe(401);
    expect((await login(officer,'constructor','9')).status).toBe(401);
    for (const [user,portal,pin] of [[farmerA,'farmer','7'],[farmerA,'sahayak','8'],[officer,'officer','9']]) {
      const result=await login(user,portal,pin);
      expect(result.status).toBe(200);
      const data=await result.json();
      expect(data.user.id).toBe(user.id);
      expect(data.user.role).toBe(user.role);
      expect(JSON.stringify(data)).not.toContain(key);
      expect(result.headers.get('Set-Cookie')).toContain('Max-Age=7200');
      const headers={Cookie:result.headers.get('Set-Cookie').split(';')[0]+'; '+cookie};
      expect((await h.callApi('/api/claims?view=officer',{headers})).status).toBe(user===officer ? 200 : 403);
      const end=await h.callApi('/api/auth/logout?endPresentation=1',{method:'POST',headers});
      expect(end.headers.get('Set-Cookie')).toContain('fp_presenter=;');
      expect((await h.callApi('/api/me',{headers})).status).toBe(401);
    }
    h.env.PRESENTATION_ACCESS=JSON.stringify({...config,expires:Date.now()-1});
    expect(await active(cookie)).toEqual({active:false});
    expect((await open(key)).status).toBe(403);
    expect((await login(officer,'officer','9')).status).toBe(401);
    expect(await h.loginAs(officer)).toContain('fp_session=');
  });

  it('denies unauthenticated access to protected endpoints', async () => {
    for (const path of ['/api/me', '/api/farms', '/api/claims', '/api/claims?view=officer']) {
      const res = await h.callApi(path);
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('authenticates farmer and officer using DB-assigned roles and supports logout', async () => {
    const farmerCookie = await h.loginAs(h.users.farmerA);
    const meRes = await h.callApi('/api/me', { headers: { Cookie: farmerCookie } });
    expect(meRes.status).toBe(200);
    const me = await meRes.json();
    expect(me.role).toBe('farmer');
    expect(me.email).toBe(h.users.farmerA.email);

    // Raw session token is NOT stored in D1 sessions table
    const rawToken = decodeURIComponent(farmerCookie.split('=')[1]);
    const rawMatch = await h.db
      .prepare('SELECT id FROM sessions WHERE token_hash = ?')
      .bind(rawToken)
      .first();
    expect(rawMatch).toBeNull();

    // Logout invalidates the session
    const logoutRes = await h.callApi('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: farmerCookie }
    });
    expect(logoutRes.status).toBe(200);
    const afterLogout = await h.callApi('/api/me', { headers: { Cookie: farmerCookie } });
    expect(afterLogout.status).toBe(401);
  });

  it('requires officer credentials and replaces the prior session only on successful sign-in', async () => {
    const Cookie = await h.loginAs(h.users.farmerA);
    const switchToOfficer = ({email,password}) => h.callApi('/api/auth/login',{
      method:'POST',headers:{Cookie,'Content-Type':'application/json'},
      body:JSON.stringify({email,password,portal:'officer'})
    });
    const wrongAccount = await switchToOfficer(h.users.farmerA);
    expect(wrongAccount.status).toBe(403);
    expect((await wrongAccount.json()).error.code).toBe('OFFICER_REQUIRED');
    const me = () => h.callApi('/api/me',{headers:{Cookie}});
    expect((await (await me()).json()).role).toBe('farmer');
    const switched = await switchToOfficer(h.users.officer);
    expect(switched.status).toBe(200);
    expect((await me()).status).toBe(401);
    const headers = {Cookie:switched.headers.get('Set-Cookie').split(';')[0]};
    expect((await h.callApi('/api/claims?view=officer',{headers})).status).toBe(200);
  });

  it('blocks a farmer from accessing officer queue or review actions even with client overrides', async () => {
    const farmerCookie = await h.loginAs(h.users.farmerA);

    const queueRes = await h.callApi('/api/claims?view=officer', {
      headers: {
        Cookie: farmerCookie,
        'X-Role': 'officer'
      }
    });
    expect(queueRes.status).toBe(403);

    const reviewRes = await h.callApi('/api/claims/22222222-2222-4222-8222-222222222222/review', {
      method: 'POST',
      headers: {
        Cookie: farmerCookie,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        role: 'officer',
        status: 'Under review',
        remark: 'Trying to escalate'
      })
    });
    expect(reviewRes.status).toBe(403);

    const analyzeRes = await h.callApi('/api/claims/22222222-2222-4222-8222-222222222222/analyze', {
      method: 'POST',
      headers: {
        Cookie: farmerCookie,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ consent: true })
    });
    expect(analyzeRes.status).toBe(403);
  });

  it('rejects expired sessions, purges them from D1, and sets Secure cookie on HTTPS', async () => {
    const httpsRes = await h.callApi('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https'
      },
      body: JSON.stringify({
        email: h.users.farmerA.email,
        password: h.users.farmerA.password
      })
    });
    expect(httpsRes.status).toBe(200);
    const setCookie = httpsRes.headers.get('Set-Cookie') || '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Secure');

    const cookiePair = setCookie.split(';')[0];
    // Force session expiry in D1
    await h.db
      .prepare('UPDATE sessions SET expires_at = ?')
      .bind('2020-01-01T00:00:00.000Z')
      .run();

    const meRes = await h.callApi('/api/me', { headers: { Cookie: cookiePair } });
    expect(meRes.status).toBe(401);

    const remaining = await h.db.prepare('SELECT COUNT(*) AS cnt FROM sessions').first();
    expect(remaining.cnt).toBe(0);
  });
});
