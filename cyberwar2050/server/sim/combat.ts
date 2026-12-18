// STUB — replaced by agent "gameplay". Signatures follow CombatModule in ./types.ts.
import type { DamageSource, ServerPlayer, World } from './types.ts';
export function updatePlayerActions(world: World, p: ServerPlayer, dt: number): void { void world; void p; void dt; }
export function updateProjectiles(world: World, dt: number): void { void world; void dt; }
export function updateLife(world: World, dt: number): void { void world; void dt; }
export function damagePlayer(world: World, p: ServerPlayer, amount: number, src: DamageSource): void { void world; void src; p.hp = Math.max(0, p.hp - amount); }
export function respawnPlayer(world: World, p: ServerPlayer): void { const s = world.pickSpawnPoint(); p.x = s.x; p.y = s.y; p.hp = 100; p.life = 'alive'; }
