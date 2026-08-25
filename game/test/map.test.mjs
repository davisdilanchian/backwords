import test from 'node:test';
import assert from 'node:assert/strict';
import { Projection } from '../src/geo.js';
import { parseOverpass, buildingHeight, classifyArea, classifyLine, overpassQuery, fetchOverpass } from '../src/overpass.js';
import { rasterMask, strokeLine, buildWorld, GROUND, SURFACE, findSpawns } from '../src/voxelize.js';
import { generateCity } from '../src/citygen.js';
import { MAT } from '../src/materials.js';

const d = 1 / 111000;
const p = new Projection(0, 0, 160);
const clip = { x0: 0, z0: 0, x1: 319, z1: 319 };

test('building height comes from tags, then levels, then the building type', () => {
  assert.equal(buildingHeight({ height: '18' }), 18);
  assert.equal(buildingHeight({ height: '18 m' }), 18);
  assert.equal(buildingHeight({ 'building:levels': '5' }), 16);
  assert.equal(buildingHeight({ building: 'house' }), 6.5);
  assert.equal(buildingHeight({ building: 'yes' }), 9);
});

test('tags are sorted into surfaces and lines', () => {
  assert.equal(classifyArea({ building: 'yes' }), 'building');
  assert.equal(classifyArea({ natural: 'water' }), 'water');
  assert.equal(classifyArea({ leisure: 'park' }), 'grass');
  assert.equal(classifyArea({ amenity: 'parking' }), 'pavement');
  assert.equal(classifyArea({ shop: 'bakery' }), null);
  assert.equal(classifyLine({ highway: 'residential' }).kind, 'road');
  assert.equal(classifyLine({ highway: 'footway' }).kind, 'footway');
  assert.ok(classifyLine({ highway: 'residential', lanes: '6' }).width >= 19);
  assert.equal(classifyLine({ barrier: 'hedge' }).kind, 'hedge');
  assert.equal(classifyLine({ highway: 'bus_stop' }), null);
});

test('ways, relations and nodes all come through the parse', () => {
  const json = { elements: [
    { type: 'way', id: 1, tags: { building: 'apartments', 'building:levels': '5' },
      geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 20 * d }, { lat: -20 * d, lon: 20 * d }, { lat: -20 * d, lon: 0 }, { lat: 0, lon: 0 }] },
    { type: 'way', id: 2, tags: { highway: 'primary' },
      geometry: [{ lat: 0, lon: -50 * d }, { lat: 0, lon: 50 * d }] },
    { type: 'node', id: 3, tags: { natural: 'tree' }, lat: 0.0001, lon: 0.0001 },
    { type: 'relation', id: 4, tags: { natural: 'water' }, members: [
      { type: 'way', role: 'outer', geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 30 * d }] },
      { type: 'way', role: 'outer', geometry: [{ lat: 0, lon: 30 * d }, { lat: -30 * d, lon: 30 * d }, { lat: 0, lon: 0 }] }] },
    { type: 'way', id: 5, tags: { shop: 'bakery' }, geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: d }] },
  ] };
  const f = parseOverpass(json, p);
  assert.equal(f.counts.buildings, 1);
  assert.equal(f.counts.lines, 1);
  assert.equal(f.counts.points, 1);
  const water = f.areas.find((a) => a.kind === 'water');
  assert.ok(water, 'the split relation was reassembled into a ring');
  assert.equal(water.rings[0].length, 4);
  assert.ok(f.areas.indexOf(water) < f.areas.findIndex((a) => a.kind === 'building'),
    'land cover is painted before buildings go up');
});

test('multipolygon holes are kept with their outer ring', () => {
  const ring = (r) => [{ lat: r * d, lon: -r * d }, { lat: r * d, lon: r * d },
    { lat: -r * d, lon: r * d }, { lat: -r * d, lon: -r * d }, { lat: r * d, lon: -r * d }];
  const f = parseOverpass({ elements: [{ type: 'relation', tags: { building: 'yes', height: '10' }, members: [
    { type: 'way', role: 'outer', geometry: ring(30) },
    { type: 'way', role: 'inner', geometry: ring(10) },
  ] }] }, p);
  assert.equal(f.areas.length, 1);
  assert.equal(f.areas[0].rings.length, 2);
});

test('the Overpass query asks for geometry inside the bbox', () => {
  const q = overpassQuery([1, 2, 3, 4]);
  assert.match(q, /\[out:json\]/);
  assert.match(q, /nwr\["building"\]\(1\.000000,2\.000000,3\.000000,4\.000000\)/);
  assert.match(q, /out geom qt;/);
});

