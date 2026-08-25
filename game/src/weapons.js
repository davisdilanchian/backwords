// Guns, and what they do to the map.
//
// Every weapon carries a carve radius and a carve power. Power is compared
// against material toughness, so the same shot that shreds glass and plaster
// only chips brick and does nothing at all to steel — the map degrades at a
// rate the materials decide.

import { MAT, NAMES } from './materials.js';

export const WEAPONS = [
  {
    id: 'rifle', name: 'Rifle', slot: 1, kind: 'hitscan',
    damage: 18, rpm: 640, auto: true, mag: 30, reserve: 240, reloadTime: 1.9,
    spread: 0.009, moveSpread: 0.02, recoil: 0.011, range: 320,
    carveRadius: 0.8, carvePower: 4.2, shots: 1, sound: 'rifle',
  },
  {
    id: 'shotgun', name: 'Breacher', slot: 2, kind: 'hitscan',
    damage: 12, rpm: 75, auto: false, mag: 6, reserve: 48, reloadTime: 2.8,
    spread: 0.06, moveSpread: 0.02, recoil: 0.045, range: 60,
    carveRadius: 1.0, carvePower: 3.6, shots: 9, sound: 'shotgun',
  },
  {
    id: 'launcher', name: 'Launcher', slot: 3, kind: 'projectile',
    damage: 90, rpm: 48, auto: false, mag: 4, reserve: 16, reloadTime: 3.2,
    spread: 0.004, moveSpread: 0.006, recoil: 0.06, range: 400,
    projectile: { speed: 46, gravity: 2.5, radius: 0.25, fuse: 8, bounce: 0 },
    blastRadius: 5.5, blastPower: 9, blastDamage: 80, sound: 'launcher',
  },
  {
    id: 'grenade', name: 'Charges', slot: 4, kind: 'projectile',
    damage: 0, rpm: 60, auto: false, mag: 1, reserve: 6, reloadTime: 1.0,
    spread: 0.01, moveSpread: 0.01, recoil: 0.02, range: 100,
    projectile: { speed: 22, gravity: 22, radius: 0.22, fuse: 2.2, bounce: 0.35 },
    blastRadius: 4.6, blastPower: 8, blastDamage: 70, sound: 'grenade',
  },
  {
    id: 'breaker', name: 'Breaker', slot: 5, kind: 'hitscan',
    damage: 30, rpm: 150, auto: true, mag: Infinity, reserve: Infinity, reloadTime: 0,
    spread: 0, moveSpread: 0, recoil: 0.004, range: 4.5,
    carveRadius: 1.15, carvePower: 6.5, shots: 1, sound: 'breaker',
  },
];

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

/** Spread a direction by a small angle, deterministically enough to test. */
function scatter(dir, spread, rnd) {
  if (spread <= 0) return dir;
  const up = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const rx = dir[1] * up[2] - dir[2] * up[1];
  const ry = dir[2] * up[0] - dir[0] * up[2];
  const rz = dir[0] * up[1] - dir[1] * up[0];
  const rl = Math.hypot(rx, ry, rz) || 1;
  const ux = (ry * dir[2] - rz * dir[1]) / rl, uy = (rz * dir[0] - rx * dir[2]) / rl, uz = (rx * dir[1] - ry * dir[0]) / rl;
  const a = rnd() * Math.PI * 2;
  const m = Math.sqrt(rnd()) * spread;
  const ox = (rx / rl) * Math.cos(a) * m + ux * Math.sin(a) * m;
  const oy = (ry / rl) * Math.cos(a) * m + uy * Math.sin(a) * m;
  const oz = (rz / rl) * Math.cos(a) * m + uz * Math.sin(a) * m;
  const nx = dir[0] + ox, ny = dir[1] + oy, nz = dir[2] + oz;
  const l = Math.hypot(nx, ny, nz);
  return [nx / l, ny / l, nz / l];
}

