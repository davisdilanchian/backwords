// Turning "a place on a map" into a metric grid.
//
// You pick the spot in Google Maps or Apple Maps and paste the link; this
// pulls the coordinate out of it. The map *geometry* the game builds comes from
// OpenStreetMap (see overpass.js) — Google's and Apple's tiles and 3D meshes
// are licensed for display in their own viewers, not for chopping into a
// destructible level, so the link is only used as a place picker.

/** Metres per degree of latitude/longitude on the WGS84 ellipsoid. */
export function metersPerDegree(lat) {
  const p = (lat * Math.PI) / 180;
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p) - 0.0023 * Math.cos(6 * p),
    lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p),
  };
}

/**
 * Local east/north-up frame centred on (lat0, lon0). Game axes are three.js
 * axes: +X east, +Y up, +Z south, so that a top-down view is north-up.
 */
export class Projection {
  constructor(lat0, lon0, radius) {
    this.lat0 = lat0;
    this.lon0 = lon0;
    this.radius = radius;
    this.mpd = metersPerDegree(lat0);
  }
  /** @returns {[number, number]} metres east/south of the centre. */
  project(lat, lon) {
    return [(lon - this.lon0) * this.mpd.lon, -(lat - this.lat0) * this.mpd.lat];
  }
  /** Voxel-grid coordinates, centre of the map at (radius, radius). */
  toGrid(lat, lon) {
    const [x, z] = this.project(lat, lon);
    return [x + this.radius, z + this.radius];
  }
  unproject(x, z) {
    return [this.lat0 - z / this.mpd.lat, this.lon0 + x / this.mpd.lon];
  }
  /** Bounding box (south, west, north, east) that covers the square map. */
  bbox(pad = 40) {
    const r = this.radius + pad;
    return [
      this.lat0 - r / this.mpd.lat,
      this.lon0 - r / this.mpd.lon,
      this.lat0 + r / this.mpd.lat,
      this.lon0 + r / this.mpd.lon,
    ];
  }
}

const inRange = (lat, lon) =>
  Number.isFinite(lat) && Number.isFinite(lon) &&
  Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/**
 * Pull a coordinate out of whatever the user pasted: a Google Maps link, an
 * Apple Maps link, an OpenStreetMap link, or a bare "lat, lon".
 * @returns {{lat:number, lon:number, zoom:number|null, source:string} | {error:string}}
 */
