// Screen-space mood layers: two parallax rain sheets, a vignette and CRT scanlines, plus rain
// ripples on the ground near the camera. Screen-space objects use scrollFactor 0 and are scaled by
// 1/zoom so their texels map 1:1 to screen pixels whatever the camera zoom is.
import Phaser from 'phaser';
import { DEPTH } from './depth.ts';

export class Atmosphere {
  private rain: Phaser.GameObjects.TileSprite[];
  private vignette: Phaser.GameObjects.Image;
  private scan: Phaser.GameObjects.TileSprite;
  private ripples: { img: Phaser.GameObjects.Image; t: number }[] = [];
  private rippleIdx = 0;
  private rippleAcc = 0;

  constructor(scene: Phaser.Scene) {
    const w = scene.scale.width;
    const h = scene.scale.height;
    this.rain = [0, 1].map((i) =>
      scene.add
        .tileSprite(0, 0, w, h, 'rain')
        .setScrollFactor(0)
        .setDepth(DEPTH.atmosphere + i)
        .setAlpha(i === 0 ? 0.2 : 0.3)
        .setTileScale(i === 0 ? 1 : 2),
    );
    this.vignette = scene.add.image(0, 0, 'vignette').setScrollFactor(0).setDepth(DEPTH.atmosphere + 5);
    this.scan = scene.add.tileSprite(0, 0, w, h, 'scan').setScrollFactor(0).setDepth(DEPTH.atmosphere + 6).setAlpha(0.75);
    for (let i = 0; i < 26; i++) {
      const img = scene.add.image(0, 0, 'glow').setDepth(DEPTH.decal + 2).setBlendMode(Phaser.BlendModes.ADD).setTint(0x8aa8ff).setVisible(false);
      this.ripples.push({ img, t: 0 });
    }
  }

  update(cam: Phaser.Cameras.Scene2D.Camera, dtMs: number, timeMs: number) {
    const w = cam.width;
    const h = cam.height;
    const z = cam.zoom;
    const cx = w / 2;
    const cy = h / 2;
    for (let i = 0; i < this.rain.length; i++) {
      const r = this.rain[i];
      if (r.width !== w || r.height !== h) r.setSize(w, h);
      r.setPosition(cx, cy).setScale(1 / z);
      const speed = i === 0 ? 0.55 : 1.0;
      // rain also drifts against camera motion for parallax
      r.tilePositionY = -timeMs * speed + cam.scrollY * z * (i === 0 ? 0.6 : 1.1) / (i === 0 ? 1 : 2);
      r.tilePositionX = -timeMs * speed * 0.33 + cam.scrollX * z * (i === 0 ? 0.6 : 1.1) / (i === 0 ? 1 : 2);
    }
    this.vignette.setPosition(cx, cy).setDisplaySize(w / z, h / z);
    if (this.scan.width !== w || this.scan.height !== h) this.scan.setSize(w, h);
    this.scan.setPosition(cx, cy).setScale(1 / z);

    // ripples
    this.rippleAcc += dtMs;
    const view = cam.worldView;
    while (this.rippleAcc > 45) {
      this.rippleAcc -= 45;
      const rp = this.ripples[this.rippleIdx];
      this.rippleIdx = (this.rippleIdx + 1) % this.ripples.length;
      rp.t = 0;
      rp.img.setPosition(view.x + Math.random() * view.width, view.y + Math.random() * view.height).setVisible(true);
    }
    for (const rp of this.ripples) {
      if (!rp.img.visible) continue;
      rp.t += dtMs;
      const k = rp.t / 420;
      if (k >= 1) {
        rp.img.setVisible(false);
        continue;
      }
      rp.img.setScale(0.08 + k * 0.22, (0.08 + k * 0.22) * 0.5).setAlpha((1 - k) * 0.35);
    }
  }
}
