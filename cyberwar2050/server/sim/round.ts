// Score-competition rounds with a bounty on the leader. Server-authoritative.
//
// It listens to the gameplay event stream (World.emit forwards every event) and turns what happened
// into points, so the gameplay systems stay unaware of scoring. A round lasts ROUND.seconds; then
// a results phase shows the ranking and awards; then the World is asked for an automatic map reset
// and the next round starts. A manual host reset also starts a fresh round.
//
// Anti-griefing:
//  - killing/downing the same victim again within 90 s pays 50%, then 25%, then nothing
//  - reviving or healing someone you damaged in the last 30 s pays nothing (no shoot-then-heal farming)
//  - the same target can earn you revive points once per 45 s, heal points at most 40 per 60 s
//  - killing yourself costs points
import type { GameEvent } from '../../shared/protocol.ts';
import type { PlayerId, RoundAward, RoundInfo, RoundPhase, RoundResult, ScoreReason } from '../../shared/types.ts';
import { PROP_ID_MIN, PROP_SPECS, type CityMap } from '../../shared/map.ts';

export const ROUND = {
  seconds: 300, // one round
  results: 12, // results screen before the automatic reset
  bountyMin: 100, // the leader needs at least this many points to carry the bounty
  holdEvery: 10, // the bounty holder earns POINTS.bountyHold every this many seconds alive
} as const;

export const POINTS = {
  kill: 70, // finishing a player
  down: 30, // downing a player (also paid when the same player finishes)
  bountyKill: 150, // bonus for finishing the bounty holder
  revive: 80,
  healPerHp: 0.5, // 1 point per 2 hp healed
  healCapPer60s: 40, // per target
  prop: 2,
  explosiveProp: 5,
  vehicle: 20,
  building: 60,
  drone: 15,
  enforcer: 25,
  suicide: -25,
  bountyHold: 5,
} as const;

const REPEAT_WINDOW = 90; // s, repeated kills of the same victim
const REPEAT_FACTOR = [1, 0.5, 0.25, 0];
const OWN_DAMAGE_WINDOW = 30; // s, heal/revive of someone you hurt pays nothing
const REVIVE_COOLDOWN = 45; // s per target

export interface RoundPlayer {
  id: PlayerId;
  name: string;
  color: number;
  score: number;
  life: 'alive' | 'downed' | 'dead';
  x: number;
  y: number;
}

export interface RoundHost {
  readonly time: number;
  readonly round: number;
  readonly map: CityMap;
  players: Map<PlayerId, RoundPlayer>;
  emit(ev: GameEvent): void;
}

interface Stats {
  kills: number;
  deaths: number;
  revives: number;
  rescue: number;
  destruction: number;
  bountyKills: number;
}

const SELF_EVENTS = new Set<GameEvent['t']>(['score', 'bounty', 'roundEnd', 'roundStart']);

export class RoundSystem {
  phase: RoundPhase = 'play';
  left: number = ROUND.seconds;
  leader: PlayerId | '' = '';
  private host: RoundHost;
  private stats = new Map<PlayerId, Stats>();
  private lastHit = new Map<string, number>(); // `${attacker}>${victim}` -> time
  private repeat = new Map<string, { n: number; at: number }>(); // `${killer}>${victim}` kill streaks
  private lastRevive = new Map<string, number>(); // `${reviver}>${target}` -> time
  private healLog = new Map<string, { at: number; pts: number }[]>(); // `${healer}>${target}` -> recent heal points
  private healFrac = new Map<PlayerId, number>(); // unpaid fractional heal points
  private holdT = 0;
  private resetRequested = false;

  constructor(host: RoundHost) {
    this.host = host;
  }

  info(no: number): RoundInfo {
    return { no, phase: this.phase, left: Math.max(0, Math.round(this.left * 10) / 10), leader: this.leader };
  }

  /** A fresh round (after every map reset, manual or automatic). Scores go back to zero. */
  restart(no: number): void {
    this.phase = 'play';
    this.left = ROUND.seconds;
    this.leader = '';
    this.stats.clear();
    this.lastHit.clear();
    this.repeat.clear();
    this.lastRevive.clear();
    this.healLog.clear();
    this.healFrac.clear();
    this.holdT = 0;
    this.resetRequested = false;
    for (const p of this.host.players.values()) p.score = 0;
    this.host.emit({ t: 'roundStart', no, seconds: ROUND.seconds });
  }

  /** Debug: set the seconds left in the current phase. */
  setLeft(seconds: number): void {
    if (Number.isFinite(seconds)) this.left = Math.max(0, Math.min(3600, seconds));
  }

