// Claw helicopter: body and spinning rotor drawn above the city, a shadow on the ground under it
// showing where the claw reaches, the cable and claw, a searchlight, smoke when hurt, and the
// helipad marking. Everything is a pre-drawn texture (one small Graphics for the cable + hp bar).
import Phaser from 'phaser';
import { HELI } from '../../../shared/constants.ts';
import { heliPad, type CityMap } from '../../../shared/map.ts';
import type { HeliState, PlayerState } from '../../../shared/types.ts';
import { ATLAS } from '../art/textures.ts';
import { DEPTH } from './depth.ts';
import { TAG_FONT } from './fonts.ts';

type Img = Phaser.GameObjects.Image;

/** How high carried things hang (px at lift 1); EntityViews draws them there. */
export const CARGO_LIFT = 12; // well below the body (drawn HELI.altPx up) so it hangs visibly on the cable
/** Depth for things in the air (above every roof, below name tags and overlays). */
export const FLY_DEPTH = DEPTH.overlay - 40;
/** The helicopter is drawn larger than its 44 px art so it reads at a glance. */
const BODY_SCALE = 1.5;

interface View {
  body: Img;
  rotor: Img;
  tail: Img;
  shadow: Img;
  claw: Img;
  light: Img;
  tag: Phaser.GameObjects.Text;
  spin: number;
  seen: number;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Top-down helicopter pointing +x (pixel art), its rotor disc, tail rotor, claw and the pad marking. */
function makeTextures(scene: Phaser.Scene): void {
  if (scene.textures.exists('heli_body')) return;
  {
    const [c, g] = canvas(44, 22);
    const px = (x: number, y: number, w: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
    // tail boom + fin
    px(2, 10, 18, 3, '#a8700e');
    px(2, 10, 18, 1, '#ffd23f');
    px(0, 7, 4, 9, '#a8700e');
    px(0, 7, 4, 1, '#ffd23f');
    // fuselage: amber rescue livery so it reads over the dark city
    px(16, 4, 20, 14, '#a8700e');
    px(18, 3, 16, 16, '#e0a21a');
    px(18, 3, 16, 2, '#ffd23f');
    px(18, 17, 16, 2, '#6a4408');
    // hazard stripe
    for (let k = 0; k < 4; k++) px(20 + k * 4, 9, 2, 4, k % 2 ? '#1a1a1a' : '#2a2f46');
    // cockpit glass
    px(34, 6, 6, 10, '#1b8fb5');
    px(36, 7, 5, 8, '#22e6ff');
    px(40, 8, 2, 6, '#7ff4ff');
    px(35, 7, 2, 2, '#e8ffff');
    // skids
    px(18, 1, 18, 2, '#151827');
    px(18, 19, 18, 2, '#151827');
    // nav lights
    px(18, 1, 2, 2, '#ff3b4e');
    px(18, 19, 2, 2, '#7dff6a');
    scene.textures.addCanvas('heli_body', c);
  }
  {
    const S = 64;
    const [c, g] = canvas(S, S);
    g.translate(S / 2, S / 2);
    // motion-blur disc
    const grad = g.createRadialGradient(0, 0, 4, 0, 0, S / 2);
    grad.addColorStop(0, 'rgba(180,200,255,0.10)');
    grad.addColorStop(0.85, 'rgba(180,200,255,0.16)');
    grad.addColorStop(1, 'rgba(180,200,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, S / 2, 0, Math.PI * 2);
    g.fill();
    // two blades
    g.fillStyle = 'rgba(20,22,34,0.85)';
    g.fillRect(-S / 2 + 2, -1.5, S - 4, 3);
    g.fillStyle = 'rgba(20,22,34,0.45)';
    g.fillRect(-1.5, -S / 2 + 2, 3, S - 4);
    g.fillStyle = '#56628c';
    g.fillRect(-3, -3, 6, 6);
    scene.textures.addCanvas('heli_rotor', c);
  }
  {
    const [c, g] = canvas(12, 12);
    g.strokeStyle = 'rgba(30,32,46,0.8)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(6, 6, 5, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = 'rgba(30,32,46,0.6)';
    g.fillRect(0, 5, 12, 2);
    scene.textures.addCanvas('heli_tail', c);
  }
  {
    const [c, g] = canvas(12, 10);
    const px = (x: number, y: number, w: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
    px(4, 0, 4, 3, '#56628c');
    px(1, 2, 10, 2, '#8a93b8');
    px(0, 3, 2, 6, '#8a93b8');
    px(10, 3, 2, 6, '#8a93b8');
    px(1, 8, 2, 2, '#ffd23f');
    px(9, 8, 2, 2, '#ffd23f');
    scene.textures.addCanvas('heli_claw', c);
  }
  {
    const S = 72;
    const [c, g] = canvas(S, S);
    g.strokeStyle = 'rgba(255,210,63,0.85)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2 - 4, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = 'rgba(255,210,63,0.35)';
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2 - 10, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = 'rgba(240,240,250,0.85)';
    g.fillRect(S / 2 - 12, S / 2 - 14, 5, 28);
    g.fillRect(S / 2 + 7, S / 2 - 14, 5, 28);
    g.fillRect(S / 2 - 7, S / 2 - 2, 14, 5);
    scene.textures.addCanvas('heli_pad', c);
  }
}

export class HeliViews {
  private scene: Phaser.Scene;
  private views = new Map<number, View>();
  private g: Phaser.GameObjects.Graphics;
  private pad: Img | null = null;
  private seen = 0;
  /** Smoke from a damaged / falling helicopter (Fx.setBurning). */
  setBurning: (key: string, x: number, y: number, intensity: number) => void = () => {};

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    makeTextures(scene);
    this.g = scene.add.graphics().setDepth(FLY_DEPTH + 30);
  }

  /** New map: paint the helipad. */
  setMap(map: CityMap): void {
    const p = heliPad(map);
    if (!this.pad) this.pad = this.scene.add.image(p.x, p.y, 'heli_pad').setDepth(DEPTH.decal + 2).setAlpha(0.9);
    this.pad.setPosition(p.x, p.y);
  }

  clear(): void {
    for (const [id, v] of this.views) this.kill(id, v);
    this.views.clear();
    this.g.clear();
  }

  private kill(id: number, v: View): void {
    v.body.destroy();
    v.rotor.destroy();
    v.tail.destroy();
    v.shadow.destroy();
    v.claw.destroy();
    v.light.destroy();
    v.tag.destroy();
    this.setBurning(`heli${id}`, 0, 0, 0);
  }

  /** Where the hanging cargo is drawn (for the cable). */
  cargoTop(h: HeliState): { x: number; y: number } {
    return { x: h.x, y: h.y - CARGO_LIFT - 6 };
  }

  sync(list: readonly HeliState[], players: readonly PlayerState[], dtMs: number, timeMs: number, dark: boolean): void {
    this.seen++;
    const g = this.g;
    g.clear();
    const view = this.scene.cameras.main.worldView;
    for (const h of list) {
      let v = this.views.get(h.id);
      if (!v) {
        const s = this.scene;
        v = {
          shadow: s.add.image(h.x, h.y, ATLAS, 'shadow').setDepth(DEPTH.shadow + 1).setAlpha(0.7),
          light: s.add.image(h.x, h.y, 'light').setDepth(DEPTH.groundLight + 6).setBlendMode(Phaser.BlendModes.ADD).setTint(0xcfe8ff).setScale(0.45, 0.45),
          claw: s.add.image(h.x, h.y, 'heli_claw').setDepth(FLY_DEPTH + 1),
          body: s.add.image(h.x, h.y, 'heli_body').setDepth(FLY_DEPTH + 10),
          tail: s.add.image(h.x, h.y, 'heli_tail').setDepth(FLY_DEPTH + 11),
          rotor: s.add.image(h.x, h.y, 'heli_rotor').setDepth(FLY_DEPTH + 12),
          tag: s.add
            .text(h.x, h.y, '', { fontFamily: TAG_FONT, fontSize: '10px', color: '#ffe680', stroke: '#0a0912', strokeThickness: 3 })
            .setOrigin(0.5, 1)
            .setDepth(DEPTH.overlay)
            .setResolution(3),
          spin: 0,
          seen: 0,
        };
        this.views.set(h.id, v);
      }
      v.seen = this.seen;
      const vis = h.x > view.x - 80 && h.x < view.right + 80 && h.y > view.y - 120 && h.y < view.bottom + 80;
      for (const o of [v.body, v.rotor, v.tail, v.shadow, v.claw, v.light]) o.setVisible(vis);
      const lift = h.alt * HELI.altPx;
      const bx = h.x;
      const by = h.y - lift;
      // rotor spins up with a pilot (and while falling it spins wildly)
      const rpm = h.crash > 0 ? 40 : h.pilot ? 24 : h.alt > 0.05 ? 18 : 3;
      v.spin += (rpm * dtMs) / 1000;
      v.body.setPosition(bx, by).setRotation(h.angle).setScale(BODY_SCALE);
      v.rotor.setPosition(bx + Math.cos(h.angle) * 3, by + Math.sin(h.angle) * 3).setRotation(v.spin).setScale(BODY_SCALE * 0.95);
      v.tail.setPosition(bx - Math.cos(h.angle) * 21 * BODY_SCALE, by - Math.sin(h.angle) * 21 * BODY_SCALE).setRotation(v.spin * 1.7).setScale(BODY_SCALE);
      // shadow: smaller and fainter the higher it flies; it marks where the claw reaches
      const sk = 1.6 - h.alt * 0.5;
      v.shadow.setPosition(h.x, h.y).setScale(sk * 2.4, sk * 1.6).setAlpha(0.35 + 0.35 * (1 - h.alt));
      v.light.setPosition(h.x, h.y).setAlpha(dark ? 0.08 : h.pilot ? 0.4 : 0.15);
      v.body.setTint(dark ? 0x8088a8 : 0xffffff);
      // claw: on the cable below the body; lowered toward the ground point
      const clawY = by + 8 + h.claw * (lift - 8);
      const hanging = h.cargo !== '';
      const cy = hanging ? h.y - CARGO_LIFT - 10 : clawY;
      v.claw.setPosition(bx, cy).setRotation(0);
      if (vis && (h.claw > 0.02 || hanging)) {
        g.lineStyle(1, 0x8a93b8, 0.9);
        g.lineBetween(bx, by + 4, bx, cy - 4);
      }
      // pilot name (others) and hp bar when hurt
      const pilot = h.pilot ? players.find((p) => p.id === h.pilot) : undefined;
      const txt = pilot ? `${pilot.name} 헬기` : h.alt < 0.05 ? '헬기 · E 탑승' : '';
      if (v.tag.text !== txt) v.tag.setText(txt);
      v.tag.setPosition(Math.round(bx), Math.round(by - 20)).setVisible(vis && !!txt);
      if (vis && h.hp < HELI.hp && h.crash <= 0) {
        const f = Math.max(0, h.hp / HELI.hp);
        g.fillStyle(0x0a0912, 0.85);
        g.fillRect(bx - 13, by - 17, 26, 4);
        g.fillStyle(f > 0.5 ? 0x7dff6a : f > 0.25 ? 0xffd23f : 0xff3a4a, 1);
        g.fillRect(bx - 12, by - 16, Math.max(1, Math.round(24 * f)), 2);
      }
      // smoke when badly hurt or falling
      const smoke = h.crash > 0 ? 1 : h.hp < HELI.hp * 0.4 ? 0.5 : 0;
      this.setBurning(`heli${h.id}`, bx, by, smoke);
      if (h.crash > 0) v.body.setRotation(h.angle + timeMs / 60);
    }
    for (const [id, v] of this.views)
      if (v.seen !== this.seen) {
        this.kill(id, v);
        this.views.delete(id);
      }
  }
}
