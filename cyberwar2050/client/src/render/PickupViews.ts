// World pickups: a pixel sprite per kind, a pulsing additive glow ring underneath and a gentle bob.
// Coins show their point value. Created/destroyed from rs.pickups each frame by GameScene.
import Phaser from 'phaser';
import type { PickupKind, PickupState } from '../../../shared/types.ts';
import { ATLAS } from '../art/textures.ts';
import { FX_ATLAS } from '../fx/textures.ts';
import { DEPTH } from './depth.ts';
import { TAG_FONT } from './fonts.ts';

type Img = Phaser.GameObjects.Image;

interface PickupView {
  body: Img;
  glow: Img;
  ring: Img;
  shadow: Img;
  label: Phaser.GameObjects.Text | null;
  phase: number;
  seen: number;
}

/** Glow colour by kind: green med, yellow coin, orange weapons, cyan power-ups. */
export function pickupColor(kind: PickupKind): number {
  if (kind === 'med') return 0x5aff6a;
  if (kind === 'coin') return 0xffd23f;
  if (kind === 'shotgun' || kind === 'smg' || kind === 'rocket') return 0xff8a1a;
  return 0x22e6ff;
}

export class PickupViews {
  private scene: Phaser.Scene;
  private views = new Map<number, PickupView>();
  private seen = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  sync(pickups: readonly PickupState[], timeMs: number) {
    const seen = ++this.seen;
    for (const p of pickups) {
      let v = this.views.get(p.id);
      if (!v) v = this.make(p);
      v.seen = seen;
      const t = timeMs / 1000 + v.phase;
      const bob = Math.sin(t * 3) * 2;
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);
      v.shadow.setPosition(p.x, p.y + 6).setScale(0.55 - bob * 0.03, 0.6);
      v.glow.setPosition(p.x, p.y).setScale(0.9 + pulse * 0.25).setAlpha(0.3 + pulse * 0.25);
      v.ring.setPosition(p.x, p.y + 3).setScale((0.36 + pulse * 0.12) * 1, (0.36 + pulse * 0.12) * 0.55).setAlpha(0.5 + pulse * 0.4);
      v.body.setPosition(p.x, p.y - 3 + bob).setDepth(p.y + 1);
      v.label?.setPosition(p.x, p.y - 13 + bob).setText(`+${p.value ?? 0}`);
    }
    for (const [id, v] of this.views)
      if (v.seen !== seen) {
        this.kill(v);
        this.views.delete(id);
      }
  }

  clear() {
    for (const v of this.views.values()) this.kill(v);
    this.views.clear();
  }

  private make(p: PickupState): PickupView {
    const s = this.scene;
    const col = pickupColor(p.kind);
    const v: PickupView = {
      shadow: s.add.image(p.x, p.y, ATLAS, 'shadow').setDepth(DEPTH.shadow),
      glow: s.add.image(p.x, p.y, 'softglow').setBlendMode(Phaser.BlendModes.ADD).setTint(col).setDepth(DEPTH.shadow + 1),
      ring: s.add.image(p.x, p.y, FX_ATLAS, 'ring').setBlendMode(Phaser.BlendModes.ADD).setTint(col).setDepth(DEPTH.shadow + 2),
      body: s.add.image(p.x, p.y, ATLAS, `pk_${p.kind}`),
      label:
        p.kind === 'coin'
          ? s.add
              .text(p.x, p.y, '', { fontFamily: TAG_FONT, fontSize: '8px', color: '#ffe680', stroke: '#000000', strokeThickness: 2 })
              .setOrigin(0.5, 1)
              .setResolution(2)
              .setDepth(DEPTH.overlay - 2)
          : null,
      phase: (p.id % 17) * 0.37,
      seen: 0,
    };
    this.views.set(p.id, v);
    return v;
  }

  private kill(v: PickupView) {
    v.body.destroy();
    v.glow.destroy();
    v.ring.destroy();
    v.shadow.destroy();
    v.label?.destroy();
  }
}
