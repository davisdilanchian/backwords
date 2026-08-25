// HUD: numbers, crosshair, and a minimap drawn straight from the voxel world.

import { MAT, COLORS } from './materials.js';
import { SURFACE } from './voxelize.js';

const el = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.health = el('health');
    this.healthBar = el('health-bar');
    this.ammo = el('ammo');
    this.weaponName = el('weapon-name');
    this.stats = el('stats');
    this.log = el('log');
    this.hitmarker = el('hitmarker');
    this.vignette = el('vignette');
    this.minimap = el('minimap');
    this.mctx = this.minimap ? this.minimap.getContext('2d') : null;
    this.crosshair = el('crosshair');
    this.mapImage = null;
    this.mapVersion = -1;
    this.lastMapDraw = 0;
    this.messages = [];
  }

  message(text, kind = '') {
    this.messages.push({ text, kind, life: 4 });
    if (this.messages.length > 5) this.messages.shift();
    this.renderLog();
  }

  renderLog() {
    if (!this.log) return;
    this.log.innerHTML = this.messages
      .map((m) => `<div class="line ${m.kind}">${m.text}</div>`).join('');
  }

  hit(killed = false) {
    if (!this.hitmarker) return;
    this.hitmarker.classList.remove('show', 'kill');
    void this.hitmarker.offsetWidth;
    this.hitmarker.classList.add('show');
    if (killed) this.hitmarker.classList.add('kill');
  }

  update(dt, game) {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      this.messages[i].life -= dt;
      if (this.messages[i].life <= 0) { this.messages.splice(i, 1); this.renderLog(); }
    }
    const p = game.player, a = game.arsenal;
    const hp = Math.max(0, Math.round(p.health));
    this.health.textContent = hp;
    this.healthBar.style.width = `${(hp / p.maxHealth) * 100}%`;
    this.healthBar.style.background = hp > 60 ? '#7ddc8a' : hp > 25 ? '#e7c65a' : '#e2603f';
    const st = a.ammo, w = a.weapon;
    this.ammo.textContent = st.reloading > 0 ? '···'
      : `${st.ammo === Infinity ? '∞' : st.ammo} / ${st.reserve === Infinity ? '∞' : st.reserve}`;
    this.weaponName.textContent = w.name;
    this.vignette.style.opacity = String(Math.min(0.85, (1 - hp / p.maxHealth) * 0.7 + game.fx.hurtFlash * 0.5));
    this.stats.textContent =
      `${game.bots.kills} kills · ${Math.round(a.voxelsRemoved).toLocaleString()} voxels destroyed · ${game.fps | 0} fps`;
    this.drawMinimap(game);
  }

  /** Top-down view of the top voxel of every column, north up. */
  drawMinimap(game) {
    if (!this.mctx) return;
    const now = performance.now();
    const world = game.world;
    const size = this.minimap.width;
    const scale = world.sx / size;
    if (!this.mapImage || this.mapVersion !== world.version && now - this.lastMapDraw > 400) {
      this.lastMapDraw = now;
      this.mapVersion = world.version;
      const img = this.mctx.createImageData(size, size);
      const d = img.data;
      for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) {
          const x = Math.floor(px * scale), z = Math.floor(py * scale);
          const h = world.heightAt(x, z);
          const m = h >= 0 ? world.get(x, h, z) : MAT.AIR;
          const lift = Math.max(0, Math.min(1, (h - SURFACE) / 30));
          const shade = 0.65 + lift * 0.7;
          const o = (py * size + px) * 4;
          d[o] = Math.min(255, COLORS[m * 3] * 255 * shade);
          d[o + 1] = Math.min(255, COLORS[m * 3 + 1] * 255 * shade);
          d[o + 2] = Math.min(255, COLORS[m * 3 + 2] * 255 * shade);
          d[o + 3] = 235;
        }
      }
      this.mapImage = img;
    }
    if (this.mapImage) this.mctx.putImageData(this.mapImage, 0, 0);

    const ctx = this.mctx;
    const toPx = (x, z) => [x / scale, z / scale];
    for (const bot of game.bots.bots) {
      if (!bot.alive) continue;
      const [bx, bz] = toPx(bot.body.pos.x, bot.body.pos.z);
      ctx.fillStyle = '#ff5b3d';
      ctx.fillRect(bx - 1.5, bz - 1.5, 3, 3);
    }
    const [px, pz] = toPx(game.player.pos.x, game.player.pos.z);
    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(-game.player.yaw);
    ctx.fillStyle = '#e8f2ff';
    ctx.beginPath();
    ctx.moveTo(0, -4.5); ctx.lineTo(3, 3.5); ctx.lineTo(0, 1.5); ctx.lineTo(-3, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
