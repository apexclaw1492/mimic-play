/**
 * AudioEngine — fully procedural sound design (Phase 1: The Living Grid).
 *
 * Every sound is synthesized with the Web Audio API at call time: zero audio
 * files, zero network weight, works offline. The context is created lazily
 * on the first user gesture (browser autoplay policy) and the mute flag
 * persists across sessions.
 */
const MUTE_KEY = 'mimic.audio.muted';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.ambient = null;
    this.muted = localStorage.getItem(MUTE_KEY) === '1';
  }

  /** Idempotent lazy init — call from any user-gesture handler. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
      this.#startAmbient();
    } catch (err) {
      console.warn('[MIMIC:Audio] WebAudio unavailable', err);
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    if (this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  /* ---------------- one-shot voices ---------------- */

  /** Short UI blip (buttons, selections). */
  blip(freq = 880, dur = 0.07, type = 'sine', vol = 0.12) {
    this.#voice((t) => {
      const osc = this.ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      return { node: osc, dur, vol };
    });
  }

  /** Placement thunk: low body + noise tick. */
  thunk() {
    this.#voice((t) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, t);
      osc.frequency.exponentialRampToValueAtTime(55, t + 0.12);
      return { node: osc, dur: 0.16, vol: 0.35 };
    });
    this.#noiseBurst(0.03, 0.08);
  }

  /** Materialization shimmer: rising arpeggio (hologram → asset dissolve). */
  shimmer() {
    [523, 659, 784, 1046, 1318].forEach((f, i) => {
      setTimeout(() => this.blip(f, 0.18, 'triangle', 0.1), i * 70);
    });
  }

  /** Companion chirp (feed / pet — happy response). */
  chirp() {
    this.blip(740, 0.08, 'square', 0.07);
    setTimeout(() => this.blip(988, 0.1, 'square', 0.07), 90);
  }

  /** Refusal buzz (gate denied, invalid action). */
  buzz() {
    this.#voice((t) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(110, t);
      return { node: osc, dur: 0.22, vol: 0.12 };
    });
  }

  /** Deletion sweep: falling pitch. */
  sweepDown() {
    this.#voice((t) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(900, t);
      osc.frequency.exponentialRampToValueAtTime(120, t + 0.3);
      return { node: osc, dur: 0.32, vol: 0.15 };
    });
  }

  /* ---------------- internals ---------------- */

  #voice(build) {
    if (!this.ctx || this.muted) return;
    try {
      const t = this.ctx.currentTime;
      const { node, dur, vol } = build(t);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      node.connect(gain).connect(this.master);
      node.start(t);
      node.stop(t + dur + 0.02);
    } catch { /* a failed blip must never break gameplay */ }
  }

  #noiseBurst(dur, vol) {
    if (!this.ctx || this.muted) return;
    try {
      const t = this.ctx.currentTime;
      const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * dur, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      gain.gain.value = vol;
      src.connect(gain).connect(this.master);
      src.start(t);
    } catch { /* ignore */ }
  }

  /** Very quiet detuned drone — the hum of the simulation core. */
  #startAmbient() {
    try {
      const gain = this.ctx.createGain();
      gain.gain.value = 0.025;
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.value = 0.13;
      lfoGain.gain.value = 0.012;
      lfo.connect(lfoGain).connect(gain.gain);
      for (const f of [55, 55.7, 110.3]) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = f;
        osc.connect(gain);
        osc.start();
      }
      gain.connect(this.master);
      lfo.start();
      this.ambient = gain;
    } catch { /* ambience is optional */ }
  }
}
