// Throwaway stand-ins for the fx-ui agent's modules, used by the sandbox only while theirs are
// missing. The dev fx draws a crude flash/fire so explosions are visible in screenshots.
import Phaser from 'phaser';
import type { CreateFx, Fx, Hud, Sfx } from '../contracts.ts';

export const stubSfx = (): Sfx => ({
  muted: true,
  unlock() {},
  onEvent() {},
  update() {},
  localShot() {},
  localSwing() {},
  cluck() {},
  fanfare() {},
  setMuted() {},
});

export const stubHud = (): Hud => ({
  onEvent() {},
  update() {},
  setMapReset() {},
  showDisconnected() {},
  destroy() {},
});

export const stubFx: CreateFx = (scene: Phaser.Scene): Fx => {
  const fires = new Map<string, { glow: Phaser.GameObjects.Image; em: Phaser.GameObjects.Particles.ParticleEmitter }>();
  const burst = (x: number, y: number, r: number) => {
    const g = scene.add.image(x, y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xffa040).setDepth(1e5).setScale(r / 10);
    scene.tweens.add({ targets: g, scale: r / 5, alpha: 0, duration: 420, onComplete: () => g.destroy() });
    const em = scene.add.particles(x, y, 'sprites', {
      frame: 'spark',
      speed: { min: 40, max: r * 4 },
      lifespan: 600,
      quantity: 30,
      tint: [0xffd23f, 0xff6a1a, 0xffffff],
      blendMode: 'ADD',
      emitting: false,
    });
    em.setDepth(1e5);
    em.explode(30);
    scene.time.delayedCall(900, () => em.destroy());
  };
  return {
    onEvent(ev) {
      if (ev.t === 'explosion') burst(ev.x, ev.y, ev.r);
    },
    update() {},
    shake() {},
    localMuzzle(x, y) {
      const g = scene.add.image(x, y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0x52f5ff).setDepth(1e5).setScale(0.5);
      scene.tweens.add({ targets: g, alpha: 0, duration: 80, onComplete: () => g.destroy() });
    },
    localSwing() {},
    setBurning(key, x, y, intensity) {
      const f = fires.get(key);
      if (intensity <= 0) {
        if (f) {
          f.glow.destroy();
          f.em.destroy();
          fires.delete(key);
        }
        return;
      }
      if (f) {
        f.glow.setPosition(x, y);
        f.em.setPosition(x, y);
        return;
      }
      const glow = scene.add.image(x, y, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xff7a2a).setDepth(1e5).setScale(1.5 * intensity);
      const em = scene.add.particles(x, y, 'sprites', {
        frame: 'px',
        speedY: { min: -40, max: -15 },
        speedX: { min: -8, max: 8 },
        lifespan: 900,
        frequency: 40 / intensity,
        scale: { start: 1.5, end: 0.3 },
        tint: [0xffd23f, 0xff6a1a, 0xff3a1a],
        blendMode: 'ADD',
        x: { min: -10 * intensity, max: 10 * intensity },
      });
      em.setDepth(1e5);
      fires.set(key, { glow, em });
    },
    clearAll() {
      for (const f of fires.values()) {
        f.glow.destroy();
        f.em.destroy();
      }
      fires.clear();
    },
  };
};
