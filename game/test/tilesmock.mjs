// A stand-in for tile.googleapis.com.
//
// Google's servers are not reachable from a test machine (and hitting them
// would cost money), but the part worth testing is ours: session handling,
// tileset traversal, glTF decode, and above all whether the ECEF-to-local
// transform lands the mesh where the voxel city is. A mock tileset with a box
// at a known coordinate answers all of that.

import { geodeticToEcef, metersPerDegree } from '../src/geo.js';

const DEG = Math.PI / 180;

/** A minimal .glb holding one axis-aligned box of the given size. */
export function boxGlb(size = 20) {
  const h = size / 2;
  const positions = new Float32Array([
    -h, -h, -h, h, -h, -h, h, h, -h, -h, h, -h,
    -h, -h, h, h, -h, h, h, h, h, -h, h, h,
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1,
    1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
  ]);
  const pad4 = (n) => (n + 3) & ~3;
  const posBytes = positions.byteLength;
  const idxOffset = pad4(posBytes);
  const binLength = pad4(idxOffset + indices.byteLength);
  const bin = new Uint8Array(binLength);
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(indices.buffer), idxOffset);

  const json = {
    asset: { version: '2.0', generator: 'terrain-fps test' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0 } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3',
        min: [-h, -h, -h], max: [h, h, h] },
      { bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes, target: 34962 },
      { buffer: 0, byteOffset: idxOffset, byteLength: indices.byteLength, target: 34963 },
    ],
    buffers: [{ byteLength: binLength }],
  };

  const jsonText = JSON.stringify(json);
  const jsonPad = pad4(jsonText.length);
  const jsonBytes = new Uint8Array(jsonPad).fill(0x20);
  jsonBytes.set(new TextEncoder().encode(jsonText));

  const total = 12 + 8 + jsonPad + 8 + binLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);        // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonPad, true);
  view.setUint32(16, 0x4e4f534a, true);       // 'JSON'
  out.set(jsonBytes, 20);
  const binHeader = 20 + jsonPad;
  view.setUint32(binHeader, binLength, true);
  view.setUint32(binHeader + 4, 0x004e4942, true);  // 'BIN'
  out.set(bin, binHeader + 8);
  return out;
}

/**
 * A two-level tileset whose only content is a box placed a known number of
 * metres east/up/north of (lat, lon), through the tile transform in ECEF.
 * The offset is the point of the fixture: a box on the anchor itself would sit
 * at the local origin even if every transform were being ignored.
 */
export function tileset(lat, lon, offset = { east: 0, up: 0, north: 0 }, sessionToken = 'MOCK-SESSION') {
  const mpd = metersPerDegree(lat);
  const boxLat = lat + (offset.north || 0) / mpd.lat;
  const boxLon = lon + (offset.east || 0) / mpd.lon;
  const [x, y, z] = geodeticToEcef(boxLat, boxLon, offset.up || 0);
  const span = 0.002 * DEG;                    // a couple of hundred metres
  const region = [
    (lon - 0.02) * DEG, (lat - 0.02) * DEG,
    (lon + 0.02) * DEG, (lat + 0.02) * DEG,
    -100, 400,
  ];
  const inner = [
    (lon - span) * DEG, (lat - span) * DEG,
    (lon + span) * DEG, (lat + span) * DEG,
    -100, 400,
  ];
  return {
    asset: { version: '1.1' },
    geometricError: 4000,
    root: {
      boundingVolume: { region },
      geometricError: 2000,
      refine: 'REPLACE',
      children: [{
        boundingVolume: { region: inner },
        geometricError: 0,
        refine: 'REPLACE',
        // Column-major, as 3D Tiles wants it: identity basis, ECEF translation.
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
        content: { uri: `https://tile.googleapis.com/mock/box.glb?session=${sessionToken}` },
      }],
    },
  };
}
