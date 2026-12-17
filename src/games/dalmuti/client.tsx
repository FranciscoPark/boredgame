import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import type { T } from '../../ui/i18n.ts';
import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import { Card, Felt, Hand } from '../../ui/kit.tsx';
import { HAND_OPTIONS, JESTER, legalPlays, type Move, type Options, type View } from './engine.ts';
import { useTableChat } from '../../ui/tableChat.tsx';
import { rulebook } from './rulebook.tsx';
import './styles.css';

/** The title that goes with a place in the rank order. */
export function titleKey(at: number, n: number): string {
  if (at === 0) return 'dal.title.gd';
  if (at === 1) return 'dal.title.ld';
  if (at === n - 1) return 'dal.title.gp';
  if (at === n - 2) return 'dal.title.lp';
  return 'dal.title.merchant';
}

const face = (c: number) => (c === JESTER ? '★' : c);
const cardName = (c: number, t: T) => (c === JESTER ? t('dal.jester') : String(c));

/** "3 × 7", "3 × 7 (1 Jester)", "2 × Jester". */
export function describeSet(cards: number[], t: T): string {
  const j = cards.filter((c) => c === JESTER).length;
  const plain = cards.find((c) => c !== JESTER);
  if (plain === undefined) return t('dal.setJesters', { count: j });
  return j ? t('dal.setWithJ', { count: cards.length, rank: plain, j }) : t('dal.set', { count: cards.length, rank: plain });
}

const sameCards = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).every((c, i) => c === [...b].sort((x, y) => x - y)[i]);