  removePlayer(id: PlayerId): void {
    this.stats.delete(id);
    if (this.leader === id) this.updateLeader();
  }

  /** Advance the clock. Returns true once when the World should do the automatic map reset. */
  update(dt: number): boolean {
    this.left -= dt;
    if (this.phase === 'play') {
      if (this.leader) {
        const h = this.host.players.get(this.leader);
        if (h && h.life === 'alive') {
          this.holdT += dt;
          if (this.holdT >= ROUND.holdEvery) {
            this.holdT -= ROUND.holdEvery;
            this.award(h.id, POINTS.bountyHold, 'bountyHold', h.x, h.y);
          }
        }
      }
      if (this.left <= 0) this.endRound();
      return false;
    }
    if (this.left <= 0 && !this.resetRequested) {
      this.resetRequested = true;
      return true;
    }
    return false;
  }

  private st(id: PlayerId): Stats {
    let s = this.stats.get(id);
    if (!s) {
      s = { kills: 0, deaths: 0, revives: 0, rescue: 0, destruction: 0, bountyKills: 0 };
      this.stats.set(id, s);
    }
    return s;
  }

  private isPlayer(a: unknown): a is PlayerId {
    return typeof a === 'string' && a !== '' && this.host.players.has(a);
  }

  private award(id: PlayerId, pts: number, reason: ScoreReason, x: number, y: number): void {
    const p = this.host.players.get(id);
    if (!p || pts === 0) return;
    pts = Math.round(pts);
    if (pts === 0) return;
    p.score = Math.max(0, p.score + pts);
    if (reason === 'heal' || reason === 'revive') this.st(id).rescue += pts;
    if (reason === 'prop' || reason === 'vehicle' || reason === 'building' || reason === 'robot') this.st(id).destruction += pts;
    this.host.emit({ t: 'score', id, pts, reason, x: Math.round(x), y: Math.round(y) });
    this.updateLeader();
  }

  /** Repeat factor for hurting the same victim again soon (anti-farming). Consumes one use when `commit`. */
  private repeatFactor(by: PlayerId, victim: PlayerId, commit: boolean): number {
    const k = `${by}>${victim}`;
    const now = this.host.time;
    let r = this.repeat.get(k);
    if (r && now - r.at > REPEAT_WINDOW) r = undefined;
    const n = r ? r.n : 0;
    if (commit) this.repeat.set(k, { n: n + 1, at: now });
    return REPEAT_FACTOR[Math.min(n, REPEAT_FACTOR.length - 1)];
  }

  private hurtRecently(attacker: PlayerId, victim: PlayerId): boolean {
    const t = this.lastHit.get(`${attacker}>${victim}`);
    return t !== undefined && this.host.time - t < OWN_DAMAGE_WINDOW;
  }

  private updateLeader(): void {
    let best: RoundPlayer | null = null;
    let tie = false;
    for (const p of this.host.players.values()) {
      if (!best || p.score > best.score) {
        best = p;
        tie = false;
      } else if (p.score === best.score) tie = true;
    }
    let next: PlayerId | '' = this.leader;
    const cur = this.leader ? this.host.players.get(this.leader) : undefined;
    if (!best || best.score < ROUND.bountyMin) next = '';
    else if (cur && cur.score >= best.score) next = cur.id; // ties keep the current holder
    else if (!tie) next = best.id;
    else if (!cur) next = '';
    if (next !== this.leader) {
      const prev = this.leader;
      this.leader = next;
      this.holdT = 0;
      this.host.emit({ t: 'bounty', id: next, prev });
    }
  }

