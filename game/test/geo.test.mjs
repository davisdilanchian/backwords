import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlace, radiusForZoom, Projection, metersPerDegree,
  geodeticToEcef, ecefToLocalMatrix, applyMatrix } from '../src/geo.js';

test('reads a coordinate out of a Google Maps viewport link', () => {
  const p = parsePlace('https://www.google.com/maps/@37.8199,-122.4783,17z');
  assert.equal(p.source, 'google');
  assert.equal(p.lat, 37.8199);
  assert.equal(p.lon, -122.4783);
  assert.equal(p.zoom, 17);
});

test('reads the pin out of a Google Maps place link', () => {
  const url = 'https://www.google.com/maps/place/X/@37.81,-122.47,17z/data=!4m6!3m5!8m2!3d37.8199286!4d-122.4782551';
  const p = parsePlace(url);
  assert.equal(p.lat, 37.81);      // viewport wins; it is what the user is looking at
  assert.ok(Math.abs(p.lon + 122.47) < 1e-9);
});

test('reads Apple Maps ll= and coordinate= links, including the zoom', () => {
  const a = parsePlace('https://maps.apple.com/?ll=51.5007,-0.1246&z=18&t=m');
  assert.deepEqual([a.lat, a.lon, a.zoom], [51.5007, -0.1246, 18]);
  const b = parsePlace('https://maps.apple.com/?address=1%20Infinite%20Loop&coordinate=37.33182,-122.03118');
  assert.deepEqual([b.lat, b.lon], [37.33182, -122.03118]);
});

test('reads OpenStreetMap hashes and bare pairs', () => {
  assert.deepEqual(
    (({ lat, lon, zoom }) => ({ lat, lon, zoom }))(parsePlace('https://www.openstreetmap.org/#map=18/48.85837/2.29448')),
    { lat: 48.85837, lon: 2.29448, zoom: 18 });
  assert.equal(parsePlace(' 35.6586, 139.7454 ').lat, 35.6586);
  assert.equal(parsePlace('35.6586 139.7454').lon, 139.7454);
});

test('explains itself when a link cannot be used', () => {
  assert.match(parsePlace('https://maps.app.goo.gl/abc').error, /Short Google links/);
  assert.match(parsePlace('https://maps.apple.com/place?place-id=I9').error, /place id/);
  assert.match(parsePlace('somewhere nice').error, /Could not find a coordinate/);
  assert.match(parsePlace('').error, /Paste a map link/);
});

test('rejects out-of-range numbers rather than believing them', () => {
  assert.ok(parsePlace('999, 4').error);
});

test('metres per degree matches the textbook values', () => {
  const eq = metersPerDegree(0);
  assert.ok(Math.abs(eq.lat - 110574) < 60, `${eq.lat}`);
  assert.ok(Math.abs(eq.lon - 111320) < 60, `${eq.lon}`);
  const pole = metersPerDegree(60);
  assert.ok(Math.abs(pole.lon - 55800) < 200, `${pole.lon}`);
});

test('projection puts the centre in the middle and north at -Z', () => {
  const p = new Projection(37.8199, -122.4783, 160);
  assert.deepEqual(p.toGrid(37.8199, -122.4783), [160, 160]);
  const north = p.toGrid(37.8199 + 100 / metersPerDegree(37.8199).lat, -122.4783);
  assert.ok(Math.abs(north[1] - 60) < 0.5, `north went to z=${north[1]}`);
  const east = p.toGrid(37.8199, -122.4783 + 100 / metersPerDegree(37.8199).lon);
  assert.ok(Math.abs(east[0] - 260) < 0.5, `east went to x=${east[0]}`);
});

test('projection round-trips', () => {
  const p = new Projection(51.5, -0.12, 200);
  const [lat, lon] = p.unproject(...p.project(51.5031, -0.1195));
  assert.ok(Math.abs(lat - 51.5031) < 1e-9 && Math.abs(lon + 0.1195) < 1e-9);
});

