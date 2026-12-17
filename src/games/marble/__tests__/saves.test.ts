import { describe, expect, it } from 'vitest';
import { seeded } from '../../../core/random.ts';
import engine, { type State } from '../engine.ts';
import { BOARD, CARDS, CITIES, SPACES, cityAt } from '../engine/board.ts';
import saves32 from './saves-32.json' with { type: 'json' };
import saves40 from './saves-40.json' with { type: 'json' };

/**
 * Rooms saved on an older board and restored after the board changed: the game carries on on the new board.
 * saves-32.json holds real states from the 32-space engine (eight to a side; 4 players, round 8 or later of a 30-round
 * game), saves-40.json from the first 40-space engine (six golden key spaces, 28 cities; 4 players, round 17 or later
 * of a 30-round game). Each has one state per awkward moment: a build choice, an open offer, a player about to fly from
 * the world tour, a golden key asking which city, a festival running, a debt, a player stranded; the 40-space one also
 * has pawns standing on a golden key space and a tax space that the new board turned into cities, a city open to a
 * takeover proposal, a takeover proposal waiting for its owner and one with the owner's counter price.
 */
const BOARDS = [
  {
    name: '32-space board',
    saves: saves32 as Record<string, unknown>,
    old: 'start HAN key LIM NBO UIO key TUN island OPO KRK RIX key OSL DUB VIE fund YUL KIX key MEL DXB YYZ BCN tour MUC ZRH tax SHA key SFO HKG'.split(' '),
    moments: ['build', 'cardCity', 'debt', 'festivalOn', 'island', 'tour', 'trade'],
  },
  {
    name: 'first 40-space board (six golden key spaces)',
    saves: saves40 as Record<string, unknown>,
    old: 'start HAN key LIM NBO UIO TUN BKK CAI BOM island OPO key KRK RIX tax OSL key DUB VIE fund YUL KIX key MEL tax DXB key YYZ BCN tour MEX MUC ZRH key IST SHA SFO HKG SEL'.split(' '),
    moments: ['build', 'cardCity', 'counter', 'debt', 'festivalOn', 'island', 'landed', 'offKey', 'takeover', 'tour', 'trade'],
  },
];
const SPACE_PICKS = new Set(['festival', 'forgive', 'demolish']);

/** What a space is, board-independently: a city by its code, anything else by its kind. */
const nameNew = (i: number) => BOARD[i].code ?? BOARD[i].kind;

for (const { name, saves, old: OLD, moments } of BOARDS)
  describe(`a game saved on the ${name}`, () => {
    const fresh = (k: string) => structuredClone(saves[k]) as State;
    const nameOld = (i: number) => OLD[i];
    it('has a fixture for every awkward moment, on the old board', () => {
      expect(Object.keys(saves).sort()).toEqual(moments);
      for (const s of Object.values(saves) as State[]) expect(s.lands).toHaveLength(OLD.length);
    });

    for (const key of Object.keys(saves)) {
      it(`${key}: every city keeps owner, buildings and mortgage; every pawn, offer, debt, festival and choice names the same place`, () => {
        const old = fresh(key);
        const s = fresh(key);
        const v = engine.view(s, 0); // any entry point moves the game to the new board
        expect(engine.check(s)).toBeNull();
        expect(s.lands).toHaveLength(SPACES);
        expect(v.lands).toHaveLength(SPACES);
        // Cities: the same land under the same code; the new cities are for sale.
        old.lands.forEach((l, i) => {
          if (l) expect(s.lands[cityAt(OLD[i])], OLD[i]).toEqual(l);
        });
        for (const c of CITIES) if (!OLD.includes(BOARD[c].code!)) expect(s.lands[c], BOARD[c].code).toEqual({ owner: -1, level: 0, mortgaged: false });
        // Pawns: on the same city or corner; on a key or the tax, on a space of that kind.
        // The city open to a takeover proposal is the same city (saved before takeovers: none).
        expect(s.landed >= 0 ? nameNew(s.landed) : null).toEqual((old.landed ?? -1) >= 0 ? nameOld(old.landed) : null);
        old.pos.forEach((p, seat) => expect(nameNew(s.pos[seat]), `seat ${seat}`).toBe(nameOld(p)));
        expect(s.debts.map((d) => nameNew(d.space))).toEqual(old.debts.map((d) => nameOld(d.space)));
        expect(s.festival.map((f) => [f.seat, nameNew(f.space)])).toEqual(old.festival.map((f) => [f.seat, nameOld(f.space)]));
        if (old.trade) {
          expect(s.trade!.give.map(nameNew)).toEqual(old.trade.give.map(nameOld));
          expect(s.trade!.get.map(nameNew)).toEqual(old.trade.get.map(nameOld));
          // A takeover proposal stays one, with its price and the owner's counter price.
          expect([s.trade!.takeover, s.trade!.cash, s.trade!.counter]).toEqual([old.trade.takeover, old.trade.cash, old.trade.counter]);
        }
        if (old.pick) expect(SPACE_PICKS.has(CARDS[old.pick.id].k) ? s.pick!.options.map(nameNew) : s.pick!.options).toEqual(SPACE_PICKS.has(CARDS[old.pick.id].k) ? old.pick.options.map(nameOld) : old.pick.options);
        expect(s.log.map((e) => (e.sp === undefined ? null : nameNew(e.sp)))).toEqual(old.log.map((e) => (e.sp === undefined ? null : nameOld(e.sp))));
        // Nothing else moves: money, cards, turn, round.
        for (const f of ['cash', 'fund', 'bankNet', 'startMoney', 'deck', 'hands', 'passHolder', 'island', 'tour', 'current', 'phase', 'round', 'rounds', 'out'] as const) expect(s[f], f).toEqual(old[f]);
      });
    }

    it('then plays on to the end with the computer moving every seat, the engine checking itself after every move', () => {
      for (const key of Object.keys(saves)) {
        let s = fresh(key);
        const ctx = { random: seeded(`resume-${key}`), now: 0 };
        for (let step = 0; step < 50_000 && s.phase !== 'over'; step++) {
          const seat = engine.pending(s)[0];
          const r = engine.act(s, seat, engine.bot!(s, seat), ctx); // engine.bot, as the server calls it (it moves the game first)
          expect(r.ok, `${key} step ${step}`).toBe(true);
          if (!r.ok) break;
          s = r.state;
          expect(engine.check(s), `${key} step ${step}`).toBeNull();
        }
        expect(s.phase, key).toBe('over');
        expect(JSON.parse(JSON.stringify(s)).lands).toHaveLength(SPACES); // and it saves as a 40-space game
      }
    });

  });

it('a game already on this board is left alone', () => {
  const s = engine.setup([{ name: 'A' }, { name: 'B' }] as never, { rounds: 20 }, { random: seeded('x'), now: 0 });
  const before = JSON.stringify(s);
  engine.view(s, 0);
  expect(JSON.stringify(s)).toBe(before);
});
