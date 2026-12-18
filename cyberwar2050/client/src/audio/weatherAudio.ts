// Weather ambience: a rain / storm hiss that dulls under cover (in a car or inside a vault
// building), a low wind for snow, and a gentle muffle of every sound effect in fog and snow.
// One looping noise source; parameters move only when something changes (cheap per frame).
import { engine } from './engine.ts';
import type { WeatherKind } from '../../../shared/types.ts';

let loop: { src: AudioBufferSourceNode; bp: BiquadFilterNode; lp: BiquadFilterNode; g: GainNode } | null = null;
let lastKey = '';

// hiss level, band centre, sfx muffle cutoff (Hz)
const SPEC: Record<WeatherKind, { gain: number; band: number; muffle: number }> = {
  clear: { gain: 0, band: 2500, muffle: 20000 },
  rain: { gain: 0.07, band: 2600, muffle: 20000 },
  storm: { gain: 0.11, band: 2000, muffle: 20000 },
  snow: { gain: 0.025, band: 420, muffle: 3400 }, // snow deadens the city
  fog: { gain: 0, band: 2500, muffle: 4600 }, // slightly muffled
};

export function updateWeatherAudio(kind: WeatherKind, covered: boolean): void {
  const ctx = engine.ctx;
  if (!ctx || !engine.ready) return;
  const key = `${kind}|${covered}`;
  if (key === lastKey) return;
  lastKey = key;
  const sp = SPEC[kind];
  const t = ctx.currentTime;
  engine.setMuffle(sp.muffle);
  if (!loop) {
    const src = ctx.createBufferSource();
    src.buffer = engine.noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.6;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 12000;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(bp).connect(lp).connect(g).connect(engine.master);
    src.start();
    loop = { src, bp, lp, g };
  }
  loop.bp.frequency.setTargetAtTime(sp.band, t, 0.3);
  // under cover the hiss turns into a dull drumming
  loop.lp.frequency.setTargetAtTime(covered ? 700 : 12000, t, 0.15);
  loop.g.gain.setTargetAtTime(sp.gain * (covered ? 0.7 : 1), t, 0.6);
}
