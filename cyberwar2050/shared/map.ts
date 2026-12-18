// Deterministic city generator shared by server (collision, spawns) and client (rendering).
// generateCity(seed) must return identical output on both sides: only use the seeded rng here.
// Owner: orchestrator.
import { MAP_COLS, MAP_ROWS, TILE } from './constants.ts';

export const Ground = {
  ROAD: 0,
  SIDEWALK: 1,
  PLAZA: 2,
  PARK: 3,
  LOT: 4, // under a building, or the yard of a depot
  ALLEY: 5,
} as const;
export type GroundType = (typeof Ground)[keyof typeof Ground];

export type BuildingKind = 'tower' | 'shop' | 'hab' | 'factory';

export interface NeonSign {
  text: string;
  color: number; // 0xRRGGBB
  side: 'n' | 's' | 'e' | 'w'; // which wall faces the street
}

export interface Building {
  id: number; // 1..999
  kind: BuildingKind;
  x: number; // world units, tile aligned
  y: number;
  w: number;
  h: number;
  floors: number; // 1..8, visual height
  style: number; // 0..5 palette / facade variant
  maxHp: number;
  sign: NeonSign | null;
  vault?: boolean; // enterable vault building (walls + door + chest instead of a solid block)
}

export type PropKind =
  | 'lamp'
  | 'vending'
  | 'bin'
  | 'bench'
  | 'tree'
  | 'barrel'
  | 'tank'
  | 'transformer'
  | 'crate'
  | 'hydrant'
  | 'kiosk';

export interface PropSpec {
  radius: number;
  maxHp: number;
  solid: boolean; // blocks movement while alive
  explosive: { radius: number; damage: number } | null;
}

export const PROP_SPECS: Record<PropKind, PropSpec> = {
  lamp: { radius: 3, maxHp: 25, solid: true, explosive: null },
  vending: { radius: 6, maxHp: 60, solid: true, explosive: null },
  bin: { radius: 4, maxHp: 20, solid: true, explosive: null },
  bench: { radius: 6, maxHp: 30, solid: false, explosive: null },
  tree: { radius: 6, maxHp: 50, solid: true, explosive: null },
  barrel: { radius: 5, maxHp: 22, solid: true, explosive: { radius: 48, damage: 55 } },
  tank: { radius: 10, maxHp: 70, solid: true, explosive: { radius: 84, damage: 90 } },
  transformer: { radius: 7, maxHp: 55, solid: true, explosive: { radius: 56, damage: 60 } },
  crate: { radius: 6, maxHp: 30, solid: true, explosive: null },
  hydrant: { radius: 3, maxHp: 35, solid: true, explosive: null },
  kiosk: { radius: 8, maxHp: 80, solid: true, explosive: null },
};

export interface Prop {
  id: number; // 5000+
  kind: PropKind;
  x: number;
  y: number;
  variant: number; // 0..3 visual variant
}

export interface Span {
  a: number; // first tile index (inclusive)
  b: number; // last tile index (exclusive)
}

export interface SpawnPoint {
  x: number;
  y: number;
}

export interface VehicleSpawn {
  x: number;
  y: number;
  angle: number;
}

export interface CityMap {
  seed: number;
  cols: number;
  rows: number;
  width: number;
  height: number;
  ground: Uint8Array; // cols*rows, GroundType per tile, index = ty*cols+tx
  roadsV: Span[]; // vertical road columns
  roadsH: Span[]; // horizontal road rows
  buildings: Building[];
  props: Prop[];
  spawns: SpawnPoint[]; // player spawn points (sidewalk / plaza)
  vehicleSpawns: VehicleSpawn[]; // parking spots on roads, angle along the road
  districts: { x: number; y: number; w: number; h: number; type: 'dense' | 'plaza' | 'park' | 'depot' }[];
}

export const BUILDING_ID_MIN = 1;
export const PROP_ID_MIN = 5000;
export const DYNAMIC_ID_MIN = 100000;

