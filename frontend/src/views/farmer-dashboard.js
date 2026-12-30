import { api } from '../lib/api.js';
import { icon } from '../lib/symbols.js';
import { loadClaimDraft, clearClaimDraft } from '../lib/drafts.js';
import {
  alertBanner,
  el,
  formatTimestamp,
  renderEmptyState,
  renderLoadingState,
  statusChip
} from '../lib/ui.js';

export function renderFarmerDashboard({ user, navigate }) {
  const container = el('div');
  container.appendChild(renderLoadingState('Loading your farms and claims...'));

  async function load() {
    container.replaceChildren(renderLoadingState('Loading your farms and claims...'));
    try {
      const [farmsRes, claimsRes, draftRes] = await Promise.all([
        api.listFarms(),
        api.listClaims(),
        loadClaimDraft(user.id)
      ]);
      renderContent(farmsRes.farms || [], claimsRes.claims || [], draftRes);
    } catch (err) {
      container.replaceChildren(
        alertBanner(
          'error',
          'Could not load dashboard',
          err.message,
          el(
            'button',
            { type: 'button', className: 'btn btn-secondary btn-sm', onClick: load },
            'Retry'
          )
        )
      );
    }
  }

  function renderContent(farms, claims, draftRes) {
    container.replaceChildren();

    const needsAction = claims.filter((c) => c.status === 'Evidence requested').length;
    const reviewed = claims.filter((c) =>
      ['Under review', 'Inspection required', 'Approval recommended'].includes(c.status)
    ).length;

    container.appendChild(
      el(
        'div',
        { className: 'page-head meadow' },
        el('div', {}, el('span',{className:'eyebrow'}, 'Farmer dashboard'),
          el('h1', {}, 'Welcome, ' + user.name.split(' ')[0]),
          el('p', {}, farms.length ? 'Your farms and damage reports in one place.' : 'Start with your policy and four field photos.')),
        el(
          'div',
          { className: 'btn-row', style: 'margin-top:0;' },
          el(
            'button',
            {
              type: 'button',
              className: farms.length ? 'btn btn-secondary' : 'btn btn-primary',
              onClick: () => navigate('/farms/new')
            },
            icon('MapPinned'), 'Register farm'
          ),
          farms.length > 0
            ? el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary',
                  onClick: () => navigate('/claims/new')
                },
                icon('CloudRain'), 'Report damage'
              )
            : null
        )
      )
    );

    if (draftRes.error) {
      container.appendChild(alertBanner('warning', 'Draft storage notice', draftRes.error));
    }

    if (draftRes.draft) {
      const draft = draftRes.draft;
      container.appendChild(
        alertBanner(
          'warning',
          'Saved local draft (not submitted — no receipt)',
          `Unsent damage report saved on ${formatTimestamp(draft.savedAt)}. Resume to submit with the same request ID.`,
          el(
            'div',
            { className: 'btn-row', style: 'margin-top:0;' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: () => navigate('/claims/new?resume=1')
              },
              'Resume draft'
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                onClick: async () => {
                  await clearClaimDraft(user.id);
                  load();
                }
              },
              'Discard draft'
            )
          )
        )
      );
    }

    // Metrics
    container.appendChild(
      el(
        'section',
        { className: 'stats-grid', 'aria-label': 'Summary counts' },
        statCard(farms.length, 'Registered farms','Sprout'),
        statCard(claims.length, 'Total claims','FileText'),
        statCard(needsAction, 'Needs action','Clock3'),
        statCard(reviewed, 'Reviewed','CircleCheck')
      )
    );

    // First-time empty state vs farms list
    const farmsSection = el('section', { className: 'card' }, el('h2', {}, 'Registered farms'));
    if (farms.length === 0) {
      farmsSection.appendChild(
        renderEmptyState(
          'Register your first farm',
          'Capture four reference views (North, East, South, West) from one memorable spot before reporting crop damage.',
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              onClick: () => navigate('/farms/new')
            },
            'Register farm'
          )
        )
      );
    } else {
      farmsSection.appendChild(
        el(
          'div',
          { className: 'list-grid' },
          farms.map((f) =>
            el(
              'article',
              { className: 'item-card' },
              el(
                'div',
                { className: 'item-head' },
                el('strong', {}, f.name),
                el('span', { className: 'chip chip-neutral' }, `${f.area_acres} ac`)
              ),
              el('div', { className: 'muted' }, `${f.village} • ${f.crop}`),
              el(
                'div',
                { className: 'muted', style: 'font-size:0.85rem;' },
                `Pin: ${f.lat.toFixed(4)}, ${f.lng.toFixed(4)} (${f.gps_source === 'manual' ? 'manual — approximate' : 'device GPS'})`
              ),
              el(
                'div',
                { className: 'btn-row' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-secondary btn-sm',
                    onClick: () => navigate(`/farms/${f.id}`)
                  },
                  'View farm & photos'
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-primary btn-sm',
                    onClick: () => navigate(`/claims/new?farm_id=${encodeURIComponent(f.id)}`)
                  },
                  'Report damage'
                )
              )
            )
          )
        )
      );
    }
    container.appendChild(farmsSection);

    // Claims list
    const claimsSection = el('section', { className: 'card' }, el('h2', {}, 'Damage claims'));
    if (claims.length === 0) {
      claimsSection.appendChild(
        el(
          'p',
          { className: 'muted' },
          farms.length === 0
            ? 'Register a farm first to submit a damage claim.'
            : 'No claims submitted yet. Select a farm above to report damage.'
        )
      );
    } else {
      claimsSection.appendChild(
        el(
          'div',
          { className: 'list-grid' },
          claims.map((c) =>
            el(
              'article',
              { className: 'item-card' },
              el(
                'div',
                { className: 'item-head' },
                el('span', { className: 'tracking-code' }, c.tracking_code),
                statusChip(c.status)
              ),
              el('div', {}, `${c.farm_name} (${c.crop})`),
              el('div', { className: 'muted' }, `${c.incident_date} • ${c.cause}`),
              c.status === 'Evidence requested' && c.requested_directions?.length
                ? el(
                    'div',
                    { className: 'alert alert-warning', style: 'margin:4px 0; padding:8px 10px;' },
                    el(
                      'p',
                      { className: 'alert-text' },
                      `Action needed: replace ${c.requested_directions.join(', ')} view(s).`
                    )
                  )
                : null,
              el(
                'div',
                { className: 'btn-row' },
                el(
                  'button',
                  {
                    type: 'button',
                    className: c.status === 'Evidence requested' ? 'btn btn-warn btn-sm' : 'btn btn-secondary btn-sm',
                    onClick: () => navigate(`/claims/${c.id}`)
                  },
                  c.status === 'Evidence requested' ? 'Upload requested view' : 'Open receipt & timeline'
                )
              )
            )
          )
        )
      );
    }
    container.appendChild(claimsSection);
  }

  load();
  return container;
}

function statCard(value, label, symbol) {
  return el(
    'div',
    { className: 'stat-card' },
    icon(symbol,22),
    el('div', { className: 'stat-value' }, String(value)),
    el('div', { className: 'stat-label' }, label)
  );
}
