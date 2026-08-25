// Boot, menu, loading, and the frame loop.

import * as THREE from '../vendor/three.module.min.js';
import { Renderer, BotView, ViewModel } from './renderer.js';
import { Effects } from './fx.js';
import { Sfx } from './sfx.js';
import { Hud } from './hud.js';
import { Player } from './player.js';
import { Arsenal, WEAPONS } from './weapons.js';
import { BotManager } from './enemies.js';
import { buildWorld, GROUND, findSpawns } from './voxelize.js';
import { generateCity } from './citygen.js';
import { parsePlace, radiusForZoom, Projection } from './geo.js';
import { fetchOverpass, parseOverpass, ATTRIBUTION } from './overpass.js';

const el = (id) => document.getElementById(id);
const CACHE_PREFIX = 'terrainfps:osm:';

const game = {
  state: 'menu',
  world: null, player: null, arsenal: null, bots: null, fx: null,
  fps: 0, time: 0, paused: false, place: null,
};
window.__game = game;

const renderer = new Renderer(el('view'));
const hud = new Hud();
const sfx = new Sfx();
const botView = new BotView(renderer.scene);
const viewModel = new ViewModel(renderer.camera);
renderer.scene.add(renderer.camera);

window.addEventListener('resize', () => renderer.resize());

// ---------------------------------------------------------------- menu

function setStatus(text, busy = false) {
  const s = el('status');
  s.textContent = text;
  s.classList.toggle('busy', busy);
}

function setProgress(frac, label) {
  el('progress-bar').style.width = `${Math.round(frac * 100)}%`;
  if (label) el('progress-label').textContent = label;
}

function showScreen(name) {
  for (const id of ['menu', 'loading', 'pause', 'dead']) {
    el(id).classList.toggle('hidden', id !== name);
  }
  el('hud').classList.toggle('hidden', name !== null && name !== 'pause' && name !== 'dead');
}

function cacheKey(lat, lon, radius) {
  return `${CACHE_PREFIX}${lat.toFixed(5)},${lon.toFixed(5)},${radius}`;
}

function readCache(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function writeCache(key, json) {
  try {
    const raw = JSON.stringify(json);
    if (raw.length < 4_000_000) localStorage.setItem(key, raw);
  } catch { /* quota, private mode: not worth caring about */ }
}

async function loadFromPlace(place, radius) {
  const projection = new Projection(place.lat, place.lon, radius);
  const key = cacheKey(place.lat, place.lon, radius);
  let json = readCache(key);
  if (json) {
    setProgress(0.12, 'Using the copy already on this machine');
  } else {
    json = await fetchOverpass(projection.bbox(), {
      onStatus: (m) => setProgress(0.08, m),
    });
    writeCache(key, json);
  }
  const features = parseOverpass(json, projection);
  if (!features.counts.buildings && !features.counts.lines) {
    throw new Error('That square kilometre is empty in OpenStreetMap — nothing to build. Try somewhere more built up.');
  }
  return { features, projection, attribution: ATTRIBUTION };
}

async function startGame({ features, radius, label, attribution }) {
  game.state = 'loading';
  showScreen('loading');
  setProgress(0.2, 'Cutting the ground');
  await frameBreak();

  const built = buildWorld(features, {
    radius,
    onProgress: (f, l) => setProgress(0.2 + f * 0.4, l),
  });
  game.world = built.world;
  game.spawns = built.spawns.length ? built.spawns : [[radius, GROUND + 1, radius]];
  await frameBreak();

  setProgress(0.62, 'Building the meshes');
  const total = renderer.setWorld(built.world);
  while (renderer.buildSome(14) > 0) {
    setProgress(0.62 + (1 - renderer.pending.length / total) * 0.36, 'Building the meshes');
    await frameBreak();
  }

  const spawn = game.spawns[Math.floor(Math.random() * game.spawns.length)];
  game.player = new Player(built.world, [spawn[0], spawn[1] + 0.2, spawn[2]]);
  game.fx = new Effects(renderer.scene, built.world, sfx);
  game.bots = new BotManager({
    world: built.world, player: game.player, spawns: game.spawns, fx: game.fx,
    onEvent: (kind, bot) => {
      if (kind === 'kill') { hud.hit(true); hud.message('Target down', 'kill'); }
      else hud.hit(false);
    },
  });
  game.arsenal = new Arsenal({ world: built.world, player: game.player, bots: game.bots, fx: game.fx });
  game.bots.spawn(Math.max(3, Math.min(9, Math.round(radius / 40))));
  game.attribution = attribution;
  el('attribution').textContent = attribution;
  el('place-label').textContent = label;

  viewModel.show(game.arsenal.weapon.id);
  setProgress(1, 'Ready');
  hud.message(`${label} — ${built.stats.buildings} buildings, ${(built.stats.solid / 1e6).toFixed(1)}M voxels`);
  game.state = 'play';
  showScreen(null);
  requestPointerLock();
}

const frameBreak = () => new Promise((r) => requestAnimationFrame(() => r()));

async function onDropIn() {
  const raw = el('place-input').value.trim();
  const parsed = parsePlace(raw);
  if (parsed.error) { setStatus(parsed.error); return; }
  const radius = Number(el('radius').value);
  setStatus('', true);
  showScreen('loading');
  setProgress(0.05, 'Looking up the map');
  try {
    const { features, attribution } = await loadFromPlace(parsed, radius);
    game.place = parsed;
    location.hash = `#lat=${parsed.lat.toFixed(5)}&lon=${parsed.lon.toFixed(5)}&r=${radius}`;
    await startGame({
      features, radius, attribution,
      label: `${parsed.lat.toFixed(4)}, ${parsed.lon.toFixed(4)}`,
    });
  } catch (err) {
    showScreen('menu');
    setStatus(`${err.message} You can still drop into the generated city.`);
  }
}

async function onSampleCity() {
  const radius = Number(el('radius').value);
  const seed = (Math.random() * 1e9) | 0;
  showScreen('loading');
  setProgress(0.05, 'Generating a city');
  await startGame({
    features: generateCity({ radius, seed }),
    radius,
    label: `Generated city #${seed}`,
    attribution: 'Procedurally generated — no map data',
  });
}

el('drop-in').addEventListener('click', onDropIn);
el('sample').addEventListener('click', onSampleCity);
el('place-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') onDropIn(); });
el('radius').addEventListener('input', () => { el('radius-label').textContent = `${el('radius').value} m`; });
el('resume').addEventListener('click', () => requestPointerLock());
el('quit').addEventListener('click', () => location.reload());
el('respawn').addEventListener('click', () => {
  const spawn = game.spawns[Math.floor(Math.random() * game.spawns.length)];
  game.player.respawn([spawn[0], spawn[1] + 0.2, spawn[2]]);
  showScreen(null);
  requestPointerLock();
});

