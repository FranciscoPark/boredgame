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
import type { MatchInfo, MatchStanding, PlayerId, RoundAward, RoundInfo, RoundPhase, RoundResult, ScoreReason } from '../../shared/types.ts';
import { PROP_ID_MIN, PROP_SPECS, type CityMap } from '../../shared/map.ts';
import { CAPSULE, MATCH, RAMPAGE, VAULT } from '../../shared/constants.ts';
const CAPSULE_POINTS = CAPSULE.points;

export const ROUND = {
  seconds: 300, // one round
  results: 12, // results screen before the automatic reset
  bountyMin: 100, // the leader needs at least this many points to carry the bounty
  holdEvery: 10, // the bounty holder earns POINTS.bountyHold every this many seconds alive
  leadQuiet: 6, // s: lead-change announcements at most this often (two players trading the lead by a few points)
} as const;

export const POINTS = {
  kill: 70, // finishing a player
  down: 30, // downing a player (also paid when the same player finishes)
  finisher: 30, // bonus when the kill is a hit on a downed player
  bountyKill: 150, // bonus for finishing the bounty holder
  revive: 0, // friend revive was removed
  healPerHp: 0, // friend healing was removed
  healCapPer60s: 0,
  prop: 1,
  explosiveProp: 3,
  vehicle: 10,
  building: 30,
  drone: 10,
  enforcer: 15,
  suicide: -25,
  bountyHold: 5,
  coinShare: 0.3, // on death the victim drops this share of their score as coins
  lastMinute: 60, // seconds: all points (except coins) are doubled in the final minute
} as const;

const REPEAT_WINDOW = 90; // s, repeated kills of the same victim
const REPEAT_FACTOR = [1, 0.5, 0.25, 0];

export interface RoundPlayer {
  id: PlayerId;
  name: string;
  color: number;
  score: number;
  life: 'alive' | 'downed' | 'dead';
  x: number;
  y: number;
  streak: number;
  chicken?: boolean;
}

/** Kill streak -> score multiplier: 2 kills x2, 4+ kills x3. */
export function streakMult(streak: number): number {
  return streak >= 4 ? 3 : streak >= 2 ? 2 : 1;
}

export interface RoundHost {
  readonly time: number;
  readonly round: number;
  readonly map: CityMap;
  /** Drop a coin pile worth `value` points at (x, y). */
  dropCoins?(x: number, y: number, value: number): void;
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

/** Cheap counters for the funny awards (kept apart from Stats so RoundResult stays unchanged). */
interface Fun {
  flight: number; // longest 'thrown' flight as a player, world units
  selfKills: number;
  coinsLost: number;
  taunts: number;
}

/** World units per metre (the HUD shows distances in metres). */
export const UNITS_PER_M = 16;

const SELF_EVENTS = new Set<GameEvent['t']>(['score', 'bounty', 'roundEnd', 'roundStart', 'matchEnd']);

export class RoundSystem {
  phase: RoundPhase = 'play';
  left: number = ROUND.seconds;
  leader: PlayerId | '' = '';
  private host: RoundHost;
  private stats = new Map<PlayerId, Stats>();
  private fun = new Map<PlayerId, Fun>();
  private repeat = new Map<string, { n: number; at: number }>(); // `${killer}>${victim}` kill streaks
  private holdT = 0;
  /** Crown holder last announced to everyone, and when (lead-change hysteresis). */
  private announced: PlayerId | '' = '';
  private announcedAt = -1e9;
  private lastMinuteSaid = false;
  private resetRequested = false;

