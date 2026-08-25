// The voxel world: storage, queries, and destruction.
//
// One voxel is one metre and one three.js unit, so nothing here is scaled.
// Storage is a flat array of 32^3 chunks, allocated only when something is
// written into them — a city block is mostly air above the roofline, and the
// empty chunks cost one null each.

import { AIR, isOpaque, isLiquid, toughness } from './materials.js';

export const CHUNK = 32;
const CHUNK2 = CHUNK * CHUNK;

export class VoxelWorld {
  constructor(sx, sy, sz) {
    this.sx = sx; this.sy = sy; this.sz = sz;
    this.cx = Math.ceil(sx / CHUNK);
    this.cy = Math.ceil(sy / CHUNK);
    this.cz = Math.ceil(sz / CHUNK);
    this.chunkCount = this.cx * this.cy * this.cz;
    this.chunks = new Array(this.chunkCount).fill(null);
    this.dirty = new Set();          // chunk indices whose mesh is stale
    this.solidCount = 0;
    // Top opaque voxel per column: spawning, the minimap and the AI all want it.
    this.height = new Int16Array(sx * sz).fill(-1);
    this.version = 0;                // bumps on every write, for cheap change checks
  }

  inBounds(x, y, z) {
    return x >= 0 && y >= 0 && z >= 0 && x < this.sx && y < this.sy && z < this.sz;
  }

  chunkIndexOf(x, y, z) {
    const cx = (x / CHUNK) | 0, cy = (y / CHUNK) | 0, cz = (z / CHUNK) | 0;
    return (cy * this.cz + cz) * this.cx + cx;
  }

  get(x, y, z) {
    if (!this.inBounds(x, y, z)) return AIR;
    const c = this.chunks[this.chunkIndexOf(x, y, z)];
    if (c === null) return AIR;
    return c[(y & 31) * CHUNK2 + (z & 31) * CHUNK + (x & 31)];
  }

  // Physics view of the world: outside the horizontal bounds and below the
  // floor everything is solid, so nobody walks off the edge of the map.
  isSolidAt(x, y, z) {
    if (x < 0 || z < 0 || x >= this.sx || z >= this.sz || y < 0) return true;
    if (y >= this.sy) return false;
    return isOpaque(this.get(x, y, z));
  }

  set(x, y, z, v) {
    if (!this.inBounds(x, y, z)) return false;
    const ci = this.chunkIndexOf(x, y, z);
    let c = this.chunks[ci];
    if (c === null) {
      if (v === AIR) return false;
      c = this.chunks[ci] = new Uint8Array(CHUNK * CHUNK * CHUNK);
    }
    const li = (y & 31) * CHUNK2 + (z & 31) * CHUNK + (x & 31);
    const old = c[li];
    if (old === v) return false;
    c[li] = v;
    this.version++;
    if (old === AIR) this.solidCount++;
    else if (v === AIR) this.solidCount--;
    this._touch(x, y, z, ci);
    this._updateHeight(x, y, z, v);
    return true;
  }

  // Writing near a chunk seam changes the neighbour's faces too.
  _touch(x, y, z, ci) {
    this.dirty.add(ci);
    const lx = x & 31, ly = y & 31, lz = z & 31;
    if (lx === 0) this._touchAt(x - 1, y, z);
    if (lx === 31) this._touchAt(x + 1, y, z);
    if (ly === 0) this._touchAt(x, y - 1, z);
    if (ly === 31) this._touchAt(x, y + 1, z);
    if (lz === 0) this._touchAt(x, y, z - 1);
    if (lz === 31) this._touchAt(x, y, z + 1);
  }

  _touchAt(x, y, z) {
    if (this.inBounds(x, y, z)) this.dirty.add(this.chunkIndexOf(x, y, z));
  }

  _updateHeight(x, y, z, v) {
    const hi = z * this.sx + x;
    const h = this.height[hi];
    if (isOpaque(v)) {
      if (y > h) this.height[hi] = y;
    } else if (y === h) {
      let ny = y - 1;
      while (ny >= 0 && !isOpaque(this.get(x, ny, z))) ny--;
      this.height[hi] = ny;
    }
  }

  heightAt(x, z) {
    if (x < 0 || z < 0 || x >= this.sx || z >= this.sz) return -1;
    return this.height[z * this.sx + x];
  }