// Drag an Overpass JSON export onto the page and play it offline.
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (!file || game.state === 'play') return;
  try {
    const json = JSON.parse(await file.text());
    const first = (json.elements || []).find((x) => x.lat || (x.geometry && x.geometry[0]));
    const lat = first.lat ?? first.geometry[0].lat;
    const lon = first.lon ?? first.geometry[0].lon;
    const radius = Number(el('radius').value);
    const projection = new Projection(lat, lon, radius);
    await startGame({
      features: parseOverpass(json, projection), radius,
      label: file.name, attribution: ATTRIBUTION,
    });
  } catch (err) {
    setStatus(`Could not read that file: ${err.message}`);
  }
});

// A link with coordinates in the hash boots straight into that place.
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.has('lat') && hash.has('lon')) {
  el('place-input').value = `${hash.get('lat')}, ${hash.get('lon')}`;
  if (hash.has('r')) el('radius').value = hash.get('r');
  el('radius-label').textContent = `${el('radius').value} m`;
}

// ---------------------------------------------------------------- input

const keys = new Set();
let pointerLocked = false;

function requestPointerLock() {
  const c = el('view');
  try {
    const p = c.requestPointerLock({ unadjustedMovement: true });
    // Chrome returns a promise and rejects without a user gesture; Safari does not.
    if (p && p.catch) {
      p.catch(() => {
        try {
          const again = c.requestPointerLock();
          if (again && again.catch) again.catch(() => { /* needs a click */ });
        } catch { /* needs a click */ }
      });
    }
  } catch { /* needs a click; the canvas click handler will ask again */ }
  sfx.start();
  sfx.resume();
}

el('view').addEventListener('click', () => {
  if (game.state === 'play' && !pointerLocked && game.player && game.player.alive) requestPointerLock();
});

document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === el('view');
  if (game.state !== 'play') return;
  if (!pointerLocked && game.player && game.player.alive) {
    showScreen('pause');
    game.paused = true;
    if (game.arsenal) game.arsenal.setTrigger(false);
  } else if (pointerLocked) {
    showScreen(null);
    game.paused = false;
  }
});

document.addEventListener('mousemove', (e) => {
  if (!pointerLocked || !game.player) return;
  const s = Number(el('sensitivity').value) * 0.00042;
  game.player.addLook(e.movementX * s, e.movementY * s);
  viewModel.addSway(e.movementX * 0.0006, e.movementY * 0.0006);
});