/** mulberry32: small, fast, deterministic. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIGN_TEXTS = [
  'NEO RAMEN', 'VOLT 24', 'KAIRO SYS', 'DREAM.EXE', 'SYNTHBANK', 'HYPERFOOD', 'NOODLE//', 'OHM MART',
  '넷카페', '라멘', '수리점', '코인방', '전자상가', '24시', '노래방', '편의점', 'CHROME', 'PIXEL INN',
  'GRID TAXI', 'MOTEL Z', 'BYTE BAR', 'ZEROKIM', 'NANO MED', 'ARC CLUB',
];
const SIGN_COLORS = [0xff3cac, 0x22e6ff, 0xffd23f, 0x7dff6a, 0xb18cff, 0xff6b35];

function buildingHp(w: number, h: number, kind: BuildingKind): number {
  const tiles = (w / TILE) * (h / TILE);
  const k = kind === 'factory' ? 1.3 : kind === 'tower' ? 1.2 : 1;
  return Math.round((220 + tiles * 12) * k);
}

/** Split [0, total) into roads and blocks. Returns road spans; blocks are the gaps. */
function cutRoads(rng: () => number, total: number): Span[] {
  const roads: Span[] = [];
  let p = 0;
  // border road around the whole map so every block has street access
  roads.push({ a: 0, b: 3 });
  p = 3;
  while (p < total - 3) {
    const block = 13 + Math.floor(rng() * 8); // 13..20 tiles
    if (p + block >= total - 3 - 10) break;
    p += block;
    const width = rng() < 0.25 ? 6 : 4;
    roads.push({ a: p, b: p + width });
    p += width;
  }
  roads.push({ a: total - 3, b: total });
  return roads;
}

