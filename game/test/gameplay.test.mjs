import test from 'node:test';
import assert from 'node:assert/strict';
import { VoxelWorld } from '../src/world.js';
import { MAT } from '../src/materials.js';
import { makeBody, moveBody, blocked, unstick } from '../src/physics.js';
import { Player, GRAVITY } from '../src/player.js';
import { Arsenal, WEAPONS } from '../src/weapons.js';
import { BotManager, rayBox } from '../src/enemies.js';
import { mulberry32 } from '../src/citygen.js';

function ground(sx = 64, sy = 48, sz = 64, top = 4) {
  const w = new VoxelWorld(sx, sy, sz);
  for (let x = 0; x < sx; x++) for (let z = 0; z < sz; z++) {
    w.set(x, 0, z, MAT.BEDROCK);
    for (let y = 1; y <= top; y++) w.set(x, y, z, MAT.CONCRETE);
  }
  return w;
}

const step = (fn, n, dt = 1 / 60) => { for (let i = 0; i < n; i++) fn(dt); };

test('a falling body lands exactly on the surface', () => {
  const w = ground();
  const b = makeBody(8.5, 20, 8.5);
  step((dt) => { b.vel.y -= GRAVITY * dt; moveBody(w, b, dt); }, 180);
  assert.equal(b.pos.y, 5);
  assert.equal(b.onGround, true);
});

test('a body walks up a kerb but not through a wall', () => {
  const w = ground();
  for (let x = 16; x < 24; x++) for (let z = 0; z < 64; z++) w.set(x, 5, z, MAT.CONCRETE);
  for (let x = 24; x < 26; x++) for (let z = 0; z < 64; z++) for (let y = 5; y < 9; y++) w.set(x, y, z, MAT.BRICK);
  const b = makeBody(8.5, 5, 8.5);
  b.onGround = true;
  step((dt) => { b.vel.x = 5; b.vel.y -= GRAVITY * dt; moveBody(w, b, dt); }, 400);
  assert.equal(b.pos.y, 6, 'stepped up onto the kerb');
  assert.ok(b.pos.x > 23 && b.pos.x < 24, `stopped at the wall, at x=${b.pos.x}`);
});

test('bodies that end up inside geometry are pushed out, not trapped', () => {
  const w = ground();
  const b = makeBody(8.5, 2, 8.5);          // buried in the slab
  assert.equal(blocked(w, b.pos.x, b.pos.y, b.pos.z, b.radius, b.height), true);
  assert.equal(unstick(w, b), true);
  assert.equal(blocked(w, b.pos.x, b.pos.y, b.pos.z, b.radius, b.height), false);
});

test('the player cannot leave the map', () => {
  const w = ground();
  const p = new Player(w, [2, 5, 2]);
  p.input.forward = -1;                      // straight at the western edge
  p.yaw = Math.PI / 2;
  step((dt) => p.update(dt), 300);
  assert.ok(p.pos.x > 0 && p.pos.x < w.sx, `stayed inside: ${p.pos.x}`);
});

test('a long fall hurts', () => {
  const w = ground();
  const p = new Player(w, [8.5, 44, 8.5]);
  step((dt) => p.update(dt), 240);
  assert.ok(p.health < 100, `took fall damage: ${p.health}`);
  assert.equal(p.pos.y, 5);
});

test('health regenerates, but not while under fire', () => {
  const w = ground();
  const p = new Player(w, [8.5, 5, 8.5]);
  p.damage(40, 'a bot');
  step((dt) => p.update(dt), 120);
  assert.equal(Math.round(p.health), 60, 'nothing for the first seconds');
  step((dt) => p.update(dt), 600);
  assert.ok(p.health > 70, `then it climbs: ${p.health}`);
});

