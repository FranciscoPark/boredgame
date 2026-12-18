// fx-ui harness: drives Lobby / Hud / Fx / Sfx with a fake world, no server needed.
//   /ui-dev.html?view=lobby            title screen
//   /ui-dev.html                        bare Phaser city + fx + HUD with scripted events
//   &state=downed|dead|vehicle|lowhp     put "me" into a state
//   &auto=0                              no scripted events (drive via window.__dev)
import Phaser from 'phaser';
import '../ui/style.css';
import { createLobby } from '../ui/lobby.ts';
import { createHud } from '../ui/Hud.ts';
import { createFx } from '../fx/Fx.ts';
import { createSfx } from '../audio/Sfx.ts';
import { engine } from '../audio/engine.ts';
import type { EventCtx, Fx, Hud, NetClient, RenderState, Sfx } from '../contracts.ts';
import { generateCity, Ground, getBuilding } from '../../../shared/map.ts';
import type { CityMap } from '../../../shared/map.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { NpcState, PlayerState, VehicleState } from '../../../shared/types.ts';
import { PLAYER_COLORS, PLAYER_MAX_HP, STAMINA_MAX, WEAPONS, GRENADE, DOWNED_HP, VEHICLES } from '../../../shared/constants.ts';

const params = new URLSearchParams(location.search);
const view = params.get('view') ?? 'game';
const state = params.get('state') ?? '';
const auto = params.get('auto') !== '0';
const uiRoot = document.getElementById('ui')!;

declare global {
  interface Window {
    __dev: Record<string, unknown>;
  }
}
window.__dev = {};

if (view === 'lobby') {
  const lobby = createLobby(uiRoot);
  window.__dev.lobby = lobby;
  (async () => {
    for (;;) {
      const req = await lobby.waitForSubmit();
      lobby.setBusy(true);
      await new Promise((r) => setTimeout(r, 900));
      if (req.action === 'join' && req.code === 'XXXX') lobby.showError('방을 찾을 수 없다 (XXXX)');
      else {
        lobby.hide();
        break;
      }
    }
  })();
} else {
  if (!params.has('help')) localStorage.setItem('cw2050.helpSeen', '1');
  startGame();
}

function mkPlayer(id: string, name: string, color: number, x: number, y: number, patch: Partial<PlayerState> = {}): PlayerState {
  return {
    id, name, color, score: 0, special: '', specialAmmo: 0, dmgUp: 0, speedUp: 0, armor: 0, streak: 0,  x, y, vx: 0, vy: 0, aim: 0, hp: PLAYER_MAX_HP, life: 'alive', downHp: DOWNED_HP, downT: 0, respawnT: 0, protectT: 0,
    stamina: STAMINA_MAX, sprinting: false, dodgeT: 0, weapon: 'blaster', ammo: WEAPONS.blaster.mag, reloadT: 0, grenades: GRENADE.maxCharges,
    grenadeT: 0, vehicle: 0, seat: 0, reviveT: 0, healing: '', kills: 0, deaths: 0, revives: 0, chaos: 0, host: false, ...patch,
  };
}

