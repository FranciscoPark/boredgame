// Vault chests: a gold strongbox with a pulsing glow when full, and a progress ring everyone can see
// while someone is opening it (with the opener's name). Drawn above the vault floor, under the roof.
import Phaser from 'phaser';
import type { PlayerState, VaultState } from '../../../shared/types.ts';
import { DEPTH } from './depth.ts';

export class VaultViews {
  private g: Phaser.GameObjects.Graphics;
  private labels = new Map<number, Phaser.GameObjects.Text>();
  private scene: Phaser.Scene;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.g = scene.add.graphics().setDepth(DEPTH.decal + 4);
  }

  sync(vaults: readonly VaultState[], players: readonly PlayerState[], timeMs: number) {
    const g = this.g;
    g.clear();
    const view = this.scene.cameras.main.worldView;
    for (const v of vaults) {
      // off-screen chests are not drawn (a Graphics is re-triangulated every frame)
      if (v.x < view.x - 40 || v.x > view.right + 40 || v.y < view.y - 40 || v.y > view.bottom + 40) {
        this.labels.get(v.id)?.setVisible(false);
        continue;
      }
      this.labels.get(v.id)?.setVisible(true);
      const pulse = 0.5 + 0.5 * Math.sin(timeMs / 220 + v.id);
      if (v.ready) {
        g.fillStyle(0xffd23f, 0.12 + pulse * 0.12);
        g.fillCircle(v.x, v.y, 16 + pulse * 3);
      }
      // strongbox
      g.fillStyle(v.ready ? 0x6a4a12 : 0x2a2432, 1);
      g.fillRect(v.x - 8, v.y - 6, 16, 12);
      g.fillStyle(v.ready ? 0xffd23f : 0x55506a, 1);
      g.fillRect(v.x - 8, v.y - 6, 16, 3);
      g.fillRect(v.x - 1, v.y - 2, 2, 4);
      g.lineStyle(1, v.ready ? 0xfff2a0 : 0x6a6480, 1);
      g.strokeRect(v.x - 8.5, v.y - 6.5, 17, 13);
      let label = v.ready ? '' : `${v.refillIn}s`;
      if (v.by && v.progress > 0) {
        // progress ring, visible to everyone
        g.lineStyle(3, 0x000000, 0.6);
        g.strokeCircle(v.x, v.y, 15);
        g.lineStyle(3, 0xffd23f, 1);
        g.beginPath();
        g.arc(v.x, v.y, 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * v.progress);
        g.strokePath();
        const p = players.find((q) => q.id === v.by);
        label = `${p ? p.name : ''} 여는 중 ${Math.round(v.progress * 100)}%`;
      }
      let t = this.labels.get(v.id);
      if (!t) {
        t = this.scene.add
          .text(v.x, v.y - 20, '', { fontFamily: 'Galmuri9, monospace', fontSize: '9px', color: '#ffe680', stroke: '#000000', strokeThickness: 2 })
          .setOrigin(0.5, 1)
          .setResolution(3)
          .setDepth(DEPTH.overlay - 3);
        this.labels.set(v.id, t);
      }
      if (t.text !== label) t.setText(label);
    }
  }

  clear() {
    this.g.clear();
    for (const t of this.labels.values()) t.destroy();
    this.labels.clear();
  }
}
