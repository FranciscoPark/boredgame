// Vault buildings: a chest in the back room holds the best loot. Opening it takes holding E for
// VAULT.openTime seconds next to it, standing still and defenceless; moving, attacking or taking damage
// interrupts. Everyone sees the progress. The chest refills VAULT.refill seconds after it is opened and
// survives the building being destroyed (blowing the walls open is a valid way in). Reset each round.
import { POWERUP, VAULT } from '../../shared/constants.ts';
import { vaultBuildings, vaultChest } from '../../shared/map.ts';
import { BTN, type VaultState } from '../../shared/types.ts';
import type { ServerPlayer, World } from './types.ts';

interface Vault {
  id: number;
  x: number;
  y: number;
  readyAt: number; // world time when full again
  by: string;
  progress: number;
  dmgAt: number; // opener's last-damage time when they started
}
const vaults = new WeakMap<World, Vault[]>();

export function resetVaults(world: World): void {
  vaults.set(
    world,
    vaultBuildings(world.map).map((b) => ({ id: b.id, ...vaultChest(b), readyAt: 0, by: '', progress: 0, dmgAt: 0 })),
  );
}

const ATTACK = BTN.FIRE | BTN.MELEE | BTN.GRENADE;

/** Is this player (still) allowed to keep opening: next to it, holding E, still, not attacking, on foot. */
function canOpen(p: ServerPlayer, v: Vault): boolean {
  if (p.life !== 'alive' || p.vehicle !== 0) return false;
  if (Math.hypot(p.x - v.x, p.y - v.y) > VAULT.reach) return false;
  const b = p.input.b;
  if (!(b & BTN.INTERACT) || b & ATTACK) return false;
  if (Math.abs(p.input.mx) > 0.05 || Math.abs(p.input.my) > 0.05) return false;
  return true;
}

function grant(p: ServerPlayer): void {
  p.special = 'rocket';
  p.specialAmmo = VAULT.rocketAmmo;
  p.armor = Math.max(p.armor, VAULT.armor);
  p.dmgUp = Math.min(POWERUP.maxStacks, p.dmgUp + VAULT.dmgUp);
  p.speedUp = Math.min(POWERUP.maxStacks, p.speedUp + VAULT.speedUp);
  (p as { speedMul?: number }).speedMul = 1 + p.speedUp * POWERUP.speedPerStack;
}

export function updateVaults(world: World, dt: number): void {
  for (const v of vaults.get(world) ?? []) {
    if (world.time < v.readyAt) continue;
    if (v.by) {
      const p = world.players.get(v.by);
      const hurt = p ? (p.scratch.combat_lastDmgAt ?? -999) > v.dmgAt : true;
      if (!p || hurt || !canOpen(p, v)) {
        world.emit({ t: 'vaultInterrupt', id: v.id, by: v.by, x: v.x, y: v.y });
        v.by = '';
        v.progress = 0;
        continue;
      }
      v.progress += dt / VAULT.openTime;
      if (v.progress >= 1) {
        grant(p);
        world.emit({ t: 'vaultOpen', id: v.id, by: p.id, x: v.x, y: v.y });
        v.by = '';
        v.progress = 0;
        v.readyAt = world.time + VAULT.refill;
      }
      continue;
    }
    for (const p of world.players.values()) {
      if (!canOpen(p, v)) continue;
      v.by = p.id;
      v.progress = 0;
      v.dmgAt = p.scratch.combat_lastDmgAt ?? -999;
      world.emit({ t: 'vaultStart', id: v.id, by: p.id, x: v.x, y: v.y });
      break;
    }
  }
}

export function vaultInfo(world: World): VaultState[] {
  return (vaults.get(world) ?? []).map((v) => ({
    id: v.id,
    x: v.x,
    y: v.y,
    ready: world.time >= v.readyAt,
    progress: Math.round(v.progress * 100) / 100,
    by: v.by,
    refillIn: Math.max(0, Math.ceil(v.readyAt - world.time)),
  }));
}