function startGame() {
  const map: CityMap = generateCity(2050);
  const destr = new Map<number, number>();
  for (const b of map.buildings) destr.set(b.id, b.maxHp);
  for (const p of map.props) destr.set(p.id, 30);
  // a plaza spawn near the middle
  const sp = map.spawns.reduce((a, b) => (Math.hypot(b.x - 1024, b.y - 1024) < Math.hypot(a.x - 1024, a.y - 1024) ? b : a));
  const cx = sp.x;
  const cy = sp.y;

  const me = mkPlayer('p1', '네온고양이', 0, cx, cy, { hp: 64, host: true, kills: 7, deaths: 2, revives: 3, chaos: 2140, stamina: 62, ammo: 11, grenades: 1, grenadeT: 3.1 });
  const players: PlayerState[] = [
    me,
    mkPlayer('p2', 'ZERO', 1, cx + 60, cy - 30, { kills: 9, deaths: 4, chaos: 1780, hp: 82 }),
    mkPlayer('p3', '김치맨', 2, cx - 70, cy + 40, { kills: 3, deaths: 5, revives: 6, chaos: 3310, hp: 35, weapon: 'nano' }),
    mkPlayer('p4', 'byte_witch', 3, cx + 20, cy + 80, { kills: 5, deaths: 3, chaos: 990, life: 'downed', downHp: 26, downT: 7.4, hp: 0 }),
    mkPlayer('p5', '라멘중독', 4, cx - 120, cy - 90, { kills: 1, deaths: 6, chaos: 450, vehicle: 100003 }),
  ];
  const vehicles: VehicleState[] = map.vehicleSpawns.slice(0, 12).map((s, i) => ({
    id: 100000 + i, kind: (['coupe', 'truck', 'bike'] as const)[i % 3], x: s.x, y: s.y, angle: s.angle, vx: 0, vy: 0, steer: 0,
    hp: 100, cond: 'ok', burnT: 0, seats: ['', '', ''].slice(0, VEHICLES[(['coupe', 'truck', 'bike'] as const)[i % 3]].seats), skid: false, color: i % 6,
  }));
  // a burning car and a wreck near me for the fx shot
  vehicles.push({ id: 100050, kind: 'coupe', x: cx + 90, y: cy + 10, angle: 0.4, vx: 0, vy: 0, steer: 0, hp: 0, cond: 'burning', burnT: 2, seats: ['', ''], skid: false, color: 1 });
  vehicles.push({ id: 100051, kind: 'truck', x: cx - 60, y: cy - 60, angle: 1.2, vx: 0, vy: 0, steer: 0, hp: 0, cond: 'wreck', burnT: 0, seats: ['', '', ''], skid: false, color: 2 });
  const npcs: NpcState[] = [];
  for (let i = 0; i < 18; i++) {
    const kind = i < 3 ? 'enforcer' : i < 8 ? 'drone' : 'civ';
    const s = map.spawns[(i * 7) % map.spawns.length];
    npcs.push({ id: 200000 + i, kind, x: s.x + 20, y: s.y + 10, angle: 0, hp: 30, mode: 'walk', variant: i % 4 });
  }
  if (state === 'downed') Object.assign(me, { life: 'downed', hp: 0, downHp: 22, downT: 8.3, reviveT: 0.45 });
  if (state === 'dead') Object.assign(me, { life: 'dead', hp: 0, respawnT: 2.7 });
  if (state === 'lowhp') Object.assign(me, { hp: 18 });
  if (state === 'vehicle') {
    const v = vehicles[0];
    v.x = cx;
    v.y = cy;
    v.vx = 150;
    v.hp = 120;
    v.seats[0] = 'p1';
    Object.assign(me, { vehicle: v.id, seat: 0 });
  }
  if (state === 'protect') Object.assign(me, { protectT: 2.2, hp: 100 });

  const rs: RenderState = { serverTime: 0, me, players, vehicles, npcs, projectiles: [], pickups: [], vaults: [] };

  const net = {
    myId: 'p1',
    roomCode: 'NEON',
    debug: true,
    map,
    round: 1,
    destr,
    pingMs: 38,
    connected: true,
    setIntent() {},
    getRenderState: () => rs,
    drainEvents: () => [],
    drainDestrChanges: () => [],
    onMapReset() {},
    onDisconnect() {},
    resetMap() {
      queue.push({ t: 'mapReset', by: 'p1' });
    },
    newMatch() {
      queue.push({ t: 'mapReset', by: 'p1' });
    },
    debug_() {},
    roundInfo: { no: 1, phase: 'play', left: 187, leader: 'p2', double: false },
  } satisfies NetClient;

  const queue: GameEvent[] = [];
  let fx: Fx;
  let hud: Hud;
  const sfx: Sfx = createSfx();
  window.addEventListener('pointerdown', () => sfx.unlock());
  window.addEventListener('keydown', () => sfx.unlock());

  class DevScene extends Phaser.Scene {
    ctx!: EventCtx;
    gfx!: Phaser.GameObjects.Graphics;
    t = 0;
    constructor() {
      super('dev');
    }
    create() {
      drawCity(this, map);
      this.gfx = this.add.graphics().setDepth(1000);
      fx = createFx(this);
      hud = createHud({ net, root: uiRoot, sfx });
      const cam = this.cameras.main;
      cam.setZoom(2);
      cam.setBounds(0, 0, map.width, map.height);
      cam.centerOn(me.x, me.y);
      this.ctx = {
        myId: 'p1',
        map,
        rs,
        camera: cam,
        posOf: (a) => {
          const p = players.find((q) => q.id === a) ?? vehicles.find((q) => q.id === a) ?? npcs.find((q) => q.id === a);
          return p ? { x: p.x, y: p.y } : null;
        },
        nameOf: (a) => {
          const p = players.find((q) => q.id === a);
          if (p) return p.name;
          const n = npcs.find((q) => q.id === a);
          if (n) return n.kind === 'civ' ? '시민봇' : n.kind === 'drone' ? 'DRONE' : 'ENFORCER';
          const v = vehicles.find((q) => q.id === a);
          if (v) return v.kind;
          return '도시';
        },
      };
      // burning building near me
      const b = map.buildings.reduce((a, c) => (Math.hypot(c.x - cx, c.y - cy) < Math.hypot(a.x - cx, a.y - cy) ? c : a));
      fx.setBurning('b' + b.id, b.x + b.w / 2, b.y + b.h / 2, 1.4);
      destr.set(b.id, b.maxHp * 0.2);
      window.__dev = { ...window.__dev, fire, me, rs, fx, hud, sfx, engine, scene: this, map, players, vehicles };
      seedFeed();
    }
    update(_t: number, dtMs: number) {
      this.t += dtMs / 1000;
      // gentle motion so the world feels alive
      if (me.life === 'alive' && !me.vehicle && params.get('still') !== '1') {
        me.x = cx + Math.cos(this.t * 0.4) * 30;
        me.y = cy + Math.sin(this.t * 0.4) * 18;
      }
      const ptr = this.input.activePointer;
      const wp = this.cameras.main.getWorldPoint(ptr.x, ptr.y);
      me.aim = Math.atan2(wp.y - me.y, wp.x - me.x);
      if (me.vehicle) {
        const v = vehicles.find((q) => q.id === me.vehicle)!;
        me.x = v.x;
        me.y = v.y;
      }
      players[1].aim = this.t * 2;
      if (me.grenades < GRENADE.maxCharges) {
        me.grenadeT -= dtMs / 1000;
        if (me.grenadeT <= 0) {
          me.grenades++;
          me.grenadeT = GRENADE.rechargeTime;
        }
      }
      this.cameras.main.centerOn(me.x, me.y);
      rs.serverTime = this.t;
      for (const ev of queue.splice(0)) {
        fx.onEvent(ev, this.ctx);
        sfx.onEvent(ev, this.ctx);
        hud.onEvent(ev, this.ctx);
      }
      fx.update(dtMs, rs);
      sfx.update(rs, this.ctx);
      hud.update(rs, this.ctx);
      drawEntities(this.gfx, rs);
    }
  }

  function fire(ev: GameEvent) {
    queue.push(ev);
  }

  function seedFeed() {
    const evs: GameEvent[] = [
      { t: 'join', id: 'p5', name: '라멘중독' },
      { t: 'kill', victim: 'p3', by: 'p2', cause: 'blade', x: 0, y: 0 },
      { t: 'down', victim: 'p4', by: 200001, cause: 'npc', x: 0, y: 0 },
      { t: 'vehicleDestroyed', vid: 100050, x: cx + 90, y: cy + 10, by: 'p1' },
      { t: 'revive', target: 'p2', by: 'p3', x: 0, y: 0 },
      { t: 'kill', victim: 'p5', by: 'p1', cause: 'grenade', x: cx - 200, y: cy },
      { t: 'buildingDestroyed', id: 3, x: 0, y: 0, by: 'p2' },
    ];
    evs.forEach((e) => queue.push(e));
  }

  // scripted demo loop
  if (auto) {
    let k = 0;
    setInterval(() => {
      k++;
      const ox = cx + (Math.random() - 0.5) * 200;
      const oy = cy + (Math.random() - 0.5) * 120;
      if (k % 6 === 0) {
        // chain reaction: three blasts in a row
        for (let i = 0; i < 4; i++) setTimeout(() => fire({ t: 'explosion', x: ox + i * 26, y: oy + i * 8, r: 48 + i * 8, by: 'p1', source: i ? 'prop' : 'grenade' }), i * 180);
      } else if (k % 3 === 0) {
        fire({ t: 'explosion', x: ox, y: oy, r: 56, by: 'p2', source: 'grenade' });
      } else {
        fire({ t: 'shot', by: 'p2', x: players[1].x, y: players[1].y, a: players[1].aim, weapon: 'blaster' });
        fire({ t: 'hit', target: 200004, kind: 'npc', x: ox, y: oy, dmg: 11, by: 'p1', cause: 'blaster' });
        fire({ t: 'hit', target: 'p1', kind: 'player', x: me.x, y: me.y, dmg: 7, by: 200001, cause: 'npc' });
      }
    }, 900);
  }

  new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game',
    backgroundColor: '#07060f',
    pixelArt: true,
    scale: { mode: Phaser.Scale.RESIZE, width: innerWidth, height: innerHeight },
    scene: DevScene,
    banner: false,
  });
}

