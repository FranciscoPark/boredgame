// Emote bubbles above players and taunt markers on the ground. Driven by GameScene:
//   onEvent(ev)            'emote' starts a bubble, 'emoteEnd' removes it, 'tauntMark' drops a ground marker
//   sync(rs, timeMs)       bubbles follow their player and animate; markers fade out after MARK_LIFE
//   clear()                map reset
// Icons are tiny pixel bitmaps drawn with Graphics (P px per pixel).
import Phaser from 'phaser';
import type { RenderState } from '../contracts.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { EmoteKind } from '../../../shared/types.ts';
import { DEPTH } from './depth.ts';
import { TAG_FONT } from './fonts.ts';

const P = 2;
const BUBBLE_LIFE = 1800; // ms safety cap (server ends at 1.6 s with emoteEnd)
const MARK_LIFE = 20_000;
const BUBBLE_Y = -44;

// '#' = main colour, 'o' = second colour, '.' = empty
const ICONS: Record<EmoteKind, string[]> = {
  wave: [
    '.#.#.#...',
    '.#.#.#...',
    '.#.#.#.#.',
    '.#######.',
    '.#######.',
    '.########',
    '.#######.',
    '..#####..',
    '..ooooo..',
  ],
  dance: [
    '...######',
    '...#....#',
    '...#....#',
    '...#....#',
    '.###..###',
    '####.####',
    '.##...##.',
  ],
  taunt: [
    '.######.',
    '########',
    '#oo##oo#',
    '#oo##oo#',
    '########',
    '.##..##.',
    '..####..',
    '..#.#.#.',
  ],
  flex: [
    '...##....',
    '..####...',
    '..#o##...',
    '....##...',
    '....#####',
    '...######',
    '...######',
    '....####.',
  ],
};
const COLORS: Record<EmoteKind, [number, number]> = {
  wave: [0xffd23f, 0x22e6ff],
  dance: [0xff4fd8, 0x22e6ff],
  taunt: [0xf4f0ff, 0x0b0a14],
  flex: [0xff8a1a, 0xffd23f],
};
const BORDER: Record<EmoteKind, number> = { wave: 0xffd23f, dance: 0xff4fd8, taunt: 0xff3b4e, flex: 0xff8a1a };

function drawIcon(g: Phaser.GameObjects.Graphics, kind: EmoteKind, cx: number, cy: number, scale = 1) {
  const rows = ICONS[kind];
  const [c1, c2] = COLORS[kind];
  const p = P * scale;
  const w = rows[0].length * p;
  const h = rows.length * p;
  for (let y = 0; y < rows.length; y++)
    for (let x = 0; x < rows[y].length; x++) {
      const ch = rows[y][x];
      if (ch === '.') continue;
      g.fillStyle(ch === 'o' ? c2 : c1, 1);
      g.fillRect(Math.round(cx - w / 2 + x * p), Math.round(cy - h / 2 + y * p), Math.ceil(p), Math.ceil(p));
    }
}

interface Bubble {
  id: string;
  kind: EmoteKind;
  g: Phaser.GameObjects.Graphics;
  text: Phaser.GameObjects.Text | null;
  born: number;
  x: number;
  y: number;
}
interface Mark {
  g: Phaser.GameObjects.Graphics;
  text: Phaser.GameObjects.Text;
  born: number;
}

export class EmoteViews {
  private scene: Phaser.Scene;
  private bubbles = new Map<string, Bubble>();
  private marks: Mark[] = [];
  private now = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  onEvent(ev: GameEvent) {
    if (ev.t === 'emote') {
      this.remove(ev.id);
      const g = this.scene.add.graphics().setDepth(DEPTH.overlay + 5);
      const text =
        ev.kind === 'taunt'
          ? this.scene.add.text(0, 0, 'ㅋㅋㅋ', { fontFamily: TAG_FONT, fontSize: '10px', color: '#ff3b4e', stroke: '#0b0a14', strokeThickness: 3 }).setOrigin(0.5).setDepth(DEPTH.overlay + 6)
          : null;
      this.bubbles.set(ev.id, { id: ev.id, kind: ev.kind, g, text, born: this.now, x: ev.x, y: ev.y });
    } else if (ev.t === 'emoteEnd') {
      this.remove(ev.id);
    } else if (ev.t === 'tauntMark') {
      const g = this.scene.add.graphics().setDepth(ev.y - 2);
      // a little red flag with a skull on the pole, planted where the victim fell
      g.fillStyle(0x000000, 0.35).fillEllipse(ev.x, ev.y + 1, 14, 5);
      g.fillStyle(0x8a8aa0, 1).fillRect(ev.x - 1, ev.y - 20, 2, 21);
      g.fillStyle(0xff3b4e, 1).fillRect(ev.x + 1, ev.y - 20, 14, 10);
      g.fillStyle(0xb0162a, 1).fillRect(ev.x + 1, ev.y - 11, 14, 1);
      drawIcon(g, 'taunt', ev.x + 8, ev.y - 15, 0.5);
      const text = this.scene.add
        .text(ev.x + 8, ev.y - 27, 'ㅋ', { fontFamily: TAG_FONT, fontSize: '10px', color: '#ff3b4e', stroke: '#0b0a14', strokeThickness: 3 })
        .setOrigin(0.5)
        .setDepth(ev.y - 1);
      this.marks.push({ g, text, born: this.now });
    }
  }

