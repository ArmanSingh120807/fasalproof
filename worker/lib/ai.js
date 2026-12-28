import { DIRECTIONS } from '../../shared/constants.js';

const FORBIDDEN_PATTERNS = [
  /\b\d{1,3}\s*%\s*(crop\s*)?(loss|damage|destruction)\b/i,
  /\blegal\s+ownership\b/i,
  /\bverified\s+owner\b/i,
  /\b(is\s+fraud|fraudulent\s+claim|committed\s+fraud)\b/i
];

export function validateAiComparisonSchema(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const { landmark_match, visible_severity, direction_observations, limitations } = raw;
  if (typeof landmark_match !== 'string' || !landmark_match.trim()) return null;
  if (typeof visible_severity !== 'string' || !visible_severity.trim()) return null;
  if (typeof limitations !== 'string' || !limitations.trim()) return null;
  if (
    !direction_observations ||
    typeof direction_observations !== 'object' ||
    Array.isArray(direction_observations)
  ) {
    return null;
  }

  const normalizedDirs = {};
  for (const dir of DIRECTIONS) {
    const text = direction_observations[dir];
    if (typeof text !== 'string' || !text.trim()) return null;
    normalizedDirs[dir] = text.trim();
  }

  const allText = [
    landmark_match,
    visible_severity,
    limitations,
    ...Object.values(normalizedDirs)
  ].join(' ');

  for (const pattern of FORBIDDEN_PATTERNS) {
    if (pattern.test(allText)) {
      return null;
    }
  }

  return {
    landmark_match: landmark_match.trim(),
    visible_severity: visible_severity.trim(),
    direction_observations: normalizedDirs,
    limitations: limitations.trim()
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function runDeepSeekComparison({
  apiKey,
  crop,
  cause,
  pairs,
  bucket,
  fetchImpl = fetch
}) {
  const nowIso = new Date().toISOString();

  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
    return {
      check_type: 'ai',
      state: 'unavailable',
      summary: 'AI comparison unavailable (API key not configured). Manual review remains available.',
      payload: {
        reason: 'missing_api_key',
        observations: null
      },
      updated_at: nowIso
    };
  }

  try {
    const contentParts = [
      {
        type: 'text',
        text: [
          'You are assisting an agricultural claim reviewer.',
          `Crop: ${crop}. Reported incident cause: ${cause}.`,
          'Compare the 4 labelled Reference vs Claim photo pairs (North, East, South, West).',
          'Return ONLY valid JSON with keys:',
          '1. "landmark_match": short observation on whether fixed landmarks appear consistent across pairs.',
          '2. "visible_severity": qualitative visible field condition observation (never output a crop-loss percentage).',
          '3. "direction_observations": object with keys "North", "East", "South", "West" summarizing each pair.',
          '4. "limitations": explicit note about lighting, seasonal growth, angle differences, and uncertainty.',
          'NEVER infer legal land ownership, identity, fraud, or any percentage of crop loss.'
        ].join(' ')
      }
    ];

    for (const dir of DIRECTIONS) {
      const pair = pairs[dir];
      if (!pair?.reference?.r2_key || !pair?.latest?.r2_key) {
        throw new Error(`Missing pair image for ${dir}`);
      }
      const refObj = await bucket.get(pair.reference.r2_key);
      const claimObj = await bucket.get(pair.latest.r2_key);
      if (!refObj || !claimObj) {
        throw new Error(`R2 image unavailable for ${dir}`);
      }
      const refB64 = arrayBufferToBase64(await refObj.arrayBuffer());
      const claimB64 = arrayBufferToBase64(await claimObj.arrayBuffer());

      contentParts.push({ type: 'text', text: `Direction ${dir} — Reference photo:` });
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:image/jpeg;base64,${refB64}` }
      });
      contentParts.push({ type: 'text', text: `Direction ${dir} — Latest claim photo:` });
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:image/jpeg;base64,${claimB64}` }
      });
    }

    const res = await fetchImpl('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: contentParts }]
      }),
      signal: AbortSignal.timeout(15000)
    });

    if (!res.ok) {
      throw new Error(`Provider HTTP ${res.status}`);
    }

    const data = await res.json();
    const rawText = data?.choices?.[0]?.message?.content;
    if (typeof rawText !== 'string') {
      throw new Error('Empty AI content');
    }

    const parsed = JSON.parse(rawText);
    const validated = validateAiComparisonSchema(parsed);
    if (!validated) {
      return {
        check_type: 'ai',
        state: 'unavailable',
        summary: 'AI output did not pass strict validation and was discarded. Manual review remains available.',
        payload: {
          reason: 'invalid_schema',
          observations: null
        },
        updated_at: nowIso
      };
    }

    return {
      check_type: 'ai',
      state: 'available',
      summary: 'AI comparison observations recorded (supporting signal only; human review required).',
      payload: {
        observations: validated,
        disclaimer:
          'Supporting observation only. Does not establish land ownership, fraud, or crop-loss percentage.'
      },
      updated_at: nowIso
    };
  } catch {
    return {
      check_type: 'ai',
      state: 'unavailable',
      summary: 'AI comparison unavailable due to provider error or timeout. Manual review remains available.',
      payload: {
        reason: 'provider_error',
        observations: null
      },
      updated_at: nowIso
    };
  }
}
