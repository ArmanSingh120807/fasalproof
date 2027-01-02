import { handleLogin, handleLogout, handleMe, requireAuth } from './lib/auth.js';
import { presentationStatus, startPresentation } from './lib/presentation.js';
import { handleGetEvidence } from './lib/evidence.js';
import { jsonError, jsonOk } from './lib/http.js';
import { isValidUuid } from './lib/validation.js';
import {
  handleAnalyzeClaim,
  handleWebSearch,
  handleCreateClaim,
  handleGetClaim,
  handleListClaims,
  handleReplaceEvidence,
  handleRetryWeather,
  handleReviewClaim
} from './routes/claims.js';
import { handleCreateFarm, handleGetFarm, handleListFarms, downloadPolicy } from './routes/farms.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    if (pathname === '/api/health' && method === 'GET') {
      return jsonOk({
        ok: true,
        service: 'fasalproof-api',
        timestamp: new Date().toISOString()
      });
    }

    if (pathname === '/api/auth/presentation') {
      if (method === 'GET') return presentationStatus(request, env);
      if (method === 'POST') return startPresentation(request, env);
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      return handleLogin(request, env);
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      return handleLogout(request, env);
    }

    if (pathname === '/api/me' && method === 'GET') {
      return handleMe(request, env);
    }

    if (pathname === '/api/farms') {
      const auth = await requireAuth(request, env, ['farmer']);
      if (auth.error) return auth.error;
      if (method === 'GET') return handleListFarms(env, auth.user);
      if (method === 'POST') return handleCreateFarm(request, env, auth.user);
      return jsonError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
    }

    const policy = pathname.match(/^\/api\/farms\/([^/]+)\/policy$/);
    if (policy && method === 'GET') {
      const auth = await requireAuth(request, env, ['farmer', 'officer']);
      return auth.error || downloadPolicy(env, auth.user, policy[1]);
    }
    const farmMatch = pathname.match(/^\/api\/farms\/([^/]+)$/);
    if (farmMatch) {
      const auth = await requireAuth(request, env, ['farmer']);
      if (auth.error) return auth.error;
      if (method === 'GET') return handleGetFarm(env, auth.user, farmMatch[1]);
      return jsonError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
    }

    if (pathname === '/api/claims') {
      const auth = await requireAuth(request, env, ['farmer', 'officer']);
      if (auth.error) return auth.error;
      if (method === 'GET') return handleListClaims(request, env, auth.user);
      if (method === 'POST') return handleCreateClaim(request, env, auth.user);
      return jsonError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
    }

    const claimActionMatch = pathname.match(/^\/api\/claims\/([^/]+)\/(evidence|review|weather|analyze|web-search)$/);
    if (claimActionMatch) {
      const auth = await requireAuth(request, env, ['farmer', 'officer']);
      if (auth.error) return auth.error;
      const [, claimId, action] = claimActionMatch;
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
      }
      if (action === 'evidence') return handleReplaceEvidence(request, env, auth.user, claimId);
      if (action === 'review') return handleReviewClaim(request, env, auth.user, claimId);
      if (action === 'weather') return handleRetryWeather(env, auth.user, claimId);
      if (action === 'analyze') return handleAnalyzeClaim(request, env, auth.user, claimId);
      if (action === 'web-search') return handleWebSearch(request, env, auth.user, claimId);
    }

    const claimMatch = pathname.match(/^\/api\/claims\/([^/]+)$/);
    if (claimMatch) {
      const auth = await requireAuth(request, env, ['farmer', 'officer']);
      if (auth.error) return auth.error;
      if (method === 'GET') return handleGetClaim(env, auth.user, claimMatch[1]);
      return jsonError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
    }

    const evidenceMatch = pathname.match(/^\/api\/evidence\/([^/]+)$/);
    if (evidenceMatch) {
      const auth = await requireAuth(request, env, ['farmer', 'officer']);
      if (auth.error) return auth.error;
      if (method !== 'GET') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
      }
      const evidenceId = evidenceMatch[1];
      if (!isValidUuid(evidenceId)) {
        return jsonError(400, 'INVALID_ID', 'Valid evidence UUID is required.');
      }
      return handleGetEvidence(request, env, auth.user, evidenceId);
    }

    if (pathname.startsWith('/api/')) {
      return jsonError(404, 'NOT_FOUND', 'API route not found.');
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('FasalProof API running.', { status: 200 });
  }
};
