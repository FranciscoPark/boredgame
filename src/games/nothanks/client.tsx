import { useRef } from 'react';
import { OwnChat } from '../../ui/tableChat.tsx';
import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import { useShortcut } from '../../ui/hotkey.ts';
import type { T } from '../../ui/i18n.ts';
import { Card, Felt } from '../../ui/kit.tsx';
import { num } from '../../ui/number.ts';
import { Pile, useChipFx } from './chips.tsx';
import { type Options, type View, cardPoints, runs, total } from './engine.ts';
import { rulebook } from './rulebook.tsx';
import './styles.css';

/*
 * Scores read the Korean edition's way (마이너스 경매), the same in both languages: a card is minus
 * its number (23 shows as −23), a run counts its card closest to zero, each chip is plus one, and a
 * total is chips minus card points, so usually below zero. The highest total wins.
 */

/** A card as it reads on the table: minus its number. */
const minus = (card: number) => num(-card);
/** Chips as points: plus one each. */
const plus = (chips: number) => (chips > 0 ? `+${chips}` : '0');

/** A round chip with a number on it (another player's count, or "?" while it is hidden). */
function Chips({ n, label, testid }: { n: number | null; label: string; testid?: string }) {
  return (
    <span className={`nt-chip ${n === null ? 'hidden' : ''}`} role="img" aria-label={label} data-testid={testid}>
      {n ?? '?'}
    </span>
  );
}

