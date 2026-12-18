import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyboardAim } from '../../client/src/aimAssist.ts';
import type { NpcState, PlayerState } from '../../shared/types.ts';

const P = (id: string, x: number, y: number, extra: Partial<PlayerState> = {}): PlayerState =>
  ({ id, name: id, color: 0, x, y, vx: 0, vy: 0, aim: 0, hp: 100, life: 'alive', downHp: 0, downT: 0, respawnT: 0, protectT: 0, stamina: 100, sprinting: false, dodgeT: 0, weapon: 'blaster', ammo: 16, reloadT: 0, grenades: 2, grenadeT: 0, vehicle: 0, seat: 0, reviveT: 0, healing: '', kills: 0, deaths: 0, revives: 0, chaos: 0, host: false, ...extra }) as PlayerState;
const N = (id: number, kind: NpcState['kind'], x: number, y: number): NpcState => ({ id, kind, x, y, angle: 0, hp: 40, mode: 'walk', variant: 0 });

test('no target: aim follows facing', () => {
  const me = P('a', 100, 100);
  const r = keyboardAim(me, Math.PI / 2, 'blaster', [me], [], null);
  assert.equal(r.target, null);
  assert.equal(r.aim, Math.PI / 2);
});

test('blaster locks on an enemy roughly ahead, ignores one far behind', () => {
  const me = P('a', 100, 100);
  const ahead = P('b', 250, 140);
  const behind = P('c', -80, 100);
  const r = keyboardAim(me, 0, 'blaster', [me, ahead, behind], [], null);
  assert.equal(r.target?.id, 'b');
  assert.ok(Math.abs(r.aim - Math.atan2(40, 150)) < 1e-9);
});

test('blaster skips protected and downed players, prefers hostile robots over civilians', () => {
  const me = P('a', 0, 0);
  const prot = P('b', 60, 0, { protectT: 2 });
  const down = P('c', 50, 5, { life: 'downed' });
  const r1 = keyboardAim(me, 0, 'blaster', [me, prot, down], [N(1, 'civ', 80, 0), N(2, 'drone', 140, 0)], null);
  assert.equal(r1.target?.id, 2);
});

test('very close enemy is found in any direction', () => {
  const me = P('a', 0, 0);
  const r = keyboardAim(me, 0, 'blaster', [me, P('b', -40, 0)], [], null);
  assert.equal(r.target?.id, 'b');
});

test('nano beam picks the downed friend first, then the most hurt, in any direction', () => {
  const me = P('a', 0, 0);
  const hurt = P('b', 30, 0, { hp: 40 });
  const down = P('c', -50, 10, { life: 'downed' });
  const full = P('d', 10, 0);
  assert.equal(keyboardAim(me, 0, 'nano', [me, hurt, down, full], [], null).target?.id, 'c');
  assert.equal(keyboardAim(me, 0, 'nano', [me, hurt, full], [], null).target?.id, 'b');
  assert.equal(keyboardAim(me, 0, 'nano', [me, full], [], null).target, null);
});
