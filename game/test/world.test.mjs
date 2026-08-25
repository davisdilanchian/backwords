import test from 'node:test';
import assert from 'node:assert/strict';
import { VoxelWorld, CHUNK, regionEmpty } from '../src/world.js';
import { MAT, isOpaque } from '../src/materials.js';

const slab = (sx = 64, sy = 64, sz = 64, top = 10, mat = MAT.CONCRETE) => {
  const w = new VoxelWorld(sx, sy, sz);
  for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) for (let y = 0; y <= top; y++) w.set(x, y, z, mat);
  return w;
};

test('reads back what it wrote, and only allocates chunks that hold something', () => {
  const w = new VoxelWorld(64, 64, 64);
  assert.equal(w.chunks.filter(Boolean).length, 0);
  w.set(33, 40, 5, MAT.BRICK);
  assert.equal(w.get(33, 40, 5), MAT.BRICK);
  assert.equal(w.get(32, 40, 5), MAT.AIR);
  assert.equal(w.chunks.filter(Boolean).length, 1);
  assert.equal(w.solidCount, 1);
  w.set(33, 40, 5, MAT.AIR);
  assert.equal(w.solidCount, 0);
});

test('out of bounds reads are air, but physics sees walls and a floor', () => {
  const w = new VoxelWorld(32, 32, 32);
  assert.equal(w.get(-1, 5, 5), MAT.AIR);
  assert.equal(w.get(40, 5, 5), MAT.AIR);
  assert.equal(w.isSolidAt(-1, 5, 5), true);
  assert.equal(w.isSolidAt(5, -1, 5), true);
  assert.equal(w.isSolidAt(5, 40, 5), false, 'the sky is open');
});

test('the height map tracks the top of each column through destruction', () => {
  const w = slab(32, 32, 32, 8);
  assert.equal(w.heightAt(4, 4), 8);
  w.set(4, 12, 4, MAT.BRICK);
  assert.equal(w.heightAt(4, 4), 12);
  w.set(4, 12, 4, MAT.AIR);
  assert.equal(w.heightAt(4, 4), 8, 'falls back to the next solid voxel down');
  for (let y = 8; y >= 0; y--) w.set(4, y, 4, MAT.AIR);
  assert.equal(w.heightAt(4, 4), -1);
});

test('raycast finds the surface, its normal and its distance', () => {
  const w = slab();
  const hit = w.raycast([5.5, 20, 5.5], [0, -1, 0], 40);
  assert.equal(hit.hit, true);
  assert.equal(hit.y, 10);
  assert.deepEqual([hit.nx, hit.ny, hit.nz], [0, 1, 0]);
  assert.ok(Math.abs(hit.dist - 9) < 1e-6);
  assert.ok(Math.abs(hit.point[1] - 11) < 1e-6);
});

test('raycast reports the side it came in from', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let y = 0; y < 32; y++) for (let z = 0; z < 32; z++) w.set(20, y, z, MAT.BRICK);
  const hit = w.raycast([2.5, 5.5, 5.5], [1, 0, 0], 40);
  assert.equal(hit.x, 20);
  assert.deepEqual([hit.nx, hit.ny, hit.nz], [-1, 0, 0]);
});

test('raycast misses through a hole and out of the world', () => {
  const w = slab();
  w.set(5, 10, 5, MAT.AIR);
  for (let y = 0; y < 10; y++) w.set(5, y, 5, MAT.AIR);
  assert.equal(w.raycast([5.5, 20, 5.5], [0, -1, 0], 40).hit, false);
  assert.equal(w.raycast([5.5, 30, 5.5], [0, 1, 0], 40).hit, false);
});

test('a ray starting inside a solid voxel hits immediately', () => {
  const w = slab();
  const hit = w.raycast([5.5, 5.5, 5.5], [1, 0, 0], 10);
  assert.equal(hit.hit, true);
  assert.equal(hit.dist, 0);
});

