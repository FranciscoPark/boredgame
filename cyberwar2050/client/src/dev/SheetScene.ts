// Dev: shows every atlas frame enlarged on a dark background, for judging the pixel art.
import Phaser from 'phaser';
import { ATLAS, atlasFrameNames, generateAllTextures } from '../art/textures.ts';

export class SheetScene extends Phaser.Scene {
  constructor() {
    super('sheet');
  }
  create() {
    generateAllTextures(this);
    const filter = new URLSearchParams(location.search).get('sheet') ?? '';
    const scale = Number(new URLSearchParams(location.search).get('scale') ?? 4);
    const names = atlasFrameNames(this)
      .filter((n) => filter === '1' || n.startsWith(filter))
      .sort();
    let x = 8;
    let y = 8;
    let rowH = 0;
    const W = this.scale.width;
    for (const n of names) {
      const f = this.textures.getFrame(ATLAS, n);
      const w = f.width * scale;
      const h = f.height * scale;
      if (x + w > W - 8) {
        x = 8;
        y += rowH + 14;
        rowH = 0;
      }
      this.add.rectangle(x, y, w, h, 0x1a1828).setOrigin(0, 0);
      this.add.image(x, y, ATLAS, n).setOrigin(0, 0).setScale(scale);
      this.add.text(x, y + h + 1, n, { fontFamily: 'monospace', fontSize: '9px', color: '#8890aa' });
      x += Math.max(w, n.length * 5.5) + 8;
      rowH = Math.max(rowH, h);
    }
  }
}
