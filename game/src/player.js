// The player: a physics body, a camera angle, and some health.

import { makeBody, moveBody, unstick, blocked } from './physics.js';

export const GRAVITY = 26;
const STAND_HEIGHT = 1.8;
const CROUCH_HEIGHT = 1.15;

export class Player {
  constructor(world, spawn = [0, 40, 0]) {
    this.world = world;
    this.body = makeBody(spawn[0], spawn[1], spawn[2], { radius: 0.34, height: STAND_HEIGHT, stepHeight: 1.05 });
    this.yaw = 0;
    this.pitch = 0;
    this.maxHealth = 100;
    this.health = 100;
    this.alive = true;
    this.regenAt = 0;
    this.time = 0;
    this.bob = 0;
    this.crouching = false;
    this.input = { forward: 0, right: 0, jump: false, crouch: false, sprint: false };
    this.lastDamageFrom = null;
    this.deaths = 0;
  }

  get pos() { return this.body.pos; }

  eye() {
    const b = this.body;
    return [b.pos.x, b.pos.y + b.height - 0.22 + Math.sin(this.bob) * 0.035, b.pos.z];
  }

  /** Unit forward vector from yaw/pitch. Yaw 0 looks down -Z (north). */
  look() {
    const cp = Math.cos(this.pitch);
    return [-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp];
  }

  addLook(dx, dy) {
    this.yaw -= dx;
    this.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.pitch - dy));
  }

  update(dt) {
    const b = this.body;
    this.time += dt;
    if (!this.alive) return;

    // Crouch only uncrouches when there is headroom.
    const wantCrouch = this.input.crouch;
    if (wantCrouch && !this.crouching) { b.height = CROUCH_HEIGHT; this.crouching = true; }
    else if (!wantCrouch && this.crouching) {
      if (!blocked(this.world, b.pos.x, b.pos.y, b.pos.z, b.radius, STAND_HEIGHT)) {
        b.height = STAND_HEIGHT; this.crouching = false;
      }
    }

    const speed = this.crouching ? 2.6 : this.input.sprint ? 8.2 : 5.4;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // Forward is -Z at yaw 0; right is +X.
    const wishX = -sin * this.input.forward + cos * this.input.right;
    const wishZ = -cos * this.input.forward - sin * this.input.right;
    const len = Math.hypot(wishX, wishZ);
    const nx = len > 0 ? wishX / len : 0, nz = len > 0 ? wishZ / len : 0;

    const accel = b.onGround ? 60 : 14;
    b.vel.x += nx * speed * accel * dt;
    b.vel.z += nz * speed * accel * dt;

    // Friction: hard on the ground, barely any in the air.
    const drag = b.onGround ? 11 : 0.7;
    const f = Math.max(0, 1 - drag * dt);
    b.vel.x *= f;
    b.vel.z *= f;
    const hs = Math.hypot(b.vel.x, b.vel.z);
    if (hs > speed) { b.vel.x = (b.vel.x / hs) * speed; b.vel.z = (b.vel.z / hs) * speed; }

    if (this.input.jump && b.onGround) {
      b.vel.y = 9.2;
      b.onGround = false;
    }
    b.vel.y -= GRAVITY * dt;
    if (b.vel.y < -70) b.vel.y = -70;

    unstick(this.world, b);
    const r = moveBody(this.world, b, dt);
    if (r.hitGround && r.impactSpeed > 17) {
      this.damage(Math.round((r.impactSpeed - 17) * 5), 'the ground');
    }
    if (b.pos.y < -8) this.damage(1000, 'the void');

    this.bob += Math.hypot(b.vel.x, b.vel.z) * dt * 1.9;
    if (this.time > this.regenAt && this.health > 0 && this.health < this.maxHealth) {
      this.health = Math.min(this.maxHealth, this.health + 12 * dt);
    }
  }

  damage(amount, from = null) {
    if (!this.alive) return;
    this.health -= amount;
    this.lastDamageFrom = from;
    this.regenAt = this.time + 5;
    if (this.health <= 0) {
      this.health = 0;
      this.alive = false;
      this.deaths++;
    }
  }

  respawn(spawn) {
    this.body.pos.x = spawn[0];
    this.body.pos.y = spawn[1];
    this.body.pos.z = spawn[2];
    this.body.vel.x = this.body.vel.y = this.body.vel.z = 0;
    this.health = this.maxHealth;
    this.alive = true;
    this.regenAt = 0;
  }
}
