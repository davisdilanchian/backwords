// Turning map features into a level.
//
// Everything lands on a flat datum: the street surface is the top of the ground
// slab, and there is a dozen metres of dirt and stone under it so craters have
// somewhere to go. Real elevation is not modelled (see README).

import { MAT } from './materials.js';
import { VoxelWorld } from './world.js';

export const GROUND = 12;        // first free voxel above the street surface
export const SURFACE = GROUND - 1;
export const WORLD_HEIGHT = 96;

const hash2 = (x, z) => {
  let h = (x * 374761393 + z * 668265263) ^ 0x5bf03635;
  h = (h ^ (h >>> 13)) * 1274126177;
  return (h ^ (h >>> 16)) >>> 0;
};

/**
 * Scanline-rasterise a polygon (ring 0 outer, the rest holes) into a mask over
 * its bounding box. Even-odd, sampled at voxel centres.
 * @returns {{x0:number, z0:number, w:number, h:number, mask:Uint8Array}|null}
 */
export function rasterMask(rings, clip) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const ring of rings) {
    for (const [x, z] of ring) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  if (!Number.isFinite(minX)) return null;
  const x0 = Math.max(clip.x0, Math.floor(minX)), x1 = Math.min(clip.x1, Math.ceil(maxX));
  const z0 = Math.max(clip.z0, Math.floor(minZ)), z1 = Math.min(clip.z1, Math.ceil(maxZ));
  const w = x1 - x0 + 1, h = z1 - z0 + 1;
  if (w <= 0 || h <= 0) return null;
  const mask = new Uint8Array(w * h);
  const xs = [];

  for (let zi = 0; zi < h; zi++) {
    const zc = z0 + zi + 0.5;
    xs.length = 0;
    for (const ring of rings) {
      for (let i = 0, n = ring.length; i < n; i++) {
        const a = ring[i], b = ring[(i + 1) % n];
        const az = a[1], bz = b[1];
        if ((az <= zc && bz > zc) || (bz <= zc && az > zc)) {
          xs.push(a[0] + ((zc - az) / (bz - az)) * (b[0] - a[0]));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const sx = Math.max(x0, Math.ceil(xs[i] - 0.5));
      const ex = Math.min(x1, Math.floor(xs[i + 1] - 0.5));
      for (let x = sx; x <= ex; x++) mask[zi * w + (x - x0)] = 1;
    }
  }
  return { x0, z0, w, h, mask };
}

/** Walk a thick polyline, visiting each covered cell once. */
export function strokeLine(pts, width, clip, cb) {
  const r = Math.max(0.5, width / 2);
  const seen = new Set();
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const x0 = Math.max(clip.x0, Math.floor(Math.min(ax, bx) - r));
    const x1 = Math.min(clip.x1, Math.ceil(Math.max(ax, bx) + r));
    const z0 = Math.max(clip.z0, Math.floor(Math.min(az, bz) - r));
    const z1 = Math.min(clip.z1, Math.ceil(Math.max(az, bz) + r));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - ax, pz = z + 0.5 - az;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + pz * dz) / len2));
        const cx = px - dx * t, cz = pz - dz * t;
        if (cx * cx + cz * cz > r * r) continue;
        const key = z * 100000 + x;
        if (seen.has(key)) continue;
        seen.add(key);
        cb(x, z);
      }
    }
  }
}

const SURFACE_MAT = {
  grass: MAT.GRASS, forest: MAT.GRASS, sand: MAT.SAND, rock: MAT.STONE,
  pavement: MAT.CONCRETE, road: MAT.ASPHALT, footway: MAT.CONCRETE, rail: MAT.STONE,
};

function paintSurface(world, x, z, mat) {
  world.set(x, SURFACE, z, mat);
}

function digWater(world, x, z, depth = 3) {
  for (let y = SURFACE; y > SURFACE - depth; y--) world.set(x, y, z, MAT.WATER);
  world.set(x, SURFACE - depth, z, MAT.SAND);
}

function wallMaterialsFor(height, seed) {
  if (height > 26) return { wall: MAT.CONCRETE, window: MAT.GLASS, roof: MAT.CONCRETE, band: 3 };
  const palette = [
    { wall: MAT.BRICK, window: MAT.GLASS, roof: MAT.ROOF, band: 4 },
    { wall: MAT.PLASTER, window: MAT.GLASS, roof: MAT.ROOF, band: 4 },
    { wall: MAT.CONCRETE, window: MAT.GLASS, roof: MAT.ROOF, band: 4 },
    { wall: MAT.WOOD, window: MAT.GLASS, roof: MAT.ROOF, band: 4 },
  ];
  return palette[seed % palette.length];
}

