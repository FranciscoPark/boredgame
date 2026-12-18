// Networked entity state. These objects are what the server puts in every snapshot and what
// the client renders. Server-only bookkeeping lives in server/sim/types.ts (extends these).
// Owner: orchestrator. Numbers are rounded by the server before sending (positions to 0.1).

export type PlayerId = string; // short id like "p3"
export type EntityId = number; // vehicles, npcs, projectiles (>= 100000); destructibles use map ids

export type SpecialWeapon = 'shotgun' | 'smg' | 'rocket';
// 'nano' (heal beam) was removed after play test; slot 3 is now the found weapon
export type WeaponId = 'blaster' | 'blade' | 'nano' | SpecialWeapon;
export type PlayerLife = 'alive' | 'downed' | 'dead';

export interface PlayerState {
  id: PlayerId;
  name: string;
  color: number; // index into PLAYER_COLORS
  x: number;
  y: number;
  vx: number;
  vy: number;
  aim: number; // radians, 0 = +x (east), +PI/2 = +y (south / down on screen)
  hp: number;
  life: PlayerLife;
  downHp: number; // health while downed (DOWNED_HP max)
  downT: number; // seconds left before bleeding out (downed only)
  respawnT: number; // seconds until respawn (dead only)
  protectT: number; // spawn protection seconds left (>0 = invulnerable)
  stamina: number;
  sprinting: boolean;
  dodgeT: number; // >0 while dashing (invulnerable)
  weapon: WeaponId;
  ammo: number;
  reloadT: number; // >0 while reloading (seconds left)
  grenades: number;
  grenadeT: number; // seconds until next grenade charge
  vehicle: EntityId; // 0 = on foot
  seat: number; // 0 = driver
  reviveT: number; // 0..1 progress of being revived (downed only)
  healing: PlayerId | ''; // whom this player's nano beam is currently healing
  kills: number;
  deaths: number;
  revives: number;
  chaos: number; // destruction score
  score: number; // round score (see server/sim/round.ts for the point table)
  host: boolean;
  special: SpecialWeapon | ''; // found weapon in slot 4 ('' = none)
  specialAmmo: number;
  dmgUp: number; // power-up stacks (lost on death)
  speedUp: number;
  armor: number; // absorbs damage before hp
  streak: number; // kills since last death (score multiplier)
  rampage?: number; // seconds of rampage left (0 / absent = none)
  air?: number; // seconds left airborne after being blasted (0 or absent = on the ground)
  chicken?: boolean; // last place of the previous match: chicken costume for round 1 (no gameplay effect)
  heli?: EntityId; // piloting this claw helicopter (0 / absent = no)
  carried?: EntityId; // hanging from this helicopter's claw
  lift?: number; // 0..1 height above the ground while carried / falling (visual)
}

// capsuleDrop = marker of a supply capsule about to land (not collectable); capsule = the landed capsule
/** A vault chest as clients see it. */
export interface VaultState {
  id: number; // the vault building id
  x: number; // chest position
  y: number;
  ready: boolean; // loot inside
  progress: number; // 0..1 while someone is opening it
  by: PlayerId | ''; // who is opening it
  refillIn: number; // seconds until refilled (0 when ready)
}

export type PickupKind = SpecialWeapon | 'dmg' | 'speed' | 'armor' | 'med' | 'coin' | 'capsule' | 'capsuleDrop';

export interface PickupState {
  id: EntityId;
  kind: PickupKind;
  x: number;
  y: number;
  value?: number; // coins: points
}

export type RoundPhase = 'play' | 'results';

export type DisasterKind = 'blackout' | 'strike' | 'rampage';
export interface DisasterInfo {
  kind: DisasterKind;
  phase: 'warn' | 'active';
  left: number; // seconds left in this phase
  x: number; // strike zone centre / radius (0 for others)
  y: number;
  r: number;
}

/** Round clock and bounty, sent in every snapshot. */
export interface RoundInfo {
  no: number; // equals the map round (increments on every map reset)
  phase: RoundPhase;
  left: number; // seconds left in this phase
  leader: PlayerId | ''; // current bounty holder
  double: boolean; // last minute: all points doubled
  disaster?: DisasterInfo | null; // city event in progress
  zone?: ZoneInfo | null; // last-minute shrinking safe zone
  weather?: WeatherInfo; // this round's weather
  match?: MatchInfo; // best of three
  champion?: string; // winner of the previous match (shown on a billboard during this match)
}

export interface MatchInfo {
  round: number; // 1..of
  of: number;
  totals: { id: PlayerId; total: number }[]; // running totals of finished rounds
}

export interface MatchStanding {
  id: PlayerId;
  name: string;
  color: number;
  total: number;
  kills: number;
}

export type ScoreReason =
  | 'kill' | 'down' | 'bountyKill' | 'revive' | 'heal' | 'prop' | 'vehicle' | 'building' | 'robot' | 'suicide' | 'bountyHold' | 'finisher' | 'coin' | 'capsule' | 'vault' | 'rampageEnd';

export interface RoundResult {
  id: PlayerId;
  name: string;
  color: number;
  score: number;
  kills: number;
  deaths: number;
  revives: number;
  rescue: number; // points from heals + revives
  destruction: number; // points from props, vehicles, buildings, robots
  bountyKills: number;
}

