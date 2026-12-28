import {
  CLAIM_CAUSES,
  CLAIM_STATUSES,
  DIRECTIONS,
  GPS_SOURCES,
  MAX_FARM_AREA_ACRES,
  MAX_IMAGE_BYTES,
  MIN_FARM_AREA_ACRES
} from '../../shared/constants.js';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_V4_REGEX.test(value.trim());
}

export function getTodayIST(now = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(now); // YYYY-MM-DD
}

export function isValidDateYMD(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidIncidentDateIST(dateStr, now = new Date()) {
  if (!isValidDateYMD(dateStr)) return false;
  const todayIST = getTodayIST(now);
  return dateStr <= todayIST;
}

export function shiftDateYMD(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function parseNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

export function isValidLatitude(lat) {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

export function isValidLongitude(lng) {
  return typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

export function isValidAreaAcres(area) {
  return (
    typeof area === 'number' &&
    Number.isFinite(area) &&
    area >= MIN_FARM_AREA_ACRES &&
    area <= MAX_FARM_AREA_ACRES
  );
}

export function isValidGpsSource(value) {
  return typeof value === 'string' && GPS_SOURCES.includes(value);
}

export function isValidCause(value) {
  return typeof value === 'string' && CLAIM_CAUSES.includes(value);
}

export function isValidDirection(value) {
  return typeof value === 'string' && DIRECTIONS.includes(value);
}

export function isValidClaimStatus(value) {
  return typeof value === 'string' && CLAIM_STATUSES.includes(value);
}

export function isValidJpegBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return false;
  // JPEG SOI marker 0xFF 0xD8 followed by 0xFF marker
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export async function readAndValidateJpegFile(file, fieldLabel) {
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
    return { error: `${fieldLabel} is required.` };
  }
  if (file.size <= 0) {
    return { error: `${fieldLabel} must not be empty.` };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { error: `${fieldLabel} exceeds the 2 MiB maximum file size.` };
  }
  const declaredType = (file.type || '').toLowerCase();
  if (declaredType && declaredType !== 'image/jpeg' && declaredType !== 'image/jpg') {
    return { error: `${fieldLabel} must be a JPEG image.` };
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
    return { error: `${fieldLabel} exceeds the 2 MiB maximum file size.` };
  }
  if (!isValidJpegBytes(bytes)) {
    return { error: `${fieldLabel} is not a valid JPEG file.` };
  }
  return { bytes, mimeType: 'image/jpeg', sizeBytes: bytes.byteLength };
}

export function makeTrackingCode(uuid) {
  const compact = uuid.replace(/-/g, '').slice(0, 8).toUpperCase();
  return `FP-${compact}`;
}
