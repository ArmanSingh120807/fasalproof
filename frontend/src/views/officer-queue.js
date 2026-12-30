import { CLAIM_STATUSES } from '../../../shared/constants.js';
import { api } from '../lib/api.js';
import { icon } from '../lib/symbols.js';
import { evidenceRating } from '../components/evidence-rating.js';
import { matchBadge } from '../components/report-match.js';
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
  let selected = -1;
  const groups = el('div',{className:'queue-tabs','aria-label':'Review priorities'});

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

  function renderClaims(all) {
    groups.replaceChildren(...['All claims','Follow up','Check evidence','Ready to review','Waiting','Reviewed'].map((name,i)=>{
      const rank = i-1;
      const count = rank < 0 ? all.length : all.filter(c=>c.review.rank===rank).length;
      return el('button',{type:'button','aria-pressed':String(selected===rank),onClick:()=>{
        selected = rank;
        renderClaims(all);
        groups.children[i].focus();
      }}, name, el('span',{},String(count)));
    }));
    const claims = selected < 0 ? all : all.filter(c=>c.review.rank===selected);
    listSlot.replaceChildren();
    if (claims.length === 0) {
      listSlot.appendChild(
        renderEmptyState(
          'No matching claims',
          all.length ? 'Select All claims to see other priorities.' : 'Reports appear here after a farmer submits the four damage photos. Check your search and status filters.'
        )
      );
      return;
    }

    listSlot.appendChild(
      el(
        'div',
        { className: 'queue-list' },
        claims.map((c) => {
          const checks = c.checks_summary || {};
          return el(
            'article',
            { className: 'item-card queue-entry' },
            el('div',{className:'priority-head'},el('span',{className:'priority p'+c.review.rank},c.review.label),
              el('strong',{},c.review.action),evidenceRating(c.review,true)),
            el('div',{},
            el(
              'div',
              { className: 'item-head' },
              el('span', { className: 'tracking-code' }, c.tracking_code),
              statusChip(c.status)
            ),
            el('div', {}, el('strong', {}, c.farm_name), ` (${c.village} • ${c.crop})`),
            el('div', { className: 'muted', style: 'font-size:0.88rem;' }, `Farmer: ${c.farmer_name || '—'} • Incident: ${c.incident_date}`),
            el('div', { className: 'muted', style: 'font-size:0.86rem;' }, `Cause: ${c.cause} • Updated: ${formatTimestamp(c.updated_at)}`)),
            el(
              'div',
              { style: 'display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; align-items:center;' },
              checks.location ? el('span', { className: 'muted', style: 'font-size:0.8rem;' }, 'GPS') : null,
              checks.location ? checkBadge(checks.location) : null,
              checks.duplicate === 'flagged' ? el('span',{className:'chip chip-action'},'Repeated file') : null,
              c.review.signals?.web==='flagged' ? el('span',{className:'chip chip-action'},'Web image match') : null,
              c.review.signals?.photo && matchBadge(c.review.signals.photo,'Photos'),
              c.review.signals?.notes && matchBadge(c.review.signals.notes,'Notes'),
              c.review.signals?.weather && matchBadge(c.review.signals.weather,'Weather'),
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
                'Open review', icon('ArrowRight',16)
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
            selected = -1;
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
      'Inspections and active reports open for 24 hours come first, followed by evidence checks. Oldest first within each group. Only officers change claim status.'
    )
  );
  container.appendChild(filterForm);
  container.appendChild(groups);
  container.appendChild(listSlot);

  loadQueue();
  return container;
}