/** Extrude one building: shell walls, a floor slab every storey, a flat roof. */
export function buildBuilding(world, area, clip) {
  const m = rasterMask(area.rings, clip);
  if (!m) return 0;
  const { x0, z0, w, h, mask } = m;
  let cells = 0;
  for (let i = 0; i < mask.length; i++) cells += mask[i];
  if (cells === 0) return 0;

  const seed = hash2(x0, z0);
  const height = Math.max(3, Math.min(WORLD_HEIGHT - GROUND - 3, Math.round(area.height || 9)));
  const base = GROUND + Math.round(area.minHeight || 0);
  const top = base + height;
  const style = wallMaterialsFor(height, seed);
  const solidFill = cells <= 24;      // sheds and kiosks are not worth hollowing

  const at = (xi, zi) => (xi < 0 || zi < 0 || xi >= w || zi >= h ? 0 : mask[zi * w + xi]);

  for (let zi = 0; zi < h; zi++) {
    for (let xi = 0; xi < w; xi++) {
      if (!mask[zi * w + xi]) continue;
      const x = x0 + xi, z = z0 + zi;
      const edge = !at(xi - 1, zi) || !at(xi + 1, zi) || !at(xi, zi - 1) || !at(xi, zi + 1);
      const cellSeed = hash2(x * 3, z * 7);

      for (let y = base; y < top; y++) {
        if (edge || solidFill) {
          const storey = (y - base) % style.band;
          const windowRow = storey === 2 && y > base + 2 && y < top - 1;
          const glazed = windowRow && cellSeed % 7 !== 0 && edge && !solidFill;
          world.set(x, y, z, glazed ? style.window : style.wall);
        } else if ((y - base) % style.band === 0 && y > base) {
          world.set(x, y, z, MAT.CONCRETE);      // floor slab
        } else if (y === base) {
          world.set(x, y, z, MAT.CONCRETE);      // ground floor
        }
      }
      world.set(x, top, z, style.roof);
      // A parapet turns every roof into cover, which is what makes rooftops
      // worth taking in a shooter.
      if (edge && height > 5) world.set(x, top + 1, z, style.roof);
    }
  }
  return cells;
}

function plantTree(world, x, z, height) {
  const h = Math.max(4, Math.min(14, Math.round(height)));
  const topY = GROUND + h;
  for (let y = GROUND; y < topY; y++) world.set(x, y, z, MAT.TRUNK);
  const r = Math.max(2, Math.round(h * 0.35));
  for (let dy = -r; dy <= r; dy++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy * 1.4 + dz * dz);
        if (d > r) continue;
        const y = topY + dy;
        if (y <= GROUND || y >= WORLD_HEIGHT) continue;
        if (world.get(x + dx, y, z + dz) === MAT.AIR) world.set(x + dx, y, z + dz, MAT.LEAVES);
      }
    }
  }
}

/**
 * Build the whole level.
 * @param {{areas:Array, lines:Array, points:Array}} features grid-space features
 * @param {{radius:number, onProgress?:(frac:number, label:string)=>void}} opts
 */