export class Arsenal {
  /**
   * @param {{world, player, bots, fx, rnd?:()=>number, onKill?:Function}} ctx
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.rnd = ctx.rnd || Math.random;
    this.state = WEAPONS.map((w) => ({ ammo: w.mag, reserve: w.reserve, reloading: 0 }));
    this.index = 0;
    this.cooldown = 0;
    this.triggerHeld = false;
    this.firedThisPress = false;
    this.projectiles = [];
    this.voxelsRemoved = 0;
    this.shotsFired = 0;
  }

  get weapon() { return WEAPONS[this.index]; }
  get ammo() { return this.state[this.index]; }

  switchTo(i) {
    if (i < 0 || i >= WEAPONS.length || i === this.index) return;
    this.index = i;
    this.cooldown = Math.max(this.cooldown, 0.35);
  }

  cycle(dir) {
    this.switchTo((this.index + dir + WEAPONS.length) % WEAPONS.length);
  }

  reload() {
    const w = this.weapon, s = this.ammo;
    if (s.reloading > 0 || s.ammo >= w.mag || s.reserve <= 0) return;
    s.reloading = w.reloadTime;
  }

  setTrigger(down) {
    this.triggerHeld = down;
    if (!down) this.firedThisPress = false;
  }

  update(dt) {
    this.cooldown -= dt;
    const s = this.ammo, w = this.weapon;
    if (s.reloading > 0) {
      s.reloading -= dt;
      if (s.reloading <= 0) {
        const need = w.mag - s.ammo;
        const take = Math.min(need, s.reserve);
        s.ammo += take;
        s.reserve -= take;
        s.reloading = 0;
      }
    }
    if (this.triggerHeld && this.cooldown <= 0 && (w.auto || !this.firedThisPress)) {
      this.fire();
    }
    this.updateProjectiles(dt);
  }

  fire() {
    const { world, player, fx } = this.ctx;
    const w = this.weapon, s = this.ammo;
    if (!player.alive) return;
    if (s.reloading > 0) return;
    if (s.ammo <= 0) {
      if (s.reserve > 0) this.reload();
      else fx.dryFire && fx.dryFire();
      this.cooldown = 0.25;
      return;
    }
    s.ammo -= 1;
    this.cooldown = 60 / w.rpm;
    this.firedThisPress = true;
    this.shotsFired++;

    const eye = player.eye();
    const dir = player.look();
    const moving = Math.hypot(player.body.vel.x, player.body.vel.z) > 3.5;
    const spread = w.spread + (moving ? w.moveSpread : 0) + (player.crouching ? -w.spread * 0.4 : 0);

    fx.muzzle && fx.muzzle(eye, dir, w);
    fx.sound && fx.sound(w.sound, eye);

    if (w.kind === 'hitscan') {
      for (let i = 0; i < w.shots; i++) {
        this.hitscan(eye, scatter(dir, Math.max(0, spread), this.rnd), w);
      }
    } else {
      const p = w.projectile;
      this.projectiles.push({
        pos: add(eye, dir, 0.6),
        vel: [dir[0] * p.speed, dir[1] * p.speed, dir[2] * p.speed],
        weapon: w, life: p.fuse, armed: 0,
      });
    }

    player.addLook(0, -w.recoil * (0.6 + this.rnd() * 0.8));
    fx.shake && fx.shake(w.kind === 'projectile' ? 0.5 : 0.18);
  }

  hitscan(origin, dir, w) {
    const { world, bots, fx, player } = this.ctx;
    const hit = world.raycast(origin, dir, w.range);
    const botHit = bots ? bots.rayHit(origin, dir, hit.hit ? hit.dist : w.range) : null;

    if (botHit) {
      fx.tracer && fx.tracer(origin, botHit.point, 0xffe0a0);
      fx.blood && fx.blood(botHit.point);
      bots.damage(botHit.bot, w.damage, 'player');
      return;
    }
    if (!hit.hit) {
      fx.tracer && fx.tracer(origin, add(origin, dir, w.range), 0xffe0a0);
      return;
    }
    fx.tracer && fx.tracer(origin, hit.point, 0xffe0a0);
    // Carve around the centre of the voxel that was hit, not around the point
    // on its face: a face-centred sphere sits half outside the material and
    // the falloff then spares the very voxel the round went into.
    const carved = world.carveSphere(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5,
      w.carveRadius, w.carvePower, 10);
    this.voxelsRemoved += carved.removed;
    fx.impact && fx.impact(hit.point, [hit.nx, hit.ny, hit.nz], hit.mat, carved.removed);
    if (carved.voxels.length) fx.debris && fx.debris(carved.voxels, hit.point, 4);
  }

  updateProjectiles(dt) {
    const { world, fx } = this.ctx;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      const p = pr.weapon.projectile;
      pr.life -= dt;
      pr.armed += dt;
      pr.vel[1] -= p.gravity * dt;
      const speed = Math.hypot(pr.vel[0], pr.vel[1], pr.vel[2]);
      const step = speed * dt;
      const dir = [pr.vel[0] / speed, pr.vel[1] / speed, pr.vel[2] / speed];
      const hit = world.raycast(pr.pos, dir, step);
      const botHit = this.ctx.bots ? this.ctx.bots.rayHit(pr.pos, dir, hit.hit ? hit.dist : step) : null;

      if (botHit && pr.armed > 0.05) {
        this.detonate(pr, botHit.point, botHit.bot);
        this.projectiles.splice(i, 1);
        continue;
      }
      if (hit.hit) {
        if (p.bounce > 0 && pr.life > 0) {
          // Reflect off the voxel face and keep ticking down the fuse.
          const n = [hit.nx, hit.ny, hit.nz];
          const d = pr.vel[0] * n[0] + pr.vel[1] * n[1] + pr.vel[2] * n[2];
          pr.vel = [ (pr.vel[0] - 2 * d * n[0]) * p.bounce,
                     (pr.vel[1] - 2 * d * n[1]) * p.bounce,
                     (pr.vel[2] - 2 * d * n[2]) * p.bounce ];
          pr.pos = add(hit.point, n, 0.12);
          fx.sound && fx.sound('bounce', pr.pos);
          continue;
        }
        this.detonate(pr, add(hit.point, [hit.nx, hit.ny, hit.nz], 0.2), null);
        this.projectiles.splice(i, 1);
        continue;
      }
      pr.pos = add(pr.pos, dir, step);
      fx.trail && fx.trail(pr.pos, pr.weapon);
      if (pr.life <= 0) {
        this.detonate(pr, pr.pos, null);
        this.projectiles.splice(i, 1);
      }
    }
  }

  detonate(pr, point, directBot) {
    const { world, fx, bots, player } = this.ctx;
    const w = pr.weapon;
    if (directBot && bots) bots.damage(directBot, w.damage, 'player');
    const carved = world.carveSphere(point[0], point[1], point[2], w.blastRadius, w.blastPower, 90);
    this.voxelsRemoved += carved.removed;
    fx.explosion && fx.explosion(point, w.blastRadius);
    fx.sound && fx.sound('explosion', point);
    if (carved.voxels.length) fx.debris && fx.debris(carved.voxels, point, 9);
    if (bots) bots.splash(point, w.blastRadius * 1.25, w.blastDamage);
    // Self-damage keeps rocket-in-the-face honest, and enables rocket jumps.
    const d = Math.hypot(player.pos.x - point[0], player.pos.y + 0.9 - point[1], player.pos.z - point[2]);
    const rr = w.blastRadius * 1.25;
    if (d < rr) {
      const f = 1 - d / rr;
      player.damage(Math.round(w.blastDamage * 0.55 * f * f), 'your own blast');
      const push = 16 * f;
      const l = Math.max(0.4, d);
      player.body.vel.x += ((player.pos.x - point[0]) / l) * push;
      player.body.vel.y += ((player.pos.y + 0.9 - point[1]) / l) * push + f * 4;
      player.body.vel.z += ((player.pos.z - point[2]) / l) * push;
      player.body.onGround = false;
      fx.shake && fx.shake(1.2 * f);
    }
  }
}

export const materialName = (m) => (NAMES[m] || 'AIR').toLowerCase();