// ---------------------------------------------------------------- crude world drawing
const GROUND: Record<number, number> = {
  [Ground.ROAD]: 0x1b1a26,
  [Ground.SIDEWALK]: 0x2e2c3c,
  [Ground.PLAZA]: 0x34304a,
  [Ground.PARK]: 0x1d3a2a,
  [Ground.LOT]: 0x15131e,
  [Ground.ALLEY]: 0x22202e,
};

function drawCity(scene: Phaser.Scene, map: CityMap) {
  const g = scene.add.graphics().setDepth(0);
  for (let ty = 0; ty < map.rows; ty++) {
    let start = 0;
    for (let tx = 1; tx <= map.cols; tx++) {
      const a = map.ground[ty * map.cols + start];
      const b = tx < map.cols ? map.ground[ty * map.cols + tx] : -1;
      if (a !== b) {
        g.fillStyle(GROUND[a] ?? 0x111111, 1);
        g.fillRect(start * 16, ty * 16, (tx - start) * 16, 16);
        start = tx;
      }
    }
  }
  g.fillStyle(0xffd23f, 0.25);
  for (const r of map.roadsV) if (r.b - r.a >= 4) for (let y = 0; y < map.height; y += 24) g.fillRect(((r.a + r.b) / 2) * 16 - 1, y, 2, 10);
  for (const r of map.roadsH) if (r.b - r.a >= 4) for (let x = 0; x < map.width; x += 24) g.fillRect(x, ((r.a + r.b) / 2) * 16 - 1, 10, 2);
  const bg = scene.add.graphics().setDepth(10);
  for (const b of map.buildings) {
    const hgt = b.floors * 4;
    bg.fillStyle(0x0c0a14, 0.6);
    bg.fillRect(b.x + 4, b.y + 4, b.w, b.h);
    bg.fillStyle([0x2a2540, 0x302a48, 0x26304a, 0x3a2a3a, 0x2a3638, 0x342c44][b.style], 1);
    bg.fillRect(b.x, b.y - hgt, b.w, b.h);
    bg.fillStyle(0x4a4470, 1);
    bg.fillRect(b.x, b.y - hgt, b.w, 2);
    bg.fillStyle(0x1a1628, 1);
    bg.fillRect(b.x, b.y + b.h - hgt, b.w, hgt);
    for (let wy = b.y + b.h - hgt + 2; wy < b.y + b.h - 2; wy += 4)
      for (let wx = b.x + 2; wx < b.x + b.w - 2; wx += 4) {
        if (((wx * 7 + wy * 13) % 5) < 2) {
          bg.fillStyle(0xffc070, 0.55);
          bg.fillRect(wx, wy, 2, 2);
        }
      }
    if (b.sign) {
      bg.fillStyle(b.sign.color, 1);
      bg.fillRect(b.x + 3, b.y + b.h - hgt - 4, Math.min(b.w - 6, 30), 3);
    }
  }
  const pg = scene.add.graphics().setDepth(20);
  for (const p of map.props) {
    const col = p.kind === 'tree' ? 0x2f8a3c : p.kind === 'barrel' || p.kind === 'tank' ? 0xd0402a : p.kind === 'lamp' ? 0x9fefff : 0x7a7a8a;
    pg.fillStyle(col, 1);
    pg.fillCircle(p.x, p.y, p.kind === 'tank' ? 8 : p.kind === 'tree' ? 6 : 3);
  }
  void getBuilding;
}

