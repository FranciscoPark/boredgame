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

// ---- match: best of three rounds (totals add up; ceremony after the last) ----
export const MATCH = { rounds: 3, ceremony: 18 } as const;

// ---- player ----
export const PLAYER_RADIUS = 6;
export const PLAYER_MAX_HP = 100;
// owner play test: 'too slow' -> base pace is now a run (was 82), Shift a sprint (was 132)
export const WALK_SPEED = 115;
export const SPRINT_SPEED = 175;
export const DOWNED_SPEED = 18;
export const STAMINA_MAX = 100;
export const SPRINT_DRAIN = 16; // per second (was 26): ~6 s of sprint from full
export const STAMINA_REGEN = 30; // was 22
export const DODGE_SPEED = 300;
export const DODGE_TIME = 0.18;
export const DODGE_COST = 30;
export const DODGE_COOLDOWN = 0.55;

export const DOWNED_BLEED_TIME = 5; // seconds downed (crawling) before death; was 12 with friend revives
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
  truck: { seats: 3, maxHp: 380, radius: 14, length: 34, width: 17, accel: 170, maxSpeed: 230, reverse: 60, turn: 1.9, grip: 8, drag: 0.7, mass: 2.4 },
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
  // nerfed twice after play tests: dmg 7 -> 4 -> 3, every 0.9 -> 1.7 s, bolt 240 -> 165, hp 45 -> 30, 5 -> 4 drones,
  // aggro 150 -> 130 -> 110; plus (npc.ts) one drone attacking a player at a time and an 8 s chase limit
  drone: { maxHp: 30, radius: 6, speed: 80, aggroRange: 110, fireInterval: 1.7, damage: 3, boltSpeed: 165, count: 4 },
  enforcer: { maxHp: 140, radius: 8, speed: 70, aggroRange: 130, meleeRange: 16, damage: 18, cooldown: 1.1, count: 3 },
} as const;

export const PLAYER_COLORS = [0x22e6ff, 0xff3cac, 0xffd23f, 0x7dff6a, 0xb18cff] as const;

// ---- pickups (found in the city, reset every round) ----
export const SPECIALS = {
  // 7 pellets in a fan: brutal up close
  shotgun: { name: 'SCATTER', ammo: 8, pellets: 7, damage: 9, fireInterval: 0.75, spread: 0.32, speed: 380, range: 170 },
  // bullet hose
  smg: { name: 'BUZZSAW', ammo: 60, pellets: 1, damage: 6, fireInterval: 0.065, spread: 0.12, speed: 460, range: 250 },
  // slow rocket that explodes on impact
  rocket: { name: 'RPG-9', ammo: 4, pellets: 1, damage: 70, fireInterval: 1.1, spread: 0.0, speed: 250, range: 420, radius: 58 },
} as const;
export const POWERUP = {
  maxStacks: 3,
  dmgPerStack: 0.25, // +25% weapon damage per stack
  speedPerStack: 0.12, // +12% move speed per stack
  armorPerPickup: 25, // armour absorbs damage before hp
  armorMax: 75,
} as const;
/**
 * Rampage: 3 kills in a row without dying. On top of the kill-streak score multiplier (x2 from 2 kills,
 * x3 from 4, unchanged): faster, harder hitting, but shown to everyone; ending it pays a bonus.
 */
export const RAMPAGE = {
  kills: 3, // streak that starts it
  time: 20, // s
  extend: 8, // s added per further kill
  maxTime: 30, // cap
  speed: 1.15, // move speed multiplier
  damage: 1.25, // outgoing damage multiplier
  endBonus: 100, // points for whoever kills a rampaging player (doubled in the last minute)
} as const;
export const MED_HEAL = 40;
export const PICKUP = {
  radius: 16, // walk within this to pick up (was 12: dropped med kits felt unreachable)
  weaponSpots: 6,
  powerSpots: 6,
  medSpots: 8,
  weaponRespawn: 25, // seconds after taken
  powerRespawn: 30,
  medRespawn: 15,
  droppedLife: 30, // dropped weapons / crate / robot drops vanish after this
  crateDropChance: 0.5,
  robotMedChance: 0.35,
  coinLife: 45, // a coin pile stays this long
} as const;
export const MED_REVIVE_HP = 35; // a downed player who crawls onto a med kit gets up with this