export function generateCity(seed: number): CityMap {
  const rng = makeRng(seed);
  const cols = MAP_COLS;
  const rows = MAP_ROWS;
  const ground = new Uint8Array(cols * rows).fill(Ground.LOT);
  const roadsV = cutRoads(rng, cols);
  const roadsH = cutRoads(rng, rows);
  const set = (tx: number, ty: number, g: GroundType) => {
    if (tx >= 0 && ty >= 0 && tx < cols && ty < rows) ground[ty * cols + tx] = g;
  };
  for (const r of roadsV) for (let x = r.a; x < r.b; x++) for (let y = 0; y < rows; y++) set(x, y, Ground.ROAD);
  for (const r of roadsH) for (let y = r.a; y < r.b; y++) for (let x = 0; x < cols; x++) set(x, y, Ground.ROAD);

  const buildings: Building[] = [];
  const props: Prop[] = [];
  const spawns: SpawnPoint[] = [];
  const vehicleSpawns: VehicleSpawn[] = [];
  const districts: CityMap['districts'] = [];
  let nextBuilding = BUILDING_ID_MIN;
  let nextProp = PROP_ID_MIN;
  const addProp = (kind: PropKind, tx: number, ty: number, ox = 0.5, oy = 0.5) => {
    props.push({ id: nextProp++, kind, x: (tx + ox) * TILE, y: (ty + oy) * TILE, variant: Math.floor(rng() * 4) });
  };

  const addBuilding = (tx: number, ty: number, tw: number, th: number, kind: BuildingKind) => {
    for (let y = ty; y < ty + th; y++) for (let x = tx; x < tx + tw; x++) set(x, y, Ground.LOT);
    const floors =
      kind === 'tower' ? 5 + Math.floor(rng() * 4) : kind === 'factory' ? 2 + Math.floor(rng() * 2) : kind === 'shop' ? 1 + Math.floor(rng() * 2) : 3 + Math.floor(rng() * 3);
    const sides: NeonSign['side'][] = ['n', 's', 'e', 'w'];
    const sign: NeonSign | null =
      rng() < (kind === 'shop' ? 0.95 : 0.6)
        ? {
            text: SIGN_TEXTS[Math.floor(rng() * SIGN_TEXTS.length)],
            color: SIGN_COLORS[Math.floor(rng() * SIGN_COLORS.length)],
            side: sides[Math.floor(rng() * 4)],
          }
        : null;
    const b: Building = {
      id: nextBuilding++,
      kind,
      x: tx * TILE,
      y: ty * TILE,
      w: tw * TILE,
      h: th * TILE,
      floors,
      style: Math.floor(rng() * 6),
      maxHp: 0,
      sign,
    };
    b.maxHp = buildingHp(b.w, b.h, kind);
    buildings.push(b);
  };

  /** Recursively split a lot into buildings separated by 1-tile alleys. */
  const subdivide = (tx: number, ty: number, tw: number, th: number, depth: number) => {
    const canSplitX = tw >= 9;
    const canSplitY = th >= 9;
    if ((canSplitX || canSplitY) && (depth < 2 || rng() < 0.55)) {
      const splitX = canSplitX && (!canSplitY || tw > th || (tw === th && rng() < 0.5));
      if (splitX) {
        const cut = 4 + Math.floor(rng() * (tw - 8));
        for (let y = ty; y < ty + th; y++) set(tx + cut, y, Ground.ALLEY);
        subdivide(tx, ty, cut, th, depth + 1);
        subdivide(tx + cut + 1, ty, tw - cut - 1, th, depth + 1);
      } else {
        const cut = 4 + Math.floor(rng() * (th - 8));
        for (let x = tx; x < tx + tw; x++) set(x, ty + cut, Ground.ALLEY);
        subdivide(tx, ty, tw, cut, depth + 1);
        subdivide(tx, ty + cut + 1, tw, th - cut - 1, depth + 1);
      }
      return;
    }
    const area = tw * th;
    const kind: BuildingKind = area >= 70 && rng() < 0.6 ? 'tower' : area <= 30 ? 'shop' : rng() < 0.2 ? 'factory' : 'hab';
    addBuilding(tx, ty, tw, th, kind);
  };

  // blocks = rectangles between consecutive roads. District types are dealt from a shuffled deck
  // so every city has fuel depots (chain reactions) and open plazas/parks.
  const blockCount = (roadsV.length - 1) * (roadsH.length - 1);
  const deck: CityMap['districts'][number]['type'][] = [];
  for (let k = 0; k < blockCount; k++) deck.push(k < 3 ? 'depot' : k < 7 ? 'plaza' : k < 10 ? 'park' : 'dense');
  for (let k = deck.length - 1; k > 0; k--) {
    const r = Math.floor(rng() * (k + 1));
    [deck[k], deck[r]] = [deck[r], deck[k]];
  }
  for (let i = 0; i < roadsV.length - 1; i++) {
    for (let j = 0; j < roadsH.length - 1; j++) {
      const bx = roadsV[i].b;
      const bw = roadsV[i + 1].a - bx;
      const by = roadsH[j].b;
      const bh = roadsH[j + 1].a - by;
      if (bw < 6 || bh < 6) continue;
      // sidewalk ring
      for (let x = bx; x < bx + bw; x++) {
        set(x, by, Ground.SIDEWALK);
        set(x, by + bh - 1, Ground.SIDEWALK);
      }
      for (let y = by; y < by + bh; y++) {
        set(bx, y, Ground.SIDEWALK);
        set(bx + bw - 1, y, Ground.SIDEWALK);
      }
      const ix = bx + 1;
      const iy = by + 1;
      const iw = bw - 2;
      const ih = bh - 2;
      const type = deck[i * (roadsH.length - 1) + j];
      districts.push({ x: bx * TILE, y: by * TILE, w: bw * TILE, h: bh * TILE, type });

      if (type === 'dense') {
        subdivide(ix, iy, iw, ih, 0);
        // explosive clutter in alleys
        for (let y = iy; y < iy + ih; y++)
          for (let x = ix; x < ix + iw; x++)
            if (ground[y * cols + x] === Ground.ALLEY && rng() < 0.05) addProp(rng() < 0.7 ? 'barrel' : 'crate', x, y);
      } else if (type === 'plaza') {
        for (let y = iy; y < iy + ih; y++) for (let x = ix; x < ix + iw; x++) set(x, y, Ground.PLAZA);
        const cx = ix + Math.floor(iw / 2);
        const cy = iy + Math.floor(ih / 2);
        addProp('kiosk', cx, cy, 0, 0);
        for (let k = 0; k < 6; k++) addProp(rng() < 0.5 ? 'bench' : 'tree', ix + 1 + Math.floor(rng() * (iw - 2)), iy + 1 + Math.floor(rng() * (ih - 2)));
        addProp('vending', ix + 1, iy + 1);
        addProp('vending', ix + iw - 2, iy + ih - 2);
        addProp('transformer', ix + iw - 2, iy + 1);
        spawns.push({ x: (cx + 2) * TILE, y: (cy + 2) * TILE }, { x: (cx - 2) * TILE, y: (cy - 2) * TILE });
      } else if (type === 'park') {
        for (let y = iy; y < iy + ih; y++) for (let x = ix; x < ix + iw; x++) set(x, y, Ground.PARK);
        // cross path
        const cx = ix + Math.floor(iw / 2);
        const cy = iy + Math.floor(ih / 2);
        for (let x = ix; x < ix + iw; x++) set(x, cy, Ground.PLAZA);
        for (let y = iy; y < iy + ih; y++) set(cx, y, Ground.PLAZA);
        for (let k = 0; k < Math.floor((iw * ih) / 14); k++) {
          const tx = ix + Math.floor(rng() * iw);
          const ty = iy + Math.floor(rng() * ih);
          if (tx !== cx && ty !== cy) addProp('tree', tx, ty);
        }
        addProp('bench', cx + 1, cy - 1);
        addProp('bench', cx - 1, cy + 1);
        spawns.push({ x: (cx + 0.5) * TILE, y: (cy + 0.5) * TILE });
      } else {
        // depot: yard with fuel tanks and barrels (chain-reaction playground) + a warehouse
        const ww = Math.max(4, Math.floor(iw * 0.45));
        addBuilding(ix, iy, ww, Math.max(4, Math.floor(ih * 0.6)), 'factory');
        for (let y = iy; y < iy + ih; y++) for (let x = ix + ww + 1; x < ix + iw; x++) set(x, y, Ground.LOT);
        const yx = ix + ww + 2;
        const yy = iy + 1;
        const tanks = 2 + Math.floor(rng() * 2);
        for (let k = 0; k < tanks; k++) addProp('tank', yx + 1 + k * 3, yy + 1, 0, 0);
        for (let k = 0; k < 7; k++) addProp('barrel', yx + Math.floor(rng() * Math.max(1, iw - ww - 3)), yy + 3 + Math.floor(rng() * Math.max(1, ih - 5)));
        addProp('transformer', ix + ww + 1, iy + ih - 2);
        for (let k = 0; k < 3; k++) addProp('crate', yx + k, iy + ih - 2);
      }

      // street furniture on the sidewalk ring
      for (let x = bx + 2; x < bx + bw - 2; x += 8) {
        addProp('lamp', x, by, 0.5, 0.25);
        addProp('lamp', x + 3, by + bh - 1, 0.5, 0.75);
      }
      for (let y = by + 3; y < by + bh - 3; y += 8) {
        addProp('lamp', bx, y, 0.25, 0.5);
        addProp('lamp', bx + bw - 1, y + 2, 0.75, 0.5);
      }
      if (rng() < 0.6) addProp('hydrant', bx + 1 + Math.floor(rng() * (bw - 2)), by, 0.5, 0.6);
      if (rng() < 0.7) addProp(rng() < 0.5 ? 'vending' : 'bin', bx + bw - 1, by + 1 + Math.floor(rng() * (bh - 2)), 0.6, 0.5);
      if (rng() < 0.5) addProp('bin', bx + 1 + Math.floor(rng() * (bw - 2)), by + bh - 1, 0.5, 0.4);
      if (rng() < 0.35) addProp('barrel', bx, by + 1 + Math.floor(rng() * (bh - 2)), 0.4, 0.5);
      spawns.push({ x: (bx + Math.floor(bw / 2) + 0.5) * TILE, y: (by + 0.5) * TILE });
    }
  }

  // parking spots: along road edges, facing along the road
  for (const r of roadsV) {
    if (r.b - r.a < 4) continue;
    for (let y = 6; y < rows - 6; y += 9) {
      if (rng() < 0.45) {
        const right = rng() < 0.5;
        const tx = right ? r.b - 2 : r.a + 1;
        const ty = y;
        if (ground[ty * cols + tx] === Ground.ROAD && !roadsH.some((h) => ty >= h.a - 1 && ty < h.b + 1))
          vehicleSpawns.push({ x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE, angle: right ? Math.PI / 2 : -Math.PI / 2 });
      }
    }
  }
  for (const r of roadsH) {
    if (r.b - r.a < 4) continue;
    for (let x = 6; x < cols - 6; x += 9) {
      if (rng() < 0.45) {
        const bottom = rng() < 0.5;
        const ty = bottom ? r.b - 2 : r.a + 1;
        const tx = x;
        if (ground[ty * cols + tx] === Ground.ROAD && !roadsV.some((v) => tx >= v.a - 1 && tx < v.b + 1))
          vehicleSpawns.push({ x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE, angle: bottom ? Math.PI : 0 });
      }
    }
  }

  markVaults(buildings, seed);
  return {
    seed,
    cols,
    rows,
    width: cols * TILE,
    height: rows * TILE,
    ground,
    roadsV,
    roadsH,
    buildings,
    props,
    spawns,
    vehicleSpawns,
    districts,
  };
}

