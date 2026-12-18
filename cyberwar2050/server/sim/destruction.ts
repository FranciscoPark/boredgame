// STUB — replaced by agent "gameplay". Signatures follow DestructionModule in ./types.ts.
import { allDestructibleIds, destructibleMaxHp } from '../../shared/map.ts';
import type { Actor } from '../../shared/protocol.ts';
import type { DamageSource, World } from './types.ts';
export function initDestructibles(world: World): void { for (const id of allDestructibleIds(world.map)) world.setDestructibleHp(id, destructibleMaxHp(world.map, id)); }
export function updateDestruction(world: World, dt: number): void { void world; void dt; }
export function damageDestructible(world: World, id: number, amount: number, src: DamageSource): void { void src; world.setDestructibleHp(id, (world.destr.get(id) ?? 0) - amount); }
export function explode(world: World, x: number, y: number, radius: number, damage: number, by: Actor, source: 'grenade' | 'vehicle' | 'prop' | 'building' | 'debug'): void { void damage; world.emit({ t: 'explosion', x, y, r: radius, by, source }); }
