// Voxel material palette.
//
// Index 0 is air. Everything else is a byte stored in the chunk arrays, so the
// palette can hold 255 entries; the flags here are what the mesher, the physics
// and the weapons all read, so a new material only needs a row.

export const AIR = 0;

export const MAT = {
  AIR: 0,
  BEDROCK: 1,
  STONE: 2,
  DIRT: 3,
  GRASS: 4,
  SAND: 5,
  ASPHALT: 6,
  CONCRETE: 7,
  BRICK: 8,
  PLASTER: 9,
  GLASS: 10,
  WOOD: 11,
  METAL: 12,
  ROOF: 13,
  WATER: 14,
  LEAVES: 15,
  TRUNK: 16,
  RAIL: 17,
  HEDGE: 18,
};

// toughness: how much damage a voxel soaks before a hit removes it. Weapons
// carry a "power"; power >= toughness clears the voxel outright, otherwise the
// voxel survives (that is what keeps rifle rounds from tunnelling through
// concrete while they shred glass and hedges).
const rows = [
  // name        color       toughness  liquid  climbable-through
  ['AIR',        0x000000,   0,   false],
  ['BEDROCK',    0x2b2b31,   1e9, false],
  ['STONE',      0x8a8a86,   3,   false],
  ['DIRT',       0x6b5138,   2,   false],
  ['GRASS',      0x5c8a3c,   2,   false],
  ['SAND',       0xc8b27a,   1,   false],
  ['ASPHALT',    0x3a3b40,   3,   false],
  ['CONCRETE',   0x9a9a95,   3,   false],
  ['BRICK',      0x8d5340,   4,   false],
  ['PLASTER',    0xc9c3b6,   2,   false],
  ['GLASS',      0x9fd0e0,   1,   false],
  ['WOOD',       0x9a6b3f,   2,   false],
  ['METAL',      0x7d838c,   5,   false],
  ['ROOF',       0x4a4046,   2,   false],
  ['WATER',      0x2f6f9e,   0,   true],
  ['LEAVES',     0x3f7434,   1,   false],
  ['TRUNK',      0x5a4028,   3,   false],
  ['RAIL',       0x6a6259,   4,   false],
  ['HEDGE',      0x4a7a35,   1,   false],
];

export const COLORS = new Float32Array(rows.length * 3);
export const TOUGHNESS = new Float32Array(rows.length);
export const LIQUID = new Uint8Array(rows.length);
export const NAMES = [];

rows.forEach(([name, color, toughness, liquid], i) => {
  COLORS[i * 3] = ((color >> 16) & 255) / 255;
  COLORS[i * 3 + 1] = ((color >> 8) & 255) / 255;
  COLORS[i * 3 + 2] = (color & 255) / 255;
  TOUGHNESS[i] = toughness;
  LIQUID[i] = liquid ? 1 : 0;
  NAMES[i] = name;
});

export const isLiquid = (v) => LIQUID[v] === 1;
// Opaque = blocks sight and the player. Water is neither.
export const isOpaque = (v) => v !== AIR && LIQUID[v] === 0;
export const toughness = (v) => TOUGHNESS[v];
