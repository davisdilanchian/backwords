// End-to-end check in a real browser: build a level, render it, blow a hole in
// it, and confirm the hole reached both the voxel data and the meshes.
//
//   npm install && npm run test:browser
//
// Skips (exit 0) when Playwright is not installed, so the unit suite stays
// usable on a machine without browsers.

import { serve } from './serve.mjs';
import { mkdir, access } from 'node:fs/promises';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.log('playwright not installed — skipping the browser test');
  process.exit(0);
}

const OUT = new URL('../../.artifacts/', import.meta.url);
await mkdir(OUT, { recursive: true });
const shot = (name) => page.screenshot({ path: new URL(name, OUT).pathname });

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

// Use a Chromium that is already on the machine when one is (CI images often
// ship one that does not match the npm package's expected build number).
function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!root || !existsSync(root)) return undefined;
  for (const dir of readdirSync(root)) {
    for (const rel of ['chrome-linux/chrome', 'chrome-linux/headless_shell', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
      const candidate = join(root, dir, rel);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

const { server, port } = await serve(0);
const executablePath = findChromium();
const browser = await chromium.launch({
  executablePath,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

try {
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game && window.__game.api, null, { timeout: 20000 });

  const webgl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  });
  check('WebGL is available', webgl);

  // Menu first: a bad link is reported rather than swallowed.
  await page.fill('#place-input', 'not a map link');
  await page.click('#drop-in');
  const status = await page.textContent('#status');
  check('a bad map link explains itself', /Could not find a coordinate/.test(status), status.slice(0, 60));

  const t0 = Date.now();
  await page.evaluate(() => window.__game.api.quickStart(11, 128));
  const buildMs = Date.now() - t0;
  check('a level builds and starts', await page.evaluate(() => window.__game.state === 'play'), `${buildMs} ms`);

  const before = await page.evaluate(() => window.__game.api.stats());
  check('the world is solid', before.solid > 300000, `${before.solid.toLocaleString()} voxels`);
  check('bots are in play', before.bots > 0, `${before.bots}`);

  // Stand on the street nearest the middle of the map, then turn to whichever
  // heading has the most of the city in front of it — a repeatable screenshot.
  await page.evaluate(() => {
    const g = window.__game;
    const mid = g.world.sx / 2;
    const spot = g.spawns.reduce((best, s) =>
      Math.hypot(s[0] - mid, s[2] - mid) < Math.hypot(best[0] - mid, best[2] - mid) ? s : best);
    g.api.place(spot[0], spot[1] + 0.2, spot[2], 0, -0.02);
  });
  await page.waitForTimeout(400);
  let bestYaw = 0, bestTris = 0;
  for (let i = 0; i < 8; i++) {
    const yaw = (i / 8) * Math.PI * 2;
    await page.evaluate((y) => { window.__game.player.yaw = y; }, yaw);
    await page.waitForTimeout(220);
    const t = await page.evaluate(() => window.__game.api.stats().triangles);
    if (t > bestTris) { bestTris = t; bestYaw = yaw; }
  }
  await page.evaluate((y) => { window.__game.player.yaw = y; }, bestYaw);
  await page.waitForTimeout(600);
  const drawn = await page.evaluate(() => window.__game.api.stats());
  check('the scene is rendering', drawn.drawCalls > 4 && drawn.triangles > 5000,
    `${drawn.drawCalls} draw calls, ${drawn.triangles.toLocaleString()} triangles`);
  await shot('before.png');

  // Walk for a second, through the same key handling a player uses.
  const standing = await page.evaluate(() => window.__game.api.stats());
  await page.evaluate(() => {
    window.__game.api.press('KeyW');
    window.__game.api.press('ShiftLeft');
  });
  await page.waitForTimeout(1400);
  await page.evaluate(() => {
    window.__game.api.press('KeyW', false);
    window.__game.api.press('ShiftLeft', false);
  });
  const moved = await page.evaluate(() => window.__game.api.stats());
  const walked = Math.hypot(moved.pos[0] - standing.pos[0], moved.pos[2] - standing.pos[2]);
  check('W walks the player forward, and the map keeps hold of them',
    walked > 3 && moved.pos[1] > 0 && moved.pos[1] < 96,
    `${walked.toFixed(1)} m to ${moved.pos.map((v) => v.toFixed(1)).join(', ')}`);


  // Put the launcher through whatever is straight ahead, then look at it.
  await page.evaluate(() => {
    const g = window.__game;
    const yaw = g.player.yaw;
    // Walk four rockets away from the player, down whatever is in front.
    for (const pitch of [-0.5, -0.36, -0.27, -0.2]) {
      g.api.fireAt(yaw, pitch, 2, 1);
      g.arsenal.state[2].ammo = 4;
      g.player.health = 100;          // the blast wave is not what is under test
    }
  });
  await page.waitForTimeout(1200);
  const drained = await page
    .waitForFunction(() => window.__game.world.dirty.size === 0, null, { timeout: 15000 })
    .then(() => true, () => false);
  const after = await page.evaluate(() => window.__game.api.stats());
  check('rockets removed terrain', before.solid - after.solid > 500,
    `${(before.solid - after.solid).toLocaleString()} voxels destroyed`);
  check('the meshes caught up with the damage', drained, `${after.dirty} chunks still queued`);

  await shot('after.png');
  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (err) {
  check('the test ran to the end', false, String(err).slice(0, 300));
} finally {
  await browser.close();
  server.close();
}

const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
