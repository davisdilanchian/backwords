// Greedy meshing with per-vertex ambient occlusion.
//
// A 32^3 chunk of city is mostly flat walls and slabs, so merging coplanar
// faces is the difference between ~200k triangles per chunk and ~2k. Faces only
// merge when they agree on material *and* on all four AO corners, which keeps
// the contact shadows that make voxel edges readable.

import { AIR, COLORS, isLiquid, isOpaque } from './materials.js';
import { CHUNK } from './world.js';

const PAD = CHUNK + 2;
const PAD2 = PAD * PAD;
const pi = (x, y, z) => (y + 1) * PAD2 + (z + 1) * PAD + (x + 1);

/** Copy a chunk plus a one-voxel skirt of its neighbours into a flat buffer. */
export function padChunk(world, ox, oy, oz, out = new Uint8Array(PAD * PAD * PAD)) {
  for (let y = -1; y <= CHUNK; y++) {
    for (let z = -1; z <= CHUNK; z++) {
      for (let x = -1; x <= CHUNK; x++) {
        out[pi(x, y, z)] = world.get(ox + x, oy + y, oz + z);
      }
    }
  }
  return out;
}

// AO from the three voxels that share a corner with the vertex.
function cornerAO(side1, side2, corner) {
  if (side1 && side2) return 0;
  return 3 - (side1 + side2 + corner);
}

const scratchPad = new Uint8Array(PAD * PAD * PAD);
const mask = new Int32Array(CHUNK * CHUNK);

/**
 * @param {'opaque'|'liquid'} pass
 * @returns {{positions:Float32Array, normals:Float32Array, colors:Float32Array,
 *   indices:Uint32Array, quads:number}}
 */
export function meshChunk(world, ox, oy, oz, pass = 'opaque') {
  const worldSize = [world.sx, world.sy, world.sz];
  const origin = [ox, oy, oz];
  const pad = padChunk(world, ox, oy, oz, scratchPad);
  const liquidPass = pass === 'liquid';
  const self = liquidPass ? isLiquid : isOpaque;
  // What a face is drawn against: opaque surfaces hide behind other opaque
  // voxels only (so you see the riverbed through water), water surfaces show
  // only where they meet air.
  const covered = liquidPass ? ((v) => v !== AIR && !isLiquid(v)) : isOpaque;

  const positions = [], normals = [], colors = [], indices = [];
  const x = [0, 0, 0], q = [0, 0, 0];
  let quads = 0;

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3;
    q[0] = q[1] = q[2] = 0;
    q[d] = 1;

    // Planes 0..CHUNK-1 belong to this chunk; the plane at CHUNK is the next
    // chunk's plane 0, and meshing it here too would double every seam face.
    // The last chunk on each axis has no successor, so it keeps its far plane.
    const last = origin[d] + CHUNK >= worldSize[d] ? CHUNK : CHUNK - 1;
    for (x[d] = -1; x[d] < last;) {
      let n = 0;
      for (x[v] = 0; x[v] < CHUNK; x[v]++) {
        for (x[u] = 0; x[u] < CHUNK; x[u]++, n++) {
          const ia = pi(x[0], x[1], x[2]);
          const ib = pi(x[0] + q[0], x[1] + q[1], x[2] + q[2]);
          const va = pad[ia], vb = pad[ib];
          const aSelf = self(va), bSelf = self(vb);
          let mat = 0, dir = 0;
          if (aSelf && !bSelf && !covered(vb)) { mat = va; dir = 1; }
          else if (bSelf && !aSelf && !covered(va)) { mat = vb; dir = 0; }
          else { mask[n] = 0; continue; }

          // AO samples sit in the empty voxel on the visible side of the face.
          const s = dir ? 1 : -1;
          const bx = dir ? x[0] : x[0] + q[0], by = dir ? x[1] : x[1] + q[1], bz = dir ? x[2] : x[2] + q[2];
          const off = [0, 0, 0];
          const at = (du, dv) => {
            off[0] = off[1] = off[2] = 0;
            off[d] = s; off[u] = du; off[v] = dv;
            return isOpaque(pad[pi(bx + off[0], by + off[1], bz + off[2])]) ? 1 : 0;
          };
          let ao = 0;
          if (!liquidPass) {
            const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
            for (let c = 0; c < 4; c++) {
              const [cu, cv] = cs[c];
              ao |= cornerAO(at(cu, 0), at(0, cv), at(cu, cv)) << (c * 2);
            }
          } else {
            ao = 0xff; // flat lighting for water
          }
          mask[n] = 1 + (mat | (dir << 8) | (ao << 9));
        }
      }
      x[d]++;

      // Merge runs, then rectangles.
      n = 0;
      for (let j = 0; j < CHUNK; j++) {
        for (let i = 0; i < CHUNK;) {
          const m = mask[n];
          if (m === 0) { i++; n++; continue; }
          let w = 1;
          while (i + w < CHUNK && mask[n + w] === m) w++;
          let h = 1;
          grow: while (j + h < CHUNK) {
            for (let k = 0; k < w; k++) if (mask[n + k + h * CHUNK] !== m) break grow;
            h++;
          }

          const code = m - 1;
          const mat = code & 0xff, dir = (code >> 8) & 1, ao = (code >> 9) & 0xff;
          x[u] = i; x[v] = j;
          const du = [0, 0, 0], dv = [0, 0, 0];
          du[u] = w; dv[v] = h;

          const base = positions.length / 3;
          const px = ox + x[0], py = oy + x[1], pz = oz + x[2];
          const verts = [
            [px, py, pz],
            [px + du[0], py + du[1], pz + du[2]],
            [px + du[0] + dv[0], py + du[1] + dv[1], pz + du[2] + dv[2]],
            [px + dv[0], py + dv[1], pz + dv[2]],
          ];
          const nrm = [0, 0, 0];
          nrm[d] = dir ? 1 : -1;

          // A per-quad tint stops large merged faces from reading as flat paint.
          let hash = (px * 73856093) ^ (py * 19349663) ^ (pz * 83492791) ^ (mat * 2654435761);
          hash = (hash >>> 0) % 1024;
          const tint = 0.94 + (hash / 1024) * 0.12;
          const cr = COLORS[mat * 3], cg = COLORS[mat * 3 + 1], cb = COLORS[mat * 3 + 2];

          for (let vi = 0; vi < 4; vi++) {
            positions.push(verts[vi][0], verts[vi][1], verts[vi][2]);
            normals.push(nrm[0], nrm[1], nrm[2]);
            const a = liquidPass ? 3 : (ao >> (vi * 2)) & 3;
            const shade = (0.62 + 0.13 * a) * tint;
            colors.push(cr * shade, cg * shade, cb * shade);
          }

          const a0 = (ao >> 0) & 3, a1 = (ao >> 2) & 3, a2 = (ao >> 4) & 3, a3 = (ao >> 6) & 3;
          // Split the quad along the darker diagonal, or the shading warps.
          const flip = a0 + a2 > a1 + a3;
          if (dir) {
            if (flip) indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base + 0);
            else indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
          } else {
            if (flip) indices.push(base + 1, base + 3, base + 2, base + 1, base + 0, base + 3);
            else indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
          }
          quads++;

          for (let l = 0; l < h; l++) for (let k = 0; k < w; k++) mask[n + k + l * CHUNK] = 0;
          i += w; n += w;
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    quads,
  };
}