export function parsePlace(input) {
  const text = String(input || '').trim();
  if (!text) return { error: 'Paste a map link or a "lat, lon" pair.' };

  // Shortened links redirect server-side; a browser cannot follow them
  // cross-origin, so ask for the expanded one rather than failing obscurely.
  if (/(goo\.gl\/maps|maps\.app\.goo\.gl|share\.google)/i.test(text)) {
    return { error: 'Short Google links cannot be expanded from the browser. Open it, then copy the full URL from the address bar.' };
  }

  const num = String.raw`-?\d+(?:\.\d+)?`;
  const tries = [
    // Google: /maps/@lat,lon,17z  and  /maps/place/.../@lat,lon,18z
    { re: new RegExp(String.raw`[@/](${num}),(${num})(?:,(${num})[zmayh])?`), src: 'google', order: 'latlon', zoomAt: 3 },
    // Google place data blob: !3dLAT!4dLON (the pin, not the viewport)
    { re: new RegExp(String.raw`!3d(${num})!4d(${num})`), src: 'google', order: 'latlon' },
    // Apple: ?ll=lat,lon / &coordinate=lat,lon / &sll=
    { re: new RegExp(String.raw`[?&#](?:ll|sll|coordinate|center|daddr|saddr)=(${num}),\s*(${num})`, 'i'), src: 'apple', order: 'latlon' },
    // OpenStreetMap: #map=17/lat/lon
    { re: new RegExp(String.raw`#map=(${num})/(${num})/(${num})`), src: 'osm', order: 'zoomlatlon' },
    // ?q=lat,lon / ?query=lat,lon (both vendors)
    { re: new RegExp(String.raw`[?&](?:q|query|address)=(${num}),\s*(${num})`, 'i'), src: 'query', order: 'latlon' },
    // A bare pair the user typed.
    { re: new RegExp(String.raw`^\s*(${num})\s*[, ]\s*(${num})\s*$`), src: 'manual', order: 'latlon' },
  ];

  const zoomParam = text.match(/[?&#](?:z|zoom)=(\d+(?:\.\d+)?)/i);

  for (const t of tries) {
    const m = text.match(t.re);
    if (!m) continue;
    let lat, lon, zoom = null;
    if (t.order === 'zoomlatlon') {
      zoom = parseFloat(m[1]); lat = parseFloat(m[2]); lon = parseFloat(m[3]);
    } else {
      lat = parseFloat(m[1]); lon = parseFloat(m[2]);
      if (t.zoomAt && m[t.zoomAt]) zoom = parseFloat(m[t.zoomAt]);
    }
    if (!inRange(lat, lon)) continue;
    if (zoom === null && zoomParam) zoom = parseFloat(zoomParam[1]);
    return { lat, lon, zoom, source: t.src };
  }

  if (/maps\.apple\.com/i.test(text)) {
    return { error: 'That Apple Maps link carries a place id but no coordinate. Drop a pin (or use "Copy Link" from a dropped pin) and paste that.' };
  }
  if (/google\.[a-z.]+\/maps/i.test(text)) {
    return { error: 'No coordinate in that Google Maps link. Right-click the spot on the map and copy the lat/long it offers.' };
  }
  return { error: 'Could not find a coordinate in that. Try a full Google/Apple Maps URL or "37.8199, -122.4783".' };
}

/** A sane map radius for the zoom level the link was taken at. */
export function radiusForZoom(zoom, lat = 0) {
  if (!Number.isFinite(zoom)) return 160;
  const metersPerPixel = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  return Math.max(96, Math.min(320, Math.round((metersPerPixel * 320) / 16) * 16));
}

// --- Earth-centred coordinates -------------------------------------------
//
// Photorealistic 3D Tiles (and every other 3D Tiles set) are positioned in
// ECEF: metres from the centre of the Earth, Z through the pole. To put them
// in the same room as the voxel world they have to be moved into the game's
// local frame — +X east, +Y up, +Z south, origin at the map centre.

const WGS84_A = 6378137.0;                 // semi-major axis, metres
const WGS84_F = 1 / 298.257223563;         // flattening
const WGS84_E2 = WGS84_F * (2 - WGS84_F);  // first eccentricity squared
const DEG = Math.PI / 180;

/** Geodetic latitude/longitude/height -> ECEF metres. */
export function geodeticToEcef(lat, lon, height = 0) {
  const p = lat * DEG, l = lon * DEG;
  const sp = Math.sin(p), cp = Math.cos(p);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
  return [
    (n + height) * cp * Math.cos(l),
    (n + height) * cp * Math.sin(l),
    (n * (1 - WGS84_E2) + height) * sp,
  ];
}

/**
 * Row-major 4x4 that maps ECEF into the game frame at (lat, lon, height):
 * east -> +X, up -> +Y, south -> +Z, with that point at the origin.
 * Feed it to `Matrix4.set(...)`, which also takes rows.
 */
export function ecefToLocalMatrix(lat, lon, height = 0) {
  const p = lat * DEG, l = lon * DEG;
  const sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(l), cl = Math.cos(l);
  const east = [-sl, cl, 0];
  const north = [-sp * cl, -sp * sl, cp];
  const up = [cp * cl, cp * sl, sp];
  const o = geodeticToEcef(lat, lon, height);
  const dot = (v) => v[0] * o[0] + v[1] * o[1] + v[2] * o[2];
  return [
    east[0], east[1], east[2], -dot(east),
    up[0], up[1], up[2], -dot(up),
    -north[0], -north[1], -north[2], dot(north),
    0, 0, 0, 1,
  ];
}

/** Apply a row-major matrix from `ecefToLocalMatrix` to an ECEF point. */
export function applyMatrix(m, p) {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}
