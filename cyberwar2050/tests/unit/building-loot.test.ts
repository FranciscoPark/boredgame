// Loot from collapsed buildings: more and better from bigger buildings, on free ground, gone on reset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILDING_LOOT } from '../../shared/constants.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { damageDestructible } from '../../server/sim/destruction.ts';
import { initPickups, dropFromBuilding } from '../../server/sim/pickups.ts';

const tiles = (b: { w: number; h: number }) => (b.w / 16) * (b.h / 16);

test('loot by building size: small 0-1, medium 2, large 3+ with a weapon and a med kit', () => {
  const w = new TestWorld();
  initPickups(w);
  const count = (b: { id: number; x: number; y: number; w: number; h: number }) => {
    const before = new Set(w.pickups.keys());
    dropFromBuilding(w, b);
    return [...w.pickups.values()].filter((k) => !before.has(k.id));
  };
  const small = { id: 1, x: 400, y: 400, w: 64, h: 64 }; // 16 tiles
  const medium = { id: 2, x: 400, y: 400, w: 96, h: 96 }; // 36 tiles
  const large = { id: 3, x: 400, y: 400, w: 160, h: 160 }; // 100 tiles
  const huge = { id: 4, x: 400, y: 400, w: 192, h: 192 }; // 144 tiles
  let smallMax = 0;
  for (let i = 0; i < 30; i++) smallMax = Math.max(smallMax, count(small).length);
  assert.ok(tiles(small) < BUILDING_LOOT.smallTiles && smallMax <= 1);
  assert.equal(count(medium).length, BUILDING_LOOT.mediumItems);
  const L = count(large);
  assert.equal(L.length, BUILDING_LOOT.largeItems);
  assert.ok(L.some((k) => k.kind === 'shotgun' || k.kind === 'smg' || k.kind === 'rocket'), 'weapon');
  assert.ok(L.some((k) => k.kind === 'med'), 'med kit');
  const H = count(huge);
  assert.equal(H.length, BUILDING_LOOT.largeItems + 1);
  const coin = H.find((k) => k.kind === 'coin')!;
  assert.equal(coin.value, Math.round(BUILDING_LOOT.coinBase + tiles(huge) / 8));
});

test('a collapse spills loot on reachable ground with a buildingLoot event; a new round clears it', () => {
  const w = new TestWorld();
  initPickups(w);
  const b = [...w.map.buildings].sort((a, c) => tiles(c) - tiles(a))[0]; // the biggest
  damageDestructible(w, b.id, 1e6, { by: '', cause: 'debug', x: b.x, y: b.y });
  const ev = w.ofType('buildingLoot').find((e) => e.id === b.id);
  assert.ok(ev && ev.items.length >= BUILDING_LOOT.largeItems);
  for (const it of ev.items) {
    const pk = w.pickups.get(it.id)!;
    assert.ok(pk, 'item exists');
    assert.equal(w.collider.resolveCircle(pk.x, pk.y, 5).hit, null, 'item stuck in a wall');
  }
  initPickups(w);
  assert.ok(!ev.items.some((it) => w.pickups.has(it.id)), 'loot cleared on round reset');
});
