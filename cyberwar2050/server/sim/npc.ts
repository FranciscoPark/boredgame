// STUB — replaced by agent "gameplay". Signatures follow NpcModule in ./types.ts.
import type { DamageSource, ServerNpc, World } from './types.ts';
export function spawnInitialNpcs(world: World): void { void world; }
export function updateNpcs(world: World, dt: number): void { void world; void dt; }
export function damageNpc(world: World, n: ServerNpc, amount: number, src: DamageSource): void { void world; void src; n.hp -= amount; }
export function clearNpcs(world: World): void { world.npcs.clear(); }
