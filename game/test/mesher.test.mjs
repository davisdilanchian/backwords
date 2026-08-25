import test from 'node:test';
import assert from 'node:assert/strict';
import { VoxelWorld, CHUNK, regionEmpty } from '../src/world.js';
import { meshChunk } from '../src/mesher.js';
import { MAT } from '../src/materials.js';

function meshAll(world) {
  const parts = [];
  for (let ci = 0; ci < world.chunkCount; ci++) {
    if (regionEmpty(world, ci)) continue;
    const [ox, oy, oz] = world.chunkOrigin(ci);
    parts.push(meshChunk(world, ox, oy, oz));
  }
  return parts;
}

const quadCount = (parts) => parts.reduce((n, p) => n + p.quads, 0);

test('a lone voxel is six quads and twenty-four vertices', () => {
  const w = new VoxelWorld(32, 32, 32);
  w.set(5, 5, 5, MAT.BRICK);
  const m = meshChunk(w, 0, 0, 0);
  assert.equal(m.quads, 6);
  assert.equal(m.positions.length / 3, 24);
  assert.equal(m.indices.length, 36);
});

test('a flat slab merges into one quad per face', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) w.set(x, 0, z, MAT.CONCRETE);
  assert.equal(meshChunk(w, 0, 0, 0).quads, 6, '2 big faces + 4 edge strips');
});

test('different materials do not merge into one quad', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) w.set(x, 0, z, x < 16 ? MAT.GRASS : MAT.ASPHALT);
  const m = meshChunk(w, 0, 0, 0);
  assert.ok(m.quads > 6, `${m.quads}`);
});

test('every triangle winds to match its own normal', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 3; x < 9; x++) for (let y = 3; y < 7; y++) for (let z = 3; z < 11; z++) w.set(x, y, z, MAT.BRICK);
  w.set(6, 7, 6, MAT.BRICK);        // a bump, for some concave corners
  const m = meshChunk(w, 0, 0, 0);
  const P = (i) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
  let bad = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
    const [p, q, r] = [P(a), P(b), P(c)];
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const s = [m.normals[a * 3], m.normals[a * 3 + 1], m.normals[a * 3 + 2]];
    if (n[0] * s[0] + n[1] * s[1] + n[2] * s[2] <= 0) bad++;
  }
  assert.equal(bad, 0);
});

test('a chunk seam produces one face, not two', () => {
  // Two chunks of solid meeting a chunk of air: the surface is one plane.
  const w = new VoxelWorld(64, 64, 64);
  for (let x = 0; x < 64; x++) for (let z = 0; z < 64; z++) for (let y = 0; y < 12; y++) w.set(x, y, z, MAT.STONE);
  const parts = meshAll(w);
  let topQuads = 0;
  for (const p of parts) {
    for (let i = 0; i < p.normals.length; i += 3) {
      if (p.normals[i + 1] === 1 && p.positions[i + 1] === 12) topQuads++;
    }
  }
  assert.equal(topQuads / 4, 4, 'one merged quad per horizontal chunk, no duplicates');
  assert.equal(quadCount(parts), 16, '4 top + 4 bottom + 8 side quads');
});

test('the world edge keeps its outer faces', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) w.set(x, 0, z, MAT.STONE);
  const m = meshChunk(w, 0, 0, 0);
  const xs = [];
  for (let i = 0; i < m.normals.length; i += 3) if (m.normals[i] === 1) xs.push(m.positions[i]);
  assert.ok(xs.includes(32), 'the +X face at the far edge is meshed');
});

test('ambient occlusion darkens an inside corner', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 0; x < 20; x++) for (let z = 0; z < 20; z++) w.set(x, 4, z, MAT.CONCRETE);
  for (let y = 5; y < 9; y++) for (let z = 0; z < 20; z++) w.set(10, y, z, MAT.CONCRETE);
  const m = meshChunk(w, 0, 0, 0);
  let darkest = 1, brightest = 0;
  for (let i = 0; i < m.colors.length; i += 3) {
    if (m.normals[i + 1] !== 1) continue;                  // floor vertices only
    darkest = Math.min(darkest, m.colors[i]);
    brightest = Math.max(brightest, m.colors[i]);
  }
  assert.ok(darkest < brightest * 0.85, `floor next to a wall should be shaded: ${darkest} vs ${brightest}`);
});

test('water is meshed separately and only where it meets air', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) {
    w.set(x, 3, z, MAT.SAND);
    w.set(x, 4, z, MAT.WATER);
    w.set(x, 5, z, MAT.WATER);
  }
  const opaque = meshChunk(w, 0, 0, 0, 'opaque');
  const liquid = meshChunk(w, 0, 0, 0, 'liquid');
  assert.ok(liquid.quads > 0, 'the water surface exists');
  let sandTop = 0;
  for (let i = 0; i < opaque.normals.length; i += 3) {
    if (opaque.normals[i + 1] === 1 && opaque.positions[i + 1] === 4) sandTop++;
  }
  assert.ok(sandTop > 0, 'the riverbed is still drawn under the water');
});

test('a hollow room is meshed inside and out', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 4; x < 14; x++) for (let z = 4; z < 14; z++) for (let y = 4; y < 12; y++) {
    const shell = x === 4 || x === 13 || z === 4 || z === 13 || y === 4 || y === 11;
    if (shell) w.set(x, y, z, MAT.PLASTER);
  }
  const m = meshChunk(w, 0, 0, 0);
  const inward = [];
  for (let i = 0; i < m.normals.length; i += 3) {
    if (m.normals[i] === 1 && m.positions[i] === 5) inward.push(i);
  }
  assert.ok(inward.length > 0, 'the inside face of the far wall is there');
});
