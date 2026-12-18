// Interfaces between the client modules. Owner: orchestrator.
//
//   main.ts (render agent)      lobby -> NetClient.connect -> Phaser game with GameScene
//   net/NetClient.ts (engine-net agent)  socket, input sampling at 30 Hz, prediction, interpolation
//   scenes/GameScene.ts + art/ + render/ + input.ts (render agent)  world + entity drawing, camera, input
//   fx/Fx.ts, audio/Sfx.ts, ui/Hud.ts, ui/lobby.ts (fx-ui agent)    particles/shake, synth sound, DOM HUD
//
// Each frame GameScene does:
//   const intent = input.read();  net.setIntent(intent);
//   const rs = net.getRenderState(performance.now());
//   for (const ev of net.drainEvents()) { views.onEvent(ev); fx.onEvent(ev, ctx); sfx.onEvent(ev, ctx); hud.onEvent(ev, ctx); }
//   views.sync(rs); fx.update(dtMs, rs); sfx.update(rs, ctx); hud.update(rs, ctx);
import type Phaser from 'phaser';
import type { CityMap } from '../../shared/map.ts';
import type { GameEvent } from '../../shared/protocol.ts';
import type { VaultState, HeliState, PickupState, NpcState, PlayerId, PlayerState, ProjectileState, RoundInfo, VehicleKind, VehicleState } from '../../shared/types.ts';

/** What the player is pressing right now. Edge flags are latched by NetClient until the next 30 Hz sample. */
export interface InputIntent {
  mx: number; // -1..1 (A/D)
  my: number; // -1..1 (W/S)
  aim: number; // radians from the local player's on-screen position to the mouse
  fire: boolean; // LMB held
  sprint: boolean; // Shift held
  dodge: boolean; // Space pressed this frame
  handbrake: boolean; // Space held
  interact: boolean; // E held
  interactPressed: boolean; // E pressed this frame
  melee: boolean; // F pressed this frame
  grenade: boolean; // G or RMB pressed this frame
  reload: boolean; // R pressed this frame
  horn: boolean; // H pressed this frame
  slot: number; // 1 blaster, 2 blade, 3 found weapon (keys 1-3, Q cycles)
  emote?: number; // pressed this frame: 1 wave, 2 dance, 3 taunt, 4 flex (0/undefined = none)
}

export interface RenderState {
  serverTime: number; // estimated server time being rendered
  me: PlayerState | null; // local player: predicted position/aim, server values for everything else
  players: PlayerState[]; // everyone including me (me entry === me)
  vehicles: VehicleState[]; // interpolated; the vehicle I drive is predicted
  npcs: NpcState[];
  projectiles: ProjectileState[];
  pickups: PickupState[];
  vaults: VaultState[];
  helis?: HeliState[]; // claw helicopters (the one I fly is predicted)
}

export interface JoinRequest {
  name: string;
  action: 'create' | 'join';
  code?: string;
}

export interface NetClient {
  readonly myId: string;
  readonly roomCode: string;
  readonly debug: boolean; // server runs with CW_DEBUG=1
  map: CityMap; // regenerated on mapReset
  round: number;
  destr: Map<number, number>; // current hp of every building/prop
  pingMs: number;
  connected: boolean;
  /** Round clock + bounty holder from the latest snapshot (null before the first one). */
  roundInfo: RoundInfo | null;

  setIntent(intent: InputIntent): void;
  getRenderState(nowMs: number): RenderState;
  /** Events received since the last call, in order. Includes a synthetic { t: 'mapReset' } on reset. */
  drainEvents(): GameEvent[];
  /** Destructible hp changes since last call: [id, newHp, oldHp]. On map reset this is cleared. */
  drainDestrChanges(): [number, number, number][];
  onMapReset(cb: (map: CityMap) => void): void;
  onDisconnect(cb: (reason: string) => void): void;
  resetMap(): void; // host only (server ignores others)
  newMatch(): void; // host only: fresh best-of-three match (totals cleared) on a new city
  debug_(op: Record<string, unknown>): void; // sends {type:'debug', ...op}
}

/** Implemented in net/NetClient.ts. Resolves after 'welcome'; rejects with the Korean error message. */
export type ConnectFn = (url: string, req: JoinRequest) => Promise<NetClient>;

/** Helpers the event consumers get alongside every event. */
export interface EventCtx {
  myId: PlayerId;
  map: CityMap;
  rs: RenderState;
  /** Current position of a player/npc/vehicle by actor id, or null. */
  posOf(actor: string | number): { x: number; y: number } | null;
  nameOf(actor: string | number): string; // player name, 'DRONE', 'ENFORCER', '시민봇', vehicle kind, or '도시'
  camera: Phaser.Cameras.Scene2D.Camera;
}

export interface Fx {
  onEvent(ev: GameEvent, ctx: EventCtx): void;
  update(dtMs: number, rs: RenderState): void;
  shake(intensity: number, durationMs: number): void;
  /** Local, predicted feedback the instant the player clicks (server confirmation comes later). */
  localMuzzle(x: number, y: number, angle: number): void;
  localSwing(x: number, y: number, angle: number): void;
  /** Persistent fire/smoke emitters for burning buildings & vehicles; called by GameScene on change. */
  setBurning(key: string, x: number, y: number, intensity: number /* 0 = off */): void;
  clearAll(): void; // map reset
}

export interface Sfx {
  unlock(): void; // call on first user gesture
  onEvent(ev: GameEvent, ctx: EventCtx): void;
  update(rs: RenderState, ctx: EventCtx): void; // listener position, my engine loop pitch
  localShot(): void;
  localSwing(): void;
  /** Chicken costume: a cluck at a world position (or on me when x/y are omitted). */
  cluck(x?: number, y?: number): void;
  /** Match ceremony fanfare. */
  fanfare(): void;
  setMuted(m: boolean): void;
  muted: boolean;
}

export interface Hud {
  onEvent(ev: GameEvent, ctx: EventCtx): void;
  update(rs: RenderState, ctx: EventCtx): void; // ~ every frame; throttle DOM writes internally
  setMapReset(map: CityMap): void; // redraw minimap base
  showDisconnected(reason: string): void;
  destroy(): void;
}

export interface HudDeps {
  net: NetClient;
  root: HTMLElement; // #ui overlay element
  sfx: Sfx; // for the mute toggle
}

export type CreateHud = (deps: HudDeps) => Hud;
export type CreateFx = (scene: Phaser.Scene) => Fx;
export type CreateSfx = () => Sfx;

/** Lobby: title screen. Resolves with the join request; shows server errors via showError. */
export interface Lobby {
  waitForSubmit(): Promise<JoinRequest>;
  showError(message: string): void;
  setBusy(busy: boolean): void;
  hide(): void;
}
export type CreateLobby = (root: HTMLElement) => Lobby;

/** Debug/test hook exposed as window.__cw by main.ts (always present; debug ops need CW_DEBUG=1 server). */
export interface TestHook {
  net: NetClient;
  state(): RenderState;
  events: GameEvent[]; // every event received (capped at 2000)
  fps(): number;
  setIntentOverride(intent: Partial<InputIntent> | null): void; // when set, merged over keyboard/mouse
  /** Current aiming mode and the keyboard aim-assist target (null in mouse mode or with no target). */
  aim(): { mode: 'mouse' | 'keyboard'; target: { kind: 'player' | 'npc'; id: string | number; x: number; y: number } | null };
}

export type { VehicleKind };