export function buildWorld(features, { radius, onProgress = () => {} }) {
  const size = radius * 2;
  const world = new VoxelWorld(size, WORLD_HEIGHT, size);
  const clip = { x0: 0, z0: 0, x1: size - 1, z1: size - 1 };

  onProgress(0.05, 'Laying the ground');
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      world.set(x, 0, z, MAT.BEDROCK);
      for (let y = 1; y < GROUND - 3; y++) world.set(x, y, z, MAT.STONE);
      world.set(x, GROUND - 3, z, MAT.DIRT);
      world.set(x, GROUND - 2, z, MAT.DIRT);
      world.set(x, SURFACE, z, MAT.CONCRETE);
    }
  }

  onProgress(0.3, 'Painting land cover');
  for (const area of features.areas) {
    if (area.kind === 'building') continue;
    const m = rasterMask(area.rings, clip);
    if (!m) continue;
    for (let zi = 0; zi < m.h; zi++) {
      for (let xi = 0; xi < m.w; xi++) {
        if (!m.mask[zi * m.w + xi]) continue;
        const x = m.x0 + xi, z = m.z0 + zi;
        if (area.kind === 'water') digWater(world, x, z);
        else paintSurface(world, x, z, SURFACE_MAT[area.kind] || MAT.CONCRETE);
      }
    }
    if (area.kind === 'forest') {
      for (let zi = 2; zi < m.h; zi += 7) {
        for (let xi = 2; xi < m.w; xi += 7) {
          if (!m.mask[zi * m.w + xi]) continue;
          const x = m.x0 + xi + (hash2(xi, zi) % 3), z = m.z0 + zi + (hash2(zi, xi) % 3);
          if (x < clip.x1 && z < clip.z1) plantTree(world, x, z, 7 + (hash2(x, z) % 5));
        }
      }
    }
  }

  onProgress(0.45, 'Cutting the streets');
  for (const line of features.lines) {
    if (line.tunnel) continue;                 // no elevation model, so no tunnels
    if (line.kind === 'wall' || line.kind === 'hedge') {
      const mat = line.kind === 'hedge' ? MAT.HEDGE : MAT.CONCRETE;
      const h = line.kind === 'hedge' ? 2 : 3;
      strokeLine(line.pts, line.width, clip, (x, z) => {
        for (let y = GROUND; y < GROUND + h; y++) world.set(x, y, z, mat);
      });
      continue;
    }
    if (line.kind === 'stream') {
      strokeLine(line.pts, line.width, clip, (x, z) => digWater(world, x, z, 2));
      continue;
    }
    // Bridges become causeways: with a flat datum there is nothing to span.
    const mat = line.bridge ? MAT.CONCRETE : (SURFACE_MAT[line.kind] || MAT.ASPHALT);
    strokeLine(line.pts, line.width, clip, (x, z) => paintSurface(world, x, z, mat));
    if (line.kind === 'rail') {
      strokeLine(line.pts, 1.4, clip, (x, z) => world.set(x, GROUND, z, MAT.RAIL));
    }
    if (line.kind === 'road' && line.width >= 9) {
      // Kerb line: a lip of concrete either side reads as a real street edge.
      strokeLine(line.pts, line.width + 2.2, clip, (x, z) => {
        if (world.get(x, SURFACE, z) === MAT.CONCRETE || world.get(x, SURFACE, z) === MAT.ASPHALT) return;
        paintSurface(world, x, z, MAT.CONCRETE);
      });
    }
  }

  onProgress(0.6, 'Raising the buildings');
  let built = 0;
  for (const area of features.areas) {
    if (area.kind !== 'building') continue;
    built += buildBuilding(world, area, clip) > 0 ? 1 : 0;
  }

  onProgress(0.85, 'Planting');
  for (const p of features.points || []) {
    const x = Math.round(p.x), z = Math.round(p.z);
    if (x < 2 || z < 2 || x > size - 3 || z > size - 3) continue;
    if (world.get(x, GROUND, z) !== MAT.AIR) continue;
    plantTree(world, x, z, p.height || 8);
  }

  onProgress(0.95, 'Finding somewhere to stand');
  const spawns = findSpawns(world, size);

  return { world, spawns, stats: { buildings: built, solid: world.solidCount, size } };
}

/** Open, flat, standable cells — used for the player and the bots. */
export function findSpawns(world, size, wanted = 64) {
  const spawns = [];
  const step = Math.max(4, Math.floor(size / 48));
  for (let z = 6; z < size - 6 && spawns.length < wanted * 4; z += step) {
    for (let x = 6; x < size - 6; x += step) {
      const h = world.heightAt(x, z);
      if (h !== SURFACE) continue;                       // street level only
      const surf = world.get(x, h, z);
      if (surf !== MAT.ASPHALT && surf !== MAT.CONCRETE && surf !== MAT.GRASS && surf !== MAT.SAND) continue;
      let clear = true;
      for (let y = h + 1; y <= h + 3 && clear; y++) {
        for (let dz = -1; dz <= 1 && clear; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (world.get(x + dx, y, z + dz) !== MAT.AIR) { clear = false; break; }
          }
        }
      }
      if (clear) spawns.push([x + 0.5, h + 1, z + 0.5]);
    }
  }
  return spawns;
}
