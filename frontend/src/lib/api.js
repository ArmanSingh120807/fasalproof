export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let onSessionExpired = null;

export function setSessionExpiredHandler(fn) {
  onSessionExpired = fn;
}

export async function apiFetch(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...options
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach the FasalProof server. Check your connection.');
  }

  let data = null;
  const contentType = response.headers.get('Content-Type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const code = data?.error?.code || 'HTTP_ERROR';
    const message = data?.error?.message || `Request failed (${response.status}).`;
    if (response.status === 401 && path !== '/api/auth/login' && path !== '/api/me') {
      if (onSessionExpired) onSessionExpired();
    }
    throw new ApiError(response.status, code, message, data?.error?.details || null);
  }

  return data;
}

export const api = {
  getMe: () => apiFetch('/api/me'),
  presentationActive: async () => (await apiFetch('/api/auth/presentation'))?.active === true,
  activatePresentation: async file => {
    // Read only the expected field as text. Never render or upload the HTML file.
    const site = 'https://fasalproof.fasalproof-demo.workers.dev';
    if (window.location.origin !== site) throw new Error('Open your private shortcut on the live site.');
    const html = file.size <= 4096 ? await file.text() : '';
    const key = html.match(/<input type="hidden" name="key" value="([a-f0-9]{64})">/)?.[1];
    if (!key || !html.includes('action="'+site+'/api/auth/presentation"')) {
      throw new Error('Choose the original FasalProof Presentation.html file.');
    }
    await apiFetch('/api/auth/presentation',{
      method:'POST',headers:{Accept:'application/json'},body:new URLSearchParams({key})
    });
  },
  login: (email, password, portal, presentation = false) =>
    apiFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, portal, ...(presentation && {presentation:true}) })
    }),
  logout: (endPresentation = false) => apiFetch('/api/auth/logout'+(endPresentation ? '?endPresentation=1' : ''), { method: 'POST' }),
  listFarms: () => apiFetch('/api/farms'),
  getFarm: (id) => apiFetch(`/api/farms/${encodeURIComponent(id)}`),
  createFarm: (formData) => apiFetch('/api/farms', { method: 'POST', body: formData }),
  listClaims: ({ view, status, q } = {}) => {
    const params = new URLSearchParams();
    if (view) params.set('view', view);
    if (status && status !== 'All') params.set('status', status);
    if (q) params.set('q', q);
    const qs = params.toString();
    return apiFetch(`/api/claims${qs ? `?${qs}` : ''}`);
  },
  getClaim: (id) => apiFetch(`/api/claims/${encodeURIComponent(id)}`),
  createClaim: (formData) => apiFetch('/api/claims', { method: 'POST', body: formData }),
  replaceEvidence: (id, formData) =>
    apiFetch(`/api/claims/${encodeURIComponent(id)}/evidence`, {
      method: 'POST',
      body: formData
    }),
  reviewClaim: (id, payload) =>
    apiFetch(`/api/claims/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  retryWeather: (id) =>
    apiFetch(`/api/claims/${encodeURIComponent(id)}/weather`, { method: 'POST' }),
  searchWeb: (id,provider) => apiFetch(`/api/claims/${encodeURIComponent(id)}/web-search`,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({consent:true,provider})
  }),
  analyzeClaim: (id, consent, provider) =>
    apiFetch(`/api/claims/${encodeURIComponent(id)}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent, provider })
    })
};
