import { CLAIM_CAUSES, DIRECTIONS } from '../../../shared/constants.js';
import { api } from '../lib/api.js';
import {
  clearClaimDraft,
  getTodayISTClient,
  loadClaimDraft,
  saveClaimDraft
} from '../lib/drafts.js';
import { resizeImageToJpeg } from '../lib/image.js';
import { isSamplePhoto, samplePicker, samplePin, sampleLocationButton } from '../lib/presentation.js';
import { alertBanner, el, renderEmptyState, renderLoadingState, statusChip } from '../lib/ui.js';

export function renderClaimSubmitView({ user, preselectedFarmId, resumeDraft, navigate }) {
  const container = el('div');
  container.appendChild(renderLoadingState('Loading your farms and drafts...'));

  async function init() {
    try {
      const [farmsRes, draftRes] = await Promise.all([
        api.listFarms(),
        loadClaimDraft(user.id)
      ]);
      const farms = farmsRes.farms || [];
      if (farms.length === 0) {
        container.replaceChildren(
          el(
            'section',
            { className: 'card' },
            renderEmptyState(
              'Register a farm first',
              'You need a registered farm with four reference photos before submitting a claim.',
              el(
                'button',
                { type: 'button', className: 'btn btn-primary', onClick: () => navigate('/farms/new') },
                'Register farm'
              )
            )
          )
        );
        return;
      }
      const loaded = resumeDraft ? draftRes.draft : null;
      const available = !resumeDraft ? draftRes.draft : null;
      renderForm(farms, loaded, draftRes.error, available);
    } catch (err) {
      container.replaceChildren(
        alertBanner(
          'error',
          'Unable to start claim',
          err.message,
          el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/') }, 'Dashboard')
        )
      );
    }
  }

  function renderForm(farms, loadedDraft, draftReadError, availableDraft = null) {
    container.replaceChildren();
    const alertSlot = el('div');
    const draftNoticeSlot = el('div');

    if (draftReadError) {
      draftNoticeSlot.appendChild(alertBanner('warning', 'Draft storage notice', draftReadError));
    } else if (availableDraft) {
      draftNoticeSlot.appendChild(
        alertBanner(
          'warning',
          'Saved local draft found (not submitted — no receipt)',
          'An unsent damage report is saved in this browser. Resume it to keep your photos and request ID.',
          el(
            'div',
            { className: 'btn-row', style: 'margin-top:0;' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                onClick: () => renderForm(farms, availableDraft, null, null)
              },
              'Resume saved draft'
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                onClick: async () => {
                  await clearClaimDraft(user.id);
                  draftNoticeSlot.replaceChildren();
                }
              },
              'Discard draft'
            )
          )
        )
      );
    }

    let requestUuid = loadedDraft?.id || crypto.randomUUID();
    const todayIST = getTodayISTClient();
    const claimPhotos = {
      North: loadedDraft?.photos?.North || null,
      East: loadedDraft?.photos?.East || null,
      South: loadedDraft?.photos?.South || null,
      West: loadedDraft?.photos?.West || null
    };
    const claimPreviewUrls = { North: null, East: null, South: null, West: null };
    const refPhotosByDir = { North: null, East: null, South: null, West: null };

    const farmSelect = el(
      'select',
      { id: 'claim-farm', required: true },
      farms.map((f) =>
        el('option', { value: f.id }, `${f.name} (${f.village} — ${f.crop})`)
      )
    );
    if (loadedDraft?.farm_id && farms.some((f) => f.id === loadedDraft.farm_id)) {
      farmSelect.value = loadedDraft.farm_id;
    } else if (preselectedFarmId && farms.some((f) => f.id === preselectedFarmId)) {
      farmSelect.value = preselectedFarmId;
    }

    const dateInput = el('input', {
      id: 'claim-date',
      type: 'date',
      required: true,
      max: todayIST,
      value: loadedDraft?.incident_date || todayIST
    });

    const causeSelect = el(
      'select',
      { id: 'claim-cause', required: true },
      CLAIM_CAUSES.map((c) => el('option', { value: c }, c))
    );
    if (loadedDraft?.cause) causeSelect.value = loadedDraft.cause;

    const descInput = el('textarea', {
      id: 'claim-desc',
      placeholder: 'Describe what you saw, for example “Standing water in the East. Flattened plants in the North.”',
      value: loadedDraft?.description || ''
    });

    let gpsLat = loadedDraft?.lat ?? null;
    let gpsLng = loadedDraft?.lng ?? null;
    let gpsAccuracy = loadedDraft?.accuracy ?? null;
    let gpsSource = loadedDraft?.gps_source ?? null;

    const gpsSummary = el('p', { className: 'muted', style: 'margin:6px 0 0; font-size:0.88rem;' });
    function updateGpsSummary() {
      if (gpsLat !== null && gpsLng !== null) {
        const accText = gpsAccuracy !== null ? ` (±${Math.round(gpsAccuracy)} m)` : '';
        const source = gpsSource === 'manual' ? 'Sample location · approximate' : 'Device GPS captured';
        gpsSummary.textContent = `${source} · ${gpsLat.toFixed(6)}, ${gpsLng.toFixed(6)}${accText}`;
      } else {
        gpsSummary.textContent = 'Optional: capture device GPS when at the field (coordinates may be omitted).';
      }
    }
    updateGpsSummary();

    const gpsBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        onClick: () => {
          if (!navigator.geolocation) {
            alertSlot.replaceChildren(
              alertBanner('warning', 'GPS unavailable', 'Browser geolocation is unavailable. You can still submit without claim coordinates.')
            );
            return;
          }
          gpsBtn.disabled = true;
          gpsBtn.textContent = 'Capturing GPS...';
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              gpsLat = pos.coords.latitude;
              gpsLng = pos.coords.longitude;
              gpsAccuracy = pos.coords.accuracy ?? null;
              gpsSource = 'device';
              updateGpsSummary();
              persistDraftLocal();
              gpsBtn.disabled = false;
              gpsBtn.textContent = 'Capture device GPS';
            },
            (err) => {
              alertSlot.replaceChildren(
                alertBanner('warning', 'GPS not captured', `${err.message || 'Location permission denied.'} Coordinates remain optional.`)
              );
              gpsBtn.disabled = false;
              gpsBtn.textContent = 'Capture device GPS';
            },
            { enableHighAccuracy: true, timeout: 10000 }
          );
        }
      },
      'Capture device GPS'
    );

    async function persistDraftLocal() {
      const res = await saveClaimDraft({
        userId: user.id,
        id: requestUuid,
        farm_id: farmSelect.value,
        incident_date: dateInput.value,
        cause: causeSelect.value,
        description: descInput.value,
        lat: gpsLat,
        lng: gpsLng,
        gps_source: gpsSource,
        accuracy: gpsAccuracy,
        photos: {
          North: claimPhotos.North,
          East: claimPhotos.East,
          South: claimPhotos.South,
          West: claimPhotos.West
        }
      });
      if (!res.ok) {
        draftNoticeSlot.replaceChildren(
          alertBanner(
            'warning',
            'Local draft storage error',
            `${res.error} Your current form fields remain active in memory — do not close this tab before submitting.`
          )
        );
      } else {
        draftNoticeSlot.replaceChildren(
          el(
            'div',
            { className: 'alert alert-info' },
            el(
              'div',
              { className: 'alert-body' },
              el('strong', { className: 'alert-title' }, 'Local draft saved'),
              el('p', { className: 'alert-text' }, 'Saved in browser IndexedDB (Draft only — no receipt until server confirms).')
            ),
            statusChip('Draft')
          )
        );
      }
    }

    const refBoxMap = {};
    const claimPreviewMap = {};
    const pairedPreviewSection = el('section', { className: 'card' });

    function refreshPairedPreview() {
      const allPresent = DIRECTIONS.every((d) => Boolean(claimPhotos[d]));
      if (!allPresent) {
        pairedPreviewSection.replaceChildren(
          el('h2', {}, '3. Paired preview before submission'),
          el('p', { className: 'muted', style: 'margin:0;' }, 'Add all four retaken views above to review all four Reference vs Claim pairs side by side.')
        );
        return;
      }
      pairedPreviewSection.replaceChildren(
        el('h2', {}, '3. Paired preview before submission'),
        el('p', { className: 'helper-note' }, 'Confirm each retaken photo matches its reference framing and direction before submitting.'),
        el(
          'div',
          { className: 'pairs-grid' },
          DIRECTIONS.map((dir) =>
            el(
              'div',
              { className: 'pair-card' },
              el('div', { className: 'pair-header' }, el('h3', {}, dir)),
              el(
                'div',
                { className: 'pair-images' },
                refPhotosByDir[dir]
                  ? el(
                      'figure',
                      { className: 'pair-slot' },
                      el('img', { src: refPhotosByDir[dir].url, alt: `${dir} reference`, style: 'height:130px; width:100%; object-fit:cover; border-radius:6px;' }),
                      el('figcaption', {}, 'Reference')
                    )
                  : el('div', { className: 'pair-slot missing' }, 'Reference'),
                el(
                  'figure',
                  { className: 'pair-slot' },
                  el('img', { src: claimPreviewUrls[dir], alt: `${dir} new claim`, style: 'height:130px; width:100%; object-fit:cover; border-radius:6px;' }),
                  el('figcaption', {}, 'New claim photo')
                )
              )
            )
          )
        )
      );
    }

    async function loadSelectedFarmReferences() {
      const selectedFarm = farmSelect.value;
      for (const dir of DIRECTIONS) {
        refPhotosByDir[dir] = null;
        refBoxMap[dir].replaceChildren(el('span', { className: 'muted', style: 'font-size:0.84rem;' }, 'Loading reference photo...'));
      }
      refreshPairedPreview();
      try {
        const data = await api.getFarm(selectedFarm);
        if (selectedFarm !== farmSelect.value) return;
        for (const p of data.reference_photos || []) {
          refPhotosByDir[p.direction] = p;
        }
        for (const dir of DIRECTIONS) {
          const ref = refPhotosByDir[dir];
          refBoxMap[dir].replaceChildren(
            ref
              ? el(
                  'div',
                  { className: 'ref-above-box' },
                  el('div', { className: 'muted', style: 'font-size:0.78rem; margin-bottom:4px;' }, `Reference ${dir} (match this spot)`),
                  el('img', { src: ref.url, alt: `${dir} farm reference` })
                )
              : el('p', { className: 'muted' }, `No ${dir} reference photo found.`)
          );
        }
        refreshPairedPreview();
      } catch (err) {
        if (selectedFarm !== farmSelect.value) return;
        alertSlot.replaceChildren(alertBanner('error', 'Could not load farm reference photos', err.message));
      }
    }

    const samples = samplePicker('damage',claimPhotos,async () => {
      alertSlot.replaceChildren();
      await persistDraftLocal();
    });
    const sampleGpsBtn = sampleLocationButton(async () => {
      gpsLat = samplePin.lat;
      gpsLng = samplePin.lng;
      gpsAccuracy = null;
      gpsSource = 'manual';
      updateGpsSummary();
      await persistDraftLocal();
    });
    const slotsGrid = el(
      'div',
      { className: 'directions-grid' },
      DIRECTIONS.map((dir) => {
        const refBox = el('div');
        const previewArea = el('div');
        refBoxMap[dir] = refBox;
        claimPreviewMap[dir] = previewArea;

        const fileInput = el('input', {
          id: `claim-file-${dir}`,
          type: 'file',
          accept: 'image/*',
          capture: 'environment'
        });

        function renderClaimSlotPreview(d) {
          samples.sync();
          previewArea.replaceChildren();
          if (!claimPhotos[d]) return;
          if (!claimPreviewUrls[d]) {
            claimPreviewUrls[d] = URL.createObjectURL(claimPhotos[d]);
          }
          previewArea.appendChild(
            el(
              'div',
              { className: 'slot-preview' },
              el('img', { src: claimPreviewUrls[d], alt: `${d} retaken claim preview` }),
              el(
                'div',
                { className: 'btn-row' },
                el('span', { className: 'muted', style: 'font-size:0.82rem;' },
                  isSamplePhoto(claimPhotos[d]) ? 'Demo photo' : `${Math.round(claimPhotos[d].size / 1024)} KB JPEG`),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-secondary btn-sm',
                    onClick: async () => {
                      if (claimPreviewUrls[d]) URL.revokeObjectURL(claimPreviewUrls[d]);
                      claimPhotos[d] = null;
                      claimPreviewUrls[d] = null;
                      fileInput.value = '';
                      renderClaimSlotPreview(d);
                      refreshPairedPreview();
                      await persistDraftLocal();
                    }
                  },
                  'Remove'
                )
              )
            )
          );
        }

        if (claimPhotos[dir]) {
          renderClaimSlotPreview(dir);
        }

        function attachPhoto(file) {
          if (claimPreviewUrls[dir]) URL.revokeObjectURL(claimPreviewUrls[dir]);
          claimPhotos[dir] = file;
          claimPreviewUrls[dir] = URL.createObjectURL(file);
          renderClaimSlotPreview(dir);
          refreshPairedPreview();
        }
        fileInput.addEventListener('change', async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          alertSlot.replaceChildren();
          try {
            attachPhoto(await resizeImageToJpeg(file, dir));
            await persistDraftLocal();
          } catch (err) {
            fileInput.value = '';
            alertSlot.replaceChildren(alertBanner('error', 'Photo error', err.message));
          }
        });

        return el(
          'div',
          { className: 'photo-slot' },
          el('div', { className: 'photo-slot-title' }, el('label', { for: `claim-file-${dir}` }, `${dir} retake`)),
          refBox,
          fileInput,
          samples.slot(dir,fileInput,attachPhoto),
          previewArea
        );
      })
    );

    farmSelect.addEventListener('change', () => {
      loadSelectedFarmReferences();
      persistDraftLocal();
    });
    dateInput.addEventListener('change', persistDraftLocal);
    causeSelect.addEventListener('change', persistDraftLocal);
    descInput.addEventListener('change', persistDraftLocal);

    const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary' }, 'Submit damage claim');
    const saveDraftBtn = el(
      'button',
      { type: 'button', className: 'btn btn-secondary', onClick: persistDraftLocal },
      'Save local draft'
    );
    const submitStatus = el('span', { className: 'muted' });

    const form = el(
      'form',
      {
        onSubmit: async (e) => {
          e.preventDefault();
          if (submitBtn.disabled || samples.busy) return;
          alertSlot.replaceChildren();

          const currentTodayIST = getTodayISTClient();
          if (!dateInput.value || dateInput.value > currentTodayIST) {
            alertSlot.replaceChildren(
              alertBanner(
                'error',
                'Invalid incident date',
                `Incident date cannot be later than today in India (${currentTodayIST} IST).`
              )
            );
            return;
          }

          for (const dir of DIRECTIONS) {
            if (!claimPhotos[dir]) {
              alertSlot.replaceChildren(
                alertBanner('error', 'Missing direction photo', `Retake and attach the ${dir} view before submitting.`)
              );
              return;
            }
          }

          submitBtn.disabled = true;
          await persistDraftLocal();
          const fd = new FormData();
          fd.set('id', requestUuid);
          fd.set('farm_id', farmSelect.value);
          fd.set('incident_date', dateInput.value);
          fd.set('cause', causeSelect.value);
          if (descInput.value.trim()) fd.set('description', descInput.value.trim());
          if (gpsLat !== null && gpsLng !== null) {
            fd.set('lat', String(gpsLat));
            fd.set('lng', String(gpsLng));
            fd.set('gps_source', gpsSource || 'device');
            if (gpsAccuracy !== null) fd.set('accuracy', String(gpsAccuracy));
          }
          for (const dir of DIRECTIONS) {
            const p = claimPhotos[dir];
            const fileObj = p instanceof File ? p : new File([p], `${dir.toLowerCase()}.jpg`, { type: 'image/jpeg' });
            fd.set(`photo_${dir}`, fileObj);
          }

          submitBtn.textContent = 'Submitting...';
          submitStatus.textContent = 'Uploading evidence and waiting for server receipt...';

          try {
            const res = await api.createClaim(fd);
            await clearClaimDraft(user.id);
            for (const dir of DIRECTIONS) {
              if (claimPreviewUrls[dir]) URL.revokeObjectURL(claimPreviewUrls[dir]);
            }
            navigate(`/claims/${res.claim.id}?receipt=1`);
          } catch (err) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Retry submission (same ID)';
            submitStatus.textContent = '';
            alertSlot.replaceChildren(
              alertBanner(
                'error',
                'Submission interrupted — draft preserved (no receipt issued)',
                `${err.message} Your form and photos are saved locally with request ID ${requestUuid}. Click Retry to send safely without creating duplicates.`
              )
            );
          }
        }
      },
      el(
        'section',
        { className: 'card' },
        el('h2', {}, el('span',{className:'step'},'1'), 'Incident details'),
        el(
          'div',
          { className: 'form-grid' },
          el('div', { className: 'field' }, el('label', { for: 'claim-farm' }, 'Registered farm'), farmSelect),
          el('div', { className: 'field' }, el('label', { for: 'claim-date' }, 'Incident date (Asia/Kolkata)'), dateInput),
          el('div', { className: 'field' }, el('label', { for: 'claim-cause' }, 'Cause of damage'), causeSelect)
        ),
        el('div', { className: 'field' }, el('label', { for: 'claim-desc' }, 'Notes (optional)'), descInput),
        el('div', { className: 'btn-row' }, gpsBtn, sampleGpsBtn),
        gpsSummary
      ),
      el(
        'section',
        { className: 'card' },
        el('h2', {}, el('span',{className:'step'},'2'), 'Retake the same four views'),
        el(
          'p',
          { className: 'helper-note' },
          'Return to the same standing point and framing shown in each reference photo above. All four directions (North, East, South, West) are required.'
        ),
        samples.bar, slotsGrid
      ),
      pairedPreviewSection,
      el(
        'div',
        { className: 'btn-row', style: 'margin-bottom:24px;' },
        submitBtn,
        saveDraftBtn,
        submitStatus
      )
    );

    container.appendChild(
      el(
        'div',
        { className: 'page-head' },
        el('h1', {}, loadedDraft ? 'Resume damage claim draft' : 'Report crop damage'),
        el(
          'button',
          { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/') },
          'Back to dashboard'
        )
      )
    );
    container.appendChild(draftNoticeSlot);
    container.appendChild(alertSlot);
    container.appendChild(form);

    loadSelectedFarmReferences();
    refreshPairedPreview();
  }

  init();
  return container;
}