  sync(rs: RenderState, timeMs: number) {
    this.now = timeMs;
    for (const b of [...this.bubbles.values()]) {
      const age = timeMs - b.born;
      const p = rs.players.find((q) => q.id === b.id);
      if (age > BUBBLE_LIFE || (p && p.life === 'dead')) {
        this.remove(b.id);
        continue;
      }
      if (p) {
        b.x = p.x;
        b.y = p.y;
      }
      const t = age / 1000;
      const pop = Math.min(1, age / 120); // pop-in
      const x = Math.round(b.x);
      const y = Math.round(b.y + BUBBLE_Y - (1 - pop) * 6);
      const g = b.g;
      g.clear();
      g.setAlpha(age > BUBBLE_LIFE - 250 ? Math.max(0, (BUBBLE_LIFE - age) / 250) : 1);
      // bubble: dark box, coloured pixel border, tail pointing down at the player
      g.fillStyle(0x0b0a14, 0.9).fillRect(x - 14, y - 12, 28, 24);
      g.fillStyle(BORDER[b.kind], 1);
      g.fillRect(x - 14, y - 12, 28, 2).fillRect(x - 14, y + 10, 28, 2).fillRect(x - 14, y - 12, 2, 24).fillRect(x + 12, y - 12, 2, 24);
      g.fillRect(x - 3, y + 12, 6, 2).fillRect(x - 1, y + 14, 2, 2);
      if (b.kind === 'wave') {
        const dx = Math.round(Math.sin(t * 14) * 3);
        drawIcon(g, 'wave', x + dx, y);
      } else if (b.kind === 'dance') {
        drawIcon(g, 'dance', x, y + Math.round(Math.sin(t * 12) * 2));
        // notes and a disco ring around the dancer
        const hue = Phaser.Display.Color.HSVToRGB((t * 0.8) % 1, 0.8, 1) as Phaser.Types.Display.ColorObject;
        const col = Phaser.Display.Color.GetColor(hue.r, hue.g, hue.b);
        g.lineStyle(2, col, 0.8).strokeEllipse(Math.round(b.x), Math.round(b.y + 4), 26 + Math.sin(t * 10) * 4, 10 + Math.sin(t * 10) * 1.5);
        for (let i = 0; i < 3; i++) {
          const a = t * 4 + (i * Math.PI * 2) / 3;
          g.fillStyle(i === 1 ? 0x22e6ff : 0xff4fd8, 1).fillRect(Math.round(b.x + Math.cos(a) * 14), Math.round(b.y - 10 + Math.sin(a) * 6), 3, 3);
        }
      } else if (b.kind === 'taunt') {
        const shake = Math.round(Math.sin(t * 30) * 1.5);
        drawIcon(g, 'taunt', x + shake, y);
        b.text?.setPosition(x + 1, y - 19 - Math.round(Math.abs(Math.sin(t * 8)) * 2)).setAlpha(g.alpha);
      } else {
        const s = 1 + Math.max(0, Math.sin(t * 9)) * 0.25;
        drawIcon(g, 'flex', x, y, s);
      }
    }
    // taunt markers fade over their last 2 s
    this.marks = this.marks.filter((m) => {
      const left = MARK_LIFE - (timeMs - m.born);
      if (left <= 0) {
        m.g.destroy();
        m.text.destroy();
        return false;
      }
      const a = Math.min(1, left / 2000);
      m.g.setAlpha(a);
      m.text.setAlpha(a * (0.6 + 0.4 * Math.abs(Math.sin(timeMs / 300))));
      return true;
    });
  }

  clear() {
    for (const id of [...this.bubbles.keys()]) this.remove(id);
    for (const m of this.marks) {
      m.g.destroy();
      m.text.destroy();
    }
    this.marks = [];
  }

  private remove(id: string) {
    const b = this.bubbles.get(id);
    if (!b) return;
    b.g.destroy();
    b.text?.destroy();
    this.bubbles.delete(id);
  }
}
