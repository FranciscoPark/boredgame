// World pickups: a pixel sprite per kind, a pulsing additive glow ring underneath and a gentle bob.
// Coins show their point value. Created/destroyed from rs.pickups each frame by GameScene.
import type { GameEvent } from '../../../shared/protocol.ts';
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
  if (kind === 'capsuleDrop') return 0xff3b4e;
  if (kind === 'capsule') return 0xffe14a;
  if (kind === 'med') return 0x5aff6a;
  if (kind === 'coin') return 0xffd23f;
  if (kind === 'shotgun' || kind === 'smg' || kind === 'rocket') return 0xff8a1a;
  return 0x22e6ff;
}

const BURST_MS = 600;

export class PickupViews {
  private scene: Phaser.Scene;
  private views = new Map<number, PickupView>();
  private seen = 0;
  /** Items bursting out of a collapsed building fly from its centre for BURST_MS. */
  private bursts = new Map<number, { x: number; y: number; t0: number }>();
  private glints: { img: Img; t0: number }[] = [];

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  /** Building loot: remember where each item flies from, and flash a glint on the rubble. */
  onEvent(ev: GameEvent, timeMs: number) {
    if (ev.t !== 'buildingLoot') return;
    for (const it of ev.items) this.bursts.set(it.id, { x: ev.x, y: ev.y, t0: timeMs });
    const g = this.scene.add.image(ev.x, ev.y, 'softglow').setBlendMode(Phaser.BlendModes.ADD).setTint(0xffe14a).setDepth(DEPTH.overlay - 5).setScale(3);
    this.glints.push({ img: g, t0: timeMs });
  }

  sync(pickups: readonly PickupState[], timeMs: number) {
    for (const g of this.glints) {
      const k = (timeMs - g.t0) / 1500;
      g.img.setAlpha(Math.max(0, 1 - k) * (0.6 + 0.4 * Math.sin(timeMs / 60))).setScale(3 + k * 2);
    }
    this.glints = this.glints.filter((g) => {
      if (timeMs - g.t0 < 1500) return true;
      g.img.destroy();
      return false;
    });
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
      const burst = this.bursts.get(p.id);
      if (burst) {
        // flying out of the rubble on an arc
        const k = (timeMs - burst.t0) / BURST_MS;
        if (k >= 1) this.bursts.delete(p.id);
        else {
          const e = 1 - (1 - k) * (1 - k);
          const bx = burst.x + (p.x - burst.x) * e;
          const by = burst.y + (p.y - burst.y) * e - Math.sin(k * Math.PI) * 26;
          v.body.setPosition(bx, by).setDepth(DEPTH.overlay - 4).setRotation(k * 8);
        }
      } else v.body.setRotation(0);
      if (p.kind === 'capsuleDrop') {
        // landing zone: a red target and a shadow that grows as the capsule falls
        const left = Math.max(0, p.value ?? 0);
        const grow = 1 - Math.min(1, left / 6);
        v.shadow.setPosition(p.x, p.y).setScale(0.6 + grow * 2.4, 0.4 + grow * 1.6).setAlpha(0.35 + grow * 0.5);
        v.ring.setPosition(p.x, p.y).setScale(2.2 - grow, 1.3 - grow * 0.6).setAlpha(0.6 + pulse * 0.4);
        v.glow.setScale(2 + pulse).setAlpha(0.35 + pulse * 0.3);
        v.body.setPosition(p.x, p.y);
      } else if (p.kind === 'capsule') {
        v.glow.setScale(1.8 + pulse * 0.6).setAlpha(0.45 + pulse * 0.3);
      }
      v.label?.setPosition(p.x, p.y - 13 + bob).setText(p.kind === 'capsuleDrop' ? `보급 ${p.value ?? 0}` : `+${p.value ?? 0}`);
    }
    for (const [id, v] of this.views)
      if (v.seen !== seen) {
        this.kill(v);
        this.views.delete(id);
      }
  }

  clear() {
    this.bursts.clear();
    for (const g of this.glints) g.img.destroy();
    this.glints = [];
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
        p.kind === 'coin' || p.kind === 'capsuleDrop'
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