/** A player's cards, grouped in runs; only the first card of a run (closest to zero) counts. */
function Runs({ cards, t }: { cards: number[]; t: T }) {
  if (!cards.length) return <p className="nt-none">{t('nothanks.noCards')}</p>;
  return (
    <ul className="nt-runs">
      {runs(cards).map((run) => (
        <li key={run[0]} className={run.length > 1 ? 'nt-run long' : 'nt-run'} aria-label={run.length > 1 ? t('nothanks.runLabel', { from: minus(run[0]), to: minus(run.at(-1)!) }) : minus(run[0])}>
          {run.map((c, i) => (
            <span key={c} className={i === 0 ? 'nt-held' : 'nt-held free'}>
              <Card value={minus(c)} size="sm" />
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

function lastLine(view: View, t: T) {
  const l = view.last;
  if (!l) return null;
  const name = view.names[l.seat];
  return l.kind === 'pass' ? t('nothanks.lastPass', { name, card: minus(l.card) }) : t('nothanks.lastTake', { name, card: minus(l.card), count: l.pot });
}

function Screen({ view, room, me, act, t }: GameScreenProps<View>) {
  const root = useRef<HTMLDivElement>(null);
  const { layer, fx } = useChipFx(view, me, root);
  const seated = me >= 0 && me < view.names.length;
  const mine = seated && view.phase === 'play' && view.turn === me && room.phase === 'playing';
  const over = view.phase === 'done';
  const myCards = seated ? view.cards[me] : [];
  // While the pile is in the air to a taker, their count waits for it to land.
  const chipsOf = (seat: number) => (fx.lag?.seat === seat ? fx.lag.chips : seat === me ? view.myChips : (view.chips?.[seat] ?? null));
  const myChips = seated ? (chipsOf(me) ?? 0) : 0;
  const myTotal = total(myCards, myChips);
  // What taking the card on offer would do to my total: the card's minus, the pile's plus.
  const after = view.card !== null && seated ? total([...myCards, view.card], (view.myChips ?? 0) + view.pot) : 0;
  const now = seated ? total(myCards, view.myChips ?? 0) : 0;
  const change = after - now;
  const last = lastLine(view, t);
  // Space says no thanks on your turn, like the button (only while passing is legal: you hold a chip).
  const canPass = mine && view.card !== null && !!view.myChips;
  useShortcut(' ', () => act({ type: 'pass' }), canPass);

  return (
    <div className="nt" ref={root} data-testid="nt" data-phase={view.phase} data-card={view.card ?? ''} data-turn={view.turn}>
      <Felt label={t('nothanks.table')}>
        {!over && (
          <div className="nt-offer">
            <div className="nt-deck">
              {view.deckLeft > 0 ? <Card down size="lg" label={t('nothanks.deck', { count: view.deckLeft })} /> : <span className="nt-slot" aria-hidden="true" />}
              <span className="nt-cap" data-testid="nt-deck">
                {t('nothanks.deck', { count: view.deckLeft })}
              </span>
            </div>
            <div className="nt-current">
              {view.card !== null ? <Card value={minus(view.card)} size="lg" label={t('nothanks.onOffer', { card: minus(view.card) })} testid="nt-card" /> : <span className="nt-slot" aria-hidden="true" />}
              <span className="nt-cap">{view.card !== null ? t('nothanks.offerCap') : t('nothanks.nextCard')}</span>
            </div>
            <div className="nt-pot">
              <Pile n={view.pot} arriving={fx.arriving} label={t('nothanks.pot', { count: view.pot })} testid="nt-pot-pile" />
              <span className="nt-pot-count" data-testid="nt-pot" aria-hidden="true">
                {plus(view.pot)}
              </span>
              <span className="nt-cap">{t('nothanks.potCap')}</span>
            </div>
          </div>
        )}
        {over && (
          <p className="nt-prompt" data-testid="nt-over">
            {t('nothanks.allGone')}
          </p>
        )}
        {last && (
          <p className="nt-last" data-testid="nt-last">
            {last}
          </p>
        )}
        {mine && view.card !== null && (
          <div className="nt-decide" data-testid="nt-decide">
            <p className="nt-prompt" data-testid="nt-prompt">
              {view.myChips ? t('nothanks.prompt', { card: minus(view.card), count: view.pot }) : t('nothanks.mustTake', { card: minus(view.card), count: view.pot })}
            </p>
            <p className="nt-delta" data-testid="nt-delta">
              {change === 0
                ? t('nothanks.deltaZero', { from: num(now) })
                : t(change > 0 ? 'nothanks.deltaUp' : 'nothanks.deltaDown', { n: Math.abs(change), from: num(now), to: num(after) })}
            </p>
            <div className="nt-buttons">
              <button className="primary big" disabled={!view.myChips} onClick={() => act({ type: 'pass' })} aria-keyshortcuts="Space" data-testid="nt-pass">
                {t('nothanks.pass')}
                <kbd className="keycap" aria-hidden="true" data-testid="nt-pass-key">
                  {t('nothanks.spaceKey')}
                </kbd>
              </button>
              <button className="big" onClick={() => act({ type: 'take' })} data-testid="nt-take">
                {t('nothanks.take', { count: view.pot })}
              </button>
            </div>
          </div>
        )}
        {over && view.removed && (
          <div className="nt-removed" data-testid="nt-removed">
            <span className="nt-cap">{t('nothanks.removed')}</span>
            <span className="nt-removed-cards">
              {view.removed.map((c) => (
                <Card key={c} value={minus(c)} size="sm" />
              ))}
            </span>
          </div>
        )}
      </Felt>

      {seated && !over && (
        <section className="nt-mine" aria-label={t('nothanks.mine')} data-testid="nt-mine">
          <Pile n={myChips} size="sm" label={t('nothanks.myChips', { count: myChips })} testid="nt-my-pile" />
          <span className="nt-mine-text">
            <b data-testid="nt-my-chips">{t('nothanks.myChips', { count: myChips })}</b>
            <span data-testid="nt-my-total">{t('nothanks.myTotal', { cards: minus(cardPoints(myCards)), chips: plus(myChips), total: num(myTotal) })}</span>
          </span>
        </section>
      )}

      <div className="nt-right">
        <ol className="nt-players" aria-label={t('nothanks.players')}>
          {view.names.map((name, i) => {
            const chips = chipsOf(i);
            const pts = cardPoints(view.cards[i]);
            const final = over && view.scores ? view.scores[i] : null;
            return (
              <li key={i} className={`nt-player ${view.turn === i && view.phase === 'play' ? 'turn' : ''} ${i === me ? 'me' : ''}`} data-testid={`nt-player-${i}`}>
                <div className="nt-player-head">
                  <span className="nt-dot" data-seat={i % 8} aria-hidden="true" />
                  <span className="nt-name">
                    {name}
                    {i === me && ` (${t('lobby.you')})`}
                  </span>
                  {view.turn === i && view.phase === 'play' && <span className="chip turn">{t('nothanks.deciding')}</span>}
                  <span className="nt-figures">
                    <Chips n={chips} label={chips === null ? t('nothanks.chipsHidden') : t('nothanks.chipsOf', { count: chips })} testid={`nt-chips-${i}`} />
                    <span className="nt-points" data-testid={`nt-points-${i}`}>
                      {final !== null ? t('nothanks.final', { n: num(final) }) : t('nothanks.cardPoints', { n: minus(pts) })}
                    </span>
                  </span>
                </div>
                <Runs cards={view.cards[i]} t={t} />
                {over && view.chips && final !== null && <p className="nt-sum">{t('nothanks.sum', { cards: minus(pts), chips: view.chips[i], total: num(final) })}</p>}
              </li>
            );
          })}
        </ol>
        {/* The room chat has its place under the players (a phone keeps the table's own chat button). */}
        <OwnChat className="nt-chat" />
      </div>
      <div className="nt-fx" ref={layer} aria-hidden="true" />
    </div>
  );
}

function OptionsForm({ options, disabled, set, t }: GameOptionsProps<Options>) {
  return (
    <fieldset className="field" disabled={disabled}>
      <legend>{t('nothanks.optChips')}</legend>
      <div className="seg" role="radiogroup">
        {([false, true] as const).map((open) => (
          <button
            key={String(open)}
            role="radio"
            aria-checked={options.openChips === open}
            className={options.openChips === open ? 'on' : ''}
            disabled={disabled}
            data-testid={`nothanks-chips-${open ? 'open' : 'hidden'}`}
            onClick={() => set({ openChips: open })}
          >
            {t(open ? 'nothanks.optOpen' : 'nothanks.optHidden')}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export default defineGame<View, Options>({
  ownChat: true,
  Screen,
  Options: OptionsForm,
  rulebook,
  // The engine puts "cardPoints/chips" (both positive counts) in each standing's note: show how the total came about.
  resultNote: (result, seat, t) => {
    const m = /^(\d+)\/(\d+)$/.exec(result.standings.find((s) => s.seat === seat)?.note ?? '');
    return m ? t('nothanks.note', { cards: minus(Number(m[1])), chips: plus(Number(m[2])) }) : null;
  },
  text: {
    en: {
      'nothanks.table': 'The card on offer',
      'nothanks.deck': '{count} cards left',
      'nothanks.deck_one': '1 card left',
      'nothanks.onOffer': 'Card {card} on offer',
      'nothanks.offerCap': 'On offer',
      'nothanks.nextCard': 'Next card…',
      'nothanks.allGone': 'All cards taken',
      'nothanks.pot': '{count} chips on the card, +{count} for whoever takes it',
      'nothanks.pot_one': '1 chip on the card, +1 for whoever takes it',
      'nothanks.potCap': 'Chips on it',
      'nothanks.lastPass': '{name} said no thanks to {card} and paid a chip.',
      'nothanks.lastTake': '{name} took {card} with {count} chips.',
      'nothanks.lastTake_one': '{name} took {card} with 1 chip.',
      'nothanks.prompt': 'Your call: take {card} with {count} chips, or pay a chip to pass it on.',
      'nothanks.prompt_one': 'Your call: take {card} with 1 chip, or pay a chip to pass it on.',
      'nothanks.deltaUp': 'Taking it raises your total by {n} ({from} → {to}).',
      'nothanks.deltaDown': 'Taking it lowers your total by {n} ({from} → {to}).',
      'nothanks.deltaZero': 'Taking it leaves your total at {from}.',
      'nothanks.pass': 'No thanks! (pay 1 chip)',
      'nothanks.spaceKey': 'Space',
      'nothanks.take': 'Take it (+{count} chips)',
      'nothanks.take_one': 'Take it (+1 chip)',
      'nothanks.mustTake': 'You have no chips left, so you must take {card} with its {count} chips.',
      'nothanks.mustTake_one': 'You have no chips left, so you must take {card} with its 1 chip.',
      'nothanks.removed': 'Out of play this game',
      'nothanks.mine': 'You',
      'nothanks.myChips': '{count} chips in your hand',
      'nothanks.myChips_one': '1 chip in your hand',
      'nothanks.myTotal': 'Cards {cards}, chips {chips}: {total} now',
      'nothanks.players': 'Players',
      'nothanks.deciding': 'deciding',
      'nothanks.chipsHidden': 'Chips hidden',
      'nothanks.chipsOf': '{count} chips',
      'nothanks.chipsOf_one': '1 chip',
      'nothanks.cardPoints': 'Cards {n}',
      'nothanks.final': 'Total {n}',
      'nothanks.sum': 'Cards {cards} + {chips} chips = {total}',
      'nothanks.noCards': 'No cards yet',
      'nothanks.runLabel': 'Run {from} to {to}, counts {from}',
      'nothanks.note': 'cards {cards}, chips {chips}',
      'nothanks.optChips': 'Chip counts',
      'nothanks.optHidden': 'Hidden (standard)',
      'nothanks.optOpen': 'Open to all',
      'score.nothanks': 'Total (high wins)',
      'err.not-now': 'It is not your turn to decide.',
      'err.no-chips': 'You have no chips left, so you must take the card.',
      'err.bad-action': 'That move was not understood.',
    },
    ko: {
      'nothanks.table': '나온 카드',
      'nothanks.deck': '남은 카드 {count}장',
      'nothanks.onOffer': '나온 카드 {card}',
      'nothanks.offerCap': '나온 카드',
      'nothanks.nextCard': '다음 카드…',
      'nothanks.allGone': '카드를 모두 가져갔어요',
      'nothanks.pot': '카드 위 칩 {count}개, 가져가는 사람에게 +{count}점',
      'nothanks.potCap': '카드 위 칩',
      'nothanks.lastPass': '{name} 님이 {card}을(를) 사양하고 칩 1개를 냈어요.',
      'nothanks.lastTake': '{name} 님이 {card}을(를) 칩 {count}개와 함께 가져갔어요.',
      'nothanks.prompt': '내 차례예요. {card}을(를) 칩 {count}개와 함께 가져갈까요, 칩 1개를 내고 넘길까요?',
      'nothanks.deltaUp': '가져가면 내 점수가 {n}점 올라요 ({from}점 → {to}점).',
      'nothanks.deltaDown': '가져가면 내 점수가 {n}점 내려가요 ({from}점 → {to}점).',
      'nothanks.deltaZero': '가져가도 내 점수는 {from}점 그대로예요.',
      'nothanks.pass': '사양할게요! (칩 1개)',
      'nothanks.spaceKey': 'Space',
      'nothanks.take': '가져가기 (칩 +{count})',
      'nothanks.mustTake': '내 칩이 없어서 {card}을(를) 칩 {count}개와 함께 가져가야 해요.',
      'nothanks.removed': '이번 게임에서 빠진 카드',
      'nothanks.mine': '나',
      'nothanks.myChips': '내 칩 {count}개',
      'nothanks.myTotal': '카드 {cards}점, 칩 {chips}점: 지금 {total}점',
      'nothanks.players': '플레이어',
      'nothanks.deciding': '고르는 중',
      'nothanks.chipsHidden': '칩 개수 비공개',
      'nothanks.chipsOf': '칩 {count}개',
      'nothanks.cardPoints': '카드 {n}점',
      'nothanks.final': '합계 {n}점',
      'nothanks.sum': '카드 {cards}점 + 칩 {chips}개 = {total}점',
      'nothanks.noCards': '아직 카드가 없어요',
      'nothanks.runLabel': '{from}부터 {to}까지 연속, {from}점만 세요',
      'nothanks.note': '카드 {cards}점, 칩 {chips}점',
      'nothanks.optChips': '칩 개수',
      'nothanks.optHidden': '비공개 (기본)',
      'nothanks.optOpen': '모두 공개',
      'score.nothanks': '점수 (높을수록 좋아요)',
      'err.not-now': '지금은 내 차례가 아니에요.',
      'err.no-chips': '칩이 없어서 카드를 가져가야 해요.',
      'err.bad-action': '알 수 없는 동작이에요.',
    },
  },
});