// ---- supply capsule: drops from the sky, everyone converges ----
export const CAPSULE = {
  first: 45, // seconds into a round for the first drop
  interval: 60, // seconds between drops
  warn: 6, // announced this long before it lands (beacon + growing shadow)
  impactRadius: 44,
  impactDamage: 45, // hurts whatever it lands on
  rocketAmmo: 8, // contents: an RPG-9 loaded with 8 rockets (regular pickup: 4)
  armor: 50, // + armour
  dmgUp: 1, // + one damage stack
  points: 25, // for opening it
} as const;

// ---- city disaster events (1-2 per round, never in the last minute) ----
export const DISASTERS = {
  blackout: { name: '정전', warn: 5, duration: 25 }, // screen dark, only nearby light, minimap off
  strike: { name: '궤도 폭격', warn: 5, duration: 10, radius: 110 }, // zone on the leader, levelled at zero
  rampage: { name: '로봇 폭주', warn: 5, duration: 20 }, // every hostile robot hunts the leader
} as const;
export const ROUND_DISASTERS = { min: 1, max: 2, earliest: 50, lastMinute: 60 } as const;

// ---- explosion physics (thrown bodies and cars) ----
export const THROW = {
  playerBase: 180, // impulse (units/s) = (base + damage * perDamage) * falloff, capped
  playerPerDamage: 3.2,
  playerMax: 560,
  playerAirMax: 0.75, // seconds airborne at most
  vehicleBase: 120,
  vehiclePerDamage: 2.6,
  vehicleMax: 420,
  vehicleAirMax: 0.7,
  airDrag: 1.4, // velocity decay per second while airborne
  wallBounce: 0.35, // speed kept off a wall
  smashSpeed: 140, // airborne bodies faster than this smash props they hit
  smashDamage: 60,
} as const;

// ---- loot from collapsed buildings (bigger building = more and better) ----
export const BUILDING_LOOT = {
  smallTiles: 30, // footprint in tiles below this: small
  largeTiles: 80, // at or above this: large
  smallChance: 0.4, // small: 40% one power-up or med kit
  mediumItems: 2, // medium: weapon or power-up + (med kit or coins)
  largeItems: 3, // large: weapon + power-up + med kit (+ coins on 140+ tiles)
  hugeTiles: 140,
  coinBase: 10, // coins = base + tiles / 8
  life: 45, // seconds the loot stays
} as const;

// ---- vault buildings: enterable, a chest with the best loot ----
export const VAULT = {
  openTime: 4, // seconds holding E, standing still and defenceless
  reach: 22, // distance to the chest
  refill: 120, // seconds until an opened chest is full again
  rocketAmmo: 8, // contents: RPG-9 with 8 rockets
  armor: 75, // armour to the maximum
  dmgUp: 1,
  speedUp: 1,
  points: 30,
} as const;

// ---- last-minute shrinking safe zone (server/sim/zone.ts) ----
// In the final minute (the double-points window) a circle shrinks toward a fair centre so everyone
// meets for a final fight. Outside it players take damage that grows the longer they stay out.
export const ZONE = {
  lastMinute: 60, // s left in the round when it starts shrinking
  warn: 8, // s of warning before that (banner, siren, circle shown)
  shrinkTime: 45, // s from full size to the final circle; then it holds until the round ends
  finalR: 110, // final radius (world units, ~7 m)
  minStartR: 650,
  dps0: 5, // hp/s right after stepping out
  dpsRamp: 3, // + per second spent outside
  dpsMax: 35,
  tickEvery: 0.5, // damage is applied in chunks this often
  leaderAvoid: 300, // the centre is never closer than this to the leader (if anywhere else is possible)
} as const;