// ---------------- queries ----------------

export function groundAt(map: CityMap, x: number, y: number): GroundType | -1 {
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  if (tx < 0 || ty < 0 || tx >= map.cols || ty >= map.rows) return -1;
  return map.ground[ty * map.cols + tx] as GroundType;
}

/** Ids of buildings and props, in one list, as used by the destructible hp table. */
export function allDestructibleIds(map: CityMap): number[] {
  return [...map.buildings.map((b) => b.id), ...map.props.map((p) => p.id)];
}

export function destructibleMaxHp(map: CityMap, id: number): number {
  if (id >= PROP_ID_MIN) {
    const p = map.props[id - PROP_ID_MIN];
    return p ? PROP_SPECS[p.kind].maxHp : 0;
  }
  const b = map.buildings[id - BUILDING_ID_MIN];
  return b ? b.maxHp : 0;
}

export function getBuilding(map: CityMap, id: number): Building | undefined {
  return map.buildings[id - BUILDING_ID_MIN];
}

export function getProp(map: CityMap, id: number): Prop | undefined {
  return map.props[id - PROP_ID_MIN];
}

/** Building damage stage from hp: 0 intact, 1 cracked (<66%), 2 burning (<33%), 3 collapsed (<=0). */
export function buildingStage(hp: number, maxHp: number): number {
  if (hp <= 0) return 3;
  const f = hp / maxHp;
  return f < 0.33 ? 2 : f < 0.66 ? 1 : 0;
}

