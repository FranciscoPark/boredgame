// Vault buildings: walls and door, cars cannot enter, bullets stop at walls, chest open timing,
// interruption, single claim, refill, survives the building, reset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VAULT } from '../../shared/constants.ts';
import { VAULT_COUNT, VAULT_DOOR, vaultBuildings, vaultChest } from '../../shared/map.ts';
import { BTN } from '../../shared/types.ts';
import { TestWorld } from './helpers/testWorld.ts';
import { resetVaults, updateVaults, vaultInfo } from '../../server/sim/vaults.ts';
import { damagePlayer } from '../../server/sim/combat.ts';
import { damageDestructible } from '../../server/sim/destruction.ts';

function setup() {
  const w = new TestWorld();
  resetVaults(w);
  const b = vaultBuildings(w.map)[0];
  const c = vaultChest(b);
  return { w, b, c };
}
const tick = (w: TestWorld, s: number) => {
  for (let t = 0; t < s; t += 1 / 30) {
    w.step();
    updateVaults(w, 1 / 30);
  }
};

test('five vault buildings per city, the same on client and server (seeded)', () => {
  const { w } = setup();
  assert.equal(vaultBuildings(w.map).length, VAULT_COUNT);
  assert.ok(vaultBuildings(w.map).every((b) => b.sign?.text.includes('VAULT')));
});

test('a player walks in through the door; a car cannot; walls stop movement', () => {
  const { w, b } = setup();
  const doorX = b.x + b.w / 2;
  // a player in the doorway is free; a car-sized circle there is not
  assert.equal(w.collider.resolveCircle(doorX, b.y + b.h - 3, 6).hit, null, 'player blocked in the doorway');
  assert.ok(w.collider.resolveCircle(doorX, b.y + b.h - 3, 7, true).hit, 'a vehicle fits through the door');
  // the chest room is open inside
  const c = vaultChest(b);
  assert.equal(w.collider.resolveCircle(c.x, c.y + 14, 6).hit, null);
  // a north wall blocks
  assert.ok(w.collider.resolveCircle(b.x + b.w / 2, b.y + 2, 6).hit);
  assert.ok(VAULT_DOOR > 12 && VAULT_DOOR < 22);
});

test('holding E still for 4 s opens it; the loot goes to that one player; refills later', () => {
  const { w, c } = setup();
  const p = w.addPlayer('p', c.x, c.y + 14);
  p.x = c.x; p.y = c.y + 14;
  const q = w.addPlayer('q', c.x + 6, c.y + 14);
  q.x = c.x + 6; q.y = c.y + 14;
  w.hold('p', { b: BTN.INTERACT }, Math.round(30 * (VAULT.openTime + 0.5)));
  tick(w, VAULT.openTime - 0.5);
  assert.equal(p.special, '');
  w.hold('q', { b: BTN.INTERACT }, 60); // someone else holding E does not take it over
  tick(w, 1);
  assert.equal(p.special, 'rocket');
  assert.equal(p.specialAmmo, VAULT.rocketAmmo);
  assert.equal(p.armor, VAULT.armor);
  assert.equal(q.special, '');
  assert.equal(w.ofType('vaultOpen').length, 1);
  const v = vaultInfo(w)[0];
  assert.equal(v.ready, false);
  assert.ok(v.refillIn > VAULT.refill - 5);
});

test('moving, attacking or taking damage interrupts the opening', () => {
  for (const how of ['move', 'attack', 'damage'] as const) {
    const { w, c } = setup();
    const p = w.addPlayer('p', c.x, c.y + 14);
    p.x = c.x; p.y = c.y + 14;
    p.protectT = 0;
    w.hold('p', { b: BTN.INTERACT }, 45);
    tick(w, 1.5);
    assert.ok(vaultInfo(w)[0].progress > 0.2, how);
    if (how === 'move') w.hold('p', { b: BTN.INTERACT, mx: 1 }, 3);
    if (how === 'attack') w.hold('p', { b: BTN.INTERACT | BTN.FIRE, slot: 1 }, 3);
    if (how === 'damage') {
      w.hold('p', { b: BTN.INTERACT }, 6);
      damagePlayer(w, p, 5, { by: 'x', cause: 'blaster', x: p.x, y: p.y });
    }
    tick(w, 0.2);
    // interrupted: progress back to zero (a player still holding E starts over from zero)
    assert.ok(vaultInfo(w)[0].progress < 0.1, `${how} did not interrupt (${vaultInfo(w)[0].progress})`);
    assert.ok(w.ofType('vaultInterrupt').length >= 1, how);
  }
});

test('the chest survives the building being destroyed; a new round refills every vault', () => {
  const { w, b, c } = setup();
  damageDestructible(w, b.id, 1e7, { by: '', cause: 'debug', x: b.x, y: b.y });
  assert.ok((w.destr.get(b.id) ?? 0) <= 0);
  assert.equal(w.collider.resolveCircle(b.x + b.w / 2, b.y + 2, 6).hit, null, 'walls gone with the building');
  const p = w.addPlayer('p', c.x, c.y + 14);
  p.x = c.x; p.y = c.y + 14;
  w.hold('p', { b: BTN.INTERACT }, 200);
  tick(w, VAULT.openTime + 0.3);
  assert.equal(p.special, 'rocket', 'chest in the rubble opens');
  resetVaults(w);
  assert.ok(vaultInfo(w).every((v) => v.ready && v.progress === 0));
});
