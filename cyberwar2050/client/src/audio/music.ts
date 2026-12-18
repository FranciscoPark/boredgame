// Quiet procedural synthwave / ambient city bed. Everything is scheduled ahead with a small
// lookahead timer; nothing is sampled. A minor: Am - F - C - G (and a darker Am - Em - F - Dm variant).

const BPM = 84;
const BEAT = 60 / BPM;
const PROGS: number[][][] = [
  // chord tones as midi notes (root, third, fifth, colour)
  [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 66]],
  [[57, 60, 64, 71], [52, 55, 59, 62], [53, 57, 60, 64], [50, 53, 57, 60]],
];

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class CityBed {
  private ctx: AudioContext;
  private noise: AudioBuffer;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextBeatT = 0;
  private beat = 0;
  private hum: AudioBufferSourceNode | null = null;
  private delay: DelayNode;
  private bus: GainNode;

  constructor(ctx: AudioContext, out: GainNode, noise: AudioBuffer) {
    this.ctx = ctx;
    this.noise = noise;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    this.bus.connect(out);
    // ping-pong-ish echo for the arp
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = BEAT * 0.75;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const dl = ctx.createBiquadFilter();
    dl.type = 'lowpass';
    dl.frequency.value = 2200;
    this.delay.connect(dl).connect(fb).connect(this.delay);
    dl.connect(this.bus);
  }

  start(): void {
    if (this.timer) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    this.bus.gain.cancelScheduledValues(t);
    this.bus.gain.setValueAtTime(this.bus.gain.value, t);
    this.bus.gain.linearRampToValueAtTime(1, t + 3);
    // distant city hum: low rumbling noise that slowly breathes
    const hum = ctx.createBufferSource();
    hum.buffer = this.noise;
    hum.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    const hg = ctx.createGain();
    hg.gain.value = 0.09;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 0.04;
    lfo.connect(lfoG).connect(hg.gain);
    hum.connect(lp).connect(hg).connect(this.bus);
    hum.start();
    lfo.start();
    hum.onended = () => {
      lfo.stop();
      hg.disconnect();
    };
    this.hum = hum;
    this.nextBeatT = t + 0.1;
    this.timer = setInterval(() => this.schedule(), 120);
    this.schedule();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    const t = this.ctx.currentTime;
    this.bus.gain.cancelScheduledValues(t);
    this.bus.gain.setValueAtTime(this.bus.gain.value, t);
    this.bus.gain.linearRampToValueAtTime(0, t + 0.3);
    const hum = this.hum;
    this.hum = null;
    if (hum) setTimeout(() => hum.stop(), 400);
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (ctx.state !== 'running') {
      this.nextBeatT = ctx.currentTime + 0.1;
      return;
    }
    if (this.nextBeatT < ctx.currentTime - 0.5) this.nextBeatT = ctx.currentTime + 0.05; // tab was asleep
    while (this.nextBeatT < ctx.currentTime + 0.45) {
      this.playBeat(this.beat, this.nextBeatT);
      this.beat++;
      this.nextBeatT += BEAT;
    }
  }

  private playBeat(beat: number, t: number): void {
    const bar = Math.floor(beat / 4);
    const inBar = beat % 4;
    const section = Math.floor(bar / 16);
    const prog = PROGS[section % 2];
    const chord = prog[Math.floor(bar / 2) % 4];
    const drums = section % 3 !== 0 && bar % 16 < 14;

    if (beat % 8 === 0) this.pad(chord, t, BEAT * 8);
    // bass: pulsing 8ths on the root
    if (bar % 16 >= 2) {
      for (let k = 0; k < 2; k++) this.bass(chord[0] - 12, t + k * BEAT * 0.5, k === 0 ? 0.13 : 0.08);
    }
    // arp: sparse chord tones, echoed
    for (let k = 0; k < 2; k++) {
      if (Math.random() < (section % 2 ? 0.55 : 0.4)) {
        const n = chord[Math.floor(Math.random() * 4)] + 12 + (Math.random() < 0.25 ? 12 : 0);
        this.pluck(n, t + k * BEAT * 0.5);
      }
    }
    if (drums) {
      if (inBar === 0 || inBar === 2) this.kick(t);
      if (inBar === 1 || inBar === 3) this.snare(t);
      this.hat(t + BEAT * 0.5, 0.03);
      this.hat(t, 0.014);
    }
  }

  private pad(chord: number[], t: number, dur: number): void {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(500, t);
    f.frequency.linearRampToValueAtTime(1300, t + dur * 0.5);
    f.frequency.linearRampToValueAtTime(600, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05, t + 1.6);
    g.gain.setValueAtTime(0.05, t + dur - 1.2);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.4);
    f.connect(g).connect(this.bus);
    for (const n of chord.slice(0, 3)) {
      for (const det of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(n);
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.5);
      }
    }
    setTimeout(() => g.disconnect(), (t - ctx.currentTime + dur + 1) * 1000);
  }

  private bass(n: number, t: number, a: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = mtof(n);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(160, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + BEAT * 0.48);
    o.connect(f).connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + BEAT * 0.5);
  }

  private pluck(n: number, t: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = mtof(n);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g);
    g.connect(this.bus);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + 0.45);
  }

  private kick(t: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + 0.32);
  }

  private snare(t: number): void {
    const ctx = this.ctx;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1800;
    f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    s.connect(f).connect(g).connect(this.bus);
    g.connect(this.delay);
    s.start(t, Math.random());
    s.stop(t + 0.25);
  }

  private hat(t: number, a: number): void {
    const ctx = this.ctx;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(a, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    s.connect(f).connect(g).connect(this.bus);
    s.start(t, Math.random());
    s.stop(t + 0.06);
  }

  get playing(): boolean {
    return this.timer !== null;
  }

  /** Duck the bed (e.g. while big explosions ring out). */
  duck(amount: number, sec: number): void {
    const t = this.ctx.currentTime;
    if (!this.timer) return;
    this.bus.gain.cancelScheduledValues(t);
    this.bus.gain.setValueAtTime(Math.max(0.0001, 1 - amount), t + 0.02);
    this.bus.gain.linearRampToValueAtTime(1, t + sec);
  }
}
