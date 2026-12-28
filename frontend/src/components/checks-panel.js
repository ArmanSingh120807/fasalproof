import { checkBadge, el } from '../lib/ui.js';

export function renderChecksPanel({ checks = {}, allowActions = false, onRetryWeather, onAnalyzeAi }) {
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
        aiBtn.disabled = true;
        aiBtn.textContent = 'Running comparison...';
        await onAnalyzeAi(true);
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
  const aiObs = ai.payload?.observations || null;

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
          : null
      ),
      // 3. Weather context
      el(
        'article',
        { className: 'check-card' },
        el('div', { className: 'check-head' }, el('strong', {}, 'Weather (Open-Meteo)'), checkBadge(weather.state)),
        el('p', { style: 'margin:0 0 6px; font-size:0.9rem;' }, weather.summary),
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
        onRetryWeather && (weather.state === 'unavailable' || weather.state === 'pending')
          ? el('div', { className: 'btn-row' }, retryWeatherBtn)
          : null
      ),
      // 4. Optional AI
      el(
        'article',
        { className: 'check-card' },
        el('div', { className: 'check-head' }, el('strong', {}, 'Optional AI comparison'), checkBadge(ai.state)),
        el('p', { style: 'margin:0 0 6px; font-size:0.9rem;' }, ai.summary),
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
        allowActions && onAnalyzeAi
          ? el(
              'div',
              { style: 'margin-top:8px;' },
              el(
                'label',
                { className: 'checkbox-row', for: 'ai-consent-checkbox', style: 'font-size:0.84rem;' },
                aiConsentBox,
                el('span', {}, 'Consent to send only the 4 photo pairs, crop, and cause to DeepSeek for supporting observations.')
              ),
              aiBtn
            )
          : null
      )
    )
  );
}
