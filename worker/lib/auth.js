import { parseCookies, jsonError, jsonOk, parseJsonBody } from './http.js';
import { randomTokenHex, sha256Hex, verifyPassword } from './crypto.js';
import { clearPresentation, presentationTTL } from './presentation.js';

export const SESSION_COOKIE_NAME = 'fp_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

function buildSessionCookie(request, token, maxAgeSeconds) {
  const url = new URL(request.url);
  const isHttps =
    url.protocol === 'https:' || request.headers.get('X-Forwarded-Proto') === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export async function getAuthenticatedUser(request, env) {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken || rawToken.length < 32) {
    return null;
  }

  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();

  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at, u.id, u.email, u.name, u.role
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row) return null;

  if (row.expires_at <= nowIso) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(row.session_id).run();
    return null;
  }

  if (row.role !== 'farmer' && row.role !== 'officer') {
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    session_id: row.session_id
  };
}

export async function requireAuth(request, env, allowedRoles = null) {
  const user = await getAuthenticatedUser(request, env);
  if (!user) {
    return { error: jsonError(401, 'UNAUTHENTICATED', 'Sign in required.') };
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return { error: jsonError(403, 'FORBIDDEN', 'You do not have permission for this action.') };
  }
  return { user };
}

export async function handleLogin(request, env) {
  const body = await parseJsonBody(request);
  if (!body || typeof body.email !== 'string' || typeof body.password !== 'string') {
    return jsonError(400, 'INVALID_REQUEST', 'Email and password are required.');
  }

  const email = body.email.trim().toLowerCase();
  const password = body.password;
  if (!email || !password) {
    return jsonError(400, 'INVALID_REQUEST', 'Email and password are required.');
  }

  const user = await env.DB.prepare(
    'SELECT id, email, name, role, password_hash FROM users WHERE email = ?'
  )
    .bind(email)
    .first();

  if (!user) {
    return jsonError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  let ttl = SESSION_TTL_SECONDS;
  if (body.presentation === true) {
    ttl = await presentationTTL(request,env,user,body);
    if (!ttl) return jsonError(401,'INVALID_PRESENTATION','Check the PIN or reopen your private presentation shortcut.');
  } else if (!await verifyPassword(password, user.password_hash)) {
    return jsonError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  // A portal selection can restrict sign-in. Only the database assigns a role.
  if (body.portal === 'officer' && user.role !== 'officer') {
    return jsonError(403, 'OFFICER_REQUIRED', 'This is a farmer account. Enter your officer email and password.');
  }
  const rawToken = randomTokenHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const sessionId = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttl * 1000).toISOString();

  const create = env.DB.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(sessionId, user.id, tokenHash, expiresAt, now.toISOString());
  const previous = parseCookies(request.headers.get('Cookie'))[SESSION_COOKIE_NAME];
  if (previous) {
    const remove = env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(previous));
    await env.DB.batch([remove, create]);
  } else {
    await create.run();
  }

  return jsonOk(
    {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role
      }
    },
    200,
    { 'Set-Cookie': buildSessionCookie(request, rawToken, ttl) }
  );
}

export async function handleLogout(request, env) {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
  const response = jsonOk({ ok: true }, 200, {
    'Set-Cookie': buildSessionCookie(request, '', 0)
  });
  if (new URL(request.url).searchParams.get('endPresentation')==='1') {
    response.headers.append('Set-Cookie',clearPresentation(request));
  }
  return response;
}

export async function handleMe(request, env) {
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;
  const { user } = auth;
  return jsonOk({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role
  });
}
