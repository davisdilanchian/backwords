// OpenStreetMap ingest.
//
// Overpass answers with the raw ways and relations inside a bbox; this turns
// them into flat "areas / lines / points" in grid metres, which is the only
// shape the voxeliser knows about. Keeping the parse pure (no fetch) means the
// hard part is testable without a network.

const HIGHWAY_WIDTH = {
  motorway: 18, motorway_link: 9, trunk: 15, trunk_link: 8, primary: 13,
  primary_link: 7, secondary: 11, secondary_link: 7, tertiary: 9.5,
  tertiary_link: 6, unclassified: 7, residential: 7, living_street: 6.5,
  service: 4.5, pedestrian: 8, footway: 2.6, path: 2.2, steps: 2.6,
  cycleway: 3, track: 3.5, bridleway: 2.4,
};

const LEVEL_HEIGHT = 3.2;
const DEFAULT_HEIGHT = {
  house: 6.5, detached: 6.5, bungalow: 4, garage: 3, garages: 3, shed: 3,
  hut: 3, roof: 3.5, carport: 3, kiosk: 3.5, apartments: 16, residential: 13,
  commercial: 12, retail: 9, office: 20, industrial: 10, warehouse: 10,
  school: 9, university: 15, hospital: 20, church: 14, cathedral: 25,
  hotel: 22, train_station: 12, parking: 9, terrace: 8,
};

const num = (v) => {
  if (v == null) return NaN;
  const m = String(v).match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : NaN;
};

/** Height in metres for a building way, from tags then from its type. */
export function buildingHeight(tags = {}) {
  const h = num(tags.height ?? tags['building:height']);
  if (Number.isFinite(h) && h > 0) return h;
  const levels = num(tags['building:levels'] ?? tags.levels);
  if (Number.isFinite(levels) && levels > 0) {
    return levels * LEVEL_HEIGHT + (num(tags['roof:levels']) > 0 ? num(tags['roof:levels']) * 2.4 : 0);
  }
  const kind = tags.building && tags.building !== 'yes' ? tags.building : tags['building:use'];
  return DEFAULT_HEIGHT[kind] ?? 9;
}

export function minHeight(tags = {}) {
  const h = num(tags.min_height ?? tags['building:min_level'] * LEVEL_HEIGHT);
  return Number.isFinite(h) && h > 0 ? h : 0;
}

/** Which of the voxeliser's surface kinds a tagged area paints. */
export function classifyArea(tags = {}) {
  if (tags.building || tags['building:part']) return 'building';
  if (tags.natural === 'water' || tags.waterway === 'riverbank' ||
      tags.landuse === 'reservoir' || tags.landuse === 'basin' || tags.water) return 'water';
  if (tags.natural === 'wood' || tags.landuse === 'forest') return 'forest';
  if (tags.natural === 'beach' || tags.natural === 'sand' || tags.surface === 'sand') return 'sand';
  if (tags.natural === 'bare_rock' || tags.natural === 'scree') return 'rock';
  if (['park', 'garden', 'pitch', 'playground', 'golf_course', 'common', 'dog_park'].includes(tags.leisure)) return 'grass';
  if (['grass', 'meadow', 'village_green', 'recreation_ground', 'cemetery', 'allotments', 'orchard', 'farmland'].includes(tags.landuse)) return 'grass';
  if (tags.natural === 'grassland' || tags.natural === 'scrub') return 'grass';
  if (tags.amenity === 'parking' || tags.area === 'yes' && tags.highway === 'pedestrian') return 'pavement';
  if (tags.man_made === 'pier' || tags.highway === 'platform' || tags.public_transport === 'platform') return 'pavement';
  return null;
}

export function classifyLine(tags = {}) {
  if (tags.highway && HIGHWAY_WIDTH[tags.highway]) {
    const lanes = num(tags.lanes);
    const w = Number.isFinite(lanes) && lanes > 0
      ? Math.max(HIGHWAY_WIDTH[tags.highway], lanes * 3.3)
      : (num(tags.width) > 0 ? num(tags.width) : HIGHWAY_WIDTH[tags.highway]);
    const foot = ['footway', 'path', 'steps', 'cycleway', 'pedestrian', 'track', 'bridleway'].includes(tags.highway);
    return { kind: foot ? 'footway' : 'road', width: w };
  }
  if (tags.railway && !['abandoned', 'razed', 'proposed'].includes(tags.railway)) {
    return { kind: 'rail', width: num(tags.width) > 0 ? num(tags.width) : 4 };
  }
  if (['river', 'stream', 'canal', 'ditch', 'drain'].includes(tags.waterway)) {
    const w = num(tags.width);
    return { kind: 'stream', width: Number.isFinite(w) && w > 0 ? w : (tags.waterway === 'river' ? 14 : 4) };
  }
  if (tags.barrier === 'hedge') return { kind: 'hedge', width: 1.2 };
  if (['wall', 'fence', 'city_wall', 'retaining_wall', 'guard_rail'].includes(tags.barrier)) {
    return { kind: 'wall', width: 0.8 };
  }
  return null;
}

const closed = (g) => g.length > 3 &&
  Math.abs(g[0].lat - g[g.length - 1].lat) < 1e-9 &&
  Math.abs(g[0].lon - g[g.length - 1].lon) < 1e-9;

function ringOf(geometry, projection) {
  const out = [];
  for (const p of geometry) {
    if (p == null) continue;
    const [x, z] = projection.toGrid(p.lat, p.lon);
    out.push([x, z]);
  }
  return out;
}