// ---------------- vault buildings ----------------
// A few big buildings can be entered: perimeter walls with a door on the south side, an inner wall
// with a gap (two tight rooms), and a vault chest in the back room. Chosen deterministically from the
// seed so client and server agree; spread across the city.

export const VAULT_COUNT = 5;
export const VAULT_WALL = 6; // wall thickness
export const VAULT_DOOR = 20; // door / inner gap width (a player fits, a car does not)
export const WALL_ID_MIN = 800000; // collider ids of vault wall segments

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function markVaults(buildings: Building[], seed: number): void {
  const rng = makeRng((seed ^ 0xa11) >>> 0);
  const cands = buildings.filter((b) => b.w >= 96 && b.h >= 96);
  const chosen: Building[] = [];
  while (chosen.length < VAULT_COUNT && cands.length) {
    // farthest-first spread (random start)
    let best = chosen.length === 0 ? cands[Math.floor(rng() * cands.length)] : cands[0];
    if (chosen.length) {
      let bd = -1;
      for (const c of cands) {
        const d = Math.min(...chosen.map((o) => Math.hypot(o.x - c.x, o.y - c.y)));
        if (d > bd) {
          bd = d;
          best = c;
        }
      }
    }
    chosen.push(best);
    cands.splice(cands.indexOf(best), 1);
  }
  for (const b of chosen) {
    b.vault = true;
    b.sign = { text: 'VAULT 금고', color: 0xffd23f, side: 's' };
  }
}

export function vaultBuildings(map: CityMap): Building[] {
  return map.buildings.filter((b) => b.vault);
}

