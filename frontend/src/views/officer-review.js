import { DIRECTIONS } from '../../../shared/constants.js';
import { renderChecksPanel } from '../components/checks-panel.js';
import { api } from '../lib/api.js';
import {
  alertBanner,
  el,
  formatTimestamp,
  renderLoadingState,
  renderPhotoPairViewer,
  renderTimeline,
  statusChip
} from '../lib/ui.js';

export function renderOfficerReviewView({ claimId, navigate }) {
  const container = el('div');
  container.appendChild(renderLoadingState('Loading claim evidence and checks...'));

  async function load(noticeBanner = null) {
    try {
      const data = await api.getClaim(claimId);
      render(data, noticeBanner);
    } catch (err) {
      container.replaceChildren(
        alertBanner(
          'error',
          'Unable to load claim',
          err.message,
          el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/officer') }, 'Back to queue')
        )
      );
    }
  }

  function render(data, noticeBanner) {
    const { claim, evidence_pairs, checks, history } = data;
    container.replaceChildren();

    const alertSlot = el('div');
    if (noticeBanner) alertSlot.appendChild(noticeBanner);

    container.appendChild(
      el(
        'div',
        { className: 'page-head' },
        el(
          'div',
          {},
          el(
            'div',
            { style: 'display:flex; align-items:center; gap:10px; flex-wrap:wrap;' },
            el('h1', {}, claim.tracking_code),
            statusChip(claim.status)
          ),
          el(
            'p',
            { className: 'muted', style: 'margin:4px 0 0;' },
            `${claim.farm.name} (${claim.farm.village} • ${claim.farm.crop} • ${claim.farm.area_acres} ac) • Incident: ${claim.incident_date} • ${claim.cause}`
          )
        ),
        el(
          'button',
          { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/officer') },
          'Back to queue'
        )
      )
    );

    container.appendChild(alertSlot);

    // 1. Photo pairs
    container.appendChild(
      el(
        'section',
        { className: 'card' },
        el('h2', {}, 'Photo-pair comparison (Reference vs Claim)'),
        renderPhotoPairViewer(evidence_pairs)
      )
    );

    // 2. Supporting checks (separate from workflow status)
    container.appendChild(
      renderChecksPanel({
        checks,
        allowActions: true,
        onRetryWeather: async () => {
          try {
            await api.retryWeather(claim.id);
            await load(alertBanner('info', 'Weather check updated', 'Weather context refreshed.'));
          } catch (err) {
            alertSlot.replaceChildren(alertBanner('error', 'Weather retry failed', err.message));
          }
        },
        onAnalyzeAi: async (consent) => {
          try {
            const res = await api.analyzeClaim(claim.id, consent);
            await load(
              alertBanner(
                res.check.state === 'available' ? 'success' : 'warning',
                'AI comparison finished',
                res.check.summary
              )
            );
          } catch (err) {
            alertSlot.replaceChildren(alertBanner('error', 'AI comparison error', err.message));
          }
        }
      })
    );

    // 3. Officer action panel
    container.appendChild(renderActionPanel(claim));

    // 4. History
    container.appendChild(
      el('section', { className: 'card' }, el('h2', {}, 'Audit timeline & remarks'), renderTimeline(history))
    );
  }

  function renderActionPanel(claim) {
    const panel = el('section', { className: 'card' }, el('h2', {}, 'Officer decision & remark'));
    const actionErrorSlot = el('div');
    panel.appendChild(actionErrorSlot);

    if (claim.status === 'Approval recommended') {
      panel.appendChild(
        alertBanner(
          'success',
          'Final demo status: Approval recommended',
          'Demo workflow complete. This status is a recommendation only and does not issue insurance or approve payments.'
        )
      );
      return panel;
    }

    if (claim.status === 'Evidence requested') {
      panel.appendChild(
        alertBanner(
          'info',
          'Waiting for farmer evidence replacement',
          `Requested direction(s): ${(claim.requested_directions || []).join(', ')}. Claim returns to Under review after farmer upload.`
        )
      );
      return panel;
    }

    const remarkInput = el('textarea', {
      id: 'officer-remark',
      required: true,
      placeholder:
        claim.status === 'Submitted'
          ? 'Required remark (e.g. Opening desk review of four directional pairs)'
          : claim.status === 'Inspection required'
            ? 'Required field inspection notes before resuming desk review...'
            : 'Required remark explaining your decision or instructions for the farmer...'
    });

    async function submitTransition(targetStatus, requestedDirections = undefined) {
      actionErrorSlot.replaceChildren();
      const remark = remarkInput.value.trim();
      if (!remark) {
        actionErrorSlot.appendChild(
          alertBanner('error', 'Remark required', 'Enter a non-empty remark before taking an officer action.')
        );
        return;
      }
      if (targetStatus === 'Evidence requested' && (!requestedDirections || requestedDirections.length === 0)) {
        actionErrorSlot.appendChild(
          alertBanner('error', 'Direction required', 'Select at least one direction (North, East, South, West) to request replacement evidence.')
        );
        return;
      }
      try {
        const updated = await api.reviewClaim(claim.id, {
          status: targetStatus,
          remark,
          requested_directions: requestedDirections
        });
        render(
          updated,
          alertBanner('success', `Updated to ${updated.claim.status}`, `Recorded remark at ${formatTimestamp(updated.claim.updated_at)}.`)
        );
      } catch (err) {
        actionErrorSlot.appendChild(alertBanner('error', 'Action failed', err.message));
      }
    }

    panel.appendChild(
      el(
        'div',
        { className: 'field' },
        el(
          'label',
          { for: 'officer-remark' },
          claim.status === 'Inspection required' ? 'Field inspection notes (required)' : 'Officer remark (required)'
        ),
        remarkInput
      )
    );

    if (claim.status === 'Submitted') {
      panel.appendChild(
        el(
          'div',
          { className: 'btn-row' },
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              onClick: () => submitTransition('Under review')
            },
            'Start review'
          )
        )
      );
      return panel;
    }

    if (claim.status === 'Inspection required') {
      panel.appendChild(
        el(
          'div',
          { className: 'btn-row' },
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              onClick: () => submitTransition('Under review')
            },
            'Save field notes & resume review'
          )
        )
      );
      return panel;
    }

    // Status === 'Under review'
    const dirCheckboxes = {};
    const dirGroup = el(
      'div',
      { style: 'display:flex; flex-wrap:wrap; gap:14px; margin:8px 0 12px;' },
      DIRECTIONS.map((dir) => {
        const cb = el('input', { id: `req-dir-${dir}`, type: 'checkbox', value: dir });
        dirCheckboxes[dir] = cb;
        return el(
          'label',
          { for: `req-dir-${dir}`, style: 'display:inline-flex; align-items:center; gap:6px; font-weight:600;' },
          cb,
          dir
        );
      })
    );

    panel.appendChild(
      el(
        'div',
        { className: 'helper-note', style: 'margin-bottom:10px;' },
        el('strong', {}, 'If requesting clearer photos, select direction(s):'),
        dirGroup
      )
    );

    panel.appendChild(
      el(
        'div',
        { className: 'btn-row' },
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-warn',
            onClick: () => {
              const selected = DIRECTIONS.filter((d) => dirCheckboxes[d].checked);
              submitTransition('Evidence requested', selected);
            }
          },
          'Request evidence'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary',
            onClick: () => submitTransition('Inspection required')
          },
          'Request inspection'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-primary',
            onClick: () => submitTransition('Approval recommended')
          },
          'Recommend approval (demo)'
        )
      )
    );

    panel.appendChild(
      el(
        'p',
        { className: 'muted', style: 'margin-top:10px; font-size:0.85rem; margin-bottom:0;' },
        'Note: "Recommend approval" is the final demo status only — never an insurer approval or payment.'
      )
    );

    return panel;
  }

  load();
  return container;
}
