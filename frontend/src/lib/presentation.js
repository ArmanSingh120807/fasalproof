import { DIRECTIONS, MAX_IMAGE_BYTES } from '../../../shared/constants.js';
import { el } from './ui.js';
import { icon } from './symbols.js';

export const samplePin = { lat:18.492800, lng:74.485200 };

export function sampleLocationButton(onClick) {
  return el('button', {type:'button', className:'btn btn-secondary btn-sm sample-location', onClick},
    icon('MapPinned',16), 'Use sample location');
}

export function isSamplePhoto(file) {
  return /^fasalproof-demo-(reference|damage)-(north|east|south|west)\.jpg$/.test(file?.name || '');
}

export async function getSamplePhoto(kind, dir) {
  if (!['reference','damage'].includes(kind) || !DIRECTIONS.includes(dir)) throw new Error('Unknown view.');
  const name = kind + '-' + dir.toLowerCase() + '.jpg';
  const response = await fetch('/demo/' + name);
  if (!response.ok) throw new Error('Sample photo unavailable. Please try again.');
  const blob = await response.blob();
  if (blob.type !== 'image/jpeg' || !blob.size || blob.size > MAX_IMAGE_BYTES) {
    throw new Error('Sample JPEG unavailable. Please reload and try again.');
  }
  return new File([blob], 'fasalproof-demo-' + name, {type:'image/jpeg'});
}

// Use the same photo state and submission path as manually selected files.
export function samplePicker(kind, photos, afterChange) {
  const slots = new Map();
  const status = el('span',{className:'sample-note',role:'status'});
  const all = el('button',{type:'button',className:'btn btn-secondary btn-sm',
    onClick:()=>fill(DIRECTIONS)},icon('Camera',17),'Add all 4 samples');
  const bar = el('div',{className:'sample-strip'},
    el('div',{},el('strong',{},'Presentation photos'),status),all);
  let busy = false;
  function sync() {
    const left = DIRECTIONS.filter(dir=>!photos[dir]).length;
    const count = Object.values(photos).filter(isSamplePhoto).length;
    status.textContent = count
      ? count + ' AI-generated ' + (count===1?'photo':'photos') + ' · ' + (4-left) + ' of 4 attached'
      : (kind==='damage' ? 'Wheat after heavy rain' : 'Healthy wheat field') + ' · AI-generated samples';
    all.disabled = busy || !left;
    all.lastChild.textContent = !left ? 'All views attached' : left===4 ? 'Add all 4 samples' : 'Fill empty views';
    for (const [dir,slot] of slots) {
      slot.button.hidden = Boolean(photos[dir]);
      slot.input.hidden = isSamplePhoto(photos[dir]);
      slot.button.disabled = busy;
      slot.input.disabled = busy;
    }
  }
  async function fill(dirs) {
    if (busy) return;
    const empty = dirs.filter(dir=>!photos[dir]);
    busy = true;
    sync();
    status.textContent = 'Loading sample photos…';
    let error = '';
    try {
      const files = await Promise.all(empty.map(dir=>getSamplePhoto(kind,dir)));
      for (const [index,dir] of empty.entries()) {
        if (!photos[dir]) await slots.get(dir).setPhoto(files[index]);
      }
      if (afterChange) await afterChange();
    } catch {
      error = 'Could not load a sample. Try again or choose a photo.';
    } finally {
      busy = false;
      sync();
      if (error) status.textContent = error;
    }
  }
  sync();
  return {bar,sync,get busy(){return busy;},
    slot(dir,input,setPhoto) {
      const button = el('button',{type:'button',className:'sample-photo-btn',
        'aria-label':'Add sample photo for '+dir, onClick:()=>fill([dir])},
        el('img',{src:'/demo/'+kind+'-'+dir.toLowerCase()+'.jpg',alt:'',loading:'lazy'}),
        el('span',{},'Add sample photo'));
      slots.set(dir,{input,setPhoto,button});
      sync();
      return button;
    }};
}
