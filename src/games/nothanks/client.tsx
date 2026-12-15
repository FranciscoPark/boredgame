import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import type { T } from '../../ui/i18n.ts';
import { Card, Felt } from '../../ui/kit.tsx';
import { type Options, type View, cardPoints, runs } from './engine.ts';
import { rulebook } from './rulebook.tsx';
import './styles.css';

/** A round chip with a number on it. */
function Chips({ n, label, testid, big = false }: { n: number | null; label: string; testid?: string; big?: boolean }) {
  return (
    <span className={`nt-chip ${big ? 'big' : ''} ${n === null ? 'hidden' : ''}`} role="img" aria-label={label} data-testid={testid}>
      {n ?? '?'}
    </span>
  );
}

/** A player's cards, grouped in runs; only the first (lowest) card of a run counts. */
function Runs({ cards, t }: { cards: number[]; t: T }) {
  if (!cards.length) return <p className="nt-none">{t('nothanks.noCards')}</p>;
  return (
    <ul className="nt-runs">
      {runs(cards).map((run) => (
        <li key={run[0]} className={run.length > 1 ? 'nt-run long' : 'nt-run'} aria-label={run.length > 1 ? t('nothanks.runLabel', { from: run[0], to: run.at(-1)! }) : String(run[0])}>
          {run.map((c, i) => (
            <span key={c} className={i === 0 ? 'nt-held' : 'nt-held free'}>
              <Card value={c} size="sm" />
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
  return l.kind === 'pass' ? t('nothanks.lastPass', { name, card: l.card }) : t('nothanks.lastTake', { name, card: l.card, count: l.pot });
}

function Screen({ view, room, me, act, t }: GameScreenProps<View>) {
  const seated = me >= 0 && me < view.names.length;
  const mine = seated && view.phase === 'play' && view.turn === me && room.phase === 'playing';
  const over = view.phase === 'done';
  const myCards = seated ? view.cards[me] : [];
  // What taking the card on offer would do to my total (card points up, chips back).
  const delta = view.card !== null && seated ? cardPoints([...myCards, view.card]) - cardPoints(myCards) - view.pot : 0;
  const last = lastLine(view, t);

  return (
    <div className="nt" data-testid="nt" data-phase={view.phase} data-card={view.card ?? ''} data-turn={view.turn}>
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
              {view.card !== null ? <Card value={view.card} size="lg" label={t('nothanks.onOffer', { card: view.card })} testid="nt-card" /> : <span className="nt-slot" aria-hidden="true" />}
              <span className="nt-cap">{view.card !== null ? t('nothanks.offerCap') : t('nothanks.nextCard')}</span>
            </div>
            <div className="nt-pot">
              <Chips n={view.pot} big label={t('nothanks.pot', { count: view.pot })} testid="nt-pot" />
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
            <p className="nt-prompt">{t('nothanks.prompt', { card: view.card, count: view.pot })}</p>
            <p className="nt-delta">{delta === 0 ? t('nothanks.deltaZero') : delta > 0 ? t('nothanks.deltaUp', { n: delta }) : t('nothanks.deltaDown', { n: -delta })}</p>
            <div className="nt-buttons">
              <button className="primary big" disabled={!view.myChips} onClick={() => act({ type: 'pass' })} data-testid="nt-pass">
                {t('nothanks.pass')}
              </button>
              <button className="big" onClick={() => act({ type: 'take' })} data-testid="nt-take">
                {t('nothanks.take', { count: view.pot })}
              </button>
            </div>
            {!view.myChips && <p className="hint">{t('nothanks.mustTake')}</p>}
          </div>
        )}
        {over && view.removed && (
          <div className="nt-removed" data-testid="nt-removed">
            <span className="nt-cap">{t('nothanks.removed')}</span>
            <span className="nt-removed-cards">
              {view.removed.map((c) => (
                <Card key={c} value={c} size="sm" />
              ))}
            </span>
          </div>
        )}
      </Felt>

      {seated && !over && (
        <section className="nt-mine" aria-label={t('nothanks.mine')} data-testid="nt-mine">
          <Chips n={view.myChips} big label={t('nothanks.myChips', { count: view.myChips ?? 0 })} testid="nt-my-chips" />
          <span className="nt-mine-text">
            <b>{t('nothanks.myChips', { count: view.myChips ?? 0 })}</b>
            <span>{t('nothanks.myTotal', { cards: cardPoints(myCards), chips: view.myChips ?? 0, total: cardPoints(myCards) - (view.myChips ?? 0) })}</span>
          </span>
        </section>
      )}

      <ol className="nt-players" aria-label={t('nothanks.players')}>
        {view.names.map((name, i) => {
          const chips = i === me ? view.myChips : (view.chips?.[i] ?? null);
          const pts = cardPoints(view.cards[i]);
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
                    {over && view.scores ? t('nothanks.final', { n: view.scores[i] }) : t('nothanks.cardPoints', { n: pts })}
                  </span>
                </span>
              </div>
              <Runs cards={view.cards[i]} t={t} />
              {over && view.chips && <p className="nt-sum">{t('nothanks.sum', { cards: pts, chips: view.chips[i], total: pts - view.chips[i] })}</p>}
            </li>
          );
        })}
      </ol>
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
  Screen,
  Options: OptionsForm,
  rulebook,
  // The engine puts "cardPoints/chips" in each standing's note: show how the total came about.
  resultNote: (result, seat, t) => {
    const m = /^(-?\d+)\/(\d+)$/.exec(result.standings.find((s) => s.seat === seat)?.note ?? '');
    return m ? t('nothanks.note', { cards: m[1], chips: m[2] }) : null;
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
      'nothanks.pot': '{count} chips on the card',
      'nothanks.pot_one': '1 chip on the card',
      'nothanks.potCap': 'Chips on it',
      'nothanks.lastPass': '{name} said no thanks to {card} and paid a chip.',
      'nothanks.lastTake': '{name} took {card} with {count} chips.',
      'nothanks.lastTake_one': '{name} took {card} with 1 chip.',
      'nothanks.prompt': 'Your call: take {card} with {count} chips, or pay a chip to pass it on.',
      'nothanks.prompt_one': 'Your call: take {card} with 1 chip, or pay a chip to pass it on.',
      'nothanks.deltaUp': 'Taking it adds {n} to your total.',
      'nothanks.deltaDown': 'Taking it lowers your total by {n}.',
      'nothanks.deltaZero': 'Taking it leaves your total as it is.',
      'nothanks.pass': 'No thanks! (pay 1 chip)',
      'nothanks.take': 'Take it (+{count} chips)',
      'nothanks.take_one': 'Take it (+1 chip)',
      'nothanks.mustTake': 'You have no chips left, so you must take it.',
      'nothanks.removed': 'Out of play this game',
      'nothanks.mine': 'You',
      'nothanks.myChips': '{count} chips in your hand',
      'nothanks.myChips_one': '1 chip in your hand',
      'nothanks.myTotal': 'Cards {cards} minus chips {chips}: {total} now',
      'nothanks.players': 'Players',
      'nothanks.deciding': 'deciding',
      'nothanks.chipsHidden': 'Chips hidden',
      'nothanks.chipsOf': '{count} chips',
      'nothanks.chipsOf_one': '1 chip',
      'nothanks.cardPoints': 'Cards {n}',
      'nothanks.final': 'Total {n}',
      'nothanks.sum': '{cards} minus {chips} chips = {total}',
      'nothanks.noCards': 'No cards yet',
      'nothanks.runLabel': 'Run {from} to {to}, counts {from}',
      'nothanks.note': 'cards {cards}, chips {chips}',
      'nothanks.optChips': 'Chip counts',
      'nothanks.optHidden': 'Hidden (standard)',
      'nothanks.optOpen': 'Open to all',
      'score.nothanks': 'Total (low wins)',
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
      'nothanks.pot': '카드 위 칩 {count}개',
      'nothanks.potCap': '카드 위 칩',
      'nothanks.lastPass': '{name} 님이 {card}을(를) 사양하고 칩 1개를 냈어요.',
      'nothanks.lastTake': '{name} 님이 {card}을(를) 칩 {count}개와 함께 가져갔어요.',
      'nothanks.prompt': '내 차례예요. {card}을(를) 칩 {count}개와 함께 가져갈까요, 칩 1개를 내고 넘길까요?',
      'nothanks.deltaUp': '가져가면 내 점수가 {n}점 올라요.',
      'nothanks.deltaDown': '가져가면 내 점수가 {n}점 내려가요.',
      'nothanks.deltaZero': '가져가도 내 점수는 그대로예요.',
      'nothanks.pass': '사양할게요! (칩 1개)',
      'nothanks.take': '가져가기 (칩 +{count})',
      'nothanks.mustTake': '칩이 없어서 이 카드를 가져가야 해요.',
      'nothanks.removed': '이번 게임에서 빠진 카드',
      'nothanks.mine': '나',
      'nothanks.myChips': '내 칩 {count}개',
      'nothanks.myTotal': '카드 {cards}점에서 칩 {chips}개를 빼면 지금 {total}점',
      'nothanks.players': '플레이어',
      'nothanks.deciding': '고르는 중',
      'nothanks.chipsHidden': '칩 개수 비공개',
      'nothanks.chipsOf': '칩 {count}개',
      'nothanks.cardPoints': '카드 {n}점',
      'nothanks.final': '합계 {n}점',
      'nothanks.sum': '{cards}점 빼기 칩 {chips}개 = {total}점',
      'nothanks.noCards': '아직 카드가 없어요',
      'nothanks.runLabel': '{from}부터 {to}까지 연속, {from}점만 세요',
      'nothanks.note': '카드 {cards}점, 칩 {chips}개',
      'nothanks.optChips': '칩 개수',
      'nothanks.optHidden': '비공개 (기본)',
      'nothanks.optOpen': '모두 공개',
      'score.nothanks': '점수 (낮을수록 좋아요)',
      'err.not-now': '지금은 내 차례가 아니에요.',
      'err.no-chips': '칩이 없어서 카드를 가져가야 해요.',
      'err.bad-action': '알 수 없는 동작이에요.',
    },
  },
});
