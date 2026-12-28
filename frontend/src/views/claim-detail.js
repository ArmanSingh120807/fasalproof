import { renderChecksPanel } from '../components/checks-panel.js';
import { api } from '../lib/api.js';
import { resizeImageToJpeg } from '../lib/image.js';
import {
  alertBanner,
  el,
  formatTimestamp,
  renderLoadingState,
  renderPhotoPairViewer,
  renderTimeline,
  statusChip
} from '../lib/ui.js';

export function renderClaimDetailView({ claimId, justSubmitted, navigate }) {
  const container = el('div');
  container.appendChild(renderLoadingState('Loading claim receipt and evidence...'));

  async function load(bannerOverride = null) {
    try {
      const data = await api.getClaim(claimId);
      render(data, bannerOverride);
    } catch (err) {
      container.replaceChildren(
        alertBanner(
          'error',
          'Unable to load claim',
          err.message,
          el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/') }, 'Dashboard')
        )
      );
    }
  }

  function render(data, bannerOverride) {
    const { claim, evidence_pairs, checks, history } = data;
    container.replaceChildren();

    const alertSlot = el('div');
    if (bannerOverride) {
      alertSlot.appendChild(bannerOverride);
    } else if (justSubmitted) {
      alertSlot.appendChild(
        alertBanner(
          'success',
          'Claim submitted and receipt issued',
          `Tracking code ${claim.tracking_code} confirmed by the server.`
        )
      );
    }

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
            `${claim.farm.name} (${claim.farm.village} • ${claim.farm.crop}) • Incident: ${claim.incident_date} • ${claim.cause}`
          )
        ),
        el(
          'button',
          { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/') },
          'Back to dashboard'
        )
      )
    );

    container.appendChild(alertSlot);

    if (claim.status === 'Approval recommended') {
      container.appendChild(
        alertBanner(
          'success',
          'Demo status: Approval recommended',
          'An officer recorded a demo recommendation. FasalProof does not issue insurance, file with an insurer, or approve payouts.'
        )
      );
    }

    // Follow-up replacement section when Evidence requested
    if (claim.status === 'Evidence requested') {
      const latestOfficerRemark = [...history]
        .reverse()
        .find((h) => h.actor_role === 'officer' && h.to_status === 'Evidence requested');
      const requestedDirs = claim.requested_directions || [];
      const replacementFiles = {};
      const uploadAlert = el('div');
      const noteInput = el('input', {
        id: 'replacement-note',
        placeholder: 'Optional note for the officer (e.g. retaken in daylight)'
      });
      const sendBtn = el('button', { type: 'submit', className: 'btn btn-primary' }, 'Upload replacement photo(s) & return to review');

      const followUpForm = el(
        'form',
        {
          onSubmit: async (e) => {
            e.preventDefault();
            uploadAlert.replaceChildren();
            const entries = Object.entries(replacementFiles).filter(([, f]) => Boolean(f));
            if (entries.length === 0) {
              uploadAlert.replaceChildren(
                alertBanner('error', 'No replacement selected', `Attach at least one requested photo (${requestedDirs.join(', ')}).`)
              );
              return;
            }
            const fd = new FormData();
            for (const [dir, file] of entries) {
              fd.set(`photo_${dir}`, file);
            }
            if (noteInput.value.trim()) fd.set('note', noteInput.value.trim());

            sendBtn.disabled = true;
            sendBtn.textContent = 'Uploading replacement...';
            try {
              const updated = await api.replaceEvidence(claim.id, fd);
              render(
                updated,
                alertBanner(
                  'success',
                  'Replacement uploaded',
                  'Earlier photo versions were preserved and your claim has returned to Under review.'
                )
              );
            } catch (err) {
              sendBtn.disabled = false;
              sendBtn.textContent = 'Upload replacement photo(s) & return to review';
              uploadAlert.replaceChildren(alertBanner('error', 'Upload failed', err.message));
            }
          }
        },
        el(
          'div',
          { className: 'directions-grid' },
          requestedDirs.map((dir) => {
            const previewEl = el('div');
            const input = el('input', {
              id: `replace-${dir}`,
              type: 'file',
              accept: 'image/*',
              capture: 'environment'
            });
            input.addEventListener('change', async () => {
              const file = input.files?.[0];
              if (!file) return;
              uploadAlert.replaceChildren();
              try {
                const resized = await resizeImageToJpeg(file, dir);
                replacementFiles[dir] = resized;
                const url = URL.createObjectURL(resized);
                previewEl.replaceChildren(
                  el('div', { className: 'slot-preview' }, el('img', { src: url, alt: `${dir} replacement preview` }))
                );
              } catch (err) {
                input.value = '';
                uploadAlert.replaceChildren(alertBanner('error', 'Photo error', err.message));
              }
            });
            return el(
              'div',
              { className: 'photo-slot' },
              el('label', { for: `replace-${dir}`, style: 'font-weight:700;' }, `Replace ${dir} view`),
              input,
              previewEl
            );
          })
        ),
        el('div', { className: 'field', style: 'margin-top:12px;' }, el('label', { for: 'replacement-note' }, 'Note (optional)'), noteInput),
        uploadAlert,
        el('div', { className: 'btn-row' }, sendBtn)
      );

      container.appendChild(
        el(
          'section',
          { className: 'card', style: 'border-color:#d97706;' },
          el('h2', {}, 'Action needed: Officer requested clearer evidence'),
          latestOfficerRemark
            ? el(
                'div',
                { className: 'alert alert-warning' },
                el(
                  'div',
                  { className: 'alert-body' },
                  el('strong', { className: 'alert-title' }, `Officer note (${formatTimestamp(latestOfficerRemark.created_at)})`),
                  el('p', { className: 'alert-text' }, latestOfficerRemark.remark)
                )
              )
            : null,
          el('p', { className: 'muted' }, `Requested direction(s): ${requestedDirs.join(', ')}. Existing versions stay preserved.`),
          followUpForm
        )
      );
    }

    // Incident summary
    container.appendChild(
      el(
        'section',
        { className: 'card' },
        el('h2', {}, 'Claim details'),
        el('p', {}, `Submitted: ${formatTimestamp(claim.created_at)} • Last updated: ${formatTimestamp(claim.updated_at)}`),
        claim.description ? el('p', {}, el('strong', {}, 'Farmer notes: '), claim.description) : null,
        el(
          'p',
          { className: 'muted', style: 'margin-bottom:0;' },
          claim.lat !== null && claim.lng !== null
            ? `Claim GPS: ${claim.lat.toFixed(5)}, ${claim.lng.toFixed(5)}${claim.accuracy_m !== null ? ` (±${Math.round(claim.accuracy_m)} m)` : ''}`
            : 'Claim GPS: not provided'
        )
      )
    );

    // Paired photos + versions
    container.appendChild(
      el('section', { className: 'card' }, el('h2', {}, 'Evidence photo pairs'), renderPhotoPairViewer(evidence_pairs))
    );

    // Supporting checks
    container.appendChild(
      renderChecksPanel({
        checks,
        allowActions: false,
        onRetryWeather: async () => {
          await api.retryWeather(claim.id);
          await load();
        }
      })
    );

    // Timeline
    container.appendChild(
      el('section', { className: 'card' }, el('h2', {}, 'History & officer remarks'), renderTimeline(history))
    );
  }

  load();
  return container;
}
