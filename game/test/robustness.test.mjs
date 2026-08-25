// Real OSM data is messy: ways with one node, buildings a kilometre outside the
// map, rings that do not close, heights in feet, relations with missing members.
// None of it may throw, and none of it may hang.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Projection, metersPerDegree } from '../src/geo.js';
import { parseOverpass } from '../src/overpass.js';
import { buildWorld, rasterMask, WORLD_HEIGHT, GROUND } from '../src/voxelize.js';
import { meshChunk } from '../src/mesher.js';
import { regionEmpty } from '../src/world.js';
import { MAT } from '../src/materials.js';

const d = 1 / 111000;
const at = (x, z) => ({ lat: -z * d, lon: x * d });

test('degenerate geometry is skipped, not crashed on', () => {
  const p = new Projection(0, 0, 160);
  const json = { elements: [
    { type: 'way', tags: { building: 'yes' }, geometry: [at(0, 0)] },
    { type: 'way', tags: { building: 'yes' }, geometry: [] },
    { type: 'way', tags: { building: 'yes' } },
    { type: 'way', tags: { highway: 'residential' }, geometry: [at(5, 5)] },
    { type: 'relation', tags: { building: 'yes' } },
    { type: 'relation', tags: { natural: 'water' }, members: [] },
    { type: 'relation', tags: { building: 'yes' }, members: [{ type: 'way', role: 'outer' }] },
    { type: 'node', tags: { natural: 'tree' }, lat: 0, lon: 0 },
    { type: 'way', tags: {}, geometry: [at(1, 1), at(2, 2)] },
  ] };
  const f = parseOverpass(json, p);
  assert.ok(f.areas.length + f.lines.length <= 2);
  assert.doesNotThrow(() => buildWorld(f, { radius: 32 }));
});

test('features outside the map are clipped away', () => {
  const p = new Projection(0, 0, 64);
  const far = [at(5000, 5000), at(5040, 5000), at(5040, 5040), at(5000, 5040), at(5000, 5000)];
  const f = parseOverpass({ elements: [
    { type: 'way', tags: { building: 'yes', height: '20' }, geometry: far },
    { type: 'way', tags: { highway: 'primary' }, geometry: [at(-9000, 20), at(9000, 20)] },
  ] }, p);
  const { world } = buildWorld(f, { radius: 64 });
  assert.equal(world.sx, 128);
  assert.equal(world.get(84, GROUND, 84), MAT.AIR, 'the far building is not in the level');
  assert.equal(world.heightAt(60, 84), GROUND - 1, 'the road that crosses the map is');
});

test('a skyscraper is clamped to the top of the world', () => {
  const f = { areas: [{ kind: 'building', height: 900, minHeight: 0,
    rings: [[[20, 20], [40, 20], [40, 40], [20, 40]]] }], lines: [], points: [] };
  const { world } = buildWorld(f, { radius: 48 });
  assert.ok(world.heightAt(30, 30) < WORLD_HEIGHT, `${world.heightAt(30, 30)} is inside the world`);
  assert.ok(world.heightAt(30, 30) > GROUND + 40, 'and still very tall');
});

test('a building on stilts starts above the ground', () => {
  const f = { areas: [{ kind: 'building', height: 10, minHeight: 8,
    rings: [[[20, 20], [40, 20], [40, 40], [20, 40]]] }], lines: [], points: [] };
  const { world } = buildWorld(f, { radius: 48 });
  assert.equal(world.get(20, GROUND + 2, 30), MAT.AIR, 'nothing under it');
  assert.notEqual(world.get(20, GROUND + 10, 30), MAT.AIR, 'walls start at min_height');
});

test('a self-intersecting ring still rasterises to something finite', () => {
  const m = rasterMask([[[0, 0], [20, 20], [20, 0], [0, 20]]], { x0: 0, z0: 0, x1: 63, z1: 63 });
  assert.ok(m);
  const filled = m.mask.reduce((a, b) => a + b, 0);
  assert.ok(filled > 0 && filled <= m.w * m.h);
});

test('a whole level parses, voxelises and meshes without throwing', () => {
  // Metres east/south of Trafalgar Square, so the fixture is where the
  // projection thinks it is.
  const [LAT, LON] = [51.5074, -0.1278];
  const mpd = metersPerDegree(LAT);
  const at = (x, z) => ({ lat: LAT - z / mpd.lat, lon: LON + x / mpd.lon });
  const p = new Projection(LAT, LON, 96);
  const block = (x, z, w, h) => [at(x, z), at(x + w, z), at(x + w, z + h), at(x, z + h), at(x, z)];
  const elements = [];
  for (let i = 0; i < 12; i++) {
    elements.push({ type: 'way', id: i, tags: { building: i % 3 ? 'yes' : 'house', 'building:levels': String(1 + (i % 6)) },
      geometry: block(-80 + i * 14, -60 + (i % 4) * 30, 12, 18) });
  }
  elements.push({ type: 'way', tags: { highway: 'secondary', lanes: '4' }, geometry: [at(-96, 0), at(96, 0)] });
  elements.push({ type: 'way', tags: { highway: 'footway' }, geometry: [at(0, -96), at(0, 96)] });
  elements.push({ type: 'way', tags: { natural: 'water' }, geometry: block(30, 30, 40, 40) });
  elements.push({ type: 'way', tags: { leisure: 'park' }, geometry: block(-90, 40, 40, 40) });
  elements.push({ type: 'way', tags: { barrier: 'wall' }, geometry: [at(-40, 60), at(40, 60)] });
  elements.push({ type: 'node', tags: { natural: 'tree' }, ...at(-70, 55) });

  const features = parseOverpass({ elements }, p);
  assert.equal(features.counts.buildings, 12);
  const { world, spawns, stats } = buildWorld(features, { radius: 96 });
  assert.ok(stats.solid > 100000);
  assert.ok(spawns.length > 5);

  let quads = 0;
  for (let ci = 0; ci < world.chunkCount; ci++) {
    if (regionEmpty(world, ci)) continue;
    const [ox, oy, oz] = world.chunkOrigin(ci);
    quads += meshChunk(world, ox, oy, oz).quads + meshChunk(world, ox, oy, oz, 'liquid').quads;
  }
  assert.ok(quads > 1000, `${quads} quads`);
  // Greedy meshing has to be worth it: far fewer quads than exposed faces.
  assert.ok(quads < stats.solid / 4, `${quads} quads for ${stats.solid} voxels`);
});

test('destroying everything leaves a world that still meshes', () => {
  const f = { areas: [{ kind: 'building', height: 20, minHeight: 0,
    rings: [[[10, 10], [50, 10], [50, 50], [10, 50]]] }], lines: [], points: [] };
  const { world } = buildWorld(f, { radius: 32 });
  for (let y = 0; y < WORLD_HEIGHT; y += 4) {
    for (let z = 0; z < 64; z += 4) world.carveSphere(32, y, z, 8, 1000);
  }
  assert.doesNotThrow(() => {
    for (let ci = 0; ci < world.chunkCount; ci++) {
      const [ox, oy, oz] = world.chunkOrigin(ci);
      meshChunk(world, ox, oy, oz);
    }
  });
});