/** Wall segments of a vault building (absolute world rects). */
export function vaultWalls(b: Building): Rect[] {
  const T = VAULT_WALL;
  const D = VAULT_DOOR;
  const half = (b.w - D) / 2;
  const iy = Math.round(b.y + b.h * 0.45); // inner wall
  const gapX = Math.round(b.x + b.w * 0.3); // inner gap start
  return [
    { x: b.x, y: b.y, w: b.w, h: T }, // north
    { x: b.x, y: b.y, w: T, h: b.h }, // west
    { x: b.x + b.w - T, y: b.y, w: T, h: b.h }, // east
    { x: b.x, y: b.y + b.h - T, w: half, h: T }, // south, left of the door
    { x: b.x + b.w - half, y: b.y + b.h - T, w: half, h: T }, // south, right of the door
    { x: b.x, y: iy, w: gapX - b.x, h: T }, // inner wall, left of its gap
    { x: gapX + D, y: iy, w: b.x + b.w - gapX - D, h: T }, // inner wall, right of its gap
  ];
}

/** Where the vault chest sits (back room, away from the inner gap). */
export function vaultChest(b: Building): { x: number; y: number } {
  return { x: Math.round(b.x + b.w * 0.72), y: Math.round(b.y + b.h * 0.22) };
}

/**
 * The helipad: the middle of a depot yard (open LOT ground with hazard paint, not under a building),
 * deterministic per map so the client can paint the pad. Falls back to a plaza, then the map centre.
 */
export function heliPad(map: CityMap): { x: number; y: number } {
  const under = (tx: number, ty: number) => {
    const x = (tx + 0.5) * TILE;
    const y = (ty + 0.5) * TILE;
    for (const b of map.buildings) if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) return true;
    return false;
  };
  const clearOfProps = (x: number, y: number) => {
    for (const p of map.props) if (Math.hypot(p.x - x, p.y - y) < 26 + PROP_SPECS[p.kind].radius) return false;
    // and room around it: not against a building wall
    for (const b of map.buildings) {
      const cx = Math.max(b.x, Math.min(x, b.x + b.w));
      const cy = Math.max(b.y, Math.min(y, b.y + b.h));
      if (Math.hypot(cx - x, cy - y) < 36) return false;
    }
    return true;
  };
  const yards: { x: number; y: number; n: number }[] = [];
  for (const d of map.districts) {
    if (d.type !== 'depot') continue;
    const tiles: [number, number][] = [];
    let sx = 0;
    let sy = 0;
    for (let ty = Math.floor(d.y / TILE); ty < Math.floor((d.y + d.h) / TILE); ty++)
      for (let tx = Math.floor(d.x / TILE); tx < Math.floor((d.x + d.w) / TILE); tx++) {
        if (map.ground[ty * map.cols + tx] !== Ground.LOT || under(tx, ty)) continue;
        tiles.push([tx, ty]);
        sx += tx;
        sy += ty;
      }
    if (tiles.length <= 6) continue;
    const cx = sx / tiles.length;
    const cy = sy / tiles.length;
    // the yard tile nearest its middle with no barrel / crate / tank on the pad
    tiles.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    const t = tiles.find(([tx, ty]) => clearOfProps((tx + 0.5) * TILE, (ty + 0.5) * TILE)) ?? tiles[0];
    yards.push({ x: (t[0] + 0.5) * TILE, y: (t[1] + 0.5) * TILE, n: tiles.length });
  }
  if (yards.length) {
    // the yard nearest the map centre (a pad far in a corner makes for long flights)
    yards.sort((a, b) => Math.hypot(a.x - map.width / 2, a.y - map.height / 2) - Math.hypot(b.x - map.width / 2, b.y - map.height / 2));
    return { x: Math.round(yards[0].x), y: Math.round(yards[0].y) };
  }
  const plaza = map.districts.find((d) => d.type === 'plaza');
  if (plaza) return { x: Math.round(plaza.x + plaza.w / 2 + TILE * 2), y: Math.round(plaza.y + plaza.h / 2 + TILE * 2) };
  return { x: Math.round(map.width / 2), y: Math.round(map.height / 2) };
}