function Screen({ view, room, me, act, t }: GameScreenProps<View>) {
  const n = view.order.length;
  const seated = me >= 0 && me < n;
  const pendingMe = seated && room.phase === 'playing' && !!room.seats[me]?.pending;
  const myTax = view.taxes.find((x) => x.to === me && !x.done);
  // The table's dock (the 전체채팅 pill at the bottom right; this game has no log) keeps the foot of the screen free for its pill.
  const { dock } = useTableChat();
  const following = view.phase === 'play' && view.table !== null;

  // The cards chosen in the hand: rank -> how many of it.
  const [sel, setSel] = useState<Record<number, number>>({});
  const resetKey = `${view.handNo}-${view.phase}-${view.turn}-${view.hand.length}-${view.table?.by ?? -1}-${view.table?.count ?? 0}`;
  useEffect(() => setSel({}), [resetKey]);

  const stacks = useMemo(() => {
    const m = new Map<number, number>();
    for (const c of view.hand) m.set(c, (m.get(c) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [view.hand]);
  const copies = (r: number) => stacks.find(([c]) => c === r)?.[1] ?? 0;
  const chosen = Object.entries(sel).flatMap(([r, k]) => Array<number>(k).fill(Number(r)));

  const choosing = pendingMe && (view.phase === 'play' || (view.phase === 'tax' && !!myTax));
  const tap = (r: number) => {
    const have = copies(r);
    setSel((prev) => {
      const cur = prev[r] ?? 0;
      if (following && r !== JESTER) {
        // Following: one tap picks exactly the count the table asks for, topping up with Jesters.
        if (cur > 0) return { [JESTER]: 0 };
        const need = view.table!.count;
        const take = Math.min(need, have);
        const jesters = Math.min(copies(JESTER), need - take);
        return { [r]: take, [JESTER]: jesters };
      }
      return { ...prev, [r]: cur >= have ? 0 : cur + 1 };
    });
  };

  const legal = useMemo(() => (view.phase === 'play' && view.turn === me ? legalPlays(view.hand, view.table) : []), [view.phase, view.turn, me, view.hand, view.table]);
  const canPlay = chosen.length > 0 && legal.some((p) => sameCards(p, chosen));
  // On your turn, piles that are in no legal play are greyed out.
  const usable = useMemo(() => new Set(legal.flat()), [legal]);
  const lastMove = (seat: number): Move | undefined => [...view.trick].reverse().find((m) => m.seat === seat);
  const names = view.names;
  const leaderName = names[view.turn];
  // Once a hand is over the ladder shows the finishing order: the ranks for the next hand.
  const over = view.phase === 'handEnd' || view.phase === 'done';
  const ladder = over ? view.out : view.order;
  const onTable = view.phase === 'play' || view.phase === 'trickEnd' ? view.table : null;

  // On a phone the rank list is a short window on the felt: it keeps whoever is to play in view (a desktop shows the whole list).
  const ranksRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = ranksRef.current;
    const row = list?.querySelector<HTMLElement>('.dal-rank.turn');
    if (!list || !row || list.scrollHeight <= list.clientHeight || !window.matchMedia('(max-width: 52rem)').matches) return;
    const at = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    list.scrollTop = Math.max(0, at - (list.clientHeight - row.offsetHeight) / 2);
  }, [view.turn, view.phase, view.handNo, n]);

  return (
    <div className="dal" data-testid="dal" data-phase={view.phase} data-hand={view.handNo} data-dock={dock || undefined}>
      <div className="dal-head">
        <p className="dal-handno" data-testid="dal-handno">
          {t('dal.hand', { n: view.handNo, of: view.hands })}
        </p>
        {view.revolt && (
          <p className="dal-revolt" data-testid="dal-revolt">
            {t(view.revolt.greater ? 'dal.greaterDeclared' : 'dal.revoltDeclared', { name: names[view.revolt.seat] })}
          </p>
        )}
      </div>

      <Felt label={t('dal.table')}>
        <ol className="dal-ranks" data-testid="dal-ranks" ref={ranksRef}>
          {ladder.map((seat, at) => {
            const move = view.phase === 'play' || view.phase === 'trickEnd' ? lastMove(seat) : undefined;
            const outAt = view.out.indexOf(seat);
            const turn = view.phase === 'play' && view.turn === seat;
            return (
              <li key={seat} className={`dal-rank${turn ? ' turn' : ''}${seat === me ? ' me' : ''}`} style={{ '--seat': `var(--color-seat-${seat % 8})` } as CSSProperties} data-testid={`dal-rank-${seat}`}>
                <span className="dal-title">{t(titleKey(at, n))}</span>
                <span className="dal-name">
                  {names[seat]}
                  {seat === me && ` (${t('lobby.you')})`}
                </span>
                <span className="dal-count" data-testid={`dal-count-${seat}`}>
                  {over ? t('dal.pointsGained', { count: n - 1 - outAt }) : outAt >= 0 && view.phase !== 'court' && view.phase !== 'tax' ? t('dal.outN', { n: outAt + 1 }) : t('dal.cards', { count: view.counts[seat] })}
                </span>
                <span className="dal-move">{move ? (move.cards ? describeSet(move.cards, t) : t('dal.passed')) : turn ? t('dal.thinking') : ''}</span>
                <span className="dal-points">{t('dal.points', { count: view.scores[seat] })}</span>
              </li>
            );
          })}
        </ol>

        <div className="dal-center" data-testid="dal-center">
          {onTable ? (
            <>
              <div className="dal-set">
                {onTable.cards.map((c, i) => (
                  <Card key={i} value={face(c)} size="lg" label={cardName(c, t)} />
                ))}
              </div>
              <p className="dal-caption" data-testid="dal-caption">
                {view.phase === 'trickEnd'
                  ? t('dal.trickWon', { name: names[onTable.by] })
                  : t('dal.onTable', { name: names[onTable.by], set: describeSet(onTable.cards, t) })}
              </p>
            </>
          ) : (
            <p className="dal-caption" data-testid="dal-caption">
              {view.phase === 'play'
                ? t('dal.emptyTable', { name: leaderName })
                : over
                  ? t('dal.handOver', { name: names[view.out[0]] })
                  : view.phase === 'tax'
                    ? t('dal.taxTime')
                    : t('dal.courtTime')}
            </p>
          )}
        </div>
      </Felt>

      {/* The prompt, its buttons and the hand: the dock's panel keeps clear of them while this player decides. */}
      <div className="dal-decide" data-decision={pendingMe ? 'mine' : undefined}>
      {room.phase === 'playing' && (
        <section className="dal-panel" aria-live="polite" data-testid="dal-panel">
          <Panel view={view} me={me} pendingMe={pendingMe} act={act} t={t} chosen={chosen} canPlay={canPlay} legalCount={legal.length} clear={() => setSel({})} />
        </section>
      )}

      {seated && room.phase === 'playing' && view.hand.length > 0 && (
        <Hand label={t('dal.yourHand')}>
          {stacks.map(([r, k]) => {
            const picked = sel[r] ?? 0;
            return (
              <div key={r} className={`dal-stack${k > 1 ? ' many' : ''}`}>
                <Card
                  value={face(r)}
                  marks={k > 1 ? `×${k}` : undefined}
                  selected={picked > 0}
                  disabled={!choosing || (view.phase === 'play' && !usable.has(r))}
                  onClick={() => tap(r)}
                  label={t('dal.stackLabel', { card: cardName(r, t), count: k })}
                  testid={`dal-card-${r}`}
                />
                <span className="dal-picked" data-testid={`dal-picked-${r}`}>
                  {picked > 0 ? t('dal.picked', { n: picked, of: k }) : ''}
                </span>
              </div>
            );
          })}
        </Hand>
      )}
      </div>
    </div>
  );
}

function Panel({
  view,
  me,
  pendingMe,
  act,
  t,
  chosen,
  canPlay,
  legalCount,
  clear,
}: {
  view: View;
  me: number;
  pendingMe: boolean;
  act: (a: unknown) => void;
  t: T;
  chosen: number[];
  canPlay: boolean;
  legalCount: number;
  clear: () => void;
}) {
  const names = view.names;
  const n = view.order.length;
  const myAt = view.order.indexOf(me);

  if (view.phase === 'court') {
    const previous = view.last && (
      <p className="hint" data-testid="dal-last">
        {t('dal.lastHand', { list: view.last.order.map((s, i) => `${i + 1}. ${names[s]} +${view.last!.points[s]}`).join(' · ') })}
      </p>
    );
    const draw = view.handNo === 1 && (
      <p className="hint" data-testid="dal-draw">
        {t('dal.drawn', { list: view.order.map((s) => `${names[s]} ${view.draw[s].map((c) => (c === JESTER ? '★' : c)).join('→')}`).join(' · ') })}
      </p>
    );
    if (!pendingMe)
      return (
        <>
          {previous}
          {draw}
        </>
      );
    return (
      <>
        <p className="dal-prompt mine" data-testid="dal-prompt">
          {view.canRevolt ? t(myAt === n - 1 ? 'dal.canGreater' : 'dal.canRevolt') : t('dal.courtPrompt')}
        </p>
        <div className="dal-actions">
          {view.canRevolt && (
            <button className="dal-loud" data-testid="dal-revolution" onClick={() => act({ type: 'ready', revolution: true })}>
              {t(myAt === n - 1 ? 'dal.declareGreater' : 'dal.declare')}
            </button>
          )}
          <button className={view.canRevolt ? '' : 'primary'} data-testid="dal-ready" onClick={() => act({ type: 'ready' })}>
            {t(view.canRevolt ? 'dal.noRevolt' : 'dal.ready')}
          </button>
        </div>
        {previous}
        {draw}
      </>
    );
  }

  // My part of this hand's taxes, kept on screen through the hand.
  const mine = view.taxes.find((x) => x.from === me || x.to === me);
  const taxLine = mine && mine.gave && (
    <p className="hint" data-testid="dal-taxline">
      {mine.from === me
        ? mine.back
          ? t('dal.paidGot', { gave: mine.gave.map((c) => cardName(c, t)).join(', '), name: names[mine.to], back: mine.back.map((c) => cardName(c, t)).join(', ') })
          : t('dal.paidWait', { gave: mine.gave.map((c) => cardName(c, t)).join(', '), name: names[mine.to] })
        : mine.back
          ? t('dal.gotGave', { gave: mine.gave.map((c) => cardName(c, t)).join(', '), name: names[mine.from], back: mine.back.map((c) => cardName(c, t)).join(', ') })
          : t('dal.gotChoose', { gave: mine.gave.map((c) => cardName(c, t)).join(', '), name: names[mine.from], count: mine.count })}
    </p>
  );

  if (view.phase === 'tax') {
    const myTax = view.taxes.find((x) => x.to === me && !x.done);
    if (pendingMe && myTax)
      return (
        <>
          <p className="dal-prompt mine" data-testid="dal-prompt">
            {t('dal.returnPrompt', { count: myTax.count, name: names[myTax.from] })}
          </p>
          {taxLine}
          <div className="dal-actions">
            <button className="primary" data-testid="dal-return" disabled={chosen.length !== myTax.count} onClick={() => act({ type: 'return', cards: chosen })}>
              {t('dal.giveBack', { count: myTax.count })}
            </button>
            <button data-testid="dal-clear" disabled={chosen.length === 0} onClick={clear}>
              {t('dal.clear')}
            </button>
          </div>
        </>
      );
    return (
      <>
        <p className="dal-prompt">
          {t('dal.taxSummary', { gp: names[view.taxes[0].from], gd: names[view.taxes[0].to], lp: names[view.taxes[1].from], ld: names[view.taxes[1].to] })}
        </p>
        {taxLine}
      </>
    );
  }

  if (view.phase === 'play' && pendingMe && view.turn === me) {
    const tbl = view.table;
    return (
      <>
        <p className="dal-prompt mine" data-testid="dal-prompt">
          {tbl ? (legalCount > 0 ? t('dal.beat', { count: tbl.count, rank: tbl.rank === JESTER ? 13 : tbl.rank }) : t('dal.cannotBeat')) : t('dal.lead')}
        </p>
        <div className="dal-actions">
          <button className="primary" data-testid="dal-play" disabled={!canPlay} onClick={() => act({ type: 'play', cards: chosen })}>
            {chosen.length ? t('dal.playSet', { set: describeSet(chosen, t) }) : t('dal.play')}
          </button>
          {tbl && (
            <button data-testid="dal-pass" onClick={() => act({ type: 'pass' })}>
              {t('dal.pass')}
            </button>
          )}
          <button data-testid="dal-clear" disabled={chosen.length === 0} onClick={clear}>
            {t('dal.clear')}
          </button>
        </div>
        {chosen.length > 0 && !canPlay && <p className="hint bad">{t('dal.notLegal')}</p>}
        {taxLine}
      </>
    );
  }

  if (view.phase === 'handEnd' || view.phase === 'done') return null;

  return (
    <>
      {view.out.includes(me) && <p className="dal-prompt">{t('dal.youAreOut', { n: view.out.indexOf(me) + 1 })}</p>}
      {taxLine}
    </>
  );
}

function OptionsForm({ options, disabled, set, t }: GameOptionsProps<Options>) {
  return (
    <>
      <fieldset className="field" disabled={disabled}>
        <legend>{t('dal.optHands')}</legend>
        <div className="seg" role="radiogroup">
          {HAND_OPTIONS.map((h) => (
            <button key={h} role="radio" aria-checked={options.hands === h} className={options.hands === h ? 'on' : ''} disabled={disabled} data-testid={`dal-hands-${h}`} onClick={() => set({ hands: h })}>
              {h}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="check-row">
        <input type="checkbox" disabled={disabled} checked={options.firstTax} data-testid="dal-firsttax" onChange={(e) => set({ firstTax: e.target.checked })} />
        {t('dal.optFirstTax')}
      </label>
    </>
  );
}

export default defineGame<View, Options>({
  Screen,
  Options: OptionsForm,
  rulebook,
  // The seating draw ranks the table, and play goes round in rank order: the seat strip follows it.
  dock: true,
  playOrder: (v) => v.order,
  text: {
    en: {
      'dal.hand': 'Hand {n} of {of}',
      'dal.table': 'The table',
      'dal.title.gd': 'Greater Dalmuti',
      'dal.title.ld': 'Lesser Dalmuti',
      'dal.title.merchant': 'Merchant',
      'dal.title.lp': 'Lesser Peon',
      'dal.title.gp': 'Greater Peon',
      'dal.cards': '{count} cards',
      'dal.cards_one': '1 card',
      'dal.points': '{count} pts',
      'dal.points_one': '1 pt',
      'dal.outN': 'Out #{n}',
      'dal.passed': 'Passed',
      'dal.thinking': 'Playing…',
      'dal.jester': 'Jester',
      'dal.set': '{count} × {rank}',
      'dal.setWithJ': '{count} × {rank} (with {j} ★)',
      'dal.setJesters': '{count} × ★',
      'dal.onTable': '{name} played {set}.',
      'dal.trickWon': 'Everyone passed. {name} takes the trick.',
      'dal.emptyTable': 'Empty table. {name} leads.',
      'dal.handOver': 'Hand over. {name} went out first.',
      'dal.taxTime': 'Taxes are being paid.',
      'dal.courtTime': 'New hand dealt. Everyone checks their cards.',
      'dal.revoltDeclared': 'Revolution! {name} holds both Jesters: no taxes this hand.',
      'dal.greaterDeclared': 'Greater revolution! {name} turned the ranks upside down.',
      'dal.yourHand': 'Your hand',
      'dal.stackLabel': '{card}, {count} in hand',
      'dal.picked': '{n} of {of}',
      'dal.lastHand': 'Last hand: {list}',
      'dal.drawn': 'Seating draw (lowest is best): {list}',
      'dal.courtPrompt': 'Look over your new hand, then confirm.',
      'dal.canRevolt': 'You hold both Jesters. You may call a revolution: nobody pays taxes this hand.',
      'dal.canGreater': 'You hold both Jesters as Greater Peon. A greater revolution turns every rank upside down and cancels taxes.',
      'dal.declare': 'Call a revolution',
      'dal.declareGreater': 'Call a greater revolution',
      'dal.noRevolt': 'No, play normally',
      'dal.ready': 'Ready',
      'dal.returnPrompt': 'Choose {count} cards from your hand to give back to {name}.',
      'dal.returnPrompt_one': 'Choose 1 card from your hand to give back to {name}.',
      'dal.giveBack': 'Give back {count} cards',
      'dal.giveBack_one': 'Give back 1 card',
      'dal.clear': 'Clear',
      'dal.taxSummary': 'Taxes: {gp} pays 2 best cards to {gd}, {lp} pays 1 to {ld}. The Dalmutis are choosing what to give back.',
      'dal.paidWait': 'You paid {gave} to {name}. Waiting for what comes back.',
      'dal.paidGot': 'You paid {gave} to {name} and got {back} back.',
      'dal.gotChoose': '{name} paid you {gave}.',
      'dal.gotGave': '{name} paid you {gave}; you gave back {back}.',
      'dal.lead': 'Your lead: play any set of equal cards (★ fills in for any number).',
      'dal.beat': 'Beat it: play {count} cards of one rank lower than {rank}, or pass.',
      'dal.cannotBeat': 'Nothing in your hand beats this set. Pass.',
      'dal.play': 'Play',
      'dal.playSet': 'Play {set}',
      'dal.pass': 'Pass',
      'dal.notLegal': 'That selection is not a legal play here.',
      'dal.youAreOut': 'You went out #{n}. Watch the rest of the hand.',
      'dal.pointsGained': '+{count} pts this hand',
      'dal.pointsGained_one': '+1 pt this hand',
      'dal.optHands': 'Hands to play',
      'dal.optFirstTax': 'Taxes in the first hand too (standard rule)',
      'score.points': 'Points',
      'err.not-now': 'That is not your move right now.',
      'err.bad-action': 'That move was not understood.',
      'err.not-in-hand': 'Those cards are not in your hand.',
      'err.mixed-ranks': 'A set must be cards of one rank (Jesters may join).',
      'err.wrong-count': 'Play the same number of cards as the set on the table.',
      'err.not-lower': 'Your set must be a lower number than the one on the table.',
      'err.must-lead': 'You lead this trick, so you must play a set.',
      'err.no-revolution': 'Only a player holding both Jesters can call a revolution.',
    },
    ko: {
      'dal.hand': '{of}판 중 {n}판',
      'dal.table': '테이블',
      'dal.title.gd': '큰 달무티',
      'dal.title.ld': '작은 달무티',
      'dal.title.merchant': '상인',
      'dal.title.lp': '작은 농노',
      'dal.title.gp': '큰 농노',
      'dal.cards': '{count}장',
      'dal.points': '{count}점',
      'dal.outN': '{n}등으로 나감',
      'dal.passed': '패스',
      'dal.thinking': '내는 중…',
      'dal.jester': '광대',
      'dal.set': '{rank}번 {count}장',
      'dal.setWithJ': '{rank}번 {count}장 (★ {j}장 포함)',
      'dal.setJesters': '★ {count}장',
      'dal.onTable': '{name} 님이 냈어요: {set}',
      'dal.trickWon': '모두 패스했어요. {name} 님이 가져가요.',
      'dal.emptyTable': '테이블이 비었어요. {name} 님이 먼저 내요.',
      'dal.handOver': '판이 끝났어요. {name} 님이 가장 먼저 나갔어요.',
      'dal.taxTime': '세금을 내는 중이에요.',
      'dal.courtTime': '새 판을 나눠 줬어요. 모두 손패를 확인해요.',
      'dal.revoltDeclared': '혁명! {name} 님이 광대 두 장을 가졌어요. 이번 판은 세금이 없어요.',
      'dal.greaterDeclared': '대혁명! {name} 님이 계급을 뒤집었어요.',
      'dal.yourHand': '내 손패',
      'dal.stackLabel': '{card}, 손에 {count}장',
      'dal.picked': '{of}장 중 {n}장',
      'dal.lastHand': '지난 판: {list}',
      'dal.drawn': '자리 뽑기 (낮을수록 높은 계급): {list}',
      'dal.courtPrompt': '새 손패를 살펴본 뒤 확인을 눌러요.',
      'dal.canRevolt': '광대 두 장을 가졌어요. 혁명을 외치면 이번 판은 아무도 세금을 내지 않아요.',
      'dal.canGreater': '큰 농노인데 광대 두 장을 가졌어요. 대혁명을 외치면 모든 계급이 뒤집히고 세금도 없어요.',
      'dal.declare': '혁명 외치기',
      'dal.declareGreater': '대혁명 외치기',
      'dal.noRevolt': '아니요, 그냥 할게요',
      'dal.ready': '확인',
      'dal.returnPrompt': '손패에서 {name} 님에게 돌려줄 카드 {count}장을 골라요.',
      'dal.giveBack': '{count}장 돌려주기',
      'dal.clear': '선택 취소',
      'dal.taxSummary': '세금: {gp} 님이 가장 좋은 카드 2장을 {gd} 님에게, {lp} 님이 1장을 {ld} 님에게 내요. 달무티가 돌려줄 카드를 고르는 중이에요.',
      'dal.paidWait': '{name} 님에게 세금을 냈어요: {gave}. 돌려받을 카드를 기다리는 중이에요.',
      'dal.paidGot': '{name} 님에게 낸 카드: {gave} · 돌려받은 카드: {back}',
      'dal.gotChoose': '{name} 님이 바친 카드: {gave}',
      'dal.gotGave': '{name} 님이 바친 카드: {gave} · 돌려준 카드: {back}',
      'dal.lead': '내가 먼저 내요. 같은 숫자 카드 묶음을 아무거나 내요 (★는 어떤 숫자도 대신해요).',
      'dal.beat': '같은 장수({count}장)로 {rank}보다 낮은 숫자를 내거나 패스해요.',
      'dal.cannotBeat': '이 묶음을 이길 카드가 없어요. 패스해요.',
      'dal.play': '내기',
      'dal.playSet': '{set} 내기',
      'dal.pass': '패스',
      'dal.notLegal': '지금 낼 수 없는 조합이에요.',
      'dal.youAreOut': '{n}등으로 나갔어요. 남은 판을 지켜봐요.',
      'dal.pointsGained': '이번 판 +{count}점',
      'dal.optHands': '판 수',
      'dal.optFirstTax': '첫 판에도 세금 걷기 (기본 규칙)',
      'score.points': '점수',
      'err.not-now': '지금은 내 차례가 아니에요.',
      'err.bad-action': '알 수 없는 동작이에요.',
      'err.not-in-hand': '손에 없는 카드예요.',
      'err.mixed-ranks': '한 묶음은 같은 숫자여야 해요 (광대는 섞을 수 있어요).',
      'err.wrong-count': '테이블에 놓인 묶음과 같은 장수를 내야 해요.',
      'err.not-lower': '테이블의 묶음보다 낮은 숫자를 내야 해요.',
      'err.must-lead': '이번에는 내가 먼저 내야 해서 패스할 수 없어요.',
      'err.no-revolution': '광대 두 장을 가진 사람만 혁명을 외칠 수 있어요.',
    },
  },
});
