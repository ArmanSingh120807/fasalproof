import { DIRECTIONS } from '../../../shared/constants.js';

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === null || val === undefined || val === false) continue;
    if (key === 'className') {
      node.className = val;
    } else if (key === 'dataset') {
      for (const [dk, dv] of Object.entries(val)) {
        node.dataset[dk] = dv;
      }
    } else if (key.startsWith('on') && typeof val === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (key in node && key !== 'list' && key !== 'type' && key !== 'for') {
      node[key] = val;
    } else {
      node.setAttribute(key, val === true ? '' : String(val));
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(
      child instanceof Node ? child : document.createTextNode(String(child))
    );
  }
  return node;
}

export function clearEl(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function formatTimestamp(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short'
    }) + ' IST';
  } catch {
    return iso;
  }
}

export function statusChip(status) {
  const map = {
    Draft: 'chip-draft',
    Submitted: 'chip-submitted',
    'Under review': 'chip-review',
    'Evidence requested': 'chip-action',
    'Inspection required': 'chip-inspection',
    'Approval recommended': 'chip-recommended'
  };
  return el('span', { className: `chip ${map[status] || 'chip-neutral'}` }, status);
}

export function checkBadge(state) {
  const labelMap = {
    within_range: 'Within range',
    outside_range: 'Outside range',
    approximate: 'Approximate (manual pin)',
    uncertain: 'Uncertain (>150 m)',
    unavailable: 'Unavailable',
    flagged: 'Flagged for review',
    none_found: 'No exact match',
    available: 'Available',
    stale: 'Stale (evidence changed)',
    not_run: 'Not run',
    pending: 'Pending'
  };
  const clsMap = {
    within_range: 'chip-recommended',
    none_found: 'chip-recommended',
    available: 'chip-recommended',
    outside_range: 'chip-action',
    flagged: 'chip-action',
    approximate: 'chip-inspection',
    uncertain: 'chip-inspection',
    stale: 'chip-inspection',
    unavailable: 'chip-neutral',
    not_run: 'chip-neutral',
    pending: 'chip-neutral'
  };
  return el(
    'span',
    { className: `chip ${clsMap[state] || 'chip-neutral'}` },
    labelMap[state] || state
  );
}

export function alertBanner(kind, title, message, actionNode = null) {
  return el(
    'div',
    { className: `alert alert-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    el(
      'div',
      { className: 'alert-body' },
      title ? el('strong', { className: 'alert-title' }, title) : null,
      el('p', { className: 'alert-text' }, message)
    ),
    actionNode
  );
}

export function renderLoadingState(message = 'Loading...') {
  return el(
    'div',
    { className: 'state-box', role: 'status', 'aria-live': 'polite' },
    el('div', { className: 'spinner', 'aria-hidden': 'true' }),
    el('p', {}, message)
  );
}

export function renderEmptyState(title, message, ctaNode = null) {
  return el(
    'div',
    { className: 'state-box empty-state' },
    el('h2', {}, title),
    el('p', { className: 'muted' }, message),
    ctaNode
  );
}

export function renderTimeline(history = []) {
  if (!history.length) {
    return el('p', { className: 'muted' }, 'No history recorded yet.');
  }
  return el(
    'ol',
    { className: 'timeline' },
    history.map((item) =>
      el(
        'li',
        { className: 'timeline-item' },
        el(
          'div',
          { className: 'timeline-head' },
          statusChip(item.to_status),
          el('span', { className: 'timeline-actor' }, `${item.actor_name} (${item.actor_role})`),
          el('time', { className: 'timeline-time' }, formatTimestamp(item.created_at))
        ),
        item.requested_directions && item.requested_directions.length
          ? el(
              'p',
              { className: 'timeline-dirs' },
              `Requested directions: ${item.requested_directions.join(', ')}`
            )
          : null,
        el('p', { className: 'timeline-remark' }, item.remark)
      )
    )
  );
}

export function openImageZoomModal(src, caption) {
  const overlay = el(
    'div',
    {
      className: 'modal-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': caption,
      onClick: (e) => {
        if (e.target === overlay) close();
      }
    },
    el(
      'div',
      { className: 'modal-card' },
      el(
        'div',
        { className: 'modal-head' },
        el('strong', {}, caption),
        el(
          'div',
          { className: 'modal-actions' },
          el(
            'a',
            {
              href: src,
              target: '_blank',
              rel: 'noopener noreferrer',
              className: 'btn btn-secondary btn-sm'
            },
            'Open original'
          ),
          el(
            'button',
            { type: 'button', className: 'btn btn-primary btn-sm', onClick: close },
            'Close'
          )
        )
      ),
      el('img', { src, alt: caption, className: 'modal-img' })
    )
  );

  function onKey(e) {
    if (e.key === 'Escape') close();
  }
  function close() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  }
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
}

export function renderPhotoPairViewer(evidencePairs = {}) {
  return el(
    'div',
    { className: 'pair-viewer-wrap' },
    el(
      'p',
      { className: 'helper-note' },
      'Direction labels (North, East, South, West) originate from the farmer and are not AI-verified.'
    ),
    el(
      'div',
      { className: 'pairs-grid' },
      DIRECTIONS.map((dir) => {
        const pair = evidencePairs[dir] || { reference: null, latest: null, versions: [] };
        const refImg = pair.reference;
        const latestImg = pair.latest;
        const earlierVersions = (pair.versions || []).filter(
          (v) => !latestImg || v.id !== latestImg.id
        );

        return el(
          'article',
          { className: 'pair-card' },
          el(
            'header',
            { className: 'pair-header' },
            el('h3', {}, `${dir} view`),
            latestImg
              ? el('span', { className: 'version-tag' }, `Latest: v${latestImg.version}`)
              : null
          ),
          el(
            'div',
            { className: 'pair-images' },
            renderPairSlot(refImg, `${dir} — Farm reference (v1)`),
            renderPairSlot(
              latestImg,
              latestImg ? `${dir} — Claim (v${latestImg.version})` : `${dir} — Missing`
            )
          ),
          earlierVersions.length > 0
            ? el(
                'details',
                { className: 'version-history' },
                el(
                  'summary',
                  {},
                  `Earlier versions retained (${earlierVersions.length})`
                ),
                el(
                  'div',
                  { className: 'earlier-grid' },
                  earlierVersions.map((ver) =>
                    renderPairSlot(ver, `${dir} — Earlier v${ver.version}`)
                  )
                )
              )
            : null
        );
      })
    )
  );
}

function renderPairSlot(photo, label) {
  if (!photo) {
    return el('div', { className: 'pair-slot missing' }, el('span', {}, label));
  }
  return el(
    'figure',
    { className: 'pair-slot' },
    el(
      'button',
      {
        type: 'button',
        className: 'pair-thumb-btn',
        'aria-label': `Zoom ${label}`,
        onClick: () => openImageZoomModal(photo.url, label)
      },
      el('img', { src: photo.url, alt: label, loading: 'lazy' })
    ),
    el('figcaption', {}, label)
  );
}
