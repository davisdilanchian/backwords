// Scene, chunk meshes, sky, view model.
//
// Chunk meshes are rebuilt on a time budget rather than all at once: a rocket
// dirties up to eight chunks, and re-meshing them in one frame is a visible
// hitch, whereas spreading them over three frames is not.

import * as THREE from '../vendor/three.module.min.js';
import { CHUNK, regionEmpty } from './world.js';
import { meshChunk } from './mesher.js';

const SKY_TOP = new THREE.Color(0x3d72b4);
const SKY_BOTTOM = new THREE.Color(0xd2dfe9);

function skyDome() {
  const geo = new THREE.SphereGeometry(1600, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: SKY_TOP }, bottom: { value: SKY_BOTTOM } },
    vertexShader: `varying float vH;
      void main(){ vH = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `varying float vH; uniform vec3 top; uniform vec3 bottom;
      void main(){ float t = clamp(vH*1.4+0.3, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, t), 1.0); }`,
  });
  return new THREE.Mesh(geo, mat);
}

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{renderer?:THREE.WebGLRenderer, camera?:THREE.PerspectiveCamera}} [shared]
   *   Pass an existing renderer and camera to draw this scene alongside another
   *   one (the comparison page puts two scenes through a single context).
   */
  constructor(canvas, shared = {}) {
    this.ownsContext = !shared.renderer;
    this.renderer = shared.renderer ||
      new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    if (this.ownsContext) this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xc0d0dd, 120, 520);
    this.camera = shared.camera || new THREE.PerspectiveCamera(78, 1, 0.06, 2000);
    this.scene.add(skyDome());

    const sun = new THREE.DirectionalLight(0xfff4e2, 1.9);
    sun.position.set(0.45, 1, 0.28).multiplyScalar(300);
    this.scene.add(sun);
    this.scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x6b6152, 1.0));

    this.opaqueMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.liquidMat = new THREE.MeshLambertMaterial({
      vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide,
    });

    this.chunkGroup = new THREE.Group();
    this.scene.add(this.chunkGroup);
    this.meshes = new Map();
    this.world = null;
    this.viewModel = null;
    this.resize();
  }

  resize() {
    if (!this.ownsContext) return;      // whoever owns the context sizes it
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setWorld(world) {
    for (const entry of this.meshes.values()) this.disposeEntry(entry);
    this.meshes.clear();
    this.chunkGroup.clear();
    this.world = world;
    this.pending = [];
    for (let ci = 0; ci < world.chunkCount; ci++) {
      if (!regionEmpty(world, ci)) this.pending.push(ci);
    }
    // Nearest-to-centre first, so the ground under the player exists early.
    const c = world.sx / 2, cz = world.sz / 2;
    this.pending.sort((a, b) => {
      const [ax, ay, az] = world.chunkOrigin(a), [bx, by, bz] = world.chunkOrigin(b);
      return (Math.hypot(ax - c, az - cz) + ay) - (Math.hypot(bx - c, bz - cz) + by);
    });
    return this.pending.length;
  }

  disposeEntry(entry) {
    for (const mesh of [entry.opaque, entry.liquid]) {
      if (!mesh) continue;
      mesh.geometry.dispose();
      this.chunkGroup.remove(mesh);
    }
  }

  /** Mesh queued chunks for up to `ms` milliseconds. @returns remaining count */
  buildSome(ms = 12) {
    const t0 = performance.now();
    while (this.pending.length && performance.now() - t0 < ms) {
      this.buildChunk(this.pending.pop());
    }
    return this.pending.length;
  }

  buildChunk(ci) {
    const world = this.world;
    const [ox, oy, oz] = world.chunkOrigin(ci);
    const old = this.meshes.get(ci);
    if (old) this.disposeEntry(old);
    const entry = {};
    for (const pass of ['opaque', 'liquid']) {
      const data = meshChunk(world, ox, oy, oz, pass);
      if (!data.quads) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
      geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, pass === 'opaque' ? this.opaqueMat : this.liquidMat);
      mesh.frustumCulled = true;
      mesh.renderOrder = pass === 'liquid' ? 1 : 0;
      this.chunkGroup.add(mesh);
      entry[pass] = mesh;
    }
    this.meshes.set(ci, entry);
  }

  /** Re-mesh whatever the last frame's explosions dirtied, within a budget. */
  refresh(ms = 6) {
    if (!this.world) return 0;
    const t0 = performance.now();
    let done = 0;
    while (this.world.dirty.size) {
      if (performance.now() - t0 > ms) break;
      const ci = this.world.takeDirty(1)[0];
      if (ci === undefined) break;
      this.buildChunk(ci);
      done++;
    }
    return done;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  get info() {
    return this.renderer.info.render;
  }
}

/** Enemy bodies: a few boxes each, pooled. */
export class BotView {
  constructor(scene) {
    this.scene = scene;
    this.pool = [];
    this.body = new THREE.BoxGeometry(0.72, 0.95, 0.44);
    this.head = new THREE.BoxGeometry(0.46, 0.42, 0.44);
    this.limb = new THREE.BoxGeometry(0.24, 0.8, 0.24);
    this.matBody = new THREE.MeshLambertMaterial({ color: 0x9c3626 });
    this.matHead = new THREE.MeshLambertMaterial({ color: 0xd8b48a });
    this.matLimb = new THREE.MeshLambertMaterial({ color: 0x3d3a44 });
  }

  make() {
    const g = new THREE.Group();
    const torso = new THREE.Mesh(this.body, this.matBody); torso.position.y = 1.22;
    const head = new THREE.Mesh(this.head, this.matHead); head.position.y = 1.9;
    const legL = new THREE.Mesh(this.limb, this.matLimb); legL.position.set(-0.18, 0.4, 0);
    const legR = new THREE.Mesh(this.limb, this.matLimb); legR.position.set(0.18, 0.4, 0);
    const armL = new THREE.Mesh(this.limb, this.matLimb); armL.position.set(-0.46, 1.2, 0); armL.scale.y = 0.8;
    const armR = new THREE.Mesh(this.limb, this.matLimb); armR.position.set(0.46, 1.2, 0); armR.scale.y = 0.8;
    g.add(torso, head, legL, legR, armL, armR);
    g.userData = { legL, legR, torso };
    this.scene.add(g);
    return g;
  }

  sync(bots, time) {
    let i = 0;
    for (const bot of bots) {
      if (!bot.alive) continue;
      let g = this.pool[i];
      if (!g) g = this.pool[i] = this.make();
      g.visible = true;
      const p = bot.body.pos;
      g.position.set(p.x, p.y, p.z);
      g.rotation.y = Math.atan2(-bot.aim[0], -bot.aim[2]) + Math.PI;
      const speed = Math.hypot(bot.body.vel.x, bot.body.vel.z);
      const swing = Math.sin(time * 9) * Math.min(0.6, speed * 0.12);
      g.userData.legL.rotation.x = swing;
      g.userData.legR.rotation.x = -swing;
      i++;
    }
    for (; i < this.pool.length; i++) this.pool[i].visible = false;
  }
}

/** First-person weapon, built out of boxes so there are no assets to ship. */
export class ViewModel {
  constructor(camera) {
    this.camera = camera;
    this.group = new THREE.Group();
    camera.add(this.group);
    this.kick = 0;
    this.sway = new THREE.Vector2();
    this.parts = {};
    this.build();
  }

  box(w, h, d, color, x, y, z) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
    m.position.set(x, y, z);
    return m;
  }

  build() {
    const shapes = {
      rifle: [[0.07, 0.07, 0.62, 0x2f3238, 0, 0, -0.34], [0.09, 0.16, 0.22, 0x4a3a2c, 0, -0.06, 0.02], [0.05, 0.1, 0.12, 0x2f3238, 0, -0.1, -0.16]],
      shotgun: [[0.1, 0.1, 0.5, 0x3a3138, 0, 0, -0.3], [0.11, 0.17, 0.2, 0x5b4126, 0, -0.06, 0.03]],
      launcher: [[0.15, 0.15, 0.72, 0x3c4a3a, 0, 0.02, -0.36], [0.08, 0.14, 0.16, 0x2a3228, 0, -0.08, 0.0]],
      grenade: [[0.14, 0.16, 0.14, 0x54604a, 0, -0.02, -0.14]],
      breaker: [[0.1, 0.1, 0.34, 0x5a5f66, 0, 0, -0.24], [0.05, 0.05, 0.3, 0xb9a55a, 0, 0, -0.5], [0.12, 0.18, 0.2, 0x2c2f33, 0, -0.07, 0.02]],
    };
    for (const [id, parts] of Object.entries(shapes)) {
      const g = new THREE.Group();
      for (const [w, h, d, c, x, y, z] of parts) g.add(this.box(w, h, d, c, x, y, z));
      g.visible = false;
      this.group.add(g);
      this.parts[id] = g;
    }
    this.group.position.set(0.26, -0.22, -0.42);
    this.group.scale.setScalar(0.45);
  }

  show(id) {
    for (const [key, g] of Object.entries(this.parts)) g.visible = key === id;
  }

  fired(amount = 1) { this.kick = Math.min(1.4, this.kick + amount); }

  update(dt, moveSpeed, look) {
    this.kick = Math.max(0, this.kick - dt * 6);
    const bobT = performance.now() / 1000;
    const bob = Math.min(1, moveSpeed / 6);
    this.group.position.set(
      0.26 + Math.sin(bobT * 8) * 0.012 * bob - this.sway.x * 0.03,
      -0.22 + Math.abs(Math.cos(bobT * 8)) * 0.012 * bob - this.sway.y * 0.03,
      -0.42 + this.kick * 0.12);
    this.group.rotation.set(this.kick * 0.28, this.sway.x * 0.06, -this.kick * 0.06);
  }

  addSway(dx, dy) {
    this.sway.x = Math.max(-1, Math.min(1, this.sway.x * 0.86 + dx * 12));
    this.sway.y = Math.max(-1, Math.min(1, this.sway.y * 0.86 + dy * 12));
  }
}

export { THREE };
