// Everything that flashes, flies or fades.
//
// The debris is the payoff of a voxel world: the cubes that fly out of a crater
// are the exact voxels that were removed, in their own material's colour.

import * as THREE from '../vendor/three.module.min.js';
import { COLORS } from './materials.js';

const MAX_DEBRIS = 1200;
const MAX_TRACERS = 220;

export class Effects {
  constructor(scene, world, sfx) {
    this.scene = scene;
    this.world = world;
    this.sfx = sfx;
    this.shakeAmount = 0;
    this.time = 0;
    this.hurtFlash = 0;

    // Debris cubes.
    const geo = new THREE.BoxGeometry(1, 1, 1);
    this.debrisMesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: false }), MAX_DEBRIS);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.count = 0;
    scene.add(this.debrisMesh);
    this.particles = [];
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._c = new THREE.Color();

    // Tracers, one dynamic LineSegments for all of them.
    const tg = new THREE.BufferGeometry();
    this.tracerPos = new Float32Array(MAX_TRACERS * 6);
    this.tracerCol = new Float32Array(MAX_TRACERS * 6);
    tg.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3));
    tg.setAttribute('color', new THREE.BufferAttribute(this.tracerCol, 3));
    this.tracerMesh = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.tracerMesh.frustumCulled = false;
    scene.add(this.tracerMesh);
    this.tracers = [];

    // Explosion shells and their light.
    this.blasts = [];
    this.blastPool = [];
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), new THREE.MeshBasicMaterial({
        color: 0xffb347, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.visible = false;
      scene.add(m);
      this.blastPool.push(m);
    }
    this.blastLight = new THREE.PointLight(0xffa040, 0, 60, 2);
    scene.add(this.blastLight);
    this.muzzleLight = new THREE.PointLight(0xffd39b, 0, 18, 2);
    scene.add(this.muzzleLight);
  }

  sound(name, at) { this.sfx && this.sfx.play(name, at); }
  shake(a) { this.shakeAmount = Math.min(1.6, this.shakeAmount + a); }
  hurt() { this.hurtFlash = 1; }
  dryFire() { this.sfx && this.sfx.play('dry'); }

  tracer(from, to, color = 0xffe0a0) {
    if (this.tracers.length >= MAX_TRACERS) this.tracers.shift();
    this._c.setHex(color);
    this.tracers.push({ from, to, life: 0.07, max: 0.07, r: this._c.r, g: this._c.g, b: this._c.b });
  }

  muzzle(at, dir) {
    this.muzzleLight.position.set(at[0] + dir[0], at[1] + dir[1], at[2] + dir[2]);
    this.muzzleLight.intensity = 3.2;
  }

  /** @param {Array<{x,y,z,mat}>} voxels the voxels that were just removed */
  debris(voxels, center, speed = 6) {
    for (const v of voxels) {
      if (this.particles.length >= MAX_DEBRIS) break;
      const dx = v.x + 0.5 - center[0], dy = v.y + 0.5 - center[1], dz = v.z + 0.5 - center[2];
      const d = Math.max(0.6, Math.hypot(dx, dy, dz));
      const s = speed * (0.5 + Math.random() * 0.9);
      this.particles.push({
        x: v.x + 0.5, y: v.y + 0.5, z: v.z + 0.5,
        vx: (dx / d) * s + (Math.random() - 0.5) * 2,
        vy: (dy / d) * s + 2.5 + Math.random() * 3,
        vz: (dz / d) * s + (Math.random() - 0.5) * 2,
        rx: Math.random() * 6, ry: Math.random() * 6,
        wx: (Math.random() - 0.5) * 9, wy: (Math.random() - 0.5) * 9,
        size: 0.28 + Math.random() * 0.42,
        life: 3.5 + Math.random() * 2.5, max: 6,
        mat: v.mat, rest: false,
      });
    }
  }

  impact(point, normal, mat, removed) {
    const bits = [];
    const n = Math.min(6, 2 + (removed | 0));
    for (let i = 0; i < n; i++) {
      bits.push({ x: Math.floor(point[0]), y: Math.floor(point[1]), z: Math.floor(point[2]), mat });
    }
    this.debris(bits, [point[0] - normal[0], point[1] - normal[1], point[2] - normal[2]], 3.5);
    this.sound('impact', point);
  }

  blood(point) {
    const bits = [];
    for (let i = 0; i < 5; i++) bits.push({ x: point[0], y: point[1], z: point[2], mat: -1 });
    this.debris(bits, point, 3);
  }

  gib(point) {
    const bits = [];
    for (let i = 0; i < 18; i++) bits.push({ x: point[0], y: point[1], z: point[2], mat: -1 });
    this.debris(bits, point, 7);
  }

  explosion(point, radius) {
    const m = this.blastPool.find((b) => !b.visible);
    if (m) {
      m.visible = true;
      m.position.set(point[0], point[1], point[2]);
      m.scale.setScalar(radius * 0.35);
      this.blasts.push({ mesh: m, life: 0.45, max: 0.45, radius });
    }
    this.blastLight.position.set(point[0], point[1], point[2]);
    this.blastLight.intensity = 9;
    this.blastLight.distance = radius * 14;
    this.shake(0.9);
  }

  trail(pos) {
    if (Math.random() < 0.4) {
      this.particles.push({
        x: pos[0], y: pos[1], z: pos[2], vx: 0, vy: 0.6, vz: 0,
        rx: 0, ry: 0, wx: 0, wy: 0, size: 0.35, life: 0.4, max: 0.4, mat: -2, rest: true, smoke: true,
      });
    }
  }

  update(dt) {
    this.time += dt;
    this.shakeAmount = Math.max(0, this.shakeAmount - dt * 2.6);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2);
    this.muzzleLight.intensity *= Math.max(0, 1 - dt * 22);
    this.blastLight.intensity *= Math.max(0, 1 - dt * 7);

    // Debris.
    const world = this.world;
    let n = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const d = this.particles[i];
      d.life -= dt;
      if (d.life <= 0) { this.particles.splice(i, 1); continue; }
      if (!d.rest) {
        d.vy -= 24 * dt;
        const nx = d.x + d.vx * dt, ny = d.y + d.vy * dt, nz = d.z + d.vz * dt;
        if (world.isSolidAt(Math.floor(nx), Math.floor(d.y), Math.floor(d.z))) { d.vx *= -0.35; }
        else d.x = nx;
        if (world.isSolidAt(Math.floor(d.x), Math.floor(ny), Math.floor(d.z))) {
          if (d.vy < 0 && Math.abs(d.vy) < 3.2) { d.rest = true; d.vy = 0; }
          else d.vy *= -0.32;
        } else d.y = ny;
        if (world.isSolidAt(Math.floor(d.x), Math.floor(d.y), Math.floor(nz))) { d.vz *= -0.35; }
        else d.z = nz;
        d.rx += d.wx * dt; d.ry += d.wy * dt;
      } else if (d.smoke) {
        d.y += 1.4 * dt;
      }
    }

    const mesh = this.debrisMesh;
    for (let i = 0; i < this.particles.length && n < MAX_DEBRIS; i++, n++) {
      const d = this.particles[i];
      const fade = Math.min(1, d.life / Math.min(1, d.max));
      const s = d.size * (0.35 + 0.65 * fade);
      this._e.set(d.rx, d.ry, 0);
      this._q.setFromEuler(this._e);
      this._v.set(d.x, d.y, d.z);
      this._s.set(s, s, s);
      this._m.compose(this._v, this._q, this._s);
      mesh.setMatrixAt(n, this._m);
      if (d.mat === -1) this._c.setRGB(0.55, 0.08, 0.08);
      else if (d.mat === -2) this._c.setRGB(0.35, 0.35, 0.37);
      else this._c.setRGB(COLORS[d.mat * 3] * 0.9, COLORS[d.mat * 3 + 1] * 0.9, COLORS[d.mat * 3 + 2] * 0.9);
      mesh.setColorAt(n, this._c);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    // Tracers.
    let t = 0;
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) { this.tracers.splice(i, 1); continue; }
    }
    for (const tr of this.tracers) {
      const o = t * 6;
      this.tracerPos[o] = tr.from[0]; this.tracerPos[o + 1] = tr.from[1]; this.tracerPos[o + 2] = tr.from[2];
      this.tracerPos[o + 3] = tr.to[0]; this.tracerPos[o + 4] = tr.to[1]; this.tracerPos[o + 5] = tr.to[2];
      const f = tr.life / tr.max;
      for (let k = 0; k < 2; k++) {
        this.tracerCol[o + k * 3] = tr.r * f;
        this.tracerCol[o + k * 3 + 1] = tr.g * f;
        this.tracerCol[o + k * 3 + 2] = tr.b * f;
      }
      t++;
      if (t >= MAX_TRACERS) break;
    }
    this.tracerMesh.geometry.setDrawRange(0, t * 2);
    this.tracerMesh.geometry.attributes.position.needsUpdate = true;
    this.tracerMesh.geometry.attributes.color.needsUpdate = true;

    // Blast shells.
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      b.life -= dt;
      const f = 1 - b.life / b.max;
      b.mesh.scale.setScalar(b.radius * (0.35 + f * 0.95));
      b.mesh.material.opacity = Math.max(0, 0.85 * (1 - f));
      if (b.life <= 0) { b.mesh.visible = false; this.blasts.splice(i, 1); }
    }
  }
}
