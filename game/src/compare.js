// Side-by-side: Google's photorealistic mesh against the destructible voxel
// build of the same place, through one camera so the two views cannot cheat.
//
// One WebGL context renders both scenes with a scissor split, and the divider
// is draggable — so you can wipe the same frame between them.

import * as THREE from '../vendor/three.module.min.js';
import { Renderer } from './renderer.js';
import { PhotorealTiles, TILES_HELP } from './photoreal.js';
import { parsePlace, radiusForZoom } from './geo.js';
import { loadPlace } from './mapsource.js';
import { buildWorld, GROUND } from './voxelize.js';
import { generateCity } from './citygen.js';

const el = (id) => document.getElementById(id);
const KEY_STORE = 'terrainfps:google-api-key';

const canvas = el('view');
const gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
gl.autoClear = true;

const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 12000);
camera.position.set(0, 180, 260);
camera.rotation.order = 'YXZ';

// Right-hand side: the game's own scene, minus the game.
const voxel = new Renderer(canvas, { renderer: gl, camera });

// Left-hand side: a bare scene the tiles get added to.
const photoScene = new THREE.Scene();
photoScene.background = new THREE.Color(0xc0d0dd);
photoScene.add(new THREE.HemisphereLight(0xffffff, 0x808080, 2.2));
const photoSun = new THREE.DirectionalLight(0xffffff, 1.1);
photoSun.position.set(0.5, 1, 0.3).multiplyScalar(500);
photoScene.add(photoSun);

const state = {
  split: 0.5,
  tiles: null,
  yaw: 0,
  pitch: -0.5,
  speed: 40,
  place: null,
  radius: 160,
  busy: false,
};
window.__compare = state;

// ------------------------------------------------------------------ layout

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  gl.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

function setSplit(fraction) {
  state.split = Math.max(0.05, Math.min(0.95, fraction));
  el('divider').style.left = `${state.split * 100}%`;
  el('label-left').style.opacity = state.split > 0.12 ? '1' : '0';
  el('label-right').style.opacity = state.split < 0.88 ? '1' : '0';
}
setSplit(0.5);

let draggingDivider = false;
el('divider').addEventListener('pointerdown', (e) => {
  draggingDivider = true;
  el('divider').setPointerCapture(e.pointerId);
});
el('divider').addEventListener('pointermove', (e) => {
  if (draggingDivider) setSplit(e.clientX / window.innerWidth);
});
el('divider').addEventListener('pointerup', () => { draggingDivider = false; });

// ------------------------------------------------------------------ camera

const keys = new Set();
let looking = false;
canvas.addEventListener('pointerdown', (e) => { looking = true; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', (e) => { looking = false; canvas.releasePointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!looking) return;
  state.yaw -= e.movementX * 0.0035;
  state.pitch = Math.max(-1.5, Math.min(1.5, state.pitch - e.movementY * 0.0035));
});
canvas.addEventListener('wheel', (e) => {
  state.speed = Math.max(2, Math.min(400, state.speed * (e.deltaY > 0 ? 1.15 : 0.87)));
  el('speed').textContent = `${Math.round(state.speed)} m/s`;
}, { passive: true });
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if (e.code === 'KeyG') setView('ground');
  if (e.code === 'KeyF') setView('air');
});
addEventListener('keyup', (e) => keys.delete(e.code));

function setView(kind) {
  const r = state.radius;
  if (kind === 'ground') {
    const y = (voxel.world ? voxel.world.heightAt(Math.round(r), Math.round(r)) : GROUND) + 1.7;
    camera.position.set(0, y, 0);
    state.pitch = 0;
  } else {
    camera.position.set(0, Math.max(120, r * 1.1), r * 1.3);
    state.pitch = -0.55;
  }
  state.yaw = 0;
}