  // ---- best of three: totals of finished rounds; the ceremony after the last ----
  /** Round of the match being played (1..MATCH.rounds). */
  matchRound = 1;
  private totals = new Map<PlayerId, number>();
  private matchKills = new Map<PlayerId, number>();
  /** Players present when the match started: only they can draw the chicken forfeit. */
  private eligible = new Set<PlayerId>();
  private roundWinners: { round: number; id: PlayerId; name: string; score: number }[] = [];
  /** The current round reached its end (a manual reset before that replays the same match round). */
  private roundEnded = false;
  private newMatchNext = false; // the first match is under way from the start
  /** Last place of the previous match: chicken in round 1 of the next one. */
  private forfeit: PlayerId | '' = '';
  /** Winner of the previous match (billboard). */
  champion = '';

  constructor(host: RoundHost) {
    this.host = host;
  }

  info(no: number): RoundInfo {
    return {
      no,
      phase: this.phase,
      left: Math.max(0, Math.round(this.left * 10) / 10),
      leader: this.leader,
      double: this.phase === 'play' && this.left <= 60,
      match: this.matchInfo(),
      ...(this.champion ? { champion: this.champion } : {}),
    };
  }

  matchInfo(): MatchInfo {
    return { round: this.matchRound, of: MATCH.rounds, totals: [...this.host.players.keys()].map((id) => ({ id, total: this.totals.get(id) ?? 0 })) };
  }

  total(id: PlayerId): number {
    return this.totals.get(id) ?? 0;
  }

  isEligible(id: PlayerId): boolean {
    return this.eligible.has(id);
  }

  /** A player joined: during round 1 they count for the forfeit; later joiners start at 0 and do not. */
  addPlayer(id: PlayerId): void {
    if (this.matchRound === 1 && !this.roundEnded) this.eligible.add(id);
  }

  /** Host command: the next restart() begins a fresh match (totals cleared, no forfeit). */
  requestNewMatch(): void {
    this.newMatchNext = true;
    this.forfeit = '';
  }

