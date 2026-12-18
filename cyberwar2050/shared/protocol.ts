// Wire protocol: JSON text frames over one WebSocket at WS_PATH.
// Owner: orchestrator. Every message has a `type`. Events ride inside snapshots, in order.
import type {
  DestructibleHp,
  EntityId,
  InputFrame,
  NpcState,
  PlayerId,
  DisasterKind,
  EmoteKind,
  PickupKind,
  VaultState,
  HeliState,
  PickupState,
  PlayerState,
  ProjectileState,
  MatchInfo,
  MatchStanding,
  RoundAward,
  RoundInfo,
  RoundResult,
  ScoreReason,
  VehicleKind,
  VehicleState,
  WeaponId,
  WeatherKind,
} from './types.ts';

// ---------------- client -> server ----------------

/** First message after the socket opens. */
export interface HelloMsg {
  type: 'hello';
  name: string; // trimmed, 1..NAME_MAX chars, server sanitises
  action: 'create' | 'join';
  code?: string; // 4-letter room code for 'join'
}

export interface InputMsg {
  type: 'input';
  frames: InputFrame[]; // usually 1; client may batch up to 4 if it fell behind
}

export interface CmdMsg {
  type: 'cmd';
  cmd: 'resetMap' | 'newMatch'; // host only: new city (new seed), everyone respawns, scores reset; newMatch also clears the match totals
}

export interface PingMsg {
  type: 'ping';
  t: number; // client performance.now()
}

/** Only honoured when the server runs with CW_DEBUG=1 (used by automated tests). */
export type DebugMsg = { type: 'debug' } & (
  | { op: 'teleport'; x: number; y: number }
  | { op: 'setHp'; hp: number } // on self; hp <= 0 applies lethal damage through the normal path
  | { op: 'spawnVehicle'; kind: VehicleKind; x: number; y: number; angle: number }
  | { op: 'damage'; target: number | string; amount: number } // destructible id, entity id or player id
  | { op: 'explode'; x: number; y: number; radius: number; damage: number }
  | { op: 'clearNpcs' } // removes all npcs and stops their respawn (deterministic tests)
  | { op: 'roundTime'; seconds: number } // set the seconds left in the current round phase
  | { op: 'disaster'; kind: DisasterKind } // start a city event's warning now
  | { op: 'spawnHeli'; x?: number; y?: number } // a fresh claw helicopter (replaces the current one)
  | { op: 'weather'; kind: WeatherKind } // force this round's weather (tests)
  | { op: 'lightning'; x: number; y: number } // strike at a spot now (after the usual telegraph)
);

export type ClientMsg = HelloMsg | InputMsg | CmdMsg | PingMsg | DebugMsg;

// ---------------- server -> client ----------------

export interface WelcomeMsg {
  type: 'welcome';
  you: PlayerId;
  code: string;
  seed: number; // client rebuilds the identical city with generateCity(seed)
  round: number; // increments on every map reset
  destr: DestructibleHp[]; // hp of every building and prop (full list)
  serverTime: number;
  debug: boolean;
}

/** Sent to everyone on map reset: same meaning as the welcome fields. */
export interface MapResetMsg {
  type: 'mapReset';
  seed: number;
  round: number;
  destr: DestructibleHp[];
  by: PlayerId;
}

export interface SnapshotMsg {
  type: 'snapshot';
  tick: number;
  time: number; // server sim seconds
  ack: number; // last InputFrame.seq the server applied for THIS client (for reconciliation)
  players: PlayerState[];
  vehicles: VehicleState[];
  npcs: NpcState[];
  projectiles: ProjectileState[];
  destr: DestructibleHp[]; // only those whose hp changed since the previous snapshot
  events: GameEvent[]; // everything that happened since the previous snapshot, in order
  round: RoundInfo;
  pickups: PickupState[];
  vaults: VaultState[];
  helis?: HeliState[];
}

export interface ErrorMsg {
  type: 'error';
  code: 'room_full' | 'room_not_found' | 'bad_name' | 'bad_message' | 'server_busy';
  message: string; // Korean, user facing
}

export interface PongMsg {
  type: 'pong';
  t: number;
}

export type ServerMsg = WelcomeMsg | MapResetMsg | SnapshotMsg | ErrorMsg | PongMsg;

// ---------------- game events ----------------
// One stream feeds the incident log, FX, sound and entity flashes on the client.
// `by` is who caused it (player id, npc/vehicle entity id, or '' for the world).

export type Actor = PlayerId | EntityId | '';
export type DamageCause = 'blaster' | 'blade' | 'grenade' | 'explosion' | 'vehicle' | 'npc' | 'bleed' | 'debug' | 'shotgun' | 'smg' | 'rocket' | 'zone' | 'lightning' | 'slip' | 'drop';
export type TargetKind = 'player' | 'npc' | 'vehicle' | 'prop' | 'building';