  /**
   * Amanatides & Woo voxel traversal.
   * @param {number[]} origin world-space start
   * @param {number[]} dir normalised direction
   * @param {number} maxDist
   * @param {(v:number)=>boolean} hits which materials stop the ray
   * @returns {{hit:boolean, x:number, y:number, z:number, nx:number, ny:number,
   *   nz:number, dist:number, point:number[], mat:number}}
   */
  raycast(origin, dir, maxDist, hits = isOpaque) {
    let [ox, oy, oz] = origin;
    const [dx, dy, dz] = dir;
    let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
    const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    const tdx = dx === 0 ? Infinity : Math.abs(1 / dx);
    const tdy = dy === 0 ? Infinity : Math.abs(1 / dy);
    const tdz = dz === 0 ? Infinity : Math.abs(1 / dz);
    const bound = (o, i, step) => (step > 0 ? i + 1 - o : o - i);
    let tmx = dx === 0 ? Infinity : bound(ox, x, stepX) * tdx;
    let tmy = dy === 0 ? Infinity : bound(oy, y, stepY) * tdy;
    let tmz = dz === 0 ? Infinity : bound(oz, z, stepZ) * tdz;
    let t = 0, nx = 0, ny = 0, nz = 0;

    const miss = { hit: false, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, dist: maxDist, mat: AIR,
      point: [ox + dx * maxDist, oy + dy * maxDist, oz + dz * maxDist] };

    // A ray that starts inside something hits it immediately.
    if (this.inBounds(x, y, z) && hits(this.get(x, y, z))) {
      return { hit: true, x, y, z, nx: -stepX, ny: 0, nz: 0, dist: 0, mat: this.get(x, y, z), point: [ox, oy, oz] };
    }

    while (t <= maxDist) {
      if (tmx < tmy && tmx < tmz) { x += stepX; t = tmx; tmx += tdx; nx = -stepX; ny = 0; nz = 0; }
      else if (tmy < tmz) { y += stepY; t = tmy; tmy += tdy; nx = 0; ny = -stepY; nz = 0; }
      else { z += stepZ; t = tmz; tmz += tdz; nx = 0; ny = 0; nz = -stepZ; }
      if (t > maxDist) break;
      if (y < 0 || y >= this.sy) {
        if ((y < 0 && stepY < 0) || (y >= this.sy && stepY > 0)) break;
        continue;
      }
      if (x < 0 || z < 0 || x >= this.sx || z >= this.sz) {
        const leaving = (x < 0 && stepX < 0) || (x >= this.sx && stepX > 0) ||
                        (z < 0 && stepZ < 0) || (z >= this.sz && stepZ > 0);
        if (leaving) break;
        continue;
      }
      const v = this.get(x, y, z);
      if (hits(v)) {
        return { hit: true, x, y, z, nx, ny, nz, dist: t, mat: v,
          point: [ox + dx * t, oy + dy * t, oz + dz * t] };
      }
    }
    return miss;
  }

  /**
   * Blow a sphere out of the world. Power falls off linearly to the rim, so a
   * blast leaves brick standing where it only grazes it but clears glass out to
   * the full radius — the crater ends up shaped by what was in it.
   * @returns {{removed:number, voxels:Array<{x,y,z,mat}>}} removed voxels, capped
   *   for the debris system by `sample`.
   */
  carveSphere(cx, cy, cz, radius, power, sample = 0) {
    const r = Math.ceil(radius);
    const r2 = radius * radius;
    const voxels = [];
    let removed = 0;
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(this.sx - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.sy - 1, Math.ceil(cy + r));
    const z0 = Math.max(0, Math.floor(cz - r)), z1 = Math.min(this.sz - 1, Math.ceil(cz + r));
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const v = this.get(x, y, z);
          if (v === AIR || isLiquid(v)) continue;
          const ddx = x + 0.5 - cx, ddy = y + 0.5 - cy, ddz = z + 0.5 - cz;
          const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
          if (d2 > r2) continue;
          const falloff = 1 - Math.sqrt(d2) / radius;
          if (power * (0.35 + 0.65 * falloff) < toughness(v)) continue;
          this.set(x, y, z, AIR);
          removed++;
          if (voxels.length < sample) voxels.push({ x, y, z, mat: v });
        }
      }
    }
    return { removed, voxels };
  }

  /** Drill a capsule of destruction along a segment — bullets, not blasts. */
  carveSegment(from, to, radius, power, sample = 0) {
    const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / (radius * 0.75)));
    let removed = 0;
    const voxels = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const r = this.carveSphere(
        from[0] + (to[0] - from[0]) * t,
        from[1] + (to[1] - from[1]) * t,
        from[2] + (to[2] - from[2]) * t,
        radius, power, Math.max(0, sample - voxels.length));
      removed += r.removed;
      for (const v of r.voxels) voxels.push(v);
    }
    return { removed, voxels };
  }

  takeDirty(limit = Infinity) {
    const out = [];
    for (const ci of this.dirty) {
      if (out.length >= limit) break;
      out.push(ci);
    }
    for (const ci of out) this.dirty.delete(ci);
    return out;
  }

  chunkOrigin(ci) {
    const cx = ci % this.cx;
    const cz = ((ci / this.cx) | 0) % this.cz;
    const cy = (ci / (this.cx * this.cz)) | 0;
    return [cx * CHUNK, cy * CHUNK, cz * CHUNK];
  }
}

/**
 * A chunk needs no mesh when it is empty and so are the neighbours whose faces
 * would land on its near planes (the -X, -Y and -Z sides).
 */
export function regionEmpty(world, ci) {
  if (world.chunks[ci] !== null) return false;
  const cx = ci % world.cx;
  const cz = ((ci / world.cx) | 0) % world.cz;
  const cy = (ci / (world.cx * world.cz)) | 0;
  const at = (x, y, z) => {
    if (x < 0 || y < 0 || z < 0) return null;
    return world.chunks[(y * world.cz + z) * world.cx + x];
  };
  return at(cx - 1, cy, cz) === null && at(cx, cy - 1, cz) === null && at(cx, cy, cz - 1) === null;
}