  /** Match standings of the players present, best first (ties: more kills, then id). */
  standings(): MatchStanding[] {
    return [...this.host.players.values()]
      .map((p) => ({ id: p.id, name: p.name, color: p.color, total: this.total(p.id), kills: this.matchKills.get(p.id) ?? 0 }))
      .sort((a, b) => b.total - a.total || b.kills - a.kills || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  private startMatchRound(): void {
    if (this.newMatchNext) {
      this.newMatchNext = false;
      this.matchRound = 1;
      this.totals.clear();
      this.matchKills.clear();
      this.roundWinners = [];
      this.eligible = new Set(this.host.players.keys());
      const loser = this.forfeit;
      this.forfeit = '';
      for (const p of this.host.players.values()) p.chicken = p.id === loser;
    } else {
      if (this.roundEnded) this.matchRound = Math.min(MATCH.rounds, this.matchRound + 1);
      if (this.matchRound > 1) for (const p of this.host.players.values()) p.chicken = false;
    }
    this.roundEnded = false;
  }

  /** A fresh round (after every map reset, manual or automatic). Scores go back to zero. */
  restart(no: number): void {
    this.startMatchRound();
    this.phase = 'play';
    this.left = ROUND.seconds;
    this.leader = '';
    this.announced = '';
    this.announcedAt = -1e9;
    this.stats.clear();
    this.fun.clear();
    this.repeat.clear();
    this.holdT = 0;
    this.lastMinuteSaid = false;
    this.resetRequested = false;
    for (const p of this.host.players.values()) p.streak = 0;
    for (const p of this.host.players.values()) p.score = 0;
    this.host.emit({ t: 'roundStart', no, seconds: ROUND.seconds });
  }

  /** Debug: set the seconds left in the current phase. */
  setLeft(seconds: number): void {
    if (Number.isFinite(seconds)) this.left = Math.max(0, Math.min(3600, seconds));
  }

  removePlayer(id: PlayerId): void {
    this.eligible.delete(id);
    this.stats.delete(id);
    this.fun.delete(id);
    if (this.leader === id) this.updateLeader();
  }

  /**
   * Lead-change banner with hysteresis: the first crowning and losing the crown are silent (the bounty
   * toast covers them); a takeover is announced at once unless the last announcement was less than
   * ROUND.leadQuiet s ago, in which case only the state after the quiet window is announced (A->B->A
   * within a few seconds says nothing).
   */
  private announceLead(): void {
    if (this.leader === this.announced) return;
    if (!this.leader || !this.announced || !this.host.players.has(this.announced)) {
      this.announced = this.leader;
      return;
    }
    if (this.host.time - this.announcedAt < ROUND.leadQuiet) return;
    this.host.emit({ t: 'leadChange', id: this.leader, prev: this.announced });
    this.announced = this.leader;
    this.announcedAt = this.host.time;
  }

  /** Advance the clock. Returns true once when the World should do the automatic map reset. */
  update(dt: number): boolean {
    this.left -= dt;
    if (this.phase === 'play') this.announceLead();
    if (this.phase === 'play' && this.left <= POINTS.lastMinute && !this.lastMinuteSaid) {
      this.lastMinuteSaid = true;
      this.host.emit({ t: 'lastMinute' });
    }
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

  private fn(id: PlayerId): Fun {
    let f = this.fun.get(id);
    if (!f) {
      f = { flight: 0, selfKills: 0, coinsLost: 0, taunts: 0 };
      this.fun.set(id, f);
    }
    return f;
  }

  private isPlayer(a: unknown): a is PlayerId {
    return typeof a === 'string' && a !== '' && this.host.players.has(a);
  }

  private award(id: PlayerId, pts: number, reason: ScoreReason, x: number, y: number): void {
    const p = this.host.players.get(id);
    if (!p || pts === 0) return;
    // last minute: everything but picked-up coins counts double
    if (reason !== 'coin' && this.phase === 'play' && this.left <= POINTS.lastMinute) pts *= 2;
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
      if (this.phase === 'play') this.announceLead();
    }
  }

  onEvent(ev: GameEvent): void {
    if (SELF_EVENTS.has(ev.t)) return;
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
        const victim = this.host.players.get(ev.victim);
        if (victim) {
          // the victim drops a share of their score as coins anyone can grab
          const lost = Math.floor(victim.score * POINTS.coinShare);
          if (lost > 0 && this.host.dropCoins) {
            victim.score -= lost;
            this.fn(ev.victim).coinsLost += lost;
            this.host.dropCoins(ev.x, ev.y, lost);
          }
          if (victim.streak > 0) {
            victim.streak = 0;
            this.host.emit({ t: 'streak', id: victim.id, n: 0, mult: 1 });
          }
        }
        if (ev.by === ev.victim) {
          this.fn(ev.victim).selfKills++;
          this.award(ev.victim, POINTS.suicide, 'suicide', ev.x, ev.y);
          return;
        }
        if (!this.isPlayer(ev.by)) return;
        const f = this.repeatFactor(ev.by, ev.victim, true);
        this.st(ev.by).kills++;
        const killer = this.host.players.get(ev.by)!;
        if (f > 0) {
          killer.streak++;
          this.host.emit({ t: 'streak', id: killer.id, n: killer.streak, mult: streakMult(killer.streak) });
        }
        const m = streakMult(killer.streak);
        this.award(ev.by, POINTS.kill * f * m, 'kill', ev.x, ev.y);
        if (ev.finisher) this.award(ev.by, POINTS.finisher * f * m, 'finisher', ev.x, ev.y);
        if (wasLeader) {
          this.st(ev.by).bountyKills++;
          this.award(ev.by, POINTS.bountyKill * m, 'bountyKill', ev.x, ev.y);
        }
        return;
      }
      case 'pickup': {
        if (ev.kind === 'coin' && this.isPlayer(ev.by) && ev.value) this.award(ev.by, ev.value, 'coin', ev.x, ev.y);
        if (ev.kind === 'capsule' && this.isPlayer(ev.by)) this.award(ev.by, CAPSULE_POINTS, 'capsule', ev.x, ev.y);
        return;
      }
      case 'rampage': {
        // ending someone's rampage with a kill: flat bonus (doubled in the last minute, not by streak)
        if (ev.phase === 'end' && this.isPlayer(ev.by)) {
          const v = this.host.players.get(ev.id);
          this.award(ev.by, RAMPAGE.endBonus, 'rampageEnd', v?.x ?? 0, v?.y ?? 0);
        }
        return;
      }
      case 'vaultOpen': {
        if (this.isPlayer(ev.by)) this.award(ev.by, VAULT.points, 'vault', ev.x, ev.y);
        return;
      }
      case 'thrown': {
        if (ev.kind === 'player' && this.isPlayer(ev.target) && ev.dist > 0) {
          const f = this.fn(ev.target);
          f.flight = Math.max(f.flight, ev.dist);
        }
        return;
      }
      case 'emote':
        if (ev.kind === 'taunt' && this.isPlayer(ev.id)) this.fn(ev.id).taunts++;
        return;
      case 'revive': {
        return; // friend revive removed
      }
      case 'heal':
        return; // friend healing removed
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
    top('bountyHunter', '현상금 사냥꾼', (r) => r.bountyKills);
    top('stuntman', '스턴트맨 (최다 사망)', (r) => r.deaths);
    const fun = (id: PlayerId) => this.fun.get(id);
    top('flyer', '최장 비행', (r) => Math.round((fun(r.id)?.flight ?? 0) / UNITS_PER_M));
    top('selfKill', '자폭 장인', (r) => fun(r.id)?.selfKills ?? 0);
    top('coinLoser', '기부왕 (코인 흘림)', (r) => fun(r.id)?.coinsLost ?? 0);
    top('taunter', '도발왕', (r) => fun(r.id)?.taunts ?? 0);
    // 불사조: among players with at least one kill, the one who died least (ties: more kills). Value = deaths, may be 0.
    let phoenix: RoundResult | null = null;
    for (const r of results) {
      if (r.kills < 1) continue;
      if (!phoenix || r.deaths < phoenix.deaths || (r.deaths === phoenix.deaths && r.kills > phoenix.kills)) phoenix = r;
    }
    if (phoenix) awards.push({ key: 'survivor', title: '불사조 (처치하고 최소 사망)', id: phoenix.id, value: phoenix.deaths });
    return { results, awards };
  }

  private endRound(): void {
    this.phase = 'results';
    this.roundEnded = true;
    const { results, awards } = this.results();
    for (const r of results) {
      this.totals.set(r.id, this.total(r.id) + r.score);
      this.matchKills.set(r.id, (this.matchKills.get(r.id) ?? 0) + r.kills);
    }
    const top = results[0];
    if (top) this.roundWinners.push({ round: this.matchRound, id: top.score > 0 ? top.id : '', name: top.score > 0 ? top.name : '', score: top.score });
    const last = this.matchRound >= MATCH.rounds;
    this.left = last ? MATCH.ceremony : ROUND.results;
    this.host.emit({ t: 'roundEnd', no: this.host.round, results, awards, next: this.left, match: this.matchInfo() });
    if (!last) return;
    const standings = this.standings();
    const winner = standings[0] && standings[0].total > 0 ? standings[0] : null;
    // forfeit: the eligible player with the lowest total (ties: fewer kills, then id); nobody with one player
    const pool = standings.filter((s) => this.eligible.has(s.id));
    const loser = pool.length >= 2 ? [...pool].sort((a, b) => a.total - b.total || a.kills - b.kills || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] : null;
    this.champion = winner ? winner.name : '';
    this.forfeit = loser && loser.id !== winner?.id ? loser.id : '';
    this.newMatchNext = true;
    this.host.emit({ t: 'matchEnd', standings, rounds: this.roundWinners, awards, winner: winner?.id ?? '', last: this.forfeit, next: this.left });
  }
}