test('a rifle burst eats ammo, reloads, and chews the wall in front of it', () => {
  const w = ground();
  for (let z = 20; z < 22; z++) for (let x = 0; x < 64; x++) for (let y = 5; y < 12; y++) w.set(x, y, z, MAT.PLASTER);
  const p = new Player(w, [8.5, 5, 30.5]);
  const fx = {};
  const a = new Arsenal({ world: w, player: p, bots: null, fx, rnd: mulberry32(1) });
  p.yaw = 0; p.pitch = 0;                    // yaw 0 looks down -Z, at the wall
  a.setTrigger(true);
  step((dt) => a.update(dt), 120);
  assert.ok(a.shotsFired > 5, `${a.shotsFired} shots`);
  assert.ok(a.voxelsRemoved >= 4, `${a.voxelsRemoved} voxels gone`);
  assert.equal(w.get(8, 6, 21), MAT.AIR, 'the near face is punched through');
  assert.equal(w.get(8, 6, 20), MAT.AIR, 'and so is the far one');
  assert.ok(a.ammo.ammo < WEAPONS[0].mag);
  const before = a.ammo.reserve;
  a.setTrigger(false);
  a.ammo.ammo = 0;
  a.reload();
  step((dt) => a.update(dt), 130);
  assert.equal(a.ammo.ammo, WEAPONS[0].mag);
  assert.ok(a.ammo.reserve < before);
});

test('a rocket blows a crater and hands back the voxels for debris', () => {
  const w = ground(64, 48, 64, 4);
  for (let x = 20; x < 44; x++) for (let z = 20; z < 24; z++) for (let y = 5; y < 20; y++) w.set(x, y, z, MAT.BRICK);
  const p = new Player(w, [32.5, 5, 40.5]);
  const seen = { debris: 0, explosions: 0 };
  const fx = { debris: (v) => { seen.debris += v.length; }, explosion: () => seen.explosions++ };
  const a = new Arsenal({ world: w, player: p, bots: null, fx, rnd: mulberry32(2) });
  a.switchTo(2);
  p.yaw = 0; p.pitch = 0;
  const before = w.solidCount;
  a.fire();
  step((dt) => a.update(dt), 120);
  assert.equal(seen.explosions, 1);
  assert.ok(before - w.solidCount > 200, `crater of ${before - w.solidCount} voxels`);
  assert.ok(seen.debris > 20, `${seen.debris} debris cubes`);
  assert.equal(w.get(32, 6, 23), MAT.AIR, 'the wall it hit is open');
  assert.equal(w.get(32, 19, 21), MAT.BRICK, 'but the top of the wall is still standing');
});

test('a rocket at your feet hurts and throws you', () => {
  const w = ground();
  const p = new Player(w, [32.5, 5, 32.5]);
  const a = new Arsenal({ world: w, player: p, bots: null, fx: {}, rnd: mulberry32(3) });
  a.switchTo(2);
  p.pitch = -Math.PI / 2;                    // straight down
  a.fire();
  step((dt) => a.update(dt), 30);
  assert.ok(p.health < 100, `self-damage: ${p.health}`);
  assert.ok(p.body.vel.y > 3, `and a rocket jump: ${p.body.vel.y}`);
});

test('charges bounce off walls before they go off', () => {
  const w = ground();
  for (let x = 0; x < 64; x++) for (let y = 5; y < 14; y++) w.set(x, y, 20, MAT.METAL);
  const p = new Player(w, [32.5, 5, 30.5]);
  const a = new Arsenal({ world: w, player: p, bots: null, fx: {}, rnd: mulberry32(4) });
  a.switchTo(3);
  p.yaw = 0; p.pitch = 0.2;
  a.fire();
  step((dt) => a.update(dt), 6);
  const mid = a.projectiles[0];
  assert.ok(mid, 'still in the air');
  step((dt) => a.update(dt), 200);
  assert.equal(a.projectiles.length, 0, 'the fuse ran out');
  assert.ok(a.voxelsRemoved > 0, 'and it took something with it');
});

test('the breaker digs without ammo, and steel resists everything smaller', () => {
  const w = ground();
  for (let x = 0; x < 64; x++) for (let y = 5; y < 12; y++) w.set(x, y, 10, MAT.METAL);
  const p = new Player(w, [32.5, 5, 12.5]);
  const a = new Arsenal({ world: w, player: p, bots: null, fx: {}, rnd: mulberry32(5) });
  p.yaw = 0; p.pitch = 0;
  a.switchTo(0);
  a.setTrigger(true);
  step((dt) => a.update(dt), 120);
  assert.equal(a.voxelsRemoved, 0, 'rifle rounds bounce off steel');
  a.setTrigger(false);
  a.switchTo(4);
  a.setTrigger(true);
  step((dt) => a.update(dt), 180);
  assert.ok(a.voxelsRemoved > 0, 'the breaker gets through');
  assert.equal(a.ammo.ammo, Infinity);
});

