// Emotes and taunts. Called once per tick from World.step after pickups.
//   BTN.EMOTE + input.emote (1 wave, 2 dance, 3 taunt, 4 flex) from an alive on-foot player starts an
//   emote for EMOTE.duration seconds -> {t:'emote'}. Firing / melee / grenade, taking damage, dying or
//   entering a vehicle cancels it -> {t:'emoteEnd'} (also sent when it simply runs out).
//   A taunt within EMOTE.tauntRange of a player this player killed in the last EMOTE.tauntWindow
//   seconds emits {t:'tauntMark'} once per victim. Walking is allowed while emoting.
// Scratch keys: emote_kind (1..4, 0 = none), emote_left (s), emote_dmgAt (combat_lastDmgAt at start); taunts = taunt count.
import { BTN, EMOTES, type PlayerId } from '../../shared/types.ts';
import type { World } from './types.ts';

export const EMOTE = {
  duration: 1.6,
  tauntWindow: 6, // seconds after the kill
  tauntRange: 40, // units from where the victim died
  creditWindow: 3, // lastAttacker must be this recent to count as the killer
} as const;

const CANCEL_BITS = BTN.FIRE | BTN.MELEE | BTN.GRENADE;

interface KillRec {
  by: PlayerId;
  victim: PlayerId;
  x: number;
  y: number;
  time: number;
  marked: boolean;
}
interface EmoteState {
  wasDead: Map<PlayerId, boolean>;
  kills: KillRec[];
}
const states = new WeakMap<World, EmoteState>();
function stateOf(world: World): EmoteState {
  let s = states.get(world);
  if (!s) {
    s = { wasDead: new Map(), kills: [] };
    states.set(world, s);
  }
  return s;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function updateEmotes(world: World, dt: number): void {
  const st = stateOf(world);
  // 1. record fresh kills (life just became 'dead'; killer = recent lastAttacker player)
  for (const p of world.players.values()) {
    const dead = p.life === 'dead';
    if (dead && !st.wasDead.get(p.id)) {
      const by = p.lastAttacker;
      if (typeof by === 'string' && by !== '' && by !== p.id && world.players.has(by) && world.time - p.lastAttackerAt <= EMOTE.creditWindow) {
        st.kills.push({ by, victim: p.id, x: p.x, y: p.y, time: world.time, marked: false });
      }
    }
    st.wasDead.set(p.id, dead);
  }
  st.kills = st.kills.filter((k) => world.time - k.time <= EMOTE.tauntWindow);

  // 2. per-player emote state
  for (const p of world.players.values()) {
    const s = p.scratch;
    const kind = s.emote_kind ?? 0;
    if (kind) {
      const hurt = (s.combat_lastDmgAt ?? -999) !== (s.emote_dmgAt ?? -999);
      const cancel = p.life !== 'alive' || p.vehicle !== 0 || (p.input.b & CANCEL_BITS) !== 0 || hurt;
      s.emote_left = (s.emote_left ?? 0) - dt;
      if (cancel || s.emote_left <= 0) {
        s.emote_kind = 0;
        s.emote_left = 0;
        world.emit({ t: 'emoteEnd', id: p.id });
      }
    }
    if (!(p.input.b & BTN.EMOTE)) continue;
    const want = p.input.emote ?? 0;
    if (!(want >= 1 && want <= EMOTES.length) || p.life !== 'alive' || p.vehicle !== 0 || (p.input.b & CANCEL_BITS)) continue;
    s.emote_kind = want;
    s.emote_left = EMOTE.duration;
    s.emote_dmgAt = s.combat_lastDmgAt ?? -999;
    world.emit({ t: 'emote', id: p.id, kind: EMOTES[want - 1], x: r1(p.x), y: r1(p.y) });
    if (EMOTES[want - 1] === 'taunt') {
      s.taunts = (s.taunts ?? 0) + 1;
      for (const k of st.kills) {
        if (k.marked || k.by !== p.id || Math.hypot(k.x - p.x, k.y - p.y) > EMOTE.tauntRange) continue;
        k.marked = true;
        world.emit({ t: 'tauntMark', id: p.id, victim: k.victim, x: r1(k.x), y: r1(k.y) });
      }
    }
  }
}

