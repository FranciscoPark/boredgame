// Shared tuning numbers. World units: 1 unit = 1 art pixel. The camera renders at zoom 2.
// Owner: orchestrator. Agents keep system-local tuning in their own files.

export const TILE = 16;
export const MAP_COLS = 128;
export const MAP_ROWS = 128;
export const MAP_W = MAP_COLS * TILE; // 2048
export const MAP_H = MAP_ROWS * TILE;

export const TICK_RATE = 30; // server simulation Hz; one client input frame per tick
export const TICK_DT = 1 / TICK_RATE;
export const SNAPSHOT_EVERY = 2; // snapshot every N ticks (15 Hz)
export const INTERP_DELAY_MS = 110;

export const MAX_PLAYERS = 5;
export const SERVER_PORT = 2050;
export const WS_PATH = '/ws';
export const NAME_MAX = 12;

// ---- player ----
export const PLAYER_RADIUS = 6;
export const PLAYER_MAX_HP = 100;
export const WALK_SPEED = 82;
export const SPRINT_SPEED = 132;
export const DOWNED_SPEED = 18;
export const STAMINA_MAX = 100;
export const SPRINT_DRAIN = 26; // per second
export const STAMINA_REGEN = 22;
export const DODGE_SPEED = 300;
export const DODGE_TIME = 0.18;
export const DODGE_COST = 30;
export const DODGE_COOLDOWN = 0.55;

export const DOWNED_BLEED_TIME = 12; // seconds downed before death
export const DOWNED_HP = 40; // "downed health": damage while downed reduces this; at 0 -> dead
export const REVIVE_TIME = 2.2; // hold interact next to a downed player
export const REVIVE_RANGE = 22;
export const REVIVE_HP = 40; // hp after revive
export const RESPAWN_DELAY = 4;
export const SPAWN_PROTECTION = 3; // seconds invulnerable after respawn (ends early when attacking)

// ---- weapons ----
export const WEAPONS = {
  blaster: { slot: 1, damage: 11, fireInterval: 0.13, mag: 16, reload: 1.1, speed: 430, range: 330, spread: 0.05 },
  blade: { slot: 2, damage: 28, cooldown: 0.42, range: 22, arc: 1.9, knockback: 240 },
  nano: { slot: 3, healPerSec: 30, range: 70, reviveMultiplier: 2 }, // heal beam; also speeds up revive
} as const;
export const GRENADE = { maxCharges: 2, rechargeTime: 7, speed: 230, fuse: 1.4, radius: 56, damage: 75 } as const;
export const MELEE_QUICK = WEAPONS.blade; // F key always swings the blade

// ---- vehicles ----
export const VEHICLES = {
  coupe: { seats: 2, maxHp: 170, radius: 11, length: 26, width: 13, accel: 260, maxSpeed: 250, reverse: 90, turn: 2.9, grip: 6.5, drag: 0.6, mass: 1 },
  truck: { seats: 3, maxHp: 380, radius: 14, length: 34, width: 17, accel: 150, maxSpeed: 165, reverse: 60, turn: 1.9, grip: 8, drag: 0.7, mass: 2.4 },
  bike: { seats: 1, maxHp: 80, radius: 7, length: 18, width: 7, accel: 340, maxSpeed: 300, reverse: 60, turn: 3.6, grip: 5, drag: 0.5, mass: 0.6 },
} as const;
export const VEHICLE_ENTER_RANGE = 24;
export const VEHICLE_BURN_TIME = 3.2; // hp 0 -> burning -> explode
export const VEHICLE_EXPLOSION = { radius: 64, damage: 70 } as const;
export const WRECK_TIME = 25; // wreck stays then despawns
export const VEHICLE_TARGET_COUNT = 14; // server tops vehicles back up to this
export const VEHICLE_RESPAWN_INTERVAL = 8;

// ---- explosions / destruction ----
export const CHAIN_DELAY = 0.18; // seconds between an explosive prop being destroyed and its blast
export const BUILDING_STAGES = 4; // 0 intact, 1 cracked, 2 burning, 3 rubble

// ---- npc ----
export const NPC = {
  civ: { maxHp: 30, radius: 5, speed: 34, fleeSpeed: 78, count: 22 },
  drone: { maxHp: 45, radius: 6, speed: 70, aggroRange: 150, fireInterval: 0.9, damage: 7, boltSpeed: 240, count: 5 },
  enforcer: { maxHp: 140, radius: 8, speed: 52, aggroRange: 130, meleeRange: 16, damage: 18, cooldown: 1.1, count: 3 },
} as const;

export const PLAYER_COLORS = [0x22e6ff, 0xff3cac, 0xffd23f, 0x7dff6a, 0xb18cff] as const;
