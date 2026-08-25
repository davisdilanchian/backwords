// Bots.
//
// They run the same collision code the player does, which is the whole point:
// blow the street out from under one and it falls in the hole, drop a wall on a
// corridor and it has to climb the rubble.

import { makeBody, moveBody, unstick } from './physics.js';
import { GRAVITY } from './player.js';

/** Slab test, ray against an axis-aligned box. */
export function rayBox(origin, dir, min, max) {
  let tmin = 0, tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < 1e-9) {
      if (origin[i] < min[i] || origin[i] > max[i]) return null;
    } else {
      const inv = 1 / dir[i];
      let t1 = (min[i] - origin[i]) * inv;
      let t2 = (max[i] - origin[i]) * inv;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}

let nextId = 1;

export class BotManager {
  /** @param {{world, player, spawns:Array, fx, rnd?:()=>number, onEvent?:Function}} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.rnd = ctx.rnd || Math.random;
    this.bots = [];
    this.kills = 0;
    this.time = 0;
    this.difficulty = 1;
  }

  spawn(count = 1) {
    const { world, spawns, player } = this.ctx;
    for (let i = 0; i < count; i++) {
      const spot = this.pickSpawn();
      if (!spot) return;
      const body = makeBody(spot[0], spot[1], spot[2], { radius: 0.4, height: 1.75, stepHeight: 1.05 });
      this.bots.push({
        id: nextId++, body, hp: 100, maxHp: 100, alive: true,
        aim: [0, 0, -1], nextShot: 1 + this.rnd() * 1.5, strafe: this.rnd() < 0.5 ? 1 : -1,
        strafeUntil: 0, jumpCooldown: 0, state: 'hunt', lastSeen: null, deadFor: 0,
      });
    }
  }

  pickSpawn() {
    const { spawns, player } = this.ctx;
    if (!spawns || !spawns.length) return null;
    let best = null, bestScore = -Infinity;
    for (let tries = 0; tries < 24; tries++) {
      const s = spawns[Math.floor(this.rnd() * spawns.length)];
      const d = Math.hypot(s[0] - player.pos.x, s[2] - player.pos.z);
      // Far enough not to be rude, close enough to matter.
      const score = -Math.abs(d - 45) + this.rnd() * 8;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return best;
  }

  aliveBots() { return this.bots.filter((b) => b.alive); }

  rayHit(origin, dir, maxDist) {
    let best = null;
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const p = bot.body.pos, r = bot.body.radius;
      const t = rayBox(origin, dir,
        [p.x - r, p.y, p.z - r],
        [p.x + r, p.y + bot.body.height, p.z + r]);
      if (t === null || t > maxDist) continue;
      if (!best || t < best.dist) {
        best = { bot, dist: t, point: [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t] };
      }
    }
    return best;
  }

  damage(bot, amount, source) {
    if (!bot.alive) return;
    bot.hp -= amount;
    if (bot.hp <= 0) {
      bot.alive = false;
      bot.deadFor = 0;
      this.kills += source === 'player' ? 1 : 0;
      const p = bot.body.pos;
      this.ctx.fx.gib && this.ctx.fx.gib([p.x, p.y + 0.9, p.z]);
      this.ctx.fx.sound && this.ctx.fx.sound('kill', [p.x, p.y, p.z]);
      this.ctx.onEvent && this.ctx.onEvent('kill', bot);
    } else {
      this.ctx.onEvent && this.ctx.onEvent('hit', bot);
    }
  }

  splash(point, radius, damage) {
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const p = bot.body.pos;
      const d = Math.hypot(p.x - point[0], p.y + 0.9 - point[1], p.z - point[2]);
      if (d > radius) continue;
      const f = 1 - d / radius;
      this.damage(bot, damage * f * f, 'player');
    }
  }

  update(dt) {
    const { world, player, fx } = this.ctx;
    this.time += dt;
    const eye = player.eye();

    for (const bot of this.bots) {
      if (!bot.alive) {
        bot.deadFor += dt;
        continue;
      }
      const b = bot.body;
      const bx = b.pos.x, by = b.pos.y + 1.45, bz = b.pos.z;
      const dx = eye[0] - bx, dy = eye[1] - by, dz = eye[2] - bz;
      const dist = Math.hypot(dx, dy, dz);
      const dir = [dx / dist, dy / dist, dz / dist];

      let sees = false;
      if (player.alive && dist < 90) {
        const h = world.raycast([bx, by, bz], dir, dist);
        sees = !h.hit || h.dist >= dist - 0.6;
      }
      if (sees) bot.lastSeen = [eye[0], eye[1], eye[2]];
      bot.state = sees && dist < 62 ? 'fight' : 'hunt';

      // Aim drifts toward the player rather than snapping, so bots can be dodged.
      const rate = Math.min(1, dt * (sees ? 6 : 2));
      bot.aim = [
        bot.aim[0] + (dir[0] - bot.aim[0]) * rate,
        bot.aim[1] + (dir[1] - bot.aim[1]) * rate,
        bot.aim[2] + (dir[2] - bot.aim[2]) * rate,
      ];

      // Where it wants to be.
      const goal = sees ? [eye[0], eye[2]] : (bot.lastSeen ? [bot.lastSeen[0], bot.lastSeen[2]] : null);
      let wx = 0, wz = 0;
      if (goal) {
        const gx = goal[0] - bx, gz = goal[1] - bz;
        const gl = Math.hypot(gx, gz) || 1;
        if (bot.state === 'fight' && dist < 22) {
          // Close enough: circle instead of walking into the muzzle.
          if (this.time > bot.strafeUntil) {
            bot.strafe = this.rnd() < 0.5 ? 1 : -1;
            bot.strafeUntil = this.time + 1 + this.rnd() * 2;
          }
          wx = (-gz / gl) * bot.strafe * 0.9 + (gx / gl) * 0.15;
          wz = (gx / gl) * bot.strafe * 0.9 + (gz / gl) * 0.15;
        } else {
          wx = gx / gl; wz = gz / gl;
        }
      }

      const speed = bot.state === 'fight' ? 4.2 : 5.4;
      const accel = b.onGround ? 40 : 8;
      b.vel.x += wx * speed * accel * dt;
      b.vel.z += wz * speed * accel * dt;
      const drag = Math.max(0, 1 - (b.onGround ? 10 : 0.6) * dt);
      b.vel.x *= drag; b.vel.z *= drag;
      const hs = Math.hypot(b.vel.x, b.vel.z);
      if (hs > speed) { b.vel.x = (b.vel.x / hs) * speed; b.vel.z = (b.vel.z / hs) * speed; }

      bot.jumpCooldown -= dt;
      const wanted = Math.hypot(wx, wz) > 0.1;
      if (wanted && b.onGround && hs < 1.2 && bot.jumpCooldown <= 0) {
        b.vel.y = 8.6;                    // stuck on a kerb, a car, a pile of wall
        bot.jumpCooldown = 0.8;
      }
      b.vel.y -= GRAVITY * dt;
      if (b.vel.y < -70) b.vel.y = -70;
      unstick(world, b);
      const res = moveBody(world, b, dt);
      if (res.hitGround && res.impactSpeed > 22) this.damage(bot, (res.impactSpeed - 22) * 6, 'fall');
      if (b.pos.y < -6) this.damage(bot, 1000, 'void');

      // Shooting.
      bot.nextShot -= dt;
      if (sees && player.alive && dist < 62 && bot.nextShot <= 0) {
        bot.nextShot = 0.9 + this.rnd() * 0.8 / this.difficulty;
        const spread = 0.02 + Math.min(0.06, dist * 0.0011) + (hs > 2 ? 0.02 : 0);
        const sd = [
          dir[0] + (this.rnd() - 0.5) * spread * 2,
          dir[1] + (this.rnd() - 0.5) * spread * 2,
          dir[2] + (this.rnd() - 0.5) * spread * 2,
        ];
        const sl = Math.hypot(sd[0], sd[1], sd[2]);
        sd[0] /= sl; sd[1] /= sl; sd[2] /= sl;
        const from = [bx, by, bz];
        const shot = world.raycast(from, sd, 70);
        const pr = player.body.pos;
        const hitPlayer = rayBox(from, sd,
          [pr.x - player.body.radius, pr.y, pr.z - player.body.radius],
          [pr.x + player.body.radius, pr.y + player.body.height, pr.z + player.body.radius]);
        fx.sound && fx.sound('enemy', from);
        if (hitPlayer !== null && (!shot.hit || hitPlayer < shot.dist)) {
          fx.tracer && fx.tracer(from, [from[0] + sd[0] * hitPlayer, from[1] + sd[1] * hitPlayer, from[2] + sd[2] * hitPlayer], 0xff6a4a);
          player.damage(9 * this.difficulty, 'a bot');
          fx.hurt && fx.hurt(from);
        } else if (shot.hit) {
          fx.tracer && fx.tracer(from, shot.point, 0xff6a4a);
          // Enemy fire wears the map down too, just slowly.
          const c = world.carveSphere(shot.x + 0.5, shot.y + 0.5, shot.z + 0.5, 0.6, 3.2, 4);
          fx.impact && fx.impact(shot.point, [shot.nx, shot.ny, shot.nz], shot.mat, c.removed);
        } else {
          fx.tracer && fx.tracer(from, [from[0] + sd[0] * 70, from[1] + sd[1] * 70, from[2] + sd[2] * 70], 0xff6a4a);
        }
      }
    }

    // Clear out the dead and send in replacements.
    this.bots = this.bots.filter((b) => b.alive || b.deadFor < 3);
  }

  /** Keep a steady population without letting them all arrive at once. */
  maintain(target, dt) {
    this.respawnTimer = (this.respawnTimer || 0) - dt;
    const alive = this.aliveBots().length;
    if (alive < target && this.respawnTimer <= 0) {
      this.spawn(1);
      this.respawnTimer = 1.6;
    }
  }
}