test('a dead mirror falls through to the next one', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (calls.length === 1) throw new Error('boom');
    return { ok: true, status: 200, json: async () => ({ elements: [] }) };
  };
  const json = await fetchOverpass([0, 0, 1, 1], { fetchImpl, endpoints: ['https://a.test/x', 'https://b.test/x'] });
  assert.deepEqual(json, { elements: [] });
  assert.equal(calls.length, 2);
  await assert.rejects(
    fetchOverpass([0, 0, 1, 1], { fetchImpl: async () => { throw new Error('down'); }, endpoints: ['https://a.test/x'] }),
    /No Overpass mirror answered/);
});

test('polygon rasterising fills the inside and leaves holes alone', () => {
  const m = rasterMask([[[2, 2], [8, 2], [8, 6], [2, 6]]], clip);
  assert.deepEqual([m.x0, m.z0], [2, 2]);
  assert.equal(m.mask.reduce((a, b) => a + b, 0), 24);
  const donut = rasterMask([[[0, 0], [20, 0], [20, 20], [0, 20]], [[5, 5], [15, 5], [15, 15], [5, 15]]], clip);
  const filled = donut.mask.reduce((a, b) => a + b, 0);
  assert.ok(filled > 200 && filled < 400, `ring area, not the whole square: ${filled}`);
  assert.equal(donut.mask[10 * donut.w + 10], 0, 'the hole is empty');
});

test('thick lines cover every cell once', () => {
  const cells = [];
  strokeLine([[0, 5], [10, 5]], 3, clip, (x, z) => cells.push(`${x},${z}`));
  assert.equal(new Set(cells).size, cells.length, 'no cell is visited twice');
  assert.ok(cells.includes('5,5') && cells.includes('5,4') && cells.includes('5,6'));
  assert.ok(!cells.includes('5,8'));
});

test('a level has ground under it, streets on it and hollow buildings on top', () => {
  const features = {
    areas: [
      { kind: 'water', rings: [[[10, 10], [40, 10], [40, 40], [10, 40]]] },
      { kind: 'grass', rings: [[[60, 60], [100, 60], [100, 100], [60, 100]]] },
      { kind: 'building', rings: [[[120, 120], [160, 120], [160, 160], [120, 160]]], height: 18, minHeight: 0 },
    ],
    lines: [{ kind: 'road', width: 10, pts: [[0, 200], [319, 200]] }],
    points: [{ kind: 'tree', x: 80, z: 80, height: 9 }],
  };
  const { world, spawns, stats } = buildWorld(features, { radius: 160 });

  assert.equal(world.get(5, 0, 5), MAT.BEDROCK);
  assert.equal(world.get(200, SURFACE, 200), MAT.ASPHALT, 'the road is painted');
  assert.equal(world.get(80, SURFACE, 80), MAT.GRASS);
  assert.equal(world.get(20, SURFACE, 20), MAT.WATER, 'water sits in a dug basin');
  const WALLS = [MAT.BRICK, MAT.PLASTER, MAT.CONCRETE, MAT.WOOD];
  assert.ok(WALLS.includes(world.get(120, GROUND + 5, 140)), 'walls are solid');
  assert.equal(world.get(120, GROUND + 6, 140), MAT.GLASS, 'with a window band every storey');
  assert.equal(world.get(140, GROUND + 6, 140), MAT.AIR, 'the inside is hollow');
  assert.equal(world.get(140, GROUND + 4, 140), MAT.CONCRETE, 'there is a floor slab every storey');
  assert.equal(world.heightAt(140, 140), GROUND + 18, 'the roof is where the height tag put it');
  assert.equal(stats.buildings, 1);
  assert.ok(spawns.length > 10);
  assert.ok(world.get(80, GROUND + 2, 80) === MAT.TRUNK, 'the tree was planted');
});

test('spawn points are standable', () => {
  const { world, spawns } = buildWorld(generateCity({ radius: 96, seed: 4 }), { radius: 96 });
  assert.ok(spawns.length > 0);
  for (const [x, y, z] of spawns.slice(0, 40)) {
    assert.equal(world.isSolidAt(Math.floor(x), Math.floor(y) - 1, Math.floor(z)), true, 'ground underfoot');
    for (let dy = 0; dy < 2; dy++) {
      assert.equal(world.isSolidAt(Math.floor(x), Math.floor(y) + dy, Math.floor(z)), false, 'room to stand');
    }
  }
});

test('the generated city is the same city every time for a seed', () => {
  const a = generateCity({ radius: 128, seed: 42 });
  const b = generateCity({ radius: 128, seed: 42 });
  const c = generateCity({ radius: 128, seed: 43 });
  assert.deepEqual(a.counts, b.counts);
  assert.deepEqual(a.areas[5], b.areas[5]);
  assert.notDeepEqual(a.counts, c.counts);
  assert.ok(a.counts.buildings > 20, `a city needs buildings: ${a.counts.buildings}`);
});
