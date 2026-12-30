import {
  DIRECTIONS,
  MAX_FARM_AREA_ACRES,
  MIN_FARM_AREA_ACRES
} from '../../../shared/constants.js';
import { api } from '../lib/api.js';
import { readPolicy } from '../lib/policy.js';
import { isSamplePhoto, samplePicker, samplePin, sampleLocationButton } from '../lib/presentation.js';
import { icon } from '../lib/symbols.js';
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

  const plot = el('input', { id: 'farm-plot', maxLength: 60 });
  const season = el('input', { id: 'farm-season', maxLength: 60 });
  const fields = { name: nameInput, village: villageInput, crop: cropInput, area: areaInput,
    policy: policyInput, plot, season, lat: latInput, lng: lngInput };
  const extra = el('div', { className: 'form-grid', hidden: true },
    el('div', {className:'field'}, el('label',{for: 'farm-plot'},'Survey / plot number'), plot),
    el('div', {className:'field'}, el('label',{for: 'farm-season'},'Crop season'), season));
  const picker = el('input', {type:'file', accept:'application/pdf,.pdf', id:'policy-file', 'aria-label':'Policy PDF', className:'hidden-file'});
  const fileMessage = el('div', {role:'status', className:'import-message'});
  const sample = '/fasalproof-sample.pdf';
  let policyFile = null;
  let imported = {};
  const sampleButton = el('button', { type:'button', className:'btn btn-secondary', onClick: () => importPdf() }, 'Try sample');
  const uploadButton = el('button', {type:'button', className:'btn btn-primary', onClick: () => picker.click()}, icon('Upload',17), 'Upload PDF');
  function removePdf() {
    policyFile = null;
    picker.value = '';
    for (const [key, value] of Object.entries(imported)) {
      if (fields[key].value === value) fields[key].value = '';
    }
    imported = {};
    extra.hidden = true;
    fileMessage.replaceChildren();
  }
  async function importPdf(file) {
    removePdf();
    sampleButton.disabled = uploadButton.disabled = submitBtn.disabled = true;
    fileMessage.textContent = 'Reading policy on this device…';
    try {
      if (!file) {
        const response = await fetch(sample);
        if (!response.ok) throw new Error();
        file = new File([await response.blob()], 'fasalproof-sample.pdf', {type:'application/pdf'});
      }
      const values = await readPolicy(file);
      if (!container.isConnected) return;
      policyFile = file;
      extra.hidden = false;
      if (!values.name && values.plot) values.name = 'Plot ' + values.plot;
      if (!values.lat || !values.lng || latInput.value || lngInput.value) {
        delete values.lat;
        delete values.lng;
      }
      for (const [key, value] of Object.entries(values)) {
        if (!fields[key].value) {
          fields[key].value = value;
          imported[key] = fields[key].value;
        }
      }
      if (imported.lat || imported.lng) {
        setSource('manual');
        if (Number(imported.lat) === samplePin.lat && Number(imported.lng) === samplePin.lng) {
          gpsStatusText.textContent = 'Sample location · Sunrise Farm · approximate coordinates';
        }
      }
      const count = Object.keys(imported).length;
      fileMessage.replaceChildren(icon('FileText'), el('span', {}, file.name,
        count ? ' · ' + count + ' fields filled. Check the details below.' : ' · Enter any missing details below. Scans need manual entry.'),
        el('button', {className:'link-btn', type:'button', onClick: removePdf}, 'Remove'));
    } catch {
      fileMessage.textContent = 'Could not read this file. Choose an unlocked PDF up to 5 MiB or enter the details below.';
    } finally {
      sampleButton.disabled = uploadButton.disabled = submitBtn.disabled = false;
    }
  }
  picker.addEventListener('change', () => { if (picker.files[0]) importPdf(picker.files[0]); });
  const policyPanel = el('section', { className:'card policy-panel' },
    el('div',{className:'paper-symbol'},icon('FileText',29)),
    el('div', {className:'policy-copy'}, el('h2',{},'Import your policy'),
      el('p',{},'Fill in farm details from a PDF, or enter them below.'),
      el('a',{href:sample,download:'fasalproof-sample.pdf'}, 'Download sample PDF'),
      el('span',{className:'sample-note'},'Try sample fills in Sunrise Farm and its approximate location.')),
    el('div',{className:'btn-row'}, picker, uploadButton, sampleButton), fileMessage);
  const countLabel = el('span',{className:'counter',role:'status'},'0 of 4 added');
  const samples = samplePicker('reference', photos);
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

      async function attachPhoto(file, sample = false) {
        alertSlot.replaceChildren();
        try {
          const resized = sample ? file : await resizeImageToJpeg(file, dir);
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
      }
      fileInput.addEventListener('change', () => {
        if (fileInput.files?.[0]) attachPhoto(fileInput.files[0]);
      });

      function renderSlotPreview(d) {
        samples.sync();
        countLabel.textContent = Object.values(photos).filter(Boolean).length + ' of 4 added';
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
                isSamplePhoto(photos[d]) ? 'Demo photo' : `${Math.round(photos[d].size / 1024)} KB JPEG`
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
        el('div', { className: 'photo-slot-title' }, icon('Camera'), el('label', { for: `ref-file-${dir}` }, `${dir} view`)),
        el('span', { className: 'muted', style: 'font-size:0.84rem;' }, `Face ${dir} with a fixed landmark (road, tree, or shed).`),
        fileInput,
        samples.slot(dir,fileInput,file=>attachPhoto(file,true)),
        previewArea
      );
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
        if (submitBtn.disabled || samples.busy) return;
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
        if (policyFile) {
          fd.set('policy_pdf', policyFile);
          fd.set('plot', plot.value.trim());
          fd.set('season', season.value.trim());
        }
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
      el('h2', {}, el('span',{className:'step'},'1'), 'Farm details'),
      el(
        'p',
        { className: 'helper-note' },
        'Check the crop, area and map pin before saving. This record cannot establish land ownership.'
      ),
      el(
        'div',
        { className: 'form-grid' },
        el('div', { className: 'field' }, el('label', { for: 'farm-name' }, 'Farm name'), nameInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-village' }, 'Village'), villageInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-crop' }, 'Crop'), cropInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-area' }, 'Area (acres)'), areaInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-policy' }, 'Policy reference (optional)'), policyInput)
      ),
      extra,
      el(
        'div',
        { className: 'form-grid' },
        el('div', { className: 'field' }, el('label', { for: 'farm-lat' }, 'Latitude'), latInput),
        el('div', { className: 'field' }, el('label', { for: 'farm-lng' }, 'Longitude'), lngInput)
      ),
      el('div', { className: 'btn-row' }, gpsBtn, sampleLocationButton(()=>{
        latInput.value = samplePin.lat.toFixed(6);
        lngInput.value = samplePin.lng.toFixed(6);
        setSource('manual');
        gpsStatusText.textContent = 'Sample location · Sunrise Farm · approximate coordinates';
      })),
      gpsStatusText
    ),
    el(
      'section',
      { className: 'card' },
      el('h2', {}, el('span',{className:'step'},'2'), 'Reference photos', countLabel),
      el(
        'p',
        { className: 'helper-note' },
        'Stand at one memorable spot. Face North, East, South, then West in turn and include fixed landmarks such as a road, shed, or tree. All four files must be distinct.'
      ),
      samples.bar, slotsGrid,
      el('div', { className: 'btn-row', style: 'margin-top:16px;' }, submitBtn, progressText)
    )
  );

  container.appendChild(
    el(
      'div',
      { className: 'page-head meadow' },
        el('div',{}, el('button',{type:'button',className:'link-btn',onClick:()=>navigate('/')},'←  Back to dashboard'),
        el('h1', {}, 'Register farm'), el('p',{},'Save a field record for future damage reports.'))
    )
  );
  container.className = 'register';
  container.appendChild(policyPanel);
  container.appendChild(alertSlot);
  container.appendChild(form);

  return container;
}