export type GameEvent =
  | { t: 'join'; id: PlayerId; name: string }
  | { t: 'leave'; id: PlayerId; name: string }
  | { t: 'host'; id: PlayerId } // host changed
  | { t: 'shot'; by: Actor; x: number; y: number; a: number; weapon: 'blaster' | 'npcBolt' | 'shotgun' | 'smg' | 'rocket' }
  | { t: 'swing'; by: PlayerId | EntityId; x: number; y: number; a: number } // blade / enforcer swing (hit or miss)
  | { t: 'throw'; by: PlayerId; x: number; y: number; a: number } // grenade thrown
  | { t: 'hit'; target: Actor | number; kind: TargetKind; x: number; y: number; dmg: number; by: Actor; cause: DamageCause }
  | { t: 'heal'; by: PlayerId; target: PlayerId; amount: number; x: number; y: number }
  | { t: 'blocked'; target: PlayerId; x: number; y: number } // damage absorbed by spawn protection / dodge
  | { t: 'down'; victim: PlayerId; by: Actor; cause: DamageCause; x: number; y: number }
  | { t: 'kill'; victim: PlayerId; by: Actor; cause: DamageCause; x: number; y: number; finisher?: boolean } // finisher: a hit on a downed player
  | { t: 'npcKill'; id: EntityId; kind: 'civ' | 'drone' | 'enforcer'; by: Actor; x: number; y: number }
  | { t: 'revive'; target: PlayerId; by: PlayerId; x: number; y: number }
  | { t: 'respawn'; id: PlayerId; x: number; y: number }
  | { t: 'enter'; vid: EntityId; pid: PlayerId; seat: number }
  | { t: 'exit'; vid: EntityId; pid: PlayerId }
  | { t: 'crash'; vid: EntityId; x: number; y: number; speed: number } // vehicle hit something hard
  | { t: 'runover'; vid: EntityId; target: PlayerId | EntityId; x: number; y: number }
  | { t: 'horn'; vid: EntityId; x: number; y: number }
  | { t: 'vehicleBurning'; vid: EntityId; x: number; y: number }
  | { t: 'vehicleDestroyed'; vid: EntityId; x: number; y: number; by: Actor }
  | { t: 'explosion'; x: number; y: number; r: number; by: Actor; source: 'grenade' | 'vehicle' | 'prop' | 'building' | 'debug' | 'capsule' }
  | { t: 'propDestroyed'; id: number; x: number; y: number; by: Actor }
  | { t: 'buildingStage'; id: number; stage: number; x: number; y: number } // stage 1..2 (damage), 3 = collapsed
  | { t: 'buildingDestroyed'; id: number; x: number; y: number; by: Actor }
  | { t: 'mapReset'; by: PlayerId } // by '' = automatic reset after a round
  | { t: 'score'; id: PlayerId; pts: number; reason: ScoreReason; x: number; y: number }
  | { t: 'bounty'; id: PlayerId | ''; prev: PlayerId | '' } // new bounty holder ('' = nobody)
  | { t: 'zone'; phase: 'warn' | 'start'; x: number; y: number; r: number; final: number; in: number } // shrinking safe zone (in = s until it starts)
  | { t: 'misfire'; by: PlayerId; x: number; y: number; a: number } // a wet gun clicked instead of firing
  | { t: 'lightning'; phase: 'warn' | 'strike'; x: number; y: number; target: 'lamp' | 'vehicle' | 'player' | 'ground' | 'heli' }
  | { t: 'leadChange'; id: PlayerId; prev: PlayerId } // the crown changed hands (announced; quiet window against ping-pong)
  | { t: 'roundEnd'; no: number; results: RoundResult[]; awards: RoundAward[]; next: number; match?: MatchInfo } // next = seconds to the next round
  | { t: 'matchEnd'; standings: MatchStanding[]; rounds: { round: number; id: PlayerId; name: string; score: number }[]; awards: RoundAward[]; winner: PlayerId; last: PlayerId; next: number }
  | { t: 'roundStart'; no: number; seconds: number }
  | { t: 'pickup'; id: EntityId; kind: PickupKind; by: PlayerId; x: number; y: number; value?: number }
  | { t: 'streak'; id: PlayerId; n: number; mult: number } // kill streak changed (n kills, score multiplier)
  | { t: 'lastMinute' } // final minute: points doubled
  | { t: 'rampage'; id: PlayerId; phase: 'start' | 'extend' | 'end'; left: number; by?: PlayerId } // by = who ended it with a kill
  | { t: 'capsuleIncoming'; x: number; y: number; in: number } // a supply capsule lands here in `in` seconds
  | { t: 'capsuleLanded'; x: number; y: number }
  | { t: 'vaultStart'; id: number; by: PlayerId; x: number; y: number } // someone started opening a vault chest
  | { t: 'vaultInterrupt'; id: number; by: PlayerId; x: number; y: number }
  | { t: 'vaultOpen'; id: number; by: PlayerId; x: number; y: number }
  | { t: 'buildingLoot'; id: number; x: number; y: number; items: { id: EntityId; kind: PickupKind; x: number; y: number }[] } // loot bursting out of a collapsed building
  | { t: 'emote'; id: PlayerId; kind: EmoteKind; x: number; y: number } // started an emote
  | { t: 'emoteEnd'; id: PlayerId } // finished or cancelled (attack, hit)
  | { t: 'tauntMark'; id: PlayerId; victim: PlayerId; x: number; y: number } // taunted next to a fresh kill
  | { t: 'heli'; phase: 'spawn' | 'board' | 'leave' | 'grab' | 'miss' | 'drop' | 'land' | 'breakFree' | 'crash' | 'explode'; id: EntityId; by: PlayerId | ''; kind?: string; target?: string; x: number; y: number } // claw helicopter
  | { t: 'thrown'; target: PlayerId | EntityId; kind: 'player' | 'vehicle'; by: Actor; dist: number; x: number; y: number } // blasted away; dist = flight distance when it lands
  | { t: 'disaster'; kind: DisasterKind; phase: 'warn' | 'start' | 'end'; x: number; y: number; r: number; left: number }

export type { WeaponId };
