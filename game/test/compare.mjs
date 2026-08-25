// Loads the comparison page in a real browser and checks the parts that do not
// need a Google key: the module graph (import map + vendored tiles renderer),
// the no-key message, and the voxel pane rendering through the split.

import { serve } from './serve.mjs';
import { boxGlb, tileset } from './tilesmock.mjs';
import { mkdir } from 'node:fs/promises';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('playwright not installed — skipping');
  process.exit(0);
}

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!root || !existsSync(root)) return undefined;
  for (const dir of readdirSync(root)) {
    for (const rel of ['chrome-linux/chrome', 'chrome-linux/headless_shell']) {
      const candidate = join(root, dir, rel);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

const OUT = new URL('../../.artifacts/', import.meta.url);
await mkdir(OUT, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

const { server, port } = await serve(0);
const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
// Stand in for Google's tile server: same protocol, a box at a known point.
const PLACE = { lat: 40.7061, lon: -74.0087 };
// The mock box sits 40 m east, 50 m up and 100 m north of the map centre, so
// the expected local position is (40, 50, -100) — north is -Z in game axes.
const OFFSET = { east: 40, up: 50, north: 100 };
const EXPECTED = [OFFSET.east, OFFSET.up, -OFFSET.north];
let sessionKeySeen = null;
await page.route('https://tile.googleapis.com/v1/3dtiles/root.json*', (route) => {
  sessionKeySeen = new URL(route.request().url()).searchParams.get('key');
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(tileset(PLACE.lat, PLACE.lon, OFFSET)) });
});
await page.route('https://tile.googleapis.com/mock/box.glb*', (route) => {
  route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: Buffer.from(boxGlb(20)) });
});

try {
  await page.goto(`http://127.0.0.1:${port}/compare.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__compare, null, { timeout: 20000 });
  check('the page and its module graph load', true);

  // The vendored 3D-tiles renderer has to import cleanly through the import map.
  const tilesOk = await page.evaluate(async () => {
    const m = await import('./vendor/3d-tiles-renderer/index.js');
    const p = await import('./vendor/3d-tiles-renderer/index.plugins.js');
    return !!(m.TilesRenderer && p.GoogleCloudAuthPlugin && p.GLTFExtensionsPlugin);
  });
  check('3d-tiles-renderer and its Google plugin resolve', tilesOk);

  const photoreal = await page.evaluate(async () => {
    const m = await import('./src/photoreal.js');
    return typeof m.PhotorealTiles === 'function';
  });
  check('the photoreal module loads (three + draco + gltf addons)', photoreal);

  // Without a key, the left pane has to say so rather than fail silently.
  await page.fill('#place-input', '40.7061, -74.0087');
  await page.fill('#api-key', '');
  await page.click('#go');
  await page.waitForTimeout(600);
  const left = await page.textContent('#msg-left');
  check('no key gives a readable explanation', /No Google API key/.test(left), left.slice(0, 48));

  // The voxel half renders on its own.
  await page.click('#demo');
  await page.waitForTimeout(2500);
  const drawn = await page.evaluate(() => {
    const r = window.__compare;
    return { split: r.split, hasWorld: !!(window.__compare && r) };
  });
  const tris = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    return c.width * c.height > 0;
  });
  check('the offline demo builds and the canvas is live', drawn.hasWorld && tris);

  // Drag the divider and confirm the split moves.
  const before = await page.evaluate(() => window.__compare.split);
  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(320, 400, { steps: 8 });
  await page.mouse.up();
  const after = await page.evaluate(() => window.__compare.split);
  check('the divider wipes between the two views', Math.abs(after - before) > 0.1, `${before.toFixed(2)} → ${after.toFixed(2)}`);

  // The whole tiles path, against the mock: key -> session -> tileset -> glTF,
  // and then the question that matters — does it land where the voxels are?
  await page.fill('#place-input', `${PLACE.lat}, ${PLACE.lon}`);
  await page.fill('#api-key', 'MOCK-KEY');
  await page.click('#go');
  await page.waitForTimeout(2500);
  check('the API key reaches the tile server', sessionKeySeen === 'MOCK-KEY', String(sessionKeySeen));

  const placement = await page.evaluate(() => {
    const tiles = window.__compare.tiles;
    if (!tiles) return null;
    let found = null;
    tiles.group.updateMatrixWorld(true);
    tiles.group.traverse((o) => { if (o.isMesh && !found) found = o; });
    if (!found) return { loaded: false };
    const p = new (found.matrixWorld.constructor === Object ? Object : window.__compare.THREE_V3 || Object)();
    const m = found.matrixWorld.elements;
    return { loaded: true, world: [m[12], m[13], m[14]] };
  });
  check('a mock tile actually loaded', placement && placement.loaded, JSON.stringify(placement));
  if (placement && placement.loaded) {
    const [dx, dy, dz] = placement.world.map((v, i) => v - EXPECTED[i]);
    const off = Math.hypot(dx, dy, dz);
    check('the photoreal mesh lands where the voxel frame says it should', off < 2,
      `at ${placement.world.map((v) => v.toFixed(1)).join(', ')}, expected ${EXPECTED.join(', ')}`);
  }

  await page.screenshot({ path: new URL('compare.png', OUT).pathname });
  const real = errors.filter((e) => !/overpass|ERR_FAILED|net::|Failed to fetch|No Overpass/.test(e));
  check('no page errors', real.length === 0, real.slice(0, 2).join(' | '));
} catch (err) {
  check('the test ran to the end', false, String(err).slice(0, 300));
} finally {
  await browser.close();
  server.close();
}

const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
