import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlace, radiusForZoom, Projection, metersPerDegree } from '../src/geo.js';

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