test('a diagonal ray hits the wall it is aimed at', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) w.set(x, y, 20, MAT.BRICK);
  const d = 1 / Math.sqrt(2);
  const hit = w.raycast([4.5, 5.5, 4.2], [d, 0, d], 40);
  assert.equal(hit.hit, true);
  assert.equal(hit.z, 20);
  assert.equal(hit.x, 20, 'x advances in step with z');
  assert.deepEqual([hit.nx, hit.ny, hit.nz], [0, 0, -1]);
});

test('water stops nothing: it is see-through and walk-through', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) w.set(x, 5, z, MAT.WATER);
  assert.equal(isOpaque(MAT.WATER), false);
  assert.equal(w.raycast([5.5, 20, 5.5], [0, -1, 0], 30).hit, false);
  assert.equal(w.isSolidAt(5, 5, 5), false);
});

test('carving takes material toughness into account', () => {
  const glass = slab(32, 32, 32, 10, MAT.GLASS);
  const metal = slab(32, 32, 32, 10, MAT.METAL);
  const g = glass.carveSphere(16, 10, 16, 4, 4.2);
  const m = metal.carveSphere(16, 10, 16, 4, 4.2);
  assert.ok(g.removed > 20, `glass should shatter: ${g.removed}`);
  assert.equal(m.removed, 0, 'a rifle round does nothing to steel');
  assert.equal(metal.carveSphere(16, 10, 16, 4, 9).removed > 20, true, 'a rocket does');
});

test('bedrock is the floor of the world and survives anything', () => {
  const w = new VoxelWorld(32, 32, 32);
  for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) w.set(x, 0, z, MAT.BEDROCK);
  assert.equal(w.carveSphere(16, 0, 16, 6, 1000).removed, 0);
});

test('a blast leaves the rim standing and clears the middle', () => {
  const w = slab(48, 48, 48, 20, MAT.BRICK);
  const before = w.solidCount;
  const { removed } = w.carveSphere(24, 20, 24, 6, 9);
  assert.equal(before - w.solidCount, removed);
  assert.equal(w.get(24, 20, 24), MAT.AIR, 'centre is gone');
  assert.equal(w.get(24 + 6, 20, 24), MAT.BRICK, 'the rim survives');
});

test('carving marks every affected chunk, including across a seam', () => {
  const w = slab(64, 64, 64, 40, MAT.CONCRETE);
  w.dirty.clear();
  w.carveSphere(CHUNK, CHUNK, CHUNK, 3, 9);   // right on a chunk corner
  assert.ok(w.dirty.size >= 8, `expected the eight touching chunks, got ${w.dirty.size}`);
});

test('carveSegment drills a tunnel along a line', () => {
  const w = slab(64, 64, 64, 40, MAT.PLASTER);
  const { removed } = w.carveSegment([10, 20, 32], [50, 20, 32], 1.2, 9);
  assert.ok(removed > 100, `${removed}`);
  assert.equal(w.get(30, 20, 32), MAT.AIR);
  assert.equal(w.get(30, 25, 32), MAT.PLASTER);
});

test('takeDirty hands out work in bounded batches', () => {
  const w = slab();
  const first = w.takeDirty(3);
  assert.equal(first.length, 3);
  assert.ok(!w.dirty.has(first[0]));
});

test('empty regions are skippable, occupied neighbours are not', () => {
  const w = new VoxelWorld(64, 64, 64);
  w.set(5, 5, 5, MAT.STONE);              // chunk (0,0,0)
  assert.equal(regionEmpty(w, w.chunkIndexOf(5, 5, 5)), false);
  assert.equal(regionEmpty(w, w.chunkIndexOf(40, 5, 5)), false, 'its -X neighbour is occupied');
  assert.equal(regionEmpty(w, w.chunkIndexOf(40, 40, 40)), true);
});

test('chunkOrigin inverts chunkIndexOf', () => {
  const w = new VoxelWorld(96, 64, 128);
  for (const [x, y, z] of [[0, 0, 0], [95, 63, 127], [40, 33, 70]]) {
    const [ox, oy, oz] = w.chunkOrigin(w.chunkIndexOf(x, y, z));
    assert.ok(x - ox >= 0 && x - ox < CHUNK && y - oy >= 0 && y - oy < CHUNK && z - oz >= 0 && z - oz < CHUNK);
  }
});