  onEvent(ev: GameEvent): void {
    if (SELF_EVENTS.has(ev.t)) return;
    // damage bookkeeping runs in every phase
    if (ev.t === 'hit' && ev.kind === 'player' && this.isPlayer(ev.by) && typeof ev.target === 'string') {
      this.lastHit.set(`${ev.by}>${ev.target}`, this.host.time);
    }
    if (this.phase !== 'play') return;
    switch (ev.t) {
      case 'down': {
        if (!this.isPlayer(ev.by) || ev.by === ev.victim) return;
        const f = this.repeatFactor(ev.by, ev.victim, false);
        this.award(ev.by, POINTS.down * f, 'down', ev.x, ev.y);
        return;
      }
      case 'kill': {
        this.st(ev.victim).deaths++;
        const wasLeader = this.leader === ev.victim;
        if (ev.by === ev.victim) {
          this.award(ev.victim, POINTS.suicide, 'suicide', ev.x, ev.y);
          return;
        }
        if (!this.isPlayer(ev.by)) return;
        const f = this.repeatFactor(ev.by, ev.victim, true);
        this.st(ev.by).kills++;
        this.award(ev.by, POINTS.kill * f, 'kill', ev.x, ev.y);
        if (wasLeader) {
          this.st(ev.by).bountyKills++;
          this.award(ev.by, POINTS.bountyKill, 'bountyKill', ev.x, ev.y);
        }
        return;
      }
      case 'revive': {
        if (!this.isPlayer(ev.by) || ev.by === ev.target) return;
        this.st(ev.by).revives++;
        if (this.hurtRecently(ev.by, ev.target)) return;
        const k = `${ev.by}>${ev.target}`;
        const last = this.lastRevive.get(k);
        if (last !== undefined && this.host.time - last < REVIVE_COOLDOWN) return;
        this.lastRevive.set(k, this.host.time);
        this.award(ev.by, POINTS.revive, 'revive', ev.x, ev.y);
        return;
      }
      case 'heal': {
        if (!this.isPlayer(ev.by) || ev.by === ev.target || this.hurtRecently(ev.by, ev.target)) return;
        const k = `${ev.by}>${ev.target}`;
        const now = this.host.time;
        const log = (this.healLog.get(k) ?? []).filter((e) => now - e.at < 60);
        const paid = log.reduce((a, e) => a + e.pts, 0);
        const room = Math.max(0, POINTS.healCapPer60s - paid);
        const raw = Math.min(room, ev.amount * POINTS.healPerHp);
        if (raw <= 0) {
          this.healLog.set(k, log);
          return;
        }
        log.push({ at: now, pts: raw });
        this.healLog.set(k, log);
        const frac = (this.healFrac.get(ev.by) ?? 0) + raw;
        if (frac >= 5) {
          const whole = Math.floor(frac);
          this.healFrac.set(ev.by, frac - whole);
          this.award(ev.by, whole, 'heal', ev.x, ev.y);
        } else this.healFrac.set(ev.by, frac);
        return;
      }
      case 'propDestroyed': {
        if (!this.isPlayer(ev.by)) return;
        const prop = this.host.map.props[ev.id - PROP_ID_MIN];
        const explosive = prop ? !!PROP_SPECS[prop.kind].explosive : false;
        this.award(ev.by, explosive ? POINTS.explosiveProp : POINTS.prop, 'prop', ev.x, ev.y);
        return;
      }
      case 'vehicleDestroyed':
        if (this.isPlayer(ev.by)) this.award(ev.by, POINTS.vehicle, 'vehicle', ev.x, ev.y);
        return;
      case 'buildingDestroyed':
        if (this.isPlayer(ev.by)) this.award(ev.by, POINTS.building, 'building', ev.x, ev.y);
        return;
      case 'npcKill':
        if (!this.isPlayer(ev.by) || ev.kind === 'civ') return;
        this.award(ev.by, ev.kind === 'enforcer' ? POINTS.enforcer : POINTS.drone, 'robot', ev.x, ev.y);
        return;
      default:
        return;
    }
  }

  results(): { results: RoundResult[]; awards: RoundAward[] } {
    const results: RoundResult[] = [...this.host.players.values()]
      .map((p) => {
        const s = this.st(p.id);
        return { id: p.id, name: p.name, color: p.color, score: p.score, ...s };
      })
      .sort((a, b) => b.score - a.score || b.kills - a.kills);
    const awards: RoundAward[] = [];
    const top = (key: RoundAward['key'], title: string, val: (r: RoundResult) => number) => {
      let best: RoundResult | null = null;
      for (const r of results) if (val(r) > 0 && (!best || val(r) > val(best))) best = r;
      if (best) awards.push({ key, title, id: best.id, value: val(best) });
    };
    top('winner', '우승', (r) => r.score);
    top('wrecker', '파괴왕', (r) => r.destruction);
    top('hunter', '사냥꾼', (r) => r.kills);
    top('angel', '수호천사', (r) => r.rescue);
    top('bountyHunter', '현상금 사냥꾼', (r) => r.bountyKills);
    top('stuntman', '스턴트맨 (최다 사망)', (r) => r.deaths);
    return { results, awards };
  }

  private endRound(): void {
    this.phase = 'results';
    this.left = ROUND.results;
    const { results, awards } = this.results();
    this.host.emit({ t: 'roundEnd', no: this.host.round, results, awards, next: ROUND.results });
  }
}
