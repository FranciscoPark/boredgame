// Shared WebAudio graph: one AudioContext for the whole page (lobby + game).
//   voices -> [pan] -> sfxBus ─┐
//   music  ─────────> musicBus ─┼─> master -> compressor -> destination
import { CityBed } from './music.ts';

const MUTE_KEY = 'cw2050.muted';

export class AudioEngine {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfx!: GainNode;
  wfilter: BiquadFilterNode | null = null;

  /** Weather: low-pass every sound effect (20000 = off). */
  setMuffle(hz: number): void {
    if (!this.ctx || !this.wfilter) return;
    this.wfilter.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.4);
  }
  music!: GainNode;
  noise!: AudioBuffer;
  bed: CityBed | null = null;
  muted = false;
  activeVoices = 0;
  readonly maxVoices = 28;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      /* storage unavailable */
    }
  }

  /** Create / resume the context. Must run inside a user gesture the first time. */
  unlock(): void {
    if (!this.ctx) {
      const AC: typeof AudioContext | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC({ latencyHint: 'interactive' });
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 8;
      comp.ratio.value = 6;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.8;
      this.master.connect(comp).connect(ctx.destination);
      this.sfx = ctx.createGain();
      this.sfx.gain.value = 0.9;
      // weather muffle (fog / snow) sits between the sound effects and the master
      this.wfilter = ctx.createBiquadFilter();
      this.wfilter.type = 'lowpass';
      this.wfilter.frequency.value = 20000;
      this.sfx.connect(this.wfilter).connect(this.master);
      this.music = ctx.createGain();
      this.music.gain.value = 0.22;
      this.music.connect(this.master);
      const len = ctx.sampleRate * 2;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.bed = new CityBed(ctx, this.music, this.noise);
      if (!this.muted) this.bed.start();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  get ready(): boolean {
    return !!this.ctx && this.ctx.state === 'running' && !this.muted;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    try {
      localStorage.setItem(MUTE_KEY, m ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(m ? 0 : 0.8, t, 0.05);
      if (m) this.bed?.stop();
      else this.bed?.start();
    }
  }

  /** Reserve a voice slot for `dur` seconds. Returns false when the voice budget is spent. */
  claim(dur: number, priority = 0): boolean {
    if (!this.ready) return false;
    if (this.activeVoices >= this.maxVoices + priority * 6) return false;
    this.activeVoices++;
    setTimeout(() => {
      this.activeVoices--;
    }, Math.max(30, dur * 1000));
    return true;
  }

  /** Output node for a voice: gain + stereo pan into the sfx bus. Auto-disconnects. */
  out(gain: number, pan: number, dur: number): GainNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = gain;
    if (pan !== 0 && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p).connect(this.sfx);
      setTimeout(() => {
        g.disconnect();
        p.disconnect();
      }, (dur + 0.3) * 1000);
    } else {
      g.connect(this.sfx);
      setTimeout(() => g.disconnect(), (dur + 0.3) * 1000);
    }
    return g;
  }

  /** Looping white-noise source; start it with src.start(t, Math.random() * 1.5). */
  noiseSrc(): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    return s;
  }
}

export const engine = new AudioEngine();

/** UI blips usable from the lobby and HUD (no Sfx instance needed). Unlocks audio on first call. */
export function uiSound(kind: 'click' | 'hover' | 'confirm' | 'error' | 'open' | 'close'): void {
  engine.unlock();
  const ctx = engine.ctx;
  if (!ctx || engine.muted) return;
  const t = ctx.currentTime + 0.005;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.connect(g).connect(engine.sfx);
  const env = (a: number, d: number) => {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  };
  switch (kind) {
    case 'hover':
      o.type = 'square';
      o.frequency.setValueAtTime(1800, t);
      env(0.025, 0.03);
      break;
    case 'click':
      o.type = 'square';
      o.frequency.setValueAtTime(900, t);
      o.frequency.exponentialRampToValueAtTime(1500, t + 0.04);
      env(0.06, 0.06);
      break;
    case 'confirm':
      o.type = 'square';
      o.frequency.setValueAtTime(660, t);
      o.frequency.setValueAtTime(990, t + 0.06);
      o.frequency.setValueAtTime(1320, t + 0.12);
      env(0.07, 0.24);
      break;
    case 'error':
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(220, t);
      o.frequency.setValueAtTime(160, t + 0.09);
      env(0.08, 0.22);
      break;
    case 'open':
      o.type = 'triangle';
      o.frequency.setValueAtTime(400, t);
      o.frequency.exponentialRampToValueAtTime(1200, t + 0.09);
      env(0.08, 0.11);
      break;
    case 'close':
      o.type = 'triangle';
      o.frequency.setValueAtTime(1100, t);
      o.frequency.exponentialRampToValueAtTime(380, t + 0.09);
      env(0.08, 0.11);
      break;
  }
  o.start(t);
  o.stop(t + 0.3);
}