/** Join relation member ways into closed rings, tolerating members out of order. */
function assembleRings(members, projection) {
  const parts = members.filter((m) => m.geometry && m.geometry.length > 1).map((m) => ringOf(m.geometry, projection));
  const rings = [];
  const eq = (a, b) => Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05;
  while (parts.length) {
    let ring = parts.pop();
    let joined = true;
    while (joined && !eq(ring[0], ring[ring.length - 1])) {
      joined = false;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (eq(ring[ring.length - 1], p[0])) { ring = ring.concat(p.slice(1)); parts.splice(i, 1); joined = true; break; }
        if (eq(ring[ring.length - 1], p[p.length - 1])) { ring = ring.concat(p.slice().reverse().slice(1)); parts.splice(i, 1); joined = true; break; }
        if (eq(ring[0], p[p.length - 1])) { ring = p.slice(0, -1).concat(ring); parts.splice(i, 1); joined = true; break; }
        if (eq(ring[0], p[0])) { ring = p.slice().reverse().slice(0, -1).concat(ring); parts.splice(i, 1); joined = true; break; }
      }
    }
    if (ring.length > 3) rings.push(ring);
  }
  return rings;
}

/**
 * @param {object} json Overpass `out geom` response
 * @param {import('./geo.js').Projection} projection
 * @returns {{areas:Array, lines:Array, points:Array, counts:object}}
 */
export function parseOverpass(json, projection) {
  const areas = [], lines = [], points = [];
  const elements = (json && json.elements) || [];

  for (const el of elements) {
    const tags = el.tags || {};

    if (el.type === 'node') {
      if (tags.natural === 'tree') {
        const [x, z] = projection.toGrid(el.lat, el.lon);
        points.push({ kind: 'tree', x, z, height: num(tags.height) > 0 ? num(tags.height) : 8 + (x * 7 + z * 13) % 5 });
      }
      continue;
    }

    if (el.type === 'relation') {
      const kind = classifyArea(tags);
      if (!kind || !el.members) continue;
      const outers = assembleRings(el.members.filter((m) => m.role !== 'inner'), projection);
      const inners = assembleRings(el.members.filter((m) => m.role === 'inner'), projection);
      for (const ring of outers) {
        areas.push({ kind, rings: [ring, ...inners], tags,
          height: kind === 'building' ? buildingHeight(tags) : 0,
          minHeight: kind === 'building' ? minHeight(tags) : 0 });
      }
      continue;
    }

    if (el.type !== 'way' || !el.geometry) continue;
    const kind = classifyArea(tags);
    if (kind && closed(el.geometry)) {
      areas.push({ kind, rings: [ringOf(el.geometry, projection)], tags,
        height: kind === 'building' ? buildingHeight(tags) : 0,
        minHeight: kind === 'building' ? minHeight(tags) : 0 });
      continue;
    }
    const line = classifyLine(tags);
    if (line) {
      lines.push({ ...line, pts: ringOf(el.geometry, projection), tags,
        layer: num(tags.layer) || 0,
        bridge: !!tags.bridge && tags.bridge !== 'no',
        tunnel: !!tags.tunnel && tags.tunnel !== 'no' });
    }
  }

  // Roads paint over each other biggest-last so a motorway does not get chopped
  // up by every service road that crosses it.
  lines.sort((a, b) => a.width - b.width);
  // Big landcover first, buildings last.
  const order = { water: 0, forest: 1, grass: 2, sand: 2, rock: 2, pavement: 3, building: 4 };
  areas.sort((a, b) => (order[a.kind] - order[b.kind]) || (b.rings[0].length - a.rings[0].length));

  return { areas, lines, points,
    counts: { areas: areas.length, lines: lines.length, points: points.length,
      buildings: areas.filter((a) => a.kind === 'building').length } };
}

export function overpassQuery(bbox) {
  const b = bbox.map((v) => v.toFixed(6)).join(',');
  return `[out:json][timeout:60];
(
  nwr["building"](${b});
  nwr["building:part"](${b});
  way["highway"](${b});
  way["railway"](${b});
  way["waterway"](${b});
  way["barrier"](${b});
  nwr["natural"](${b});
  nwr["landuse"](${b});
  nwr["leisure"](${b});
  nwr["amenity"="parking"](${b});
  nwr["man_made"="pier"](${b});
  node["natural"="tree"](${b});
);
out geom qt;`;
}

export const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/**
 * Ask the first Overpass mirror that answers. Mirrors rate-limit, so a 429 or a
 * timeout falls through to the next one instead of failing the load.
 */
export async function fetchOverpass(bbox, { onStatus = () => {}, timeoutMs = 60000, endpoints = ENDPOINTS, fetchImpl = globalThis.fetch } = {}) {
  const body = 'data=' + encodeURIComponent(overpassQuery(bbox));
  let lastErr = null;
  for (let i = 0; i < endpoints.length; i++) {
    const url = endpoints[i];
    onStatus(`Asking OpenStreetMap (${new URL(url).hostname})…`);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        body,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const json = await res.json();
      return json;
    } catch (err) {
      lastErr = err;
      onStatus(`${new URL(url).hostname} did not answer (${err.message}).`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`No Overpass mirror answered: ${lastErr && lastErr.message}`);
}

export const ATTRIBUTION = 'Map data © OpenStreetMap contributors (ODbL)';
