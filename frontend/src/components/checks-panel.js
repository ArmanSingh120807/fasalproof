import { checkBadge, el } from '../lib/ui.js';
import { matchBadge, webSearchPanel } from './report-match.js';

export function renderChecksPanel({ checks = {}, allowActions = false, onRetryWeather, onAnalyzeAi,
  provider = 'DeepSeek', configured = true, webProvider, evidencePairs, onSearchWeb }) {
  const location = checks.location || { state: 'pending', summary: 'Pending', payload: {} };
  const duplicate = checks.duplicate || { state: 'pending', summary: 'Pending', payload: {} };
  const weather = checks.weather || { state: 'pending', summary: 'Pending', payload: {} };
  const ai = checks.ai || { state: 'not_run', summary: 'Not run', payload: {} };

  const aiConsentBox = el('input', { id: 'ai-consent-checkbox', type: 'checkbox' });
  const aiBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      onClick: async () => {
        if (!aiConsentBox.checked) return;
        aiConsentBox.disabled = true;
        aiBtn.disabled = true;
        aiBtn.textContent = 'Running comparison...';
        try {
          await onAnalyzeAi(true);
        } finally {
          aiConsentBox.disabled = false;
          aiConsentBox.checked = false;
          aiBtn.textContent = 'Run AI comparison';
          aiBtn.disabled = !aiConsentBox.checked;
        }
      }
    },
    'Run AI comparison'
  );
  aiBtn.disabled = true;
  aiConsentBox.addEventListener('change', () => {
    aiBtn.disabled = !aiConsentBox.checked;
  });

  const retryWeatherBtn =
    onRetryWeather &&
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        onClick: async () => {
          retryWeatherBtn.disabled = true;
          retryWeatherBtn.textContent = 'Retrying...';
          await onRetryWeather();
        }
      },
      'Retry weather lookup'
    );

  const weatherDays = weather.payload?.days || [];
  const aiObs = ai.state === 'available' ? ai.payload?.observations : null;
  const source = aiObs ? (ai.payload.provider || 'DeepSeek') : provider;

  return el(
    'section',
    { className: 'card' },
    el('h2', {}, 'Supporting checks'),
    el(
      'p',
      { className: 'helper-note' },
      'Supporting checks inform human review and remain separate from workflow status. Seasonal changes and lighting can alter photos. Never infer fraud, legal ownership, or crop-loss percentage from these checks.'
    ),
    el(
      'div',
      { className: 'checks-grid' },
      // 1. Location check
      el(
        'article',
        { className: 'check-card' },
        el('div', { className: 'check-head' }, el('strong', {}, 'Location consistency'), checkBadge(location.state)),
        el('p', { style: 'margin:0 0 6px; font-size:0.9rem;' }, location.summary),
        location.payload?.distance_m !== null && location.payload?.distance_m !== undefined
          ? el(
              'p',
              { className: 'muted', style: 'margin:0; font-size:0.84rem;' },
              `Distance: ${location.payload.distance_m} m • Rough radius: ${location.payload.threshold_radius_m} m`
            )
          : null
      ),
      // 2. Repeated file check
      el(
        'article',
        { className: 'check-card' },
        el('div', { className: 'check-head' }, el('strong', {}, 'Repeated files (SHA-256)'), checkBadge(duplicate.state)),
        el('p', { style: 'margin:0 0 6px; font-size:0.9rem;' }, duplicate.summary),
        duplicate.payload?.matches?.length
          ? el(
              'ul',
              { style: 'margin:0; padding-left:18px; font-size:0.84rem;' },
              duplicate.payload.matches.map((m) => el('li', {}, m.message))
            )
          : null,
        allowActions ? webSearchPanel(duplicate,webProvider,onSearchWeb,evidencePairs) : null
      ),
      // 3. Weather context
      el(
        'article',
        { className: 'check-card' },
        el('div', { className: 'check-head' }, el('strong', {}, 'Weather (Open-Meteo)'), checkBadge(weather.state)),
        el('p', { style: 'margin:0 0 6px; font-size:0.9rem;' }, weather.summary),
        weather.payload?.agreement && el('div',{className:'weather-assessment'},
          matchBadge(weather.payload.agreement.level,'Weather support'),
          el('p',{},weather.payload.agreement.summary)),
        weatherDays.length > 0
          ? el(
              'table',
              { className: 'weather-table' },
              el(
                'thead',
                {},
                el(
                  'tr',
                  {},
                  el('th', {}, 'Date (IST)'),
                  el('th', {}, 'Rain'),
                  el('th', {}, 'Wind'),
                  el('th', {}, 'Temp')
                )
              ),
              el(
                'tbody',
                {},
                weatherDays.map((d) =>
                  el(
                    'tr',
                    {},
                    el('td', {}, d.date),
                    el('td', {}, `${d.precipitation_mm ?? '—'} mm`),
                    el('td', {}, `${d.wind_max_kmh ?? '—'} km/h`),
                    el('td', {}, `${d.temp_min_c ?? '—'}–${d.temp_max_c ?? '—'}°C`)
                  )
                )
              )
            )
          : null,
        onRetryWeather && (weather.state !== 'available' || !weather.payload?.agreement || weather.payload.agreement.retry)
          ? el('div', { className: 'btn-row' }, retryWeatherBtn)
          : null
      ),
      // 4. Optional AI
      el(
        'article',
        { className: 'check-card check-ai', tabIndex: -1 },
        el('div', { className: 'check-head' }, el('strong', {},
          aiObs || (configured && allowActions) ? source + ' photo comparison' : 'AI photo comparison'), checkBadge(ai.state)),
        el('p', { style: 'margin:0 0 6px; font-size:0.9rem;' },
          allowActions && !configured && !aiObs
            ? 'Comparison is offline. Add a Gemini or DeepSeek key on the server to enable it. You can still review every photo.'
            : ai.summary),
        aiObs
          ? el(
              'div',
              { style: 'font-size:0.86rem;' },
              el('p', { style: 'margin:4px 0;' }, el('strong', {}, 'Landmarks: '), aiObs.landmark_match),
              el('p', { style: 'margin:4px 0;' }, el('strong', {}, 'Visible condition: '), aiObs.visible_severity),
              el(
                'ul',
                { style: 'margin:4px 0; padding-left:18px;' },
                Object.entries(aiObs.direction_observations || {}).map(([d, obs]) =>
                  el('li', {}, el('strong', {}, `${d}: `), obs)
                )
              ),
              el('p', { className: 'muted', style: 'margin:4px 0;' }, el('strong', {}, 'Limitations: '), aiObs.limitations)
            )
          : null,
        allowActions && configured && onAnalyzeAi && !aiObs?.cause_match
          ? el(
              'div',
              { style: 'margin-top:8px;' },
              el(
                'label',
                { className: 'checkbox-row', for: 'ai-consent-checkbox', style: 'font-size:0.84rem;' },
                aiConsentBox,
                el('span', {}, 'I consent to sending the four photo pairs, crop and reported cause to ' + provider + ' for comparison. ',
                  provider === 'Gemini' ? 'Use synthetic demo data only. Google may use free-tier inputs to improve its products.' : '')
              ),
              aiBtn
            )
          : null
      )
    )
  );
}