function drawEntities(g: Phaser.GameObjects.Graphics, rs: RenderState) {
  g.clear();
  for (const v of rs.vehicles) {
    const spec = VEHICLES[v.kind];
    const c = Math.cos(v.angle);
    const s = Math.sin(v.angle);
    const L = spec.length / 2;
    const W = spec.width / 2;
    g.fillStyle(v.cond === 'wreck' ? 0x1e1e22 : v.cond === 'burning' ? 0x5a2a1a : [0xff3cac, 0x22e6ff, 0xffd23f, 0x7dff6a, 0xb18cff, 0xdddddd][v.color], 1);
    g.fillPoints(
      [
        { x: v.x + c * L - s * W, y: v.y + s * L + c * W },
        { x: v.x + c * L + s * W, y: v.y + s * L - c * W },
        { x: v.x - c * L + s * W, y: v.y - s * L - c * W },
        { x: v.x - c * L - s * W, y: v.y - s * L + c * W },
      ],
      true,
    );
  }
  for (const n of rs.npcs) {
    g.fillStyle(n.kind === 'civ' ? 0xb0b0c0 : 0xff3a4a, 1);
    g.fillCircle(n.x, n.y, n.kind === 'enforcer' ? 7 : 5);
  }
  for (const p of rs.players) {
    if (p.vehicle || p.life === 'dead') continue;
    g.fillStyle(PLAYER_COLORS[p.color], 1);
    g.fillCircle(p.x, p.y, 6);
    g.lineStyle(2, 0xffffff, 1);
    g.lineBetween(p.x, p.y, p.x + Math.cos(p.aim) * 10, p.y + Math.sin(p.aim) * 10);
  }
}