function moveCamera(dt) {
  const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const u = (keys.has('KeyE') || keys.has('Space') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
  const boost = keys.has('ShiftLeft') ? 4 : 1;
  const v = state.speed * boost * dt;
  const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
  const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
  camera.position.x += (-sy * cp * f + cy * s) * v;
  camera.position.y += (sp * f + u) * v;
  camera.position.z += (-cy * cp * f - sy * s) * v;
  camera.rotation.set(state.pitch, state.yaw, 0);
}

// ------------------------------------------------------------------ loading

function status(text, kind = '') {
  const s = el('status');
  s.textContent = text;
  s.className = kind;
}

function paneMessage(side, html) {
  const node = el(side === 'left' ? 'msg-left' : 'msg-right');
  node.innerHTML = html;
  node.classList.toggle('hidden', !html);
}

async function loadPhotoreal(place) {
  const key = el('api-key').value.trim();
  if (state.tiles) {
    photoScene.remove(state.tiles.group);
    state.tiles.dispose();
    state.tiles = null;
  }
  if (!key) {
    paneMessage('left', `<h3>No Google API key</h3><p>Photorealistic 3D Tiles need your own key. ${TILES_HELP}</p>
      <p class="fine">The key stays in this browser and is sent only to Google's tile server.</p>`);
    return;
  }
  localStorage.setItem(KEY_STORE, key);
  paneMessage('left', '');
  const tiles = new PhotorealTiles({
    apiToken: key,
    lat: place.lat,
    lon: place.lon,
    renderer: gl,
    camera,
    onStatus: (t) => status(t),
    onError: (err) => {
      paneMessage('left', `<h3>Google would not serve these tiles</h3><p>${err.message}</p>
        <p class="fine">Usually: the Map Tiles API is not enabled on the key's project, the key is
        restricted to other APIs or referrers, or billing is not set up. ${TILES_HELP}</p>`);
    },
  });
  photoScene.add(tiles.group);
  state.tiles = tiles;
}

async function loadVoxel(place, radius) {
  const { features, attribution, cached } = await loadPlace(place, radius, { onStatus: status });
  const built = buildWorld(features, { radius, onProgress: (f, l) => status(`${l}…`) });
  // The voxel world is built with its corner at the origin; slide it so the
  // map centre lines up with the photoreal mesh.
  voxel.setWorld(built.world);
  voxel.chunkGroup.position.set(-radius, -GROUND, -radius);
  while (voxel.buildSome(14) > 0) await new Promise((r) => requestAnimationFrame(r));
  el('count-right').textContent =
    `${features.counts.buildings} buildings · ${(built.stats.solid / 1e6).toFixed(1)}M voxels${cached ? ' · cached' : ''}`;
  return built;
}

async function compare() {
  if (state.busy) return;
  const parsed = parsePlace(el('place-input').value);
  if (parsed.error) { status(parsed.error, 'warn'); return; }
  state.busy = true;
  state.place = parsed;
  state.radius = Number(el('radius').value);
  el('go').disabled = true;
  status('Loading…');
  location.hash = `#lat=${parsed.lat.toFixed(5)}&lon=${parsed.lon.toFixed(5)}&r=${state.radius}`;

  await loadPhotoreal(parsed);
  try {
    await loadVoxel(parsed, state.radius);
    paneMessage('right', '');
    status(`${parsed.lat.toFixed(4)}, ${parsed.lon.toFixed(4)} — drag the divider, WASD to fly, G for street level`);
  } catch (err) {
    paneMessage('right', `<h3>No OpenStreetMap data</h3><p>${err.message}</p>`);
    status(err.message, 'warn');
  }
  setView('air');
  el('go').disabled = false;
  state.busy = false;
}

el('go').addEventListener('click', compare);
el('place-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') compare(); });
el('radius').addEventListener('input', () => { el('radius-label').textContent = `${el('radius').value} m`; });
el('ground-view').addEventListener('click', () => setView('ground'));
el('air-view').addEventListener('click', () => setView('air'));
el('demo').addEventListener('click', async () => {
  // Something to look at with no key and no network.
  state.radius = Number(el('radius').value);
  voxel.setWorld(buildWorld(generateCity({ radius: state.radius, seed: 5 }), { radius: state.radius }).world);
  voxel.chunkGroup.position.set(-state.radius, -GROUND, -state.radius);
  while (voxel.buildSome(14) > 0) await new Promise((r) => requestAnimationFrame(r));
  paneMessage('left', '<h3>Generated city</h3><p>Nothing to compare against — this is the offline stand-in.</p>');
  el('count-right').textContent = 'procedural';
  setView('air');
});

const saved = localStorage.getItem(KEY_STORE);
if (saved) el('api-key').value = saved;
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.has('lat')) {
  el('place-input').value = `${hash.get('lat')}, ${hash.get('lon')}`;
  if (hash.has('r')) el('radius').value = hash.get('r');
  el('radius-label').textContent = `${el('radius').value} m`;
}

// ------------------------------------------------------------------ frame

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  moveCamera(dt);

  if (state.tiles) {
    state.tiles.update();
    const credits = state.tiles.attributions();
    if (credits.length) el('credit-left').textContent = credits.join(' · ');
  }
  voxel.refresh(4);

  const w = gl.domElement.width, h = gl.domElement.height;
  const cut = Math.round(w * state.split);
  gl.setScissorTest(true);
  gl.setViewport(0, 0, w, h);
  gl.setScissor(0, 0, cut, h);
  gl.render(photoScene, camera);
  gl.setScissor(cut, 0, w - cut, h);
  gl.render(voxel.scene, camera);
  gl.setScissorTest(false);

  el('altitude').textContent = `${Math.round(camera.position.y)} m`;
}
requestAnimationFrame(frame);
