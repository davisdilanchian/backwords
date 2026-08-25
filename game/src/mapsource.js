// Getting map features for a place, with the cache both pages share.
//
// The game and the comparison page ask for the same square of OpenStreetMap,
// so they read and write one cache: load a place in the comparison view and it
// is already on disk when you drop into it.

import { Projection } from './geo.js';
import { fetchOverpass, parseOverpass, ATTRIBUTION } from './overpass.js';

const CACHE_PREFIX = 'terrainfps:osm:';

export const cacheKey = (lat, lon, radius) =>
  `${CACHE_PREFIX}${lat.toFixed(5)},${lon.toFixed(5)},${radius}`;

export function readCache(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export function writeCache(key, json) {
  try {
    const raw = JSON.stringify(json);
    if (raw.length < 4_000_000) localStorage.setItem(key, raw);
  } catch { /* quota, or private mode: not worth caring about */ }
}

/**
 * @param {{lat:number, lon:number}} place
 * @param {number} radius metres
 * @returns {Promise<{features:object, projection:Projection, attribution:string, cached:boolean}>}
 */
export async function loadPlace(place, radius, { onStatus = () => {} } = {}) {
  const projection = new Projection(place.lat, place.lon, radius);
  const key = cacheKey(place.lat, place.lon, radius);
  let json = readCache(key);
  const cached = !!json;
  if (cached) {
    onStatus('Using the copy already on this machine');
  } else {
    json = await fetchOverpass(projection.bbox(), { onStatus });
    writeCache(key, json);
  }
  const features = parseOverpass(json, projection);
  if (!features.counts.buildings && !features.counts.lines) {
    throw new Error('That square is empty in OpenStreetMap — nothing to build. Try somewhere more built up.');
  }
  return { features, projection, attribution: ATTRIBUTION, cached };
}
