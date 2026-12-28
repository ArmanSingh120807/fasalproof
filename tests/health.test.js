import { describe, it, expect } from 'vitest';
import worker from '../worker/index.js';

describe('Scaffold health check', () => {
  it('returns ok from /api/health', async () => {
    const req = new Request('http://localhost/api/health');
    const res = await worker.fetch(req, {});
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.service).toBe('fasalproof-api');
  });

  it('returns 404 JSON for unknown /api routes', async () => {
    const req = new Request('http://localhost/api/unknown');
    const res = await worker.fetch(req, {});
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error.code).toBe('NOT_FOUND');
  });
});
