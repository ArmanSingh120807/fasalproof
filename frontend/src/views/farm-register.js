import {
  DIRECTIONS,
  MAX_FARM_AREA_ACRES,
  MIN_FARM_AREA_ACRES
} from '../../../shared/constants.js';
import { api } from '../lib/api.js';
import { computeBlobSha256, resizeImageToJpeg } from '../lib/image.js';
import { alertBanner, el } from '../lib/ui.js';

export function renderFarmRegisterView({ navigate }) {
  const container = el('div');
  const alertSlot = el('div');
  const requestUuid = crypto.randomUUID();

  let gpsSource = 'manual';
  const photos = { North: null, East: null, South: null, West: null };
  const photoHashes = { North: null, East: null, South: null, West: null };
  const previewUrls = { North: null, East: null, South: null, West: null };

  const nameInput = el('input', { id: 'farm-name', required: true, placeholder: 'e.g. East Canal Plot' });
  const villageInput = el('input', { id: 'farm-village', required: true, placeholder: 'e.g. Kharifpur' });
  const cropInput = el('input', { id: 'farm-crop', required: true, placeholder: 'e.g. Soybean' });
  const areaInput = el('input', {
    id: 'farm-area',
    type: 'number',
    step: '0.01',
    min: String(MIN_FARM_AREA_ACRES),
    max: String(MAX_FARM_AREA_ACRES),
    required: true,
    placeholder: 'e.g. 2.5'
  });
  const policyInput = el('input', {
    id: 'farm-policy',
    placeholder: 'Optional policy / reference ID'
  });

  const latInput = el('input', {
    id: 'farm-lat',
    type: 'number',
    step: 'any',
    required: true,
    placeholder: 'e.g. 19.8762'
  });
  const lngInput = el('input', {
    id: 'farm-lng',
    type: 'number',
    step: 'any',
    required: true,
    placeholder: 'e.g. 75.3433'
  });
  const gpsStatusText = el(
    'p',
    { className: 'muted', style: 'margin:6px 0 0; font-size:0.88rem;' },
    'Source: manual entry (labeled approximate). Use GPS button if standing at the field.'
  );

  function setSource(src) {
    gpsSource = src;
    gpsStatusText.textContent =
      src === 'device'
        ? 'Source: device GPS captured.'
        : 'Source: manual entry (labeled approximate; does not prove land ownership).';
  }

  latInput.addEventListener('input', () => setSource('manual'));
  lngInput.addEventListener('input', () => setSource('manual'));

  const gpsBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      onClick: () => {
        if (!navigator.geolocation) {
          alertSlot.replaceChildren(
            alertBanner('warning', 'GPS unavailable', 'Browser geolocation is unavailable. Enter coordinates manually.')
          );
          return;
        }
        gpsBtn.disabled = true;
        gpsBtn.textContent = 'Locating...';
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            latInput.value = pos.coords.latitude.toFixed(6);
            lngInput.value = pos.coords.longitude.toFixed(6);
            setSource('device');
            gpsBtn.disabled = false;
            gpsBtn.textContent = 'Capture device GPS';
          },
          (err) => {
            alertSlot.replaceChildren(
              alertBanner(
                'warning',
                'GPS permission/location issue',
                `${err.message || 'Unable to read device GPS.'} You can enter coordinates manually.`
              )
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

  const slotContainers = {};
  const slotsGrid = el(
    'div',
    { className: 'directions-grid' },
    DIRECTIONS.map((dir) => {
      const previewArea = el('div');
      const fileInput = el('input', {
        id: `ref-file-${dir}`,
        type: 'file',
        accept: 'image/*',
        capture: 'environment'
      });

      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        alertSlot.replaceChildren();
        try {
          const resized = await resizeImageToJpeg(file, dir);
          const hash = await computeBlobSha256(resized);
          const duplicateDir = DIRECTIONS.find(
            (d) => d !== dir && photoHashes[d] && photoHashes[d] === hash
          );
          if (duplicateDir) {
            fileInput.value = '';
            alertSlot.replaceChildren(
              alertBanner(
                'error',
                'Duplicate photo selected',
                `The photo for ${dir} matches ${duplicateDir}. Capture four distinct views.`
              )
            );
            return;
          }
          if (previewUrls[dir]) URL.revokeObjectURL(previewUrls[dir]);
          photos[dir] = resized;
          photoHashes[dir] = hash;
          previewUrls[dir] = URL.createObjectURL(resized);
          renderSlotPreview(dir);
        } catch (err) {
          fileInput.value = '';
          alertSlot.replaceChildren(alertBanner('error', 'Photo error', err.message));
        }
      });

      function renderSlotPreview(d) {
        previewArea.replaceChildren();
        if (!photos[d]) return;
        previewArea.appendChild(
          el(
            'div',
            { className: 'slot-preview' },
            el('img', { src: previewUrls[d], alt: `${d} reference preview` }),
            el(
              'div',
              { className: 'btn-row' },
              el(
                'span',
                { className: 'muted', style: 'font-size:0.82rem;' },
                `${Math.round(photos[d].size / 1024)} KB JPEG`
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-secondary btn-sm',
                  onClick: () => {
                    if (previewUrls[d]) URL.revokeObjectURL(previewUrls[d]);
                    photos[d] = null;
                    photoHashes[d] = null;
                    previewUrls[d] = null;
                    fileInput.value = '';
                    renderSlotPreview(d);
                  }
                },
                'Remove'
              )
            )
          )
        );
      }

      const card = el(
        'div',
        { className: 'photo-slot' },
        el('div', { className: 'photo-slot-title' }, el('label', { for: `ref-file-${dir}` }, `${dir} view`)),
        el('span', { className: 'muted', style: 'font-size:0.84rem;' }, `Face ${dir} with a fixed landmark (road, tree, or shed).`),
        fileInput,
        previewArea
      );
      slotContainers[dir] = card;
      return card;
    })
  );

  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary' }, 'Save farm & reference photos');
  const progressText = el('span', { className: 'muted' });

  const form = el(
    'form',
    {
      onSubmit: async (e) => {
        e.preventDefault();
        alertSlot.replaceChildren();

        const areaNum = Number(areaInput.value);
        if (!Number.isFinite(areaNum) || areaNum < MIN_FARM_AREA_ACRES || areaNum > MAX_FARM_AREA_ACRES) {
          alertSlot.replaceChildren(
            alertBanner('error', 'Invalid area', `Area must be between ${MIN_FARM_AREA_ACRES} and ${MAX_FARM_AREA_ACRES} acres.`)
          );
          return;
        }
        const latNum = Number(latInput.value);
        const lngNum = Number(lngInput.value);
        if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90 || !Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
          alertSlot.replaceChildren(
            alertBanner('error', 'Invalid coordinates', 'Enter valid latitude (-90..90) and longitude (-180..180).')
          );
          return;
        }
        for (const dir of DIRECTIONS) {
          if (!photos[dir]) {
            alertSlot.replaceChildren(
              alertBanner('error', 'Missing reference photo', `Please capture or select a distinct ${dir} photo.`)
            );
            return;
          }
        }

        const fd = new FormData();
        fd.set('id', requestUuid);
        fd.set('name', nameInput.value.trim());
        fd.set('village', villageInput.value.trim());
        fd.set('crop', cropInput.value.trim());
        fd.set('area', String(areaNum));
        fd.set('lat', String(latNum));
        fd.set('lng', String(lngNum));
        fd.set('gps_source', gpsSource);
        if (policyInput.value.trim()) fd.set('policy', policyInput.value.trim());
        for (const dir of DIRECTIONS) {
          fd.set(`photo_${dir}`, photos[dir]);
        }

        submitBtn.disabled = true;
        progressText.textContent = 'Uploading four reference photos and saving farm...';
        try {
          await api.createFarm(fd);
          for (const dir of DIRECTIONS) {
            if (previewUrls[dir]) URL.revokeObjectURL(previewUrls[dir]);
          }
          navigate('/');
        } catch (err) {
          alertSlot.replaceChildren(
            alertBanner(
              'error',
              'Registration failed (can retry safely)',
              `${err.message} Your selected photos remain attached.`
            )
          );
          submitBtn.disabled = false;
          progressText.textContent = '';
        }
      }
    },
    el(
      'section',
      { className: 'card' },
      el('h2', {}, '1. Farm details'),
      el(
        'p',
        { className: 'helper-note' },
        'Farm registration creates a local evidence record only. It is not legal proof of land ownership.'
      ),
      el(
        'div',
        { className: 'form-grid' },
        el('div', { className: 'field' }, el('label', { for: 'farm-name' }, 'Farm name'), nameInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-village' }, 'Village'), villageInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-crop' }, 'Crop'), cropInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-area' }, 'Area (acres: 0.01 to 10,000)'), areaInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-policy' }, 'Policy reference (optional)'), policyInput)
      ),
      el(
        'div',
        { className: 'form-grid' },
        el('div', { className: 'field' }, el('label', { for: 'farm-lat' }, 'Latitude'), latInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-lng' }, 'Longitude'), lngInput)
      ),
      el('div', { className: 'btn-row' }, gpsBtn),
      gpsStatusText
    ),
    el(
      'section',
      { className: 'card' },
      el('h2', {}, '2. Reference photos (North, East, South, West)'),
      el(
        'p',
        { className: 'helper-note' },
        'Stand at one memorable spot. Face North, East, South, then West in turn and include fixed landmarks such as a road, shed, or tree. All four files must be distinct.'
      ),
      slotsGrid,
      el('div', { className: 'btn-row', style: 'margin-top:16px;' }, submitBtn, progressText)
    )
  );

  container.appendChild(
    el(
      'div',
      { className: 'page-head' },
      el('h1', {}, 'Register farm'),
      el(
        'button',
        { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => navigate('/') },
        'Back to dashboard'
      )
    )
  );
  container.appendChild(alertSlot);
  container.appendChild(form);

  return container;
}