// ---- claw helicopter (server/sim/heli.ts) ----
// Stands on the helipad yard, flies over the city (no ground collision), has no weapons: its claw
// grabs a car, a barrel, a robot, a crate or a player and drops it from height. Fragile.
export const HELI = {
  hp: 90, // blaster 11 -> ~9 hits; one rocket (70) plus splash, or a close grenade, brings it down
  speed: 200, // top speed empty (sprint 175, easy-drive coupe ~205)
  accel: 320,
  drag: 2.2, // per second: how fast the velocity follows the wanted velocity
  turn: 6, // facing follows the velocity (rad/s)
  enterRange: 30, // board from this close to the point under it
  grabRange: 24, // the claw takes what is this close to the point under it
  clawTime: 0.35, // seconds to lower the claw
  altRate: 1.6, // alt change per second (take-off / landing)
  altPx: 44, // drawn height at alt 1; projectiles hit the body up there
  hitR: 15,
  fall: 0.55, // seconds a dropped thing falls
  dropPlayer: 45, // fall damage to a dropped player (pilot gets the credit)
  breakFreeFall: 12, // fall damage after wriggling free
  dropVehicleSelf: 90, // damage to a dropped vehicle
  dropCrush: 70, // to players / robots under a dropped vehicle
  dropCrushR: 26,
  dropNpc: 80, // to a dropped robot
  dropProp: 30, // a dropped crate / bin hits this hard around where it lands
  dropPropR: 22,
  breakFree: 8, // key presses to wriggle free
  breakDecay: 1.6, // presses lost per second
  crashTime: 1.0, // falling after being shot down
  crashRadius: 70,
  crashDamage: 90,
  respawn: 45, // s after a crash until a new one stands on the pad
  homeSpeed: 70, // an empty helicopter flies itself back to its pad
  homeAfter: 12, // s after the pilot left
} as const;

/** Speed factor while carrying (1 = empty). */
export const HELI_LOAD: Record<string, number> = { truck: 0.5, coupe: 0.7, bike: 0.85, player: 0.85, civ: 0.9, drone: 0.9, enforcer: 0.75, prop: 0.9 };

// ---- weather (server/sim/weather.ts): one condition per round, clear most common ----
export const WEATHER = {
  odds: { clear: 40, rain: 20, snow: 15, fog: 15, storm: 10 }, // % per round
  label: { clear: '맑음', rain: '비', snow: '눈', fog: '안개', storm: '뇌우' },
  icon: { clear: '☾', rain: '☂', snow: '❄', fog: '≋', storm: '⚡' },
  // rain: guns (blaster, shotgun, SMG) misfire with a click; rockets, blades, grenades unaffected.
  // A misfire costs the shot's time but no ammo, so wet guns keep ~75% of their damage per second.
  rain: { misfire: 0.25, footGrip: 1, vehicleGrip: 0.72 },
  storm: {
    misfire: 0.3,
    footGrip: 1,
    vehicleGrip: 0.68,
    every: [6, 11] as const, // s between lightning strikes
    warn: 1.3, // s of telegraph at the spot before the bolt
    radius: 40, // strike radius (players / props)
    damage: 45, // to a player at the spot (stunned: knocked off their feet briefly)
    stun: 0.45, // s airborne
    vehicleDamage: 140, // usually sets a car burning
    heliWeight: 10, // the claw helicopter is the tallest metal thing around (a lamp is 1, a car 3)
    heliDamage: 60, // of its 90 hp: a second strike (or a few bolts) brings it down
    lightsOut: 20, // s nearby street lights stay dark
    lightsRadius: 170,
    nearPlayers: 520, // strikes happen within this distance of some living player
  },
  // snow: slippery ground that gets worse as it piles up over the round
  snow: { footGripStart: 0.42, footGripEnd: 0.2, vehicleGripStart: 0.5, vehicleGripEnd: 0.28, fullAfter: 200, impactSpeed: 120, impactDamage: 0.3 },
  // fog: other players and robots further than `visible` are not drawn, not on the minimap, no edge arrows
  fog: { visible: 175 },
} as const;
