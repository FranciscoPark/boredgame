// Screen-space mood layers: two parallax precipitation sheets (rain or snow, following the round's
// weather and its wind), a vignette and CRT scanlines, plus raindrop ripples on the ground and on
// car roofs near the camera. Clear rounds are dry. Screen-space objects use scrollFactor 0 and are
// scaled by 1/zoom so their texels map 1:1 to screen pixels whatever the camera zoom is.
import Phaser from 'phaser';
import type { VehicleState, WeatherInfo } from '../../../shared/types.ts';
import { DEPTH } from './depth.ts';

// sheet alpha [far, near] per weather
const RAIN_ALPHA: Record<WeatherInfo['kind'], [number, number]> = { clear: [0, 0], fog: [0.04, 0.05], rain: [0.2, 0.3], storm: [0.32, 0.46], snow: [0, 0] };
// ms between ground ripples (0 = none)
const RIPPLE_EVERY: Record<WeatherInfo['kind'], number> = { clear: 0, fog: 0, rain: 45, storm: 24, snow: 0 };

export class Atmosphere {
  private rain: Phaser.GameObjects.TileSprite[];
  private snow: Phaser.GameObjects.TileSprite[];
  private vignette: Phaser.GameObjects.Image;
  private scan: Phaser.GameObjects.TileSprite;
  private ripples: { img: Phaser.GameObjects.Image; t: number }[] = [];
  private rippleIdx = 0;
  private rippleAcc = 0;
  private roofAcc = 0;
  private rainA = [0, 0];
  private snowA = 0;
  private fallY = [0, 0];
  private driftX = [0, 0];
  private snowY = [0, 0];
  private snowX = [0, 0];

  constructor(scene: Phaser.Scene) {
    const w = scene.scale.width;
    const h = scene.scale.height;
    this.rain = [0, 1].map((i) =>
      scene.add
        .tileSprite(0, 0, w, h, 'rain')
        .setScrollFactor(0)
        .setDepth(DEPTH.atmosphere + i)
        .setAlpha(0)
        .setTileScale(i === 0 ? 1 : 2),
    );
    this.snow = [0, 1].map((i) =>
      scene.add
        .tileSprite(0, 0, w, h, 'cw_snow')
        .setScrollFactor(0)
        .setDepth(DEPTH.atmosphere + 2 + i)
        .setAlpha(0)
        .setVisible(false)
        .setTileScale(i === 0 ? 1 : 2),
    );
    this.vignette = scene.add.image(0, 0, 'vignette').setScrollFactor(0).setDepth(DEPTH.atmosphere + 5);
    this.scan = scene.add.tileSprite(0, 0, w, h, 'scan').setScrollFactor(0).setDepth(DEPTH.atmosphere + 6).setAlpha(0.75);
    for (let i = 0; i < 30; i++) {
      const img = scene.add.image(0, 0, 'glow').setDepth(DEPTH.decal + 2).setBlendMode(Phaser.BlendModes.ADD).setTint(0x8aa8ff).setVisible(false);
      this.ripples.push({ img, t: 0 });
    }
  }

  private ripple(x: number, y: number, big = 1) {
    const rp = this.ripples[this.rippleIdx];
    this.rippleIdx = (this.rippleIdx + 1) % this.ripples.length;
    rp.t = 0;
    rp.img.setPosition(x, y).setVisible(true).setData('big', big).setDepth(big > 1 ? y + 20 : DEPTH.decal + 2);
  }

  update(cam: Phaser.Cameras.Scene2D.Camera, dtMs: number, timeMs: number, w: WeatherInfo, vehicles: readonly VehicleState[]) {
    void timeMs;
    const width = cam.width;
    const height = cam.height;
    const z = cam.zoom;
    const cx = width / 2;
    const cy = height / 2;
    const dt = dtMs / 1000;
    const k = Math.min(1, dtMs / 700); // fade between weathers
    const ra = RAIN_ALPHA[w.kind];
    // rain: slant and drift follow the wind
    for (let i = 0; i < this.rain.length; i++) {
      const r = this.rain[i];
      this.rainA[i] += (ra[i] - this.rainA[i]) * k;
      r.setVisible(this.rainA[i] > 0.005).setAlpha(this.rainA[i]);
      if (!r.visible) continue;
      if (r.width !== width || r.height !== height) r.setSize(width, height);
      r.setPosition(cx, cy).setScale(1 / z);
      const speed = (i === 0 ? 0.55 : 1.0) * (w.kind === 'storm' ? 1.35 : 1);
      this.fallY[i] += dtMs * speed;
      this.driftX[i] += dtMs * speed * (0.15 + w.wx * 0.6);
      r.tilePositionY = -this.fallY[i] + cam.scrollY * z * (i === 0 ? 0.6 : 1.1) / (i === 0 ? 1 : 2);
      r.tilePositionX = -this.driftX[i] + cam.scrollX * z * (i === 0 ? 0.6 : 1.1) / (i === 0 ? 1 : 2);
    }
    // snow: slow flakes drifting with the wind and swaying
    this.snowA += ((w.kind === 'snow' ? 1 : 0) - this.snowA) * k;
    for (let i = 0; i < this.snow.length; i++) {
      const s = this.snow[i];
      s.setVisible(this.snowA > 0.01).setAlpha(this.snowA * (i === 0 ? 0.6 : 0.95));
      if (!s.visible) continue;
      if (s.width !== width || s.height !== height) s.setSize(width, height);
      s.setPosition(cx, cy).setScale(1 / z);
      const fall = i === 0 ? 0.018 : 0.035;
      this.snowY[i] += dtMs * fall;
      this.snowX[i] += dtMs * fall * (w.wx * 1.4) + Math.sin(this.snowY[i] / 30 + i) * 0.15;
      s.tilePositionY = -this.snowY[i] + cam.scrollY * z * (i === 0 ? 0.5 : 1.1) / (i === 0 ? 1 : 2);
      s.tilePositionX = -this.snowX[i] + cam.scrollX * z * (i === 0 ? 0.5 : 1.1) / (i === 0 ? 1 : 2);
    }
    this.vignette.setPosition(cx, cy).setDisplaySize(width / z, height / z);
    if (this.scan.width !== width || this.scan.height !== height) this.scan.setSize(width, height);
    this.scan.setPosition(cx, cy).setScale(1 / z);

    // ripples on the ground, and splashes on car roofs
    const every = RIPPLE_EVERY[w.kind];
    const view = cam.worldView;
    if (every > 0) {
      this.rippleAcc += dtMs;
      while (this.rippleAcc > every) {
        this.rippleAcc -= every;
        this.ripple(view.x + Math.random() * view.width, view.y + Math.random() * view.height);
      }
      this.roofAcc += dtMs;
      if (this.roofAcc > 110 && vehicles.length) {
        this.roofAcc = 0;
        const v = vehicles[(Math.random() * vehicles.length) | 0];
        if (v.x > view.x && v.x < view.right && v.y > view.y && v.y < view.bottom) this.ripple(v.x + (Math.random() - 0.5) * 12, v.y + (Math.random() - 0.5) * 8, 2);
      }
    }
    for (const rp of this.ripples) {
      if (!rp.img.visible) continue;
      rp.t += dtMs;
      const kk = rp.t / 420;
      if (kk >= 1) {
        rp.img.setVisible(false);
        continue;
      }
      const big = (rp.img.getData('big') as number) ?? 1;
      const sc = (0.08 + kk * 0.22) / big;
      rp.img.setScale(sc, sc * 0.5).setAlpha((1 - kk) * (big > 1 ? 0.5 : 0.35));
    }
    void dt;
  }
}
