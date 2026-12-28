import { CLAIM_STATUSES } from '../../../shared/constants.js';
import { api } from '../lib/api.js';
import {
  alertBanner,
  checkBadge,
  el,
  formatTimestamp,
  renderEmptyState,
  renderLoadingState,
  statusChip
} from '../lib/ui.js';

export function renderOfficerQueueView({ user, navigate }) {
  const container = el('div');
  let activeStatus = 'All';
  let searchQuery = '';

  const searchInput = el('input', {
    id: 'queue-search',
    type: 'search',
    placeholder: 'Search by tracking code (e.g. FP-7A21D930)'
  });

  const statusSelect = el(
    'select',
    { id: 'queue-status' },
    ['All', ...CLAIM_STATUSES].map((s) => el('option', { value: s }, s))
  );

  const listSlot = el('div');

  async function loadQueue() {
    listSlot.replaceChildren(renderLoadingState('Loading officer review queue...'));
    try {
      const res = await api.listClaims({
        view: 'officer',
        status: activeStatus,
        q: searchQuery
      });
      renderClaims(res.claims || []);
    } catch (err) {
      listSlot.replaceChildren(
        alertBanner(
          'error',
          'Could not load review queue',
          err.message,
          el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: loadQueue }, 'Retry')
        )
      );
    }
  }

  function renderClaims(claims) {
    listSlot.replaceChildren();
    if (claims.length === 0) {
      listSlot.appendChild(
        renderEmptyState(
          'No matching claims',
          'Adjust the tracking code search or status filter to inspect other claims.'
        )
      );
      return;
    }

    listSlot.appendChild(
      el(
        'div',
        { className: 'list-grid' },
        claims.map((c) => {
          const checks = c.checks_summary || {};
          return el(
            'article',
            { className: 'item-card' },
            el(
              'div',
              { className: 'item-head' },
              el('span', { className: 'tracking-code' }, c.tracking_code),
              statusChip(c.status)
            ),
            el('div', {}, el('strong', {}, c.farm_name), ` (${c.village} • ${c.crop})`),
            el('div', { className: 'muted', style: 'font-size:0.88rem;' }, `Farmer: ${c.farmer_name || '—'} • Incident: ${c.incident_date}`),
            el('div', { className: 'muted', style: 'font-size:0.86rem;' }, `Cause: ${c.cause} • Updated: ${formatTimestamp(c.updated_at)}`),
            el(
              'div',
              { style: 'display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; align-items:center;' },
              checks.location ? el('span', { className: 'muted', style: 'font-size:0.8rem;' }, 'Location:') : null,
              checks.location ? checkBadge(checks.location) : null,
              checks.duplicate === 'flagged' ? checkBadge('flagged') : null,
              checks.weather === 'unavailable' ? el('span', { className: 'muted', style: 'font-size:0.8rem;' }, 'Weather:') : null,
              checks.weather === 'unavailable' ? checkBadge('unavailable') : null
            ),
            el(
              'div',
              { className: 'btn-row' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  onClick: () => navigate(`/officer/claims/${c.id}`)
                },
                c.status === 'Submitted' ? 'Open & start review' : 'Open review'
              )
            )
          );
        })
      )
    );
  }

  const filterForm = el(
    'form',
    {
      className: 'card',
      onSubmit: (e) => {
        e.preventDefault();
        searchQuery = searchInput.value.trim();
        activeStatus = statusSelect.value;
        loadQueue();
      }
    },
    el(
      'div',
      { className: 'form-grid' },
      el('div', { className: 'field' }, el('label', { for: 'queue-search' }, 'Search tracking code'), searchInput),
      el('div', { className: 'field' }, el('label', { for: 'queue-status' }, 'Filter by status'), statusSelect)
    ),
    el(
      'div',
      { className: 'btn-row', style: 'margin-top:0;' },
      el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, 'Apply filter'),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => {
            searchInput.value = '';
            statusSelect.value = 'All';
            searchQuery = '';
            activeStatus = 'All';
            loadQueue();
          }
        },
        'Reset'
      )
    )
  );

  statusSelect.addEventListener('change', () => {
    activeStatus = statusSelect.value;
    searchQuery = searchInput.value.trim();
    loadQueue();
  });

  container.appendChild(
    el(
      'div',
      { className: 'page-head' },
      el('div', {}, el('h1', {}, 'Officer review queue'), el('p', { className: 'muted' }, `Officer: ${user.name}`)),
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: loadQueue }, 'Refresh')
    )
  );
  container.appendChild(
    el(
      'p',
      { className: 'helper-note' },
      'Every claim remains accessible regardless of location, duplicate, weather, or AI check status. Every officer decision requires a written remark.'
    )
  );
  container.appendChild(filterForm);
  container.appendChild(listSlot);

  loadQueue();
  return container;
}
