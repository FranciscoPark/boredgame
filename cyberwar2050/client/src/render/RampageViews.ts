// Rampage look: a pulsing orange glow under each rampaging player and a flame trail (Fx burning
// sources: pooled particles under the Fx budget, so the trail is capped like building fires).
import Phaser from 'phaser';
import type { Fx, RenderState } from '../contracts.ts';
import { DEPTH } from './depth.ts';

const MAX = 5;

export class RampageViews {
  private glows = new Map<string, Phaser.GameObjects.Image>();
  private scene: Phaser.Scene;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  update(rs: RenderState, timeMs: number, fx: Fx) {
    const seen = new Set<string>();
    for (const p of rs.players) {
      if (seen.size >= MAX) break;
      if (!((p.rampage ?? 0) > 0) || p.life === 'dead') continue;
      seen.add(p.id);
      let x = p.x;
      let y = p.y;
      if (p.vehicle) {
        const v = rs.vehicles.find((q) => q.id === p.vehicle);
        if (v) {
          x = v.x;
          y = v.y;
        }
      }
      let g = this.glows.get(p.id);
      if (!g) {
        g = this.scene.add.image(x, y, 'softglow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xff5a14).setDepth(DEPTH.groundLight + 5);
        this.glows.set(p.id, g);
      }
      const pulse = 0.5 + 0.5 * Math.sin(timeMs / 110 + p.id.length);
      // the last seconds flicker so everyone sees it is about to run out
      const ending = (p.rampage ?? 0) < 3 && Math.floor(timeMs / 120) % 2 === 0;
      g.setPosition(x, y + 2).setScale(1.1 + pulse * 0.3).setAlpha(ending ? 0.3 : 0.8 + pulse * 0.2).setVisible(true);
      fx.setBurning(`ramp_${p.id}`, x, y - 4, 0.55);
    }
    for (const [id, g] of this.glows)
      if (!seen.has(id)) {
        g.destroy();
        this.glows.delete(id);
        fx.setBurning(`ramp_${id}`, 0, 0, 0);
      }
  }

  clear(fx?: Fx) {
    for (const [id, g] of this.glows) {
      g.destroy();
      fx?.setBurning(`ramp_${id}`, 0, 0, 0);
    }
    this.glows.clear();
  }
}