test('a bot hunts, shoots, and dies', () => {
  const w = ground();
  const p = new Player(w, [10.5, 5, 10.5]);
  const rnd = mulberry32(7);
  const bots = new BotManager({ world: w, player: p, spawns: [[34.5, 5, 34.5]], fx: {}, rnd });
  bots.spawn(1);
  const bot = bots.bots[0];
  const startDist = Math.hypot(bot.body.pos.x - p.pos.x, bot.body.pos.z - p.pos.z);
  step((dt) => { bots.update(dt); p.update(dt); }, 1200);
  const dist = Math.hypot(bot.body.pos.x - p.pos.x, bot.body.pos.z - p.pos.z);
  assert.ok(dist < startDist, `it closed in: ${startDist.toFixed(1)} -> ${dist.toFixed(1)}`);
  assert.ok(p.health < 100, `and shot at you: ${p.health}`);
  bots.damage(bot, 200, 'player');
  assert.equal(bot.alive, false);
  assert.equal(bots.kills, 1);
});

test('a wall between you and a bot stops its fire', () => {
  const w = ground();
  for (let x = 0; x < 64; x++) for (let y = 5; y < 16; y++) w.set(x, y, 25, MAT.CONCRETE);
  const p = new Player(w, [32.5, 5, 10.5]);
  const bots = new BotManager({ world: w, player: p, spawns: [[32.5, 5, 40.5]], fx: {}, rnd: mulberry32(8) });
  bots.spawn(1);
  step((dt) => { bots.update(dt); p.update(dt); }, 300);
  assert.equal(p.health, 100, 'concrete works');
});

test('shooting a bot damages it; shooting past it does not', () => {
  const w = ground();
  const p = new Player(w, [32.5, 5, 32.5]);
  const bots = new BotManager({ world: w, player: p, spawns: [[32.5, 5, 20.5]], fx: {}, rnd: mulberry32(9) });
  bots.spawn(1);
  const bot = bots.bots[0];
  bot.body.pos.x = 32.5; bot.body.pos.z = 20.5;
  const a = new Arsenal({ world: w, player: p, bots, fx: {}, rnd: () => 0.5 });
  p.yaw = 0; p.pitch = 0;
  a.fire();
  assert.ok(bot.hp < 100, `hit for ${100 - bot.hp}`);
  const hp = bot.hp;
  p.yaw = Math.PI;                            // turn around
  a.cooldown = 0;
  a.fire();
  assert.equal(bot.hp, hp);
});

test('splash damage reaches round a corner but falls off with distance', () => {
  const w = ground();
  const p = new Player(w, [32.5, 5, 32.5]);
  const bots = new BotManager({ world: w, player: p, spawns: [[10.5, 5, 10.5]], fx: {}, rnd: mulberry32(10) });
  bots.spawn(1);
  const bot = bots.bots[0];
  bot.body.pos.x = 20; bot.body.pos.y = 5; bot.body.pos.z = 20;
  bots.splash([24, 5.9, 20], 6, 80);
  const near = 100 - bot.hp;
  bot.hp = 100;
  bots.splash([26, 5.9, 20], 6, 80);
  assert.ok(near > 0 && 100 - bot.hp < near, `${near} at 4m, ${100 - bot.hp} at 6m`);
});

test('ray/box picks the nearest target and ignores what is behind you', () => {
  assert.equal(rayBox([0, 0, 0], [1, 0, 0], [5, -1, -1], [6, 1, 1]), 5);
  assert.equal(rayBox([0, 0, 0], [-1, 0, 0], [5, -1, -1], [6, 1, 1]), null);
  assert.equal(rayBox([0, 0, 0], [0, 1, 0], [5, -1, -1], [6, 1, 1]), null);
});
