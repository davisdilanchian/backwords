// Synthesised sound. No files to ship, no licences to chase.
//
// Every shot is noise through a filter with an envelope; the differences
// between weapons are all in the envelope and the cutoff.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.listener = [0, 0, 0];
    this.enabled = true;
    this.master = null;
  }

  start() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.enabled = false; return; }
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    this.noise = this.makeNoise();
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
  setVolume(v) { if (this.master) this.master.gain.value = v; }

  makeNoise() {
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  gainFor(at) {
    if (!at) return 1;
    const d = Math.hypot(at[0] - this.listener[0], at[1] - this.listener[1], at[2] - this.listener[2]);
    return Math.max(0, Math.min(1, 1 / (1 + d * d * 0.0016)));
  }

  burst({ dur = 0.12, cutoff = 1800, type = 'lowpass', gain = 0.5, sweep = 0, q = 1 }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filt = ctx.createBiquadFilter();
    filt.type = type;
    filt.frequency.setValueAtTime(cutoff, ctx.currentTime);
    filt.Q.value = q;
    if (sweep) filt.frequency.exponentialRampToValueAtTime(Math.max(60, cutoff * sweep), ctx.currentTime + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    src.connect(filt).connect(g).connect(this.master);
    src.start();
    src.stop(ctx.currentTime + dur + 0.02);
  }

  tone({ freq = 440, dur = 0.1, gain = 0.2, type = 'sine', to = null }) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    if (to) o.frequency.exponentialRampToValueAtTime(to, ctx.currentTime + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(ctx.currentTime + dur + 0.02);
  }

  play(name, at = null) {
    if (!this.enabled || !this.ctx) return;
    const v = this.gainFor(at);
    if (v < 0.02) return;
    switch (name) {
      case 'rifle': this.burst({ dur: 0.11, cutoff: 3200, gain: 0.42 * v, sweep: 0.25 }); break;
      case 'shotgun': this.burst({ dur: 0.24, cutoff: 2200, gain: 0.6 * v, sweep: 0.15 }); break;
      case 'launcher': this.burst({ dur: 0.3, cutoff: 900, gain: 0.55 * v, sweep: 0.3 });
        this.tone({ freq: 180, to: 70, dur: 0.3, gain: 0.2 * v, type: 'sawtooth' }); break;
      case 'grenade': this.burst({ dur: 0.08, cutoff: 1200, gain: 0.25 * v }); break;
      case 'breaker': this.burst({ dur: 0.06, cutoff: 5200, gain: 0.2 * v, q: 4 }); break;
      case 'explosion':
        this.burst({ dur: 0.75, cutoff: 1400, gain: 0.75 * v, sweep: 0.08 });
        this.tone({ freq: 90, to: 32, dur: 0.7, gain: 0.5 * v, type: 'sine' }); break;
      case 'impact': this.burst({ dur: 0.05, cutoff: 4200, gain: 0.16 * v, q: 2 }); break;
      case 'bounce': this.tone({ freq: 320, to: 200, dur: 0.06, gain: 0.12 * v, type: 'square' }); break;
      case 'enemy': this.burst({ dur: 0.1, cutoff: 2600, gain: 0.3 * v, sweep: 0.3 }); break;
      case 'kill': this.tone({ freq: 780, to: 1180, dur: 0.12, gain: 0.16, type: 'triangle' }); break;
      case 'hurt': this.tone({ freq: 160, to: 90, dur: 0.18, gain: 0.28, type: 'sawtooth' }); break;
      case 'dry': this.tone({ freq: 900, to: 500, dur: 0.04, gain: 0.1, type: 'square' }); break;
      case 'reload': this.tone({ freq: 420, to: 620, dur: 0.09, gain: 0.12, type: 'square' }); break;
      default: break;
    }
  }
}