document.addEventListener('mousedown', (e) => {
  if (!pointerLocked || !game.arsenal) return;
  if (e.button === 0) game.arsenal.setTrigger(true);
  if (e.button === 2) game.zoom = true;
});
document.addEventListener('mouseup', (e) => {
  if (!game.arsenal) return;
  if (e.button === 0) game.arsenal.setTrigger(false);
  if (e.button === 2) game.zoom = false;
});
document.addEventListener('contextmenu', (e) => { if (pointerLocked) e.preventDefault(); });
document.addEventListener('wheel', (e) => {
  if (!pointerLocked || !game.arsenal) return;
  game.arsenal.cycle(e.deltaY > 0 ? 1 : -1);
  viewModel.show(game.arsenal.weapon.id);
}, { passive: true });

document.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys.add(e.code);
  if (!game.arsenal) return;
  if (e.code === 'KeyR') game.arsenal.reload();
  const slot = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4 }[e.code];
  if (slot !== undefined) { game.arsenal.switchTo(slot); viewModel.show(game.arsenal.weapon.id); }
  if (e.code === 'KeyQ') { game.arsenal.cycle(1); viewModel.show(game.arsenal.weapon.id); }
  if (e.code === 'KeyM') el('minimap-wrap').classList.toggle('big');
});
document.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => { keys.clear(); if (game.arsenal) game.arsenal.setTrigger(false); });

function readInput() {
  const p = game.player;
  p.input.forward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  p.input.right = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  p.input.jump = keys.has('Space');
  p.input.crouch = keys.has('ControlLeft') || keys.has('KeyC');
  p.input.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
}

// ---------------------------------------------------------------- loop

let last = performance.now();
let fpsAccum = 0, fpsFrames = 0;
const camEuler = new THREE.Euler(0, 0, 0, 'YXZ');

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fpsAccum += dt; fpsFrames++;
  if (fpsAccum > 0.4) { game.fps = fpsFrames / fpsAccum; fpsAccum = 0; fpsFrames = 0; }

  if (game.state === 'play' && !game.paused) {
    game.time += dt;
    const p = game.player;
    const wasAlive = p.alive;
    readInput();
    p.update(dt);
    game.arsenal.update(dt);
    game.bots.update(dt);
    game.bots.maintain(Math.max(3, Math.min(9, Math.round(game.world.sx / 80))), dt);
    game.fx.update(dt);
    if (wasAlive && !p.alive) {
      document.exitPointerLock();
      el('death-cause').textContent = `Killed by ${p.lastDamageFrom || 'something'}.`;
      showScreen('dead');
    }
    if (game.arsenal.shotsFired !== game.lastShots) {
      game.lastShots = game.arsenal.shotsFired;
      viewModel.fired(game.arsenal.weapon.kind === 'projectile' ? 1.3 : 0.5);
    }
    hud.update(dt, game);
    botView.sync(game.bots.bots, game.time);

    const eye = p.eye();
    sfx.listener = eye;
    const shake = game.fx.shakeAmount;
    camEuler.set(p.pitch + (Math.random() - 0.5) * shake * 0.05, p.yaw + (Math.random() - 0.5) * shake * 0.05, 0);
    renderer.camera.position.set(eye[0], eye[1], eye[2]);
    renderer.camera.quaternion.setFromEuler(camEuler);
    const targetFov = game.zoom ? 48 : 78;
    renderer.camera.fov += (targetFov - renderer.camera.fov) * Math.min(1, dt * 12);
    renderer.camera.updateProjectionMatrix();
    viewModel.update(dt, Math.hypot(p.body.vel.x, p.body.vel.z), p.look());
  }

  renderer.refresh(6);
  renderer.render();
}

requestAnimationFrame(tick);

// Hooks the browser test drives; harmless in normal play.
game.api = {
  quickStart(seed = 1, radius = 96) {
    return startGame({
      features: generateCity({ radius, seed }), radius,
      label: `Test city #${seed}`, attribution: 'Procedurally generated — no map data',
    });
  },
  fireAt(dirYaw, dirPitch, weapon = 0, shots = 1) {
    game.arsenal.switchTo(weapon);
    game.player.yaw = dirYaw;
    game.player.pitch = dirPitch;
    for (let i = 0; i < shots; i++) {
      game.arsenal.cooldown = 0;
      game.arsenal.fire();
    }
  },
  press(code, down = true) {
    if (down) keys.add(code); else keys.delete(code);
  },
  place(x, y, z, yaw = 0, pitch = 0) {
    game.player.body.pos.x = x; game.player.body.pos.y = y; game.player.body.pos.z = z;
    game.player.body.vel.x = game.player.body.vel.y = game.player.body.vel.z = 0;
    game.player.yaw = yaw; game.player.pitch = pitch;
  },
  stats() {
    return {
      solid: game.world.solidCount,
      removed: game.arsenal.voxelsRemoved,
      bots: game.bots.aliveBots().length,
      health: game.player.health,
      pos: [game.player.pos.x, game.player.pos.y, game.player.pos.z],
      dirty: game.world.dirty.size,
      drawCalls: renderer.info.calls,
      triangles: renderer.info.triangles,
    };
  },
};
