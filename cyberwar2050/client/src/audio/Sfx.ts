// Synthesised game sounds. Every sound is built from oscillators + filtered noise at runtime.
// Spatial: gain falls off over ~500 units from the listener (me, or the camera centre when dead),
// stereo pan follows the horizontal offset.
import type { CreateSfx, EventCtx, RenderState, Sfx } from '../contracts.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import { getProp } from '../../../shared/map.ts';
import { VEHICLES } from '../../../shared/constants.ts';
import { vaultBuildings } from '../../../shared/map.ts';
import { wetGuns, wx } from '../weatherState.ts';
import { updateWeatherAudio } from './weatherAudio.ts';
import type { EmoteKind, VehicleKind } from '../../../shared/types.ts';
import { engine } from './engine.ts';

const RANGE = 500;
const BIG_RANGE = 900;

type Wave = OscillatorType;

interface Spot {
  g: number;
  pan: number;
}

export const createSfx: CreateSfx = () => {
  let lx = 0;
  let ly = 0;
  let haveListener = false;
  const last = new Map<string, number>();

  // persistent loops
  let engineLoop: { o1: OscillatorNode; o2: OscillatorNode; o3: OscillatorNode; f: BiquadFilterNode; g: GainNode; lfo: OscillatorNode; lfoG: GainNode; kind: VehicleKind } | null = null;
  let skidLoop: { src: AudioBufferSourceNode; f: BiquadFilterNode; g: GainNode } | null = null;
  let fireLoop: { src: AudioBufferSourceNode; f: BiquadFilterNode; g: GainNode } | null = null;
  // claw helicopter rotor: chopped low noise + a thump, heard positionally by everyone
  let rotorLoop: { src: AudioBufferSourceNode; f: BiquadFilterNode; g: GainNode; chop: OscillatorNode; chopG: GainNode; pan: StereoPannerNode } | null = null;
  const grenadeZ = new Map<number, number>();
  let recentBooms: number[] = [];

  const now = () => engine.ctx!.currentTime;

  const throttle = (key: string, ms: number): boolean => {
    const t = performance.now();
    const p = last.get(key) ?? -1e9;
    if (t - p < ms) return false;
    last.set(key, t);
    return true;
  };

  const spot = (x: number, y: number, range = RANGE): Spot | null => {
    if (!haveListener) return { g: 1, pan: 0 };
    const dx = x - lx;
    const dy = y - ly;
    const d = Math.hypot(dx, dy);
    if (d > range) return null;
    const f = 1 - d / range;
    return { g: 0.08 + 0.92 * f * f, pan: Math.max(-0.85, Math.min(0.85, dx / 320)) };
  };

  const ME: Spot = { g: 1, pan: 0 };

  // ---------------------------------------------------------------- primitives

  /** Oscillator with a pitch sweep and a percussive envelope. */
  const tone = (
    s: Spot,
    wave: Wave,
    f0: number,
    f1: number,
    dur: number,
    amp: number,
    opts: { at?: number; attack?: number; lp?: number; vib?: number; detune?: number; sweep?: 'exp' | 'lin' } = {},
  ) => {
    const ctx = engine.ctx!;
    const t = now() + (opts.at ?? 0) + 0.003;
    const o = ctx.createOscillator();
    o.type = wave;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) {
      if (opts.sweep === 'lin') o.frequency.linearRampToValueAtTime(f1, t + dur);
      else o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    }
    if (opts.detune) o.detune.value = opts.detune;
    const g = ctx.createGain();
    const att = opts.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + att);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node: AudioNode = o;
    if (opts.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.lp;
      node.connect(f);
      node = f;
    }
    if (opts.vib) {
      const l = ctx.createOscillator();
      l.frequency.value = opts.vib;
      const lg = ctx.createGain();
      lg.gain.value = f0 * 0.04;
      l.connect(lg).connect(o.frequency);
      l.start(t);
      l.stop(t + dur + 0.05);
    }
    node.connect(g).connect(engine.out(s.g, s.pan, (opts.at ?? 0) + dur));
    o.start(t);
    o.stop(t + dur + 0.05);
  };

  /** Filtered noise burst with a filter sweep. */
  const noise = (
    s: Spot,
    type: BiquadFilterType,
    fr0: number,
    fr1: number,
    q: number,
    dur: number,
    amp: number,
    opts: { at?: number; attack?: number } = {},
  ) => {
    const ctx = engine.ctx!;
    const t = now() + (opts.at ?? 0) + 0.003;
    const src = engine.noiseSrc();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(fr0, t);
    if (fr1 !== fr0) f.frequency.exponentialRampToValueAtTime(Math.max(20, fr1), t + dur);
    const g = ctx.createGain();
    const att = opts.attack ?? 0.003;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + att);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(engine.out(s.g, s.pan, (opts.at ?? 0) + dur));
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  };

  /** Inharmonic metallic clank (struck plate). */
  const clank = (s: Spot, base: number, amp: number, dur = 0.35, at = 0) => {
    for (const r of [1, 2.76, 5.4, 8.93]) tone(s, 'square', base * r, base * r * 0.98, dur / Math.sqrt(r), amp / (r * 1.6), { at, lp: 6000 });
    noise(s, 'highpass', 3000, 3000, 0.7, 0.05, amp * 0.6, { at });
  };

  // ---------------------------------------------------------------- sounds

  const S = {
    zap(s: Spot, mine: boolean) {
      if (!engine.claim(0.15)) return;
      const p = mine ? 1 : 0.92 + Math.random() * 0.12;
      tone(s, 'sawtooth', 1500 * p, 180, 0.13, mine ? 0.16 : 0.12, { lp: 5000 });
      tone(s, 'square', 2900 * p, 600, 0.05, 0.05);
      noise(s, 'bandpass', 4000, 1500, 2, 0.04, 0.08);
    },
    npcBolt(s: Spot) {
      if (!engine.claim(0.22)) return;
      tone(s, 'triangle', 720, 140, 0.22, 0.16, { vib: 38 });
      tone(s, 'square', 360, 90, 0.18, 0.05, { lp: 1600 });
    },
    whoosh(s: Spot, pitch = 1) {
      if (!engine.claim(0.25)) return;
      const ctx = engine.ctx!;
      const t = now() + 0.003;
      const src = engine.noiseSrc();
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = 3;
      f.frequency.setValueAtTime(400 * pitch, t);
      f.frequency.exponentialRampToValueAtTime(2600 * pitch, t + 0.09);
      f.frequency.exponentialRampToValueAtTime(700 * pitch, t + 0.22);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.32, t + 0.07);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      src.connect(f).connect(g).connect(engine.out(s.g, s.pan, 0.25));
      src.start(t, Math.random());
      src.stop(t + 0.26);
    },
    thunk(s: Spot, heavy: boolean) {
      if (!engine.claim(0.18)) return;
      tone(s, 'sine', heavy ? 190 : 230, 45, heavy ? 0.2 : 0.12, heavy ? 0.35 : 0.22);
      noise(s, 'lowpass', 2400, 400, 1, 0.06, heavy ? 0.25 : 0.14);
    },
    metalHit(s: Spot) {
      if (!engine.claim(0.25)) return;
      clank(s, 820 + Math.random() * 300, 0.12, 0.25);
    },
    concrete(s: Spot) {
      if (!engine.claim(0.12)) return;
      noise(s, 'bandpass', 900, 300, 1.2, 0.1, 0.22);
      tone(s, 'sine', 120, 60, 0.08, 0.12);
    },
    hurt() {
      if (!engine.claim(0.3, 1)) return;
      tone(ME, 'sine', 140, 50, 0.25, 0.4);
      noise(ME, 'lowpass', 1200, 200, 1, 0.15, 0.25);
      tone(ME, 'square', 90, 60, 0.12, 0.06, { lp: 600 });
    },
    hitmarker() {
      if (!engine.claim(0.06, 1)) return;
      tone(ME, 'square', 2200, 2400, 0.045, 0.05);
      tone(ME, 'sine', 3300, 3300, 0.04, 0.05, { at: 0.012 });
    },
    explosion(s: Spot, r: number) {
      if (!engine.claim(1.6, 2)) return;
      const k = Math.max(0.6, Math.min(1.8, r / 56));
      const tn = performance.now();
      recentBooms = recentBooms.filter((x) => tn - x < 600);
      recentBooms.push(tn);
      const pile = Math.max(0.45, 1 / Math.sqrt(recentBooms.length)); // chains: keep the mix sane
      const a = pile * Math.min(1.2, 0.75 + 0.25 * k);
      // initial crack
      noise(s, 'highpass', 1800, 900, 0.7, 0.08, 0.5 * a);
      // body: wide noise burst falling through a lowpass
      noise(s, 'lowpass', 5200, 140, 0.9, 1.0 * k, 0.9 * a, { attack: 0.006 });
      // sub thump
      tone(s, 'sine', 120, 28, 0.55 * k, 1.0 * a, { attack: 0.006 });
      tone(s, 'triangle', 70, 30, 0.4 * k, 0.4 * a);
      // crackle tail: scattered short pops
      const pops = Math.round(6 + 6 * k);
      for (let i = 0; i < pops; i++) {
        const at = 0.12 + Math.random() * 0.9 * k;
        noise(s, 'bandpass', 1500 + Math.random() * 3000, 1200, 2, 0.02 + Math.random() * 0.03, 0.14 * a * Math.random(), { at });
      }
      if (s.g > 0.6) engine.bed?.duck(0.6, 1.8);
    },
    grenadeThrow(s: Spot) {
      S.whoosh(s, 0.7);
      if (engine.claim(0.05)) tone(s, 'square', 1200, 900, 0.04, 0.04);
    },
    bounce(s: Spot) {
      if (!engine.claim(0.15)) return;
      clank(s, 1500 + Math.random() * 400, 0.07, 0.15);
    },
    crash(s: Spot, speed: number, kind: VehicleKind = 'coupe') {
      if (!engine.claim(0.9, 1)) return;
      // impact weight per kind: the bike clatters light and high, the truck slams deep and long
      const w = kind === 'truck' ? 1.5 : kind === 'bike' ? 0.6 : 1;
      const k = Math.max(0.3, Math.min(1.4, speed / 180)) * w;
      noise(s, 'lowpass', kind === 'bike' ? 5000 : 3000, kind === 'truck' ? 120 : 200, 0.8, 0.45 * k + 0.1, 0.7 * k);
      tone(s, 'sine', kind === 'truck' ? 70 : kind === 'bike' ? 180 : 110, 40, kind === 'truck' ? 0.5 : 0.3, 0.6 * k);
      clank(s, 300 + Math.random() * 120, 0.2 * k, 0.6);
      clank(s, 700 + Math.random() * 200, 0.1 * k, 0.4, 0.05);
      // tinkle of glass
      for (let i = 0; i < 5; i++) tone(s, 'sine', 3000 + Math.random() * 3000, 2800, 0.08, 0.03 * k, { at: 0.05 + Math.random() * 0.3 });
    },
    horn(s: Spot, kind: VehicleKind = 'coupe') {
      if (!engine.claim(0.4)) return;
      if (kind === 'bike') {
        // bike: two quick thin beeps
        tone(s, 'square', 1046, 1040, 0.09, 0.07, { attack: 0.005, lp: 4000 });
        tone(s, 'square', 1046, 1040, 0.09, 0.07, { attack: 0.005, lp: 4000, at: 0.14 });
      } else if (kind === 'truck') {
        // truck: long low air horn
        tone(s, 'sawtooth', 185, 180, 0.9, 0.12, { attack: 0.06, lp: 900 });
        tone(s, 'sawtooth', 233, 228, 0.9, 0.1, { attack: 0.06, lp: 900 });
        tone(s, 'square', 92, 90, 0.9, 0.06, { attack: 0.06, lp: 500 });
      } else {
        tone(s, 'square', 415, 410, 0.42, 0.11, { attack: 0.02, lp: 2200 });
        tone(s, 'square', 523, 518, 0.42, 0.09, { attack: 0.02, lp: 2200 });
        tone(s, 'sawtooth', 207, 205, 0.42, 0.05, { attack: 0.02, lp: 1200 });
      }
    },
    heal(s: Spot) {
      if (!engine.claim(0.3)) return;
      const base = 1320 + Math.random() * 200;
      tone(s, 'sine', base, base * 1.5, 0.25, 0.04, { attack: 0.03, vib: 9 });
      tone(s, 'triangle', base * 2, base * 2, 0.15, 0.02, { at: 0.06 });
    },
    revive(s: Spot) {
      if (!engine.claim(0.9, 1)) return;
      [72, 76, 79, 84, 88].forEach((m, i) => {
        const f = 440 * Math.pow(2, (m - 69) / 12);
        tone(s, 'triangle', f, f, 0.5, 0.12, { at: i * 0.07 });
        tone(s, 'sine', f * 2, f * 2, 0.3, 0.04, { at: i * 0.07 + 0.01 });
      });
    },
    shield(s: Spot) {
      if (!engine.claim(0.2)) return;
      tone(s, 'sine', 1500, 1700, 0.18, 0.1, { vib: 30 });
      tone(s, 'sine', 2250, 2500, 0.12, 0.05);
    },
    downAlarm(s: Spot, me: boolean) {
      if (!engine.claim(0.9, 2)) return;
      const a = me ? 0.14 : 0.08;
      for (let i = 0; i < 3; i++) {
        tone(s, 'square', 880, 880, 0.12, a, { at: i * 0.24, lp: 3000 });
        tone(s, 'square', 587, 587, 0.12, a, { at: i * 0.24 + 0.12, lp: 3000 });
      }
      if (me) tone(ME, 'sine', 180, 40, 0.8, 0.4);
    },
    killStinger() {
      if (!engine.claim(0.7, 2)) return;
      [57, 64, 69, 76].forEach((m, i) => {
        const f = 440 * Math.pow(2, (m - 69) / 12);
        tone(ME, 'sawtooth', f, f, 0.5, 0.06, { at: i * 0.045, lp: 3200 });
      });
      tone(ME, 'square', 1760, 1760, 0.18, 0.035, { at: 0.18 });
      noise(ME, 'highpass', 6000, 6000, 0.7, 0.2, 0.05);
    },
    death() {
      if (!engine.claim(1.4, 2)) return;
      tone(ME, 'sawtooth', 330, 55, 1.2, 0.12, { lp: 1200 });
      tone(ME, 'sawtooth', 333, 56, 1.2, 0.1, { lp: 1200, detune: 12 });
      tone(ME, 'sine', 90, 30, 1, 0.4);
    },
    smallKill(s: Spot) {
      if (!engine.claim(0.3)) return;
      tone(s, 'square', 660, 330, 0.18, 0.05, { lp: 2500 });
    },
    robotBreak(s: Spot, big: boolean) {
      if (!engine.claim(0.6)) return;
      tone(s, 'sawtooth', big ? 600 : 900, 60, 0.45, 0.12, { lp: 2400 });
      noise(s, 'bandpass', 2500, 600, 1.5, 0.3, 0.2);
      clank(s, big ? 260 : 520, 0.12, 0.4, 0.03);
      for (let i = 0; i < 4; i++) noise(s, 'highpass', 5000, 5000, 1, 0.02, 0.1, { at: 0.05 + Math.random() * 0.3 });
    },
    respawn(s: Spot) {
      if (!engine.claim(0.8, 1)) return;
      tone(s, 'sine', 180, 1400, 0.6, 0.12, { attack: 0.05 });
      tone(s, 'triangle', 360, 2800, 0.6, 0.05, { attack: 0.05 });
      noise(s, 'bandpass', 300, 5000, 4, 0.6, 0.08, { attack: 0.2 });
    },
    door(s: Spot, open: boolean, kind: VehicleKind = 'coupe') {
      if (!engine.claim(0.15)) return;
      if (kind === 'bike') {
        // bike: kickstand clink + seat creak, no door
        clank(s, 2200, 0.05, 0.12);
        tone(s, 'triangle', open ? 600 : 500, 300, 0.06, 0.04);
        return;
      }
      if (kind === 'truck') {
        // truck: heavy cab door slam with a deep thud
        tone(s, 'square', open ? 95 : 80, 40, 0.16, 0.16, { lp: 500 });
        noise(s, 'lowpass', 900, 150, 1, 0.12, 0.22);
        clank(s, 420, 0.1, 0.3, 0.04);
        return;
      }
      // coupe: soft electric gull-wing hiss + click
      noise(s, 'bandpass', 2500, 1800, 3, 0.18, 0.05);
      tone(s, 'square', open ? 160 : 130, 70, 0.08, 0.08, { lp: 800 });
    },
    glass(s: Spot) {
      if (!engine.claim(0.6)) return;
      noise(s, 'highpass', 4000, 6000, 0.8, 0.25, 0.35);
      for (let i = 0; i < 9; i++) {
        const f = 2500 + Math.random() * 5000;
        tone(s, 'sine', f, f * 0.97, 0.06 + Math.random() * 0.12, 0.05, { at: Math.random() * 0.35 });
      }
    },
    metalBreak(s: Spot) {
      if (!engine.claim(0.6)) return;
      clank(s, 240 + Math.random() * 80, 0.22, 0.6);
      clank(s, 610 + Math.random() * 120, 0.12, 0.4, 0.07);
      noise(s, 'lowpass', 2000, 300, 1, 0.2, 0.25);
    },
    woodBreak(s: Spot) {
      if (!engine.claim(0.4)) return;
      noise(s, 'bandpass', 1200, 500, 1.5, 0.18, 0.4);
      for (let i = 0; i < 4; i++) noise(s, 'bandpass', 800 + Math.random() * 1500, 600, 3, 0.03, 0.2, { at: Math.random() * 0.15 });
      tone(s, 'sine', 160, 80, 0.1, 0.15);
    },
    electric(s: Spot) {
      if (!engine.claim(0.5)) return;
      tone(s, 'sawtooth', 120, 120, 0.4, 0.12, { vib: 50, lp: 3000 });
      for (let i = 0; i < 6; i++) noise(s, 'highpass', 3000, 3000, 1, 0.025, 0.2, { at: Math.random() * 0.35 });
    },
    water(s: Spot) {
      if (!engine.claim(1.5)) return;
      noise(s, 'bandpass', 2500, 1800, 0.6, 1.4, 0.12, { attack: 0.05 });
    },
    rumble(s: Spot, big: boolean) {
      if (!engine.claim(big ? 3 : 1, 2)) return;
      const d = big ? 2.8 : 1;
      noise(s, 'lowpass', big ? 700 : 500, 60, 0.7, d, big ? 0.9 : 0.4, { attack: 0.08 });
      tone(s, 'sine', 55, 28, d, big ? 0.6 : 0.25, { attack: 0.1 });
      for (let i = 0; i < (big ? 14 : 4); i++) {
        noise(s, 'bandpass', 600 + Math.random() * 1600, 400, 2, 0.05 + Math.random() * 0.1, 0.18, { at: Math.random() * d * 0.8 });
      }
      if (big) engine.bed?.duck(0.8, 3.5);
    },
    ignite(s: Spot) {
      if (!engine.claim(0.6)) return;
      noise(s, 'lowpass', 300, 3000, 1, 0.55, 0.35, { attack: 0.2 });
      tone(s, 'sine', 70, 50, 0.5, 0.2, { attack: 0.2 });
    },
    joinBlip() {
      if (!engine.claim(0.2)) return;
      tone(ME, 'square', 880, 880, 0.06, 0.04, { lp: 3000 });
      tone(ME, 'square', 1320, 1320, 0.08, 0.04, { at: 0.07, lp: 3000 });
    },
    leaveBlip() {
      if (!engine.claim(0.2)) return;
      tone(ME, 'square', 1320, 1320, 0.06, 0.04, { lp: 3000 });
      tone(ME, 'square', 660, 660, 0.08, 0.04, { at: 0.07, lp: 3000 });
    },
    resetSweep() {
      if (!engine.claim(1.5, 2)) return;
      tone(ME, 'sawtooth', 60, 900, 1.2, 0.1, { lp: 3000, sweep: 'exp' });
      noise(ME, 'bandpass', 200, 6000, 2, 1.2, 0.15, { attack: 0.5 });
      tone(ME, 'triangle', 880, 880, 0.6, 0.08, { at: 1.1 });
    },
    shotgun(s: Spot) {
      if (!engine.claim(0.4, 1)) return;
      noise(s, 'lowpass', 4200, 260, 0.8, 0.38, 0.55);
      tone(s, 'sine', 140, 38, 0.3, 0.5);
      tone(s, 'square', 90, 40, 0.12, 0.12, { lp: 900 });
      noise(s, 'highpass', 2500, 2500, 0.7, 0.04, 0.3);
      // pump rack
      noise(s, 'bandpass', 1800, 1200, 4, 0.05, 0.12, { at: 0.32 });
      noise(s, 'bandpass', 2400, 1600, 4, 0.05, 0.1, { at: 0.42 });
    },
    smg(s: Spot) {
      if (!engine.claim(0.06)) return;
      const p = 0.9 + Math.random() * 0.2;
      tone(s, 'square', 1100 * p, 260, 0.045, 0.09, { lp: 4000 });
      noise(s, 'bandpass', 3200 * p, 1400, 3, 0.035, 0.14);
    },
    rocket(s: Spot) {
      if (!engine.claim(0.7, 1)) return;
      tone(s, 'sine', 160, 50, 0.18, 0.4); // launch thump
      noise(s, 'bandpass', 260, 2200, 2.5, 0.65, 0.4, { attack: 0.12 }); // whoosh
      noise(s, 'lowpass', 900, 300, 0.7, 0.7, 0.18, { attack: 0.05 });
      tone(s, 'sawtooth', 95, 140, 0.6, 0.06, { lp: 700, sweep: 'lin' });
    },
    coin(s: Spot, big: boolean) {
      if (!engine.claim(0.4)) return;
      tone(s, 'square', 988, 988, 0.08, 0.08, { lp: 5000 });
      tone(s, 'square', 1319, 1319, 0.3, 0.08, { at: 0.07, lp: 5000 });
      if (big) tone(s, 'square', 1976, 1976, 0.3, 0.05, { at: 0.15, lp: 6000 });
      tone(s, 'triangle', 2637, 2637, 0.2, 0.03, { at: 0.07 });
    },
    healTone(s: Spot) {
      if (!engine.claim(0.8)) return;
      [523, 659, 784, 1047].forEach((f, i) => tone(s, 'sine', f, f, 0.45, 0.1, { at: i * 0.06, attack: 0.03 }));
      tone(s, 'triangle', 1047, 1568, 0.6, 0.04, { at: 0.2, attack: 0.08, sweep: 'lin' });
    },
    weaponGet(s: Spot) {
      if (!engine.claim(0.6)) return;
      clank(s, 220, 0.18, 0.25);
      noise(s, 'bandpass', 1500, 900, 4, 0.06, 0.15, { at: 0.12 });
      tone(s, 'triangle', 784, 784, 0.25, 0.08, { at: 0.18 });
      tone(s, 'triangle', 1175, 1175, 0.35, 0.08, { at: 0.26 });
    },
    powerGet(s: Spot) {
      if (!engine.claim(0.6)) return;
      tone(s, 'sawtooth', 300, 1400, 0.35, 0.07, { lp: 3500 });
      [880, 1109, 1319].forEach((f, i) => tone(s, 'square', f, f, 0.16, 0.05, { at: 0.08 + i * 0.07, lp: 5000 }));
    },
    streak(n: number, mine: boolean) {
      if (!engine.claim(1, 2)) return;
      const amp = mine ? 0.11 : 0.05;
      const base = 220 * Math.pow(2, Math.min(6, Math.max(0, n - 2)) / 12);
      [1, 1.26, 1.5, 2].forEach((r, i) => tone(ME, 'sawtooth', base * r, base * r, 0.22, amp, { at: i * 0.07, lp: 2600 }));
      tone(ME, 'sawtooth', base * 2, base * 4, 0.5, amp * 0.8, { at: 0.28, lp: 4000 });
      noise(ME, 'highpass', 4000, 9000, 0.7, 0.5, amp * 0.6, { at: 0.28, attack: 0.2 });
    },
    emote(s: Spot, kind: EmoteKind) {
      if (!engine.claim(0.6)) return;
      if (kind === 'wave') {
        // friendly two-note "hi!"
        tone(s, 'triangle', 660, 660, 0.12, 0.08);
        tone(s, 'triangle', 990, 990, 0.18, 0.08, { at: 0.1 });
      } else if (kind === 'dance') {
        // bouncy arpeggio over a bass thump
        [523, 659, 784, 659, 1047].forEach((f, i) => tone(s, 'square', f, f, 0.1, 0.045, { at: i * 0.09, lp: 3500 }));
        tone(s, 'sine', 110, 55, 0.18, 0.12);
        tone(s, 'sine', 110, 55, 0.18, 0.12, { at: 0.36 });
      } else if (kind === 'taunt') {
        // nasal "nyah-nyah" laugh
        [0, 0.14, 0.28].forEach((at, i) => tone(s, 'sawtooth', i === 1 ? 520 : 620, i === 1 ? 420 : 500, 0.11, 0.06, { at, lp: 1800 }));
      } else {
        // flex: low power chord swelling up
        tone(s, 'sawtooth', 98, 196, 0.35, 0.08, { lp: 900, attack: 0.05 });
        tone(s, 'sawtooth', 147, 294, 0.35, 0.05, { lp: 900, attack: 0.05 });
        noise(s, 'bandpass', 600, 2000, 2, 0.25, 0.04, { at: 0.05 });
      }
    },
    tauntMark(s: Spot) {
      if (!engine.claim(0.6)) return;
      // trombone "wah-wah"
      tone(s, 'sawtooth', 311, 294, 0.22, 0.07, { lp: 1400 });
      tone(s, 'sawtooth', 294, 277, 0.22, 0.07, { at: 0.24, lp: 1400 });
      tone(s, 'sawtooth', 277, 220, 0.5, 0.07, { at: 0.48, lp: 1200 });
    },
    /** The crown changed hands: a short brass fanfare (rising for me, falling when I lost it). */
    leadChange(mine: boolean, lost: boolean) {
      if (!engine.claim(1.2, 2)) return;
      const notes = lost ? [784, 659, 523] : [523, 659, 784, 1046];
      notes.forEach((f, i) => {
        tone(ME, 'sawtooth', f, f, 0.2, mine || lost ? 0.09 : 0.06, { at: i * 0.11, lp: 2400, attack: 0.01 });
        tone(ME, 'square', f / 2, f / 2, 0.2, 0.03, { at: i * 0.11, lp: 1200 });
      });
    },
    /** Crown knocked off: a metallic ping and a clatter. */
    crownDrop(s: Spot) {
      if (!engine.claim(0.4)) return;
      clank(s, 1400, 0.2, 0.18);
      clank(s, 900, 0.16, 0.12);
    },
    /** Wet gun: a dry click and a hiss of steam. */
    misfire(s: Spot) {
      if (!engine.claim(0.15)) return;
      tone(s, 'square', 2600, 1800, 0.03, 0.09, { lp: 6000 });
      tone(s, 'square', 900, 700, 0.025, 0.05, { at: 0.035 });
      noise(s, 'highpass', 5000, 3000, 0.7, 0.35, 0.05, { at: 0.04, attack: 0.02 });
    },
    /** Lightning telegraph: static crackle at the spot. */
    crackle(s: Spot) {
      if (!engine.claim(0.4)) return;
      for (let i = 0; i < 7; i++) noise(s, 'bandpass', 3000 + Math.random() * 3000, 2000, 4, 0.04, 0.08, { at: i * 0.15 + Math.random() * 0.08 });
    },
    /** The bolt: a sharp crack now; thunder rolls in later the further away it is. */
    thunder(s: Spot, delay: number) {
      if (!engine.claim(1.5, 3)) return;
      noise(s, 'highpass', 6000, 1500, 0.7, 0.18, 0.35, {});
      noise(ME, 'lowpass', 900, 60, 0.8, 2.6, 0.32 * Math.max(0.35, s.g), { at: delay, attack: 0.05 });
      noise(ME, 'lowpass', 300, 40, 0.8, 3.2, 0.28 * Math.max(0.35, s.g), { at: delay + 0.25, attack: 0.3 });
    },
    alarm() {
      if (!engine.claim(2.2, 3)) return;
      for (let i = 0; i < 4; i++) {
        tone(ME, 'square', 880, 880, 0.22, 0.07, { at: i * 0.5, lp: 3000, attack: 0.01 });
        tone(ME, 'square', 660, 660, 0.22, 0.07, { at: i * 0.5 + 0.25, lp: 3000, attack: 0.01 });
      }
      tone(ME, 'sawtooth', 55, 55, 2, 0.08, { lp: 400, attack: 0.1 });
    },
  };

  // ---------------------------------------------------------------- loops

  /** Engine voices per kind: bike = buzzy two-stroke, coupe = smooth turbine hum, truck = low diesel. */
  const ENGINE = {
    bike: { types: ['sawtooth', 'square', 'sawtooth'] as OscillatorType[], filter: 'bandpass' as BiquadFilterType, q: 2.5, base: 92, span: 3.4, gears: 6, tau: 0.03, lfo: 32, lfoDepth: 0.45, vol: 0.09 },
    coupe: { types: ['sine', 'triangle', 'sine'] as OscillatorType[], filter: 'lowpass' as BiquadFilterType, q: 1.5, base: 58, span: 2.6, gears: 0, tau: 0.12, lfo: 6, lfoDepth: 0.08, vol: 0.12 },
    truck: { types: ['sawtooth', 'square', 'sawtooth'] as OscillatorType[], filter: 'lowpass' as BiquadFilterType, q: 6, base: 27, span: 1.7, gears: 3, tau: 0.35, lfo: 11, lfoDepth: 0.55, vol: 0.16 },
  } as const;

  const startEngine = (kind: VehicleKind) => {
    const ctx = engine.ctx!;
    const t = now();
    const P = ENGINE[kind];
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const o3 = ctx.createOscillator();
    o1.type = P.types[0];
    o2.type = P.types[1];
    o3.type = P.types[2];
    const f = ctx.createBiquadFilter();
    f.type = P.filter;
    f.Q.value = P.q;
    f.frequency.value = 400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(P.vol, t + 0.3);
    const o2g = ctx.createGain();
    o2g.gain.value = kind === 'coupe' ? 0.25 : 0.5;
    const o3g = ctx.createGain();
    o3g.gain.value = kind === 'coupe' ? 0.05 : 1; // coupe: o3 is a faint high turbine whine
    o1.connect(f);
    o2.connect(o2g).connect(f);
    o3.connect(o3g).connect(kind === 'coupe' ? f : g);
    // amplitude flutter: two-stroke putter (bike), diesel clatter (truck), barely any for the coupe
    const lfo = ctx.createOscillator();
    lfo.type = kind === 'truck' ? 'square' : 'sine';
    lfo.frequency.value = P.lfo;
    const lfoG = ctx.createGain();
    lfoG.gain.value = P.vol * P.lfoDepth;
    lfo.connect(lfoG).connect(g.gain);
    f.connect(g).connect(engine.sfx);
    for (const o of [o1, o2, o3, lfo]) o.start(t);
    engineLoop = { o1, o2, o3, f, g, lfo, lfoG, kind };
  };

  const stopEngine = () => {
    if (!engineLoop || !engine.ctx) return;
    const { o1, o2, o3, g, lfo } = engineLoop;
    const t = now();
    g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(0, t, 0.08);
    for (const o of [o1, o2, o3, lfo]) o.stop(t + 0.5);
    setTimeout(() => g.disconnect(), 700);
    engineLoop = null;
  };

  const noiseLoop = (type: BiquadFilterType, freq: number, q: number) => {
    const ctx = engine.ctx!;
    const src = engine.noiseSrc();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(engine.sfx);
    src.start();
    return { src, f, g };
  };

  // ---------------------------------------------------------------- api

  const onEvent = (ev: GameEvent, ctx: EventCtx) => {
    if (!engine.ready) return;
    const me = ctx.myId;
    switch (ev.t) {
      case 'shot': {
        const special = ev.weapon === 'shotgun' || ev.weapon === 'smg' || ev.weapon === 'rocket';
        if (ev.by === me && !special && !wetGuns()) return; // blaster plays instantly via localShot (not in the rain: it may misfire)
        const s = ev.by === me ? ME : spot(ev.x, ev.y, ev.weapon === 'smg' ? RANGE : BIG_RANGE);
        if (!s) return;
        if (ev.weapon === 'shotgun') {
          if (throttle('shotgun' + String(ev.by), 120)) S.shotgun(s);
        } else if (ev.weapon === 'smg') {
          if (throttle('smg' + String(ev.by), 30)) S.smg(s);
        } else if (ev.weapon === 'rocket') {
          if (throttle('rocket' + String(ev.by), 150)) S.rocket(s);
        } else if (ev.weapon === 'npcBolt') {
          if (throttle('npcBolt', 40)) S.npcBolt(s);
        } else if (throttle('zap', 30)) S.zap(s, false);
        return;
      }
      case 'swing': {
        if (ev.by === me) return;
        const s = spot(ev.x, ev.y);
        if (s) S.whoosh(s, typeof ev.by === 'number' ? 0.6 : 1);
        return;
      }
      case 'throw': {
        if (ev.by === me) {
          S.grenadeThrow(ME);
          return;
        }
        const s = spot(ev.x, ev.y);
        if (s) S.grenadeThrow(s);
        return;
      }
      case 'hit': {
        if (ev.by === me && ev.by !== '' && ev.kind !== 'building' && ev.kind !== 'prop' && throttle('hitmarker', 50)) S.hitmarker();
        if (ev.target === me && ev.kind === 'player') {
          if (throttle('hurt', 90)) S.hurt();
          return;
        }
        const s = spot(ev.x, ev.y);
        if (!s || !throttle('hit:' + ev.kind, 35)) return;
        const heavy = ev.cause === 'blade' || ev.dmg >= 25;
        if (ev.kind === 'player') S.thunk(s, heavy);
        else if (ev.kind === 'npc') {
          S.metalHit(s);
          if (heavy) S.thunk(s, true);
        } else if (ev.kind === 'vehicle') S.metalHit(s);
        else if (ev.kind === 'building') S.concrete(s);
        else {
          const prop = typeof ev.target === 'number' ? getProp(ctx.map, ev.target) : undefined;
          if (prop && (prop.kind === 'tree' || prop.kind === 'bench' || prop.kind === 'crate')) S.woodBreak({ g: s.g * 0.4, pan: s.pan });
          else S.metalHit(s);
        }
        return;
      }
      case 'heal': {
        if (!throttle('heal', 260)) return;
        const s = ev.by === me || ev.target === me ? ME : spot(ev.x, ev.y);
        if (s) S.heal(ev.by === me || ev.target === me ? { g: 0.7, pan: 0 } : s);
        return;
      }
      case 'blocked': {
        const s = ev.target === me ? ME : spot(ev.x, ev.y);
        if (s && throttle('shield', 80)) S.shield(s);
        return;
      }
      case 'down': {
        const mine = ev.victim === me;
        const s = mine ? ME : spot(ev.x, ev.y, 700);
        if (s) S.downAlarm(s, mine);
        return;
      }
      case 'kill': {
        if (ev.victim === me) S.death();
        else if (ev.by === me) S.killStinger();
        else {
          const s = spot(ev.x, ev.y);
          if (s) S.smallKill(s);
        }
        return;
      }
      case 'npcKill': {
        const s = spot(ev.x, ev.y);
        if (s) S.robotBreak(s, ev.kind === 'enforcer');
        if (ev.by === me && throttle('npcStinger', 120)) S.smallKill(ME);
        return;
      }
      case 'revive': {
        const s = ev.by === me || ev.target === me ? ME : spot(ev.x, ev.y);
        if (s) S.revive(s);
        return;
      }
      case 'respawn': {
        const s = ev.id === me ? ME : spot(ev.x, ev.y);
        if (s) S.respawn(s);
        return;
      }
      case 'enter':
      case 'exit': {
        const p = ctx.posOf(ev.vid);
        const s = ev.pid === me ? ME : p ? spot(p.x, p.y, 250) : null;
        const dk = ctx.rs.vehicles.find((q) => q.id === ev.vid)?.kind ?? 'coupe';
        if (s) S.door(s, ev.t === 'enter', dk);
        return;
      }
      case 'crash': {
        const mine = ctx.rs.me?.vehicle === ev.vid;
        const s = mine ? ME : spot(ev.x, ev.y);
        if (s && throttle('crash:' + ev.vid, 150)) S.crash(s, ev.speed, ctx.rs.vehicles.find((q) => q.id === ev.vid)?.kind ?? 'coupe');
        return;
      }
      case 'runover': {
        const s = spot(ev.x, ev.y);
        if (s) {
          S.thunk(s, true);
          if (typeof ev.target === 'number') S.metalHit(s);
        }
        return;
      }
      case 'horn': {
        const s = spot(ev.x, ev.y, 700);
        if (s && throttle('horn:' + ev.vid, 300)) S.horn(s, ctx.rs.vehicles.find((q) => q.id === ev.vid)?.kind ?? 'coupe');
        return;
      }
      case 'vehicleBurning': {
        const s = spot(ev.x, ev.y);
        if (s) S.ignite(s);
        return;
      }
      case 'vehicleDestroyed': {
        const s = spot(ev.x, ev.y, BIG_RANGE);
        if (s) S.metalBreak({ g: s.g * 0.8, pan: s.pan });
        return;
      }
      case 'explosion': {
        const s = spot(ev.x, ev.y, BIG_RANGE);
        if (s && throttle('boom', 45)) S.explosion(s, ev.r);
        return;
      }
      case 'propDestroyed': {
        const s = spot(ev.x, ev.y);
        if (!s) return;
        const kind = getProp(ctx.map, ev.id)?.kind;
        switch (kind) {
          case 'lamp':
          case 'vending':
          case 'kiosk':
            S.glass(s);
            if (kind !== 'lamp') S.metalBreak({ g: s.g * 0.6, pan: s.pan });
            else S.electric({ g: s.g * 0.5, pan: s.pan });
            break;
          case 'tree':
          case 'bench':
          case 'crate':
            S.woodBreak(s);
            break;
          case 'transformer':
            S.electric(s);
            S.metalBreak(s);
            break;
          case 'hydrant':
            S.metalBreak(s);
            S.water(s);
            break;
          default:
            S.metalBreak(s);
        }
        return;
      }
      case 'buildingStage': {
        if (ev.stage >= 3) return;
        const s = spot(ev.x, ev.y, 700);
        if (s) S.rumble(s, false);
        return;
      }
      case 'buildingDestroyed': {
        const s = spot(ev.x, ev.y, 1400);
        if (s) S.rumble(s, true);
        return;
      }
      case 'join':
        if (ev.id !== me) S.joinBlip();
        return;
      case 'leave':
        S.leaveBlip();
        return;
      case 'mapReset':
        S.resetSweep();
        return;
      case 'pickup': {
        const s = ev.by === me ? ME : spot(ev.x, ev.y);
        if (!s) return;
        if (ev.kind === 'coin') S.coin(s, (ev.value ?? 0) >= 50);
        else if (ev.kind === 'med') S.healTone(s);
        else if (ev.kind === 'shotgun' || ev.kind === 'smg' || ev.kind === 'rocket' || ev.kind === 'capsule') S.weaponGet(s);
        else S.powerGet(s);
        return;
      }
      case 'streak':
        if (ev.n >= 2 && throttle('streak', 300)) S.streak(ev.n, ev.id === me);
        return;
      case 'lastMinute':
        S.alarm();
        return;
      case 'score': {
        if (ev.reason !== 'bountyKill') return;
        const s = spot(ev.x, ev.y, 900);
        if (s) S.crownDrop(s);
        return;
      }
      case 'zone':
        if (ev.phase === 'warn') S.alarm();
        else S.rumble(ME, true);
        return;
      case 'misfire': {
        const s = ev.by === me ? ME : spot(ev.x, ev.y);
        if (s) S.misfire(s);
        return;
      }
      case 'lightning': {
        if (ev.phase === 'warn') {
          const s = spot(ev.x, ev.y, 700);
          if (s) S.crackle(s);
        } else {
          const d = Math.hypot(ev.x - lx, ev.y - ly);
          S.thunder(spot(ev.x, ev.y, 2400) ?? { g: 0.08, pan: 0 }, Math.min(2.5, d / 420));
        }
        return;
      }
      case 'leadChange':
        S.leadChange(ev.id === me, ev.prev === me);
        return;
      case 'heli': {
        const s = ev.by === me ? ME : spot(ev.x, ev.y, 700);
        if (!s) return;
        if (ev.phase === 'grab') S.weaponGet(s);
        else if (ev.phase === 'drop' || ev.phase === 'breakFree') noise(s, 'bandpass', 900, 300, 2, 0.35, 0.12);
        else if (ev.phase === 'miss') tone(s, 'square', 300, 200, 0.12, 0.06, { lp: 1500 });
        else if (ev.phase === 'land') S.rumble(s, ev.kind === 'vehicle');
        else if (ev.phase === 'crash') S.alarm();
        else if (ev.phase === 'board' || ev.phase === 'spawn') S.powerGet(s);
        return;
      }
      case 'rampage':
        if (ev.phase === 'start') S.streak(6, ev.id === me);
        else if (ev.phase === 'end' && (ev.by === me || ev.id === me)) S.weaponGet(ME);
        return;
      case 'matchEnd':
        sfx.fanfare();
        return;
      case 'capsuleIncoming':
        S.alarm();
        return;
      case 'vaultStart': {
        const s = ev.by === me ? ME : spot(ev.x, ev.y, 600);
        if (s && throttle('vault' + ev.id, 400)) S.alarm();
        return;
      }
      case 'vaultOpen': {
        const s = ev.by === me ? ME : spot(ev.x, ev.y, 600);
        if (s) S.weaponGet(s);
        return;
      }
      case 'emote': {
        const s = ev.id === me ? ME : spot(ev.x, ev.y);
        if (s && throttle('emote' + ev.id, 250)) S.emote(s, ev.kind);
        return;
      }
      case 'tauntMark': {
        const s = ev.id === me || ev.victim === me ? ME : spot(ev.x, ev.y);
        if (s) S.tauntMark(s);
        return;
      }
      case 'disaster':
        if (ev.phase !== 'end') S.alarm();
        return;
      default:
        return;
    }
  };

  // ---------------------------------------------------------------- rampage drive layer
  // While *I* am on a rampage: a pumping saw bass under everything (two oscillators, one LFO; created on
  // start, faded and stopped on end). Driven from update() so it always matches the real state.
  let drive: { oscs: OscillatorNode[]; out: GainNode } | null = null;
  const setDrive = (on: boolean) => {
    const ac = engine.ctx;
    if (!ac) return;
    if (on && !drive) {
      const out = ac.createGain();
      out.gain.value = 0;
      out.gain.setTargetAtTime(0.09, ac.currentTime, 0.15);
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 520;
      const pump = ac.createGain(); // pumped 0.1..1 at 4 Hz (8ths at 120 bpm)
      pump.gain.value = 0.55;
      const lfo = ac.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = 4;
      const depth = ac.createGain();
      depth.gain.value = 0.45;
      lfo.connect(depth).connect(pump.gain);
      const bass = ac.createOscillator();
      bass.type = 'sawtooth';
      bass.frequency.value = 55;
      const fifth = ac.createOscillator();
      fifth.type = 'square';
      fifth.frequency.value = 82.4;
      const fg = ac.createGain();
      fg.gain.value = 0.35;
      bass.connect(lp);
      fifth.connect(fg).connect(lp);
      lp.connect(pump).connect(out).connect(engine.sfx);
      for (const o of [lfo, bass, fifth]) o.start();
      drive = { oscs: [lfo, bass, fifth], out };
    } else if (!on && drive) {
      const d = drive;
      drive = null;
      d.out.gain.setTargetAtTime(0, ac.currentTime, 0.12);
      for (const o of d.oscs) o.stop(ac.currentTime + 0.6);
    }
  };

  const update = (rs: RenderState, ctx: EventCtx) => {
    const me = rs.me;
    if (engine.ready) setDrive(!!me && me.life !== 'dead' && (me.rampage ?? 0) > 0);
    if (me && me.life !== 'dead') {
      lx = me.x;
      ly = me.y;
      haveListener = true;
    } else if (ctx.camera && ctx.camera.worldView.width > 0) {
      lx = ctx.camera.worldView.centerX;
      ly = ctx.camera.worldView.centerY;
      haveListener = true;
    }
    if (!engine.ctx) return;
    if (!engine.ready) {
      if (engineLoop) stopEngine();
      return;
    }
    const t = now();
    // weather ambience: rain dulls under cover (in a car, inside a vault building)
    {
      const inVault = !!me && me.vehicle === 0 && !!ctx.map && vaultBuildings(ctx.map).some((b) => me.x > b.x && me.x < b.x + b.w && me.y > b.y && me.y < b.y + b.h);
      updateWeatherAudio(wx.info.kind, !!me && (me.vehicle !== 0 || inVault));
    }

    // my vehicle engine
    const v = me && me.vehicle ? rs.vehicles.find((q) => q.id === me.vehicle) : undefined;
    if (v && v.cond !== 'wreck') {
      if (engineLoop && engineLoop.kind !== v.kind) stopEngine();
      if (!engineLoop) startEngine(v.kind);
      const spec = VEHICLES[v.kind];
      const P = ENGINE[v.kind];
      const speed = Math.hypot(v.vx, v.vy);
      const r = Math.min(1.2, speed / spec.maxSpeed);
      // rev: bike screams through 6 short gears, truck lugs through 3, coupe is a seamless turbine
      let rpm: number;
      if (P.gears > 0) {
        const gpos = r * P.gears;
        const inGear = gpos - Math.floor(Math.min(gpos, P.gears - 0.001));
        rpm = 0.2 + 0.8 * (Math.floor(gpos) === 0 ? gpos : 0.4 + 0.6 * inGear);
      } else rpm = 0.15 + 0.85 * r;
      const f = P.base * (1 + rpm * P.span);
      const L = engineLoop!;
      const tau = P.tau; // rev response: bike instant, truck slow
      if (v.kind === 'bike') {
        L.o1.frequency.setTargetAtTime(f, t, tau);
        L.o2.frequency.setTargetAtTime(f * 1.07, t, tau); // detuned: the buzzy beat of a two-stroke
        L.o3.frequency.setTargetAtTime(f * 2, t, tau);
        L.f.frequency.setTargetAtTime(900 + rpm * 3600, t, tau);
        L.lfo.frequency.setTargetAtTime(P.lfo + rpm * 40, t, tau);
      } else if (v.kind === 'truck') {
        L.o1.frequency.setTargetAtTime(f, t, tau);
        L.o2.frequency.setTargetAtTime(f * 0.5, t, tau);
        L.o3.frequency.setTargetAtTime(f * 0.75, t, tau);
        L.f.frequency.setTargetAtTime(160 + rpm * 520, t, tau);
        L.lfo.frequency.setTargetAtTime(P.lfo + rpm * 10, t, tau);
      } else {
        L.o1.frequency.setTargetAtTime(f, t, tau);
        L.o2.frequency.setTargetAtTime(f * 2, t, tau);
        L.o3.frequency.setTargetAtTime(f * 9, t, tau); // turbine whine
        L.f.frequency.setTargetAtTime(700 + rpm * 2600, t, tau);
      }
      const burning = v.cond === 'burning';
      const vol = P.vol * (0.6 + 0.6 * r) * (burning ? 0.7 : 1);
      L.g.gain.setTargetAtTime(vol, t, 0.08);
      L.lfoG.gain.setTargetAtTime(vol * P.lfoDepth, t, 0.08);
    } else if (engineLoop) stopEngine();

    // tyre screech: loudest skidding vehicle nearby
    let skid = 0;
    let skidKind: VehicleKind = 'coupe';
    let fire = 0;
    for (const q of rs.vehicles) {
      if (q.skid) {
        const sp = Math.hypot(q.vx, q.vy);
        if (sp > 40) {
          const s = me && q.id === me.vehicle ? ME : spot(q.x, q.y, 400);
          const sg = s ? s.g * Math.min(1, sp / 160) : 0;
          if (sg > skid) {
            skid = sg;
            skidKind = q.kind;
          }
        }
      }
      if (q.cond === 'burning') {
        const s = spot(q.x, q.y, 300);
        if (s) fire = Math.max(fire, s.g);
      }
    }
    if (skid > 0.01 && !skidLoop) skidLoop = noiseLoop('bandpass', 1400, 6);
    if (skidLoop) {
      skidLoop.g.gain.setTargetAtTime(skid * 0.18, t, 0.04);
      const sb = skidKind === 'truck' ? 650 : skidKind === 'bike' ? 2100 : 1200;
      skidLoop.f.frequency.setTargetAtTime(sb + Math.random() * sb * 0.4, t, 0.05);
    }
    // helicopter rotor: the loudest one in earshot (mine at full volume)
    let rot = 0;
    let rotPan = 0;
    let rotRate = 9;
    for (const h of rs.helis ?? []) {
      if (h.alt < 0.03 && !h.pilot) continue;
      const s = me && h.pilot === me.id ? ME : spot(h.x, h.y, 900);
      if (!s) continue;
      const k = s.g * (0.35 + 0.65 * h.alt);
      if (k > rot) {
        rot = k;
        rotPan = s.pan;
        rotRate = h.crash > 0 ? 16 : 8 + Math.min(4, Math.hypot(h.vx, h.vy) / 60);
      }
    }
    if (rot > 0.01 && !rotorLoop) {
      const ac = engine.ctx;
      const src = engine.noiseSrc();
      const f = ac.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 320;
      f.Q.value = 1.2;
      const g = ac.createGain();
      g.gain.value = 0;
      const chop = ac.createOscillator();
      chop.type = 'square';
      chop.frequency.value = 9;
      const chopG = ac.createGain();
      chopG.gain.value = 0;
      const pan = ac.createStereoPanner();
      chop.connect(chopG).connect(g.gain);
      src.connect(f).connect(g).connect(pan).connect(engine.sfx);
      src.start();
      chop.start();
      rotorLoop = { src, f, g, chop, chopG, pan };
    }
    if (rotorLoop) {
      rotorLoop.g.gain.setTargetAtTime(rot * 0.22, t, 0.1);
      rotorLoop.chopG.gain.setTargetAtTime(rot * 0.18, t, 0.1);
      rotorLoop.chop.frequency.setTargetAtTime(rotRate, t, 0.2);
      rotorLoop.pan.pan.setTargetAtTime(rotPan, t, 0.1);
      if (rot <= 0.01) {
        const L = rotorLoop;
        rotorLoop = null;
        L.g.gain.setTargetAtTime(0, t, 0.1);
        L.chop.stop(t + 0.6);
        L.src.stop(t + 0.6);
        setTimeout(() => L.pan.disconnect(), 800);
      }
    }
    if (fire > 0.01 && !fireLoop) fireLoop = noiseLoop('lowpass', 900, 0.5);
    if (fireLoop) fireLoop.g.gain.setTargetAtTime(fire * 0.12 * (0.6 + Math.random() * 0.8), t, 0.03);

    // grenade bounces: z returning to the ground
    for (const pr of rs.projectiles) {
      if (pr.kind !== 'grenade') continue;
      const pz = grenadeZ.get(pr.id);
      if (pz !== undefined && pz > 1.5 && pr.z <= 1.5) {
        const s = spot(pr.x, pr.y, 350);
        if (s) S.bounce(s);
      }
      grenadeZ.set(pr.id, pr.z);
    }
    if (grenadeZ.size > 24) {
      const ids = new Set(rs.projectiles.map((p) => p.id));
      for (const id of grenadeZ.keys()) if (!ids.has(id)) grenadeZ.delete(id);
    }
  };

  const sfx: Sfx = {
    get muted() {
      return engine.muted;
    },
    set muted(m: boolean) {
      sfx.setMuted(m);
    },
    unlock() {
      engine.unlock();
    },
    onEvent,
    update,
    localShot() {
      if (engine.ready) S.zap(ME, true);
    },
    localSwing() {
      if (engine.ready) S.whoosh({ g: 0.9, pan: 0 });
    },
    cluck(x?: number, y?: number) {
      if (!engine.ready || !throttle('cluck', 400)) return;
      const s = x === undefined || y === undefined ? ME : spot(x, y, 700);
      if (!s) return;
      // "bok-bok-BAWK": two short squawks and a long rising one, nasal (bandpassed square)
      tone(s, 'square', 620, 480, 0.07, 0.07, { lp: 2400 });
      tone(s, 'square', 640, 500, 0.07, 0.07, { lp: 2400, at: 0.12 });
      tone(s, 'square', 560, 1050, 0.28, 0.08, { lp: 2800, at: 0.26, vib: 30 });
      noise(s, 'bandpass', 1800, 1200, 3, 0.25, 0.03, { at: 0.26 });
    },
    fanfare() {
      if (!engine.ready) return;
      [523, 659, 784, 1046].forEach((f, i) => tone(ME, 'sawtooth', f, f, 0.24, 0.07, { at: i * 0.14, lp: 3000 }));
      tone(ME, 'sawtooth', 1046, 1046, 0.9, 0.08, { at: 0.56, lp: 3600, vib: 12 });
      tone(ME, 'triangle', 523, 523, 1.2, 0.06, { at: 0.56 });
    },
    setMuted(m: boolean) {
      engine.setMuted(m);
      if (m) {
        stopEngine();
        if (skidLoop) skidLoop.g.gain.value = 0;
        if (fireLoop) fireLoop.g.gain.value = 0;
      }
    },
  };
  return sfx;
};

export { uiSound } from './engine.ts';
