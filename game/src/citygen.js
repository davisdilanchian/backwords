// A stand-in city, in the same feature format the OSM parse produces.
//
// It exists for two reasons: Overpass mirrors go down, and the tests need a
// level that is identical on every run. Same seed, same city.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {{radius:number, seed?:number}} opts
 * @returns {{areas:Array, lines:Array, points:Array, counts:object, synthetic:true}}
 */
export function generateCity({ radius, seed = 1 }) {
  const rnd = mulberry32(seed);
  const size = radius * 2;
  const areas = [], lines = [], points = [];

  // Street grid, with the odd avenue widened.
  const xs = [], zs = [];
  for (let x = 24; x < size - 12; x += 52 + Math.floor(rnd() * 34)) xs.push(x);
  for (let z = 24; z < size - 12; z += 52 + Math.floor(rnd() * 34)) zs.push(z);
  for (const x of xs) lines.push({ kind: 'road', width: rnd() < 0.25 ? 14 : 8, pts: [[x, 0], [x, size - 1]], tags: {} });
  for (const z of zs) lines.push({ kind: 'road', width: rnd() < 0.25 ? 14 : 8, pts: [[0, z], [size - 1, z]], tags: {} });

  const rect = (x0, z0, x1, z1) => [[[x0, z0], [x1, z0], [x1, z1], [x0, z1]]];
  const parkBlock = Math.floor(rnd() * Math.max(1, (xs.length - 1) * (zs.length - 1)));
  let block = 0;

  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < zs.length; j++, block++) {
      const bx0 = xs[i] + 7, bx1 = xs[i + 1] - 7;
      const bz0 = zs[j] + 7, bz1 = zs[j + 1] - 7;
      if (bx1 - bx0 < 12 || bz1 - bz0 < 12) continue;

      if (block === parkBlock) {
        areas.push({ kind: 'grass', rings: rect(bx0, bz0, bx1, bz1), tags: {} });
        for (let t = 0; t < 14; t++) {
          points.push({ kind: 'tree', x: bx0 + rnd() * (bx1 - bx0), z: bz0 + rnd() * (bz1 - bz0), height: 7 + rnd() * 6 });
        }
        lines.push({ kind: 'footway', width: 3, pts: [[bx0, (bz0 + bz1) / 2], [bx1, (bz0 + bz1) / 2]], tags: {} });
        continue;
      }

      // Chop the block into lots and put a building on most of them.
      const cols = Math.max(1, Math.round((bx1 - bx0) / (16 + rnd() * 12)));
      const rows = Math.max(1, Math.round((bz1 - bz0) / (16 + rnd() * 12)));
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          if (rnd() < 0.12) continue;                      // a gap, a yard, a lot
          const lx0 = bx0 + ((bx1 - bx0) * c) / cols + 1;
          const lx1 = bx0 + ((bx1 - bx0) * (c + 1)) / cols - 1;
          const lz0 = bz0 + ((bz1 - bz0) * r) / rows + 1;
          const lz1 = bz0 + ((bz1 - bz0) * (r + 1)) / rows - 1;
          if (lx1 - lx0 < 5 || lz1 - lz0 < 5) continue;
          const tall = rnd();
          const height = tall < 0.08 ? 30 + rnd() * 28 : tall < 0.4 ? 14 + rnd() * 12 : 6 + rnd() * 7;
          areas.push({ kind: 'building', rings: rect(lx0, lz0, lx1, lz1), height, minHeight: 0,
            tags: { building: 'yes' } });
        }
      }
    }
  }

  // Street trees along one avenue, for cover and for sightline breaks.
  if (zs.length) {
    const z = zs[Math.floor(zs.length / 2)] + 6;
    for (let x = 20; x < size - 20; x += 14) points.push({ kind: 'tree', x, z, height: 7 + rnd() * 3 });
  }

  return { areas, lines, points, synthetic: true,
    counts: { areas: areas.length, lines: lines.length, points: points.length,
      buildings: areas.filter((a) => a.kind === 'building').length } };
}