export interface RoundAward {
  key: 'winner' | 'wrecker' | 'hunter' | 'angel' | 'bountyHunter' | 'stuntman' | 'flyer' | 'selfKill' | 'coinLoser' | 'taunter' | 'survivor';
  title: string; // Korean
  id: PlayerId;
  value: number;
}

export type VehicleKind = 'coupe' | 'truck' | 'bike';
export type VehicleCondition = 'ok' | 'burning' | 'wreck';

export interface VehicleState {
  id: EntityId;
  kind: VehicleKind;
  x: number;
  y: number;
  angle: number; // facing, radians
  vx: number;
  vy: number;
  steer: number; // -1..1 current steering input (for wheel / lean visuals)
  hp: number;
  cond: VehicleCondition;
  burnT: number; // seconds until explosion while burning
  seats: (PlayerId | '')[];
  skid: boolean; // drifting / handbraking (tire marks + screech)
  color: number; // paint variant index 0..5
  air?: number; // seconds left airborne after being blasted
  spin?: number; // rad/s while airborne
  carried?: EntityId; // hanging from this helicopter's claw
  lift?: number; // 0..1 height while carried / falling (visual)
}

export type NpcKind = 'civ' | 'drone' | 'enforcer';
export type NpcMode = 'walk' | 'idle' | 'flee' | 'chase' | 'attack' | 'dead';

export interface NpcState {
  id: EntityId;
  kind: NpcKind;
  x: number;
  y: number;
  angle: number;
  hp: number;
  mode: NpcMode;
  variant: number; // visual variant 0..3
  carried?: EntityId; // hanging from this helicopter's claw
  lift?: number; // 0..1 height while carried / falling (visual)
}

/** What a claw helicopter is holding. */
export type HeliCargoKind = 'player' | 'vehicle' | 'npc' | 'prop';

/** The claw helicopter as clients see it (flies above the city; x/y = the point under it). */
export interface HeliState {
  id: EntityId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  pilot: PlayerId | '';
  alt: number; // 0 parked .. 1 flying (visual height and hitbox height)
  claw: number; // 0 up .. 1 fully lowered
  cargo: HeliCargoKind | '';
  cargoId: string; // player id / entity id / prop kind
  load: number; // speed factor from the load (1 = empty)
  crash: number; // >0 while falling after being shot down (seconds left)
  mash?: number; // carried player's break-free progress 0..1
}

export type ProjectileKind = 'bolt' | 'npcBolt' | 'grenade' | 'rocket';

export interface ProjectileState {
  id: EntityId;
  kind: ProjectileKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number; // grenade arc height (0 for bolts)
  owner: PlayerId | EntityId;
}

/** Destructible (building or prop) health: [mapId, hp]. hp <= 0 means destroyed. */
export type DestructibleHp = [number, number];

/** Input sampled by the client at TICK_RATE. One frame is consumed per server tick. */
export interface InputFrame {
  seq: number; // strictly increasing per client
  mx: number; // movement -1..1 (on foot: world x; in vehicle: steer -1 left .. 1 right)
  my: number; // movement -1..1 (on foot: world y; in vehicle: -1 = throttle forward, 1 = brake/reverse)
  aim: number; // radians
  b: number; // button bitmask, see BTN
  slot: number; // selected weapon slot 1..3
  emote?: number; // with BTN.EMOTE: 1 wave, 2 dance, 3 taunt, 4 flex
}

export type EmoteKind = 'wave' | 'dance' | 'taunt' | 'flex';
export const EMOTES: EmoteKind[] = ['wave', 'dance', 'taunt', 'flex']; // index + 1 = InputFrame.emote

export const BTN = {
  FIRE: 1, // held: use current weapon (blaster fire / blade swing / nano beam)
  SPRINT: 2, // held: sprint (in vehicle: boost is not in phase 1, ignored)
  DODGE: 4, // pressed this frame: dodge roll (on foot)
  INTERACT: 8, // held: E. Edge (pressed) enters/exits vehicle; held next to downed player revives
  MELEE: 16, // pressed this frame: quick blade swing regardless of slot
  GRENADE: 32, // pressed this frame: throw grenade toward aim
  RELOAD: 64, // pressed this frame
  INTERACT_PRESSED: 128, // pressed this frame (edge of INTERACT)
  HORN: 256, // pressed this frame in vehicle (fun)
  HANDBRAKE: 512, // held: Space while driving
  EMOTE: 1024, // pressed this frame: play the emote in InputFrame.emote (V / B keys)
} as const;

/** Last-minute safe zone as clients see it. */
export interface ZoneInfo {
  phase: 'warn' | 'shrink' | 'hold';
  x: number;
  y: number;
  r: number; // current radius
  final: number; // final radius
  left: number; // warn: s until shrinking starts
}

export type WeatherKind = 'clear' | 'rain' | 'snow' | 'fog' | 'storm';

/** The round's weather as clients see it. Values that affect movement are the exact ones the server uses. */
export interface WeatherInfo {
  kind: WeatherKind;
  wx: number; // wind, -1..1 (direction * strength), shared by rain, snow and fog drift
  wy: number;
  grip: number; // on-foot ground grip (1 = dry)
  vgrip: number; // vehicle tyre grip (1 = dry)
  snow: number; // 0..1 snow cover
  misfire: number; // chance a gun misfires
}