test('bbox covers the whole square map', () => {
  const p = new Projection(0, 0, 160);
  const [s, w, n, e] = p.bbox(40);
  assert.ok(n > 0 && s < 0 && e > 0 && w < 0);
  assert.ok(Math.abs(n * metersPerDegree(0).lat - 200) < 1);
});

test('radius follows zoom, within playable limits', () => {
  assert.ok(radiusForZoom(19, 40) < radiusForZoom(16, 40));
  assert.equal(radiusForZoom(null), 160);
  for (const z of [1, 10, 14, 17, 20, 22]) {
    const r = radiusForZoom(z, 40);
    assert.ok(r >= 96 && r <= 320, `zoom ${z} gave ${r}`);
  }
});

test('geodetic to ECEF matches the textbook fixed points', () => {
  const [x, y, z] = geodeticToEcef(0, 0, 0);
  assert.ok(Math.abs(x - 6378137) < 0.5 && Math.abs(y) < 1e-6 && Math.abs(z) < 1e-6);
  const pole = geodeticToEcef(90, 0, 0);
  assert.ok(Math.abs(pole[2] - 6356752.314) < 1, `polar radius ${pole[2]}`);
  const east = geodeticToEcef(0, 90, 0);
  assert.ok(Math.abs(east[1] - 6378137) < 0.5 && Math.abs(east[0]) < 1e-6);
});

test('the ECEF-to-local matrix lands the anchor on the origin, with east/up/south axes', () => {
  const [lat, lon] = [37.8199, -122.4783];
  const m = ecefToLocalMatrix(lat, lon, 0);
  const at = (dLat, dLon, h) => applyMatrix(m, geodeticToEcef(lat + dLat, lon + dLon, h));

  const origin = at(0, 0, 0);
  assert.ok(Math.hypot(...origin) < 1e-6, `origin at ${origin}`);

  const mpd = metersPerDegree(lat);
  const north = at(100 / mpd.lat, 0, 0);
  assert.ok(Math.abs(north[0]) < 0.2 && Math.abs(north[2] + 100) < 0.5, `100 m north -> ${north}`);
  assert.ok(Math.abs(north[1]) < 0.01, `the tangent plane stays level: y=${north[1]}`);

  const east = at(0, 100 / mpd.lon, 0);
  assert.ok(Math.abs(east[0] - 100) < 0.5 && Math.abs(east[2]) < 0.2, `100 m east -> ${east}`);

  const up = at(0, 0, 250);
  assert.ok(Math.abs(up[1] - 250) < 0.01 && Math.hypot(up[0], up[2]) < 0.01, `250 m up -> ${up}`);
});

test('the ECEF frame and the flat projection agree across a map', () => {
  const [lat, lon] = [51.5074, -0.1278];
  const radius = 160;
  const projection = new Projection(lat, lon, radius);
  const m = ecefToLocalMatrix(lat, lon, 0);
  const mpd = metersPerDegree(lat);
  let worst = 0;
  for (const [dx, dz] of [[0, 0], [150, 0], [-150, 0], [0, 150], [0, -150], [150, 150], [-150, -150]]) {
    const pLat = lat - dz / mpd.lat, pLon = lon + dx / mpd.lon;
    const [gx, gz] = projection.project(pLat, pLon);
    const local = applyMatrix(m, geodeticToEcef(pLat, pLon, 0));
    worst = Math.max(worst, Math.hypot(local[0] - gx, local[2] - gz));
  }
  // Sub-centimetre over a 300 m map: the two frames are interchangeable there.
  assert.ok(worst < 0.05, `worst disagreement ${worst.toFixed(4)} m`);
});

test('rotating the frame does not skew it: the axes stay orthonormal', () => {
  const m = ecefToLocalMatrix(-33.8688, 151.2093, 0);
  const rows = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
  for (const r of rows) assert.ok(Math.abs(Math.hypot(...r) - 1) < 1e-12);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  assert.ok(Math.abs(dot(rows[0], rows[1])) < 1e-12);
  assert.ok(Math.abs(dot(rows[1], rows[2])) < 1e-12);
  assert.ok(Math.abs(dot(rows[0], rows[2])) < 1e-12);
});
