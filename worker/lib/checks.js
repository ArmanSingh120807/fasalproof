import { UNCERTAIN_GPS_ACCURACY_M } from '../../shared/constants.js';
import { shiftDateYMD } from './validation.js';
import { fetchDroughtMatch, rainMatch } from './weather-match.js';
import { sampleHashes } from './sample-hashes.js';

const EARTH_RADIUS_M = 6371000;
const SQ_METRES_PER_ACRE = 4046.86;

export function haversineMetres(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export function computeRoughRadiusMetres(areaAcres, accuracyMetres = 0) {
  const baseRadius = Math.max(35, Math.sqrt((areaAcres * SQ_METRES_PER_ACRE) / Math.PI));
  const safeAccuracy =
    typeof accuracyMetres === 'number' && Number.isFinite(accuracyMetres) && accuracyMetres > 0
      ? accuracyMetres
      : 0;
  return baseRadius + safeAccuracy;
}

export function evaluateLocationCheck(farm, claim) {
  const nowIso = new Date().toISOString();

  if (
    claim.lat === null ||
    claim.lat === undefined ||
    claim.lng === null ||
    claim.lng === undefined
  ) {
    return {
      check_type: 'location',
      state: 'unavailable',
      summary: 'Claim GPS coordinates were not provided.',
      payload: {
        distance_m: null,
        threshold_radius_m: null,
        farm_gps_source: farm.gps_source,
        claim_gps_source: null,
        accuracy_m: claim.accuracy_m ?? null,
        note: 'Unavailable because claim coordinates are missing. Manual review remains available.'
      },
      updated_at: nowIso
    };
  }

  const distance = Math.round(haversineMetres(farm.lat, farm.lng, claim.lat, claim.lng));
  const radius = Math.round(computeRoughRadiusMetres(farm.area_acres, claim.accuracy_m ?? 0));
  const within = distance <= radius;
  const isManual = farm.gps_source === 'manual' || claim.gps_source === 'manual';
  const isUncertain =
    typeof claim.accuracy_m === 'number' && claim.accuracy_m > UNCERTAIN_GPS_ACCURACY_M;

  let state;
  let summary;

  if (isManual) {
    state = 'approximate';
    summary = `Approximate (~${distance} m from farm pin, threshold ~${radius} m). At least one pin was entered manually.`;
  } else if (isUncertain) {
    state = 'uncertain';
    summary = `Uncertain (${distance} m from farm pin, threshold ${radius} m). Reported GPS accuracy (${Math.round(claim.accuracy_m)} m) exceeds 150 m.`;
  } else if (within) {
    state = 'within_range';
    summary = `Within range (${distance} m from farm pin; rough threshold ${radius} m).`;
  } else {
    state = 'outside_range';
    summary = `Outside range (${distance} m from farm pin; rough threshold ${radius} m).`;
  }

  return {
    check_type: 'location',
    state,
    summary,
    payload: {
      distance_m: distance,
      threshold_radius_m: radius,
      within_rough_radius: within,
      farm_gps_source: farm.gps_source,
      claim_gps_source: claim.gps_source ?? 'device',
      accuracy_m: claim.accuracy_m ?? null,
      note: 'Supporting location consistency estimate only; never proof of identity or land ownership.'
    },
    updated_at: nowIso
  };
}

export async function evaluateDuplicateCheck(db, farmId, claimId, farmerId, evidenceItems) {
  const publicSamples = evidenceItems.filter(item=>sampleHashes.includes(item.sha256)).map(item=>item.direction);
  const nowIso = new Date().toISOString();
  const flags = [];
  const seenInBatch = new Map();

  for (const item of evidenceItems) {
    const prevDir = seenInBatch.get(item.sha256);
    if (prevDir) {
      flags.push({
        direction: item.direction,
        category: 'same_claim_other_direction',
        message: `${item.direction} matches another uploaded direction (${prevDir}) in this submission.`
      });
    } else {
      seenInBatch.set(item.sha256, item.direction);
    }

    const { results } = await db
      .prepare(
        `SELECT e.id, e.farm_id, e.claim_id, e.direction, f.farmer_id
         FROM evidence e
         JOIN farms f ON f.id = e.farm_id
         WHERE e.sha256 = ? AND e.id != ?`
      )
      .bind(item.sha256, item.id)
      .all();

    for (const match of results || []) {
      if (match.claim_id === null && match.farm_id === farmId) {
        flags.push({
          direction: item.direction,
          category: 'same_farm_reference',
          message: `${item.direction} has an identical file hash to a reference photo on this farm (${match.direction}).`
        });
      } else if (match.claim_id === claimId) {
        flags.push({
          direction: item.direction,
          category: 'same_claim_history',
          message: `${item.direction} matches an earlier photo on this same claim (${match.direction}).`
        });
      } else if (match.farmer_id === farmerId) {
        flags.push({
          direction: item.direction,
          category: 'earlier_own_submission',
          message: `${item.direction} matches an earlier uploaded photo on your account.`
        });
      } else {
        // Strict privacy rule: never disclose another farmer's identity, farm, claim, or tracking code
        flags.push({
          direction: item.direction,
          category: 'earlier_record_match',
          message: `${item.direction} matches an existing image in system records. Review manually.`
        });
      }
    }
  }

  const uniqueFlags = [];
  const dedupe = new Set();
  for (const f of flags) {
    const key = `${f.direction}:${f.category}:${f.message}`;
    if (!dedupe.has(key)) {
      dedupe.add(key);
      uniqueFlags.push(f);
    }
  }

  if (uniqueFlags.length > 0) {
    return {
      check_type: 'duplicate',
      state: 'flagged',
      summary: `Exact file hash match detected on ${uniqueFlags.length} check(s). Supporting review signal only.`,
      payload: {
        flagged_count: uniqueFlags.length,
        publicSamples,
        matches: uniqueFlags,
        note: 'Exact SHA-256 reuse flag for manual review; not a fraud finding.'
      },
      updated_at: nowIso
    };
  }

  return {
    check_type: 'duplicate',
    state: 'none_found',
    summary: 'No exact SHA-256 image reuse detected.',
    payload: {
      flagged_count: 0,
      publicSamples,
      matches: [],
      note: 'Exact SHA-256 reuse check only.'
    },
    updated_at: nowIso
  };
}

export async function fetchWeatherContext(farm, incidentDate, fetchImpl = fetch, cause = '') {
  const nowIso = new Date().toISOString();
  const startDate = shiftDateYMD(incidentDate, -2);
  const endDate = incidentDate;

  const params = new URLSearchParams({
    latitude: String(farm.lat),
    longitude: String(farm.lng),
    start_date: startDate,
    end_date: endDate,
    daily: 'precipitation_sum,wind_speed_10m_max,temperature_2m_max,temperature_2m_min',
    timezone: 'Asia/Kolkata'
  });

  // Use archive-api for dates > 5 days ago, forecast endpoint for recent/today dates (supports past_days/start_date)
  const todayMs = Date.now();
  const incidentMs = Date.parse(`${incidentDate}T00:00:00Z`);
  const daysAgo = Math.floor((todayMs - incidentMs) / (24 * 60 * 60 * 1000));
  const baseUrl =
    daysAgo > 5
      ? 'https://archive-api.open-meteo.com/v1/archive'
      : 'https://api.open-meteo.com/v1/forecast';

  try {
    const res = await fetchImpl(`${baseUrl}?${params.toString()}`, {
      signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }
    const data = await res.json();
    const daily = data?.daily;
    if (!daily || !Array.isArray(daily.time) || daily.time.length === 0) {
      throw new Error('Open-Meteo missing daily time series');
    }

    const days = daily.time.slice(0,3).map((date, idx) => ({
      date,
      precipitation_mm: daily.precipitation_sum?.[idx] ?? null,
      wind_max_kmh: daily.wind_speed_10m_max?.[idx] ?? null,
      temp_max_c: daily.temperature_2m_max?.[idx] ?? null,
      temp_min_c: daily.temperature_2m_min?.[idx] ?? null
    }));

    const agreement = cause==='drought' ? await fetchDroughtMatch(farm,incidentDate,fetchImpl)
      : rainMatch(days,incidentDate,cause);
    return {
      check_type: 'weather',
      state: 'available',
      summary: `Open-Meteo weather context loaded for ${startDate} to ${endDate} (Asia/Kolkata).`,
      payload: {
        source: 'Open-Meteo',
        timezone: 'Asia/Kolkata',
        window_start: startDate,
        window_end: endDate,
        units: {
          precipitation_mm: 'mm',
          wind_max_kmh: 'km/h',
          temp_c: '°C'
        },
        days, agreement
      },
      updated_at: nowIso
    };
  } catch {
    return {
      check_type: 'weather',
      state: 'unavailable',
      summary: 'Weather context temporarily unavailable. Manual review remains available.',
      payload: {
        source: 'Open-Meteo',
        timezone: 'Asia/Kolkata',
        window_start: startDate,
        window_end: endDate,
        days: []
      },
      updated_at: nowIso
    };
  }
}

export async function upsertClaimCheck(db, claimId, checkResult, consentMeta = null) {
  const id = crypto.randomUUID();
  return db
    .prepare(
      `INSERT INTO claim_checks (id, claim_id, check_type, state, summary, payload_json, consented_by, consented_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE ? IS NULL OR (SELECT COUNT(*) FROM evidence WHERE claim_id = ?) = ?
       ON CONFLICT(claim_id, check_type) DO UPDATE SET
         state = excluded.state,
         summary = excluded.summary,
         payload_json = excluded.payload_json,
         consented_by = COALESCE(excluded.consented_by, claim_checks.consented_by),
         consented_at = COALESCE(excluded.consented_at, claim_checks.consented_at),
         updated_at = excluded.updated_at`
    )
    .bind(
      id,
      claimId,
      checkResult.check_type,
      checkResult.state,
      checkResult.summary,
      JSON.stringify(checkResult.payload),
      consentMeta?.userId ?? null,
      consentMeta?.consentedAt ?? null,
      checkResult.updated_at,
      consentMeta?.evidenceCount ?? null, claimId, consentMeta?.evidenceCount ?? null
    )
    .run();
}
