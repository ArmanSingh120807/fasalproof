import { api } from '../lib/api.js';
import { alertBanner, el, openImageZoomModal, renderLoadingState } from '../lib/ui.js';

export function renderFarmDetailView({ farmId, navigate }) {
  const container = el('div');
  container.appendChild(renderLoadingState('Loading farm details...'));

  async function load() {
    try {
      const data = await api.getFarm(farmId);
      const { farm, reference_photos } = data;
      container.replaceChildren(
        el(
          'div',
          { className: 'page-head' },
          el('div', {}, el('h1', {}, farm.name), el('p', { className: 'muted' }, `${farm.village} • ${farm.crop} • ${farm.area_acres} acres`)),
          el(
            'div',
            { className: 'btn-row', style: 'margin-top:0;' },
            el(
              'button',
              { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/') },
              'Back'
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: () => navigate(`/claims/new?farm_id=${encodeURIComponent(farm.id)}`)
              },
              'Report damage'
            )
          )
        ),
        el(
          'section',
          { className: 'card' },
          el('h2', {}, 'Farm record'),
          el(
            'p',
            {},
            `Coordinates: ${farm.lat.toFixed(6)}, ${farm.lng.toFixed(6)} (${farm.gps_source === 'manual' ? 'Manual — approximate' : 'Device GPS'})`
          ),
          farm.policy_ref ? el('p', {}, `Policy reference: ${farm.policy_ref}`) : null,
          farm.policy_document ? el('p', {}, [farm.policy_document.season, farm.policy_document.plot && 'Plot ' + farm.policy_document.plot].filter(Boolean).join(' · '),
            '  ', el('a', {href:farm.policy_document.url, download:'farm-policy.pdf'},'Download policy PDF')) : null,
          el(
            'p',
            { className: 'helper-note', style: 'margin-bottom:0;' },
            'Local farm record for evidence pairing only; not legal proof of land ownership.'
          )
        ),
        el(
          'section',
          { className: 'card' },
          el('h2', {}, 'Four reference views'),
          el(
            'div',
            { className: 'directions-grid' },
            (reference_photos || []).map((p) =>
              el(
                'figure',
                { className: 'pair-slot' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'pair-thumb-btn',
                    onClick: () => openImageZoomModal(p.url, `${p.direction} reference`)
                  },
                  el('img', { src: p.url, alt: `${p.direction} reference` })
                ),
                el('figcaption', {}, `${p.direction} (Reference v${p.version})`)
              )
            )
          )
        )
      );
    } catch (err) {
      container.replaceChildren(
        alertBanner(
          'error',
          'Unable to load farm',
          err.message,
          el(
            'button',
            { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/') },
            'Dashboard'
          )
        )
      );
    }
  }

  load();
  return container;
}
