import { useMemo, useState, type FormEvent } from 'react';
import type { T } from '../../ui/i18n.ts';
import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import { Card, Felt } from '../../ui/kit.tsx';
import { useDockLog } from '../../ui/tableChat.tsx';
import { CARDS, MAX_CLUE, MAX_GUESS, ratingKey, type Options, type Played, type View, type ViewClue, type WordLang } from './engine.ts';
import { rulebook } from './rulebook.tsx';
import './styles.css';


function Screen({ view, room, me, act, t }: GameScreenProps<View>) {
  const name = (i: number) => view.names[i] ?? '?';
  const last = view.history.at(-1) ?? null;
  const showLast = !!last && view.phase !== 'reveal' && view.phase !== 'done';
  // The list of cards played goes to the table's dock (bottom right); a phone has no dock, so it stays under the felt there.
  const feed = useMemo(
    () => ({
      title: t('justone.history', { count: view.history.length }),
      lines: view.history.map((h, i) => ({
        id: i + 1,
        text: `${h.word}: ${t(`justone.out.${h.outcome}`)}. ${h.outcome === 'pass' ? t('justone.passed', { name: name(h.guesser) }) : h.outcome === 'none' ? t('justone.allStruck') : t('justone.guessedBy', { name: name(h.guesser), guess: h.guess ?? '-' })}`,
      })),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view.history, view.names, t],
  );
  const dock = useDockLog(view.history.length > 0 ? feed : null);
  const side = showLast || (!dock && view.history.length > 0);
  return (
    <div className={`jo ${showLast ? 'has-side' : ''}`} data-dock={dock || undefined} data-testid="jo" data-phase={view.phase} data-card={view.cardNo} data-won={view.won.length}>
      <Track view={view} t={t} />
      <Felt label={t('justone.table')}>
        {view.phase === 'pick' && <Pick view={view} me={me} act={act} t={t} name={name} />}
        {view.phase === 'clue' && <Write key={`${view.cardNo}-${view.num}`} view={view} me={me} act={act} t={t} name={name} />}
        {view.phase === 'review' && <Review view={view} me={me} act={act} t={t} name={name} />}
        {(view.phase === 'guess' || view.phase === 'judge') && <Guess view={view} me={me} act={act} t={t} name={name} />}
        {view.phase === 'reveal' && last && <Outcome played={last} t={t} name={name} big />}
        {view.phase === 'done' && <Final view={view} t={t} />}
      </Felt>
      {/* The last card and the list sit beside the felt on a wide screen (below it on a phone) and scroll in their own panel. */}
      {side && (
        <aside className="jo-side">
          {showLast && last && (
            <section className="jo-last" aria-label={t('justone.lastCard')} data-testid="jo-last">
              <h3>{t('justone.lastCard')}</h3>
              <Outcome played={last} t={t} name={name} />
            </section>
          )}
          {!dock && view.history.length > 0 && (
            <details className="jo-history" open={room.phase === 'over'}>
              <summary>{t('justone.history', { count: view.history.length })}</summary>
              <ol>
                {view.history.map((h, i) => (
                  <li key={i} data-testid={`jo-history-${i}`}>
                    <b>{h.word}</b>
                    <span className={`jo-tag ${h.outcome}`}>{t(`justone.out.${h.outcome}`)}</span>
                    <small className="hint">{t('justone.guessedBy', { name: name(h.guesser), guess: h.guess ?? '-' })}</small>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </aside>
      )}
    </div>
  );
}

type Part = { view: View; me: number; act: (a: unknown) => void; t: T; name: (i: number) => string };

/** Thirteen pips: won, lost, the card in play, the pile. */
function Track({ view, t }: { view: View; t: T }) {
  const playing = view.phase !== 'reveal' && view.phase !== 'done' ? 1 : 0;
  const pips = [
    ...Array(view.won.length).fill('won'),
    ...Array(view.lostCount).fill('lost'),
    ...Array(playing).fill('now'),
    ...Array(Math.max(0, CARDS - view.won.length - view.lostCount - playing)).fill('pile'),
  ];
  return (
    <div className="jo-track">
      <p className="jo-count" data-testid="jo-count">
        {view.phase === 'done' ? t('justone.final', { won: view.won.length }) : t('justone.cardOf', { n: view.cardNo, of: CARDS })}
        {view.phase !== 'done' && (
          <span className="hint">
            {' '}
            · {t('justone.wonCount', { count: view.won.length })} · {t('justone.pileLeft', { count: view.pileLeft })}
          </span>
        )}
      </p>
      <ol className="jo-pips" aria-hidden="true">
        {pips.map((p, i) => (
          <li key={i} className={p} />
        ))}
      </ol>
    </div>
  );
}

function WordCard({ view, t }: { view: View; t: T }) {
  return (
    <div className="jo-word" data-testid="jo-word">
      <span className="jo-num">{view.num}</span>
      <span className="jo-word-text">{view.word}</span>
      <small>{t('justone.mystery')}</small>
    </div>
  );
}

function Pick({ view, me, act, t, name }: Part) {
  const mine = me === view.guesser;
  return (
    <div className="jo-stage" data-decision={mine ? 'mine' : undefined}>
      <p className="jo-prompt" data-testid="jo-prompt">
        {mine ? t('justone.pickYou') : t('justone.pickOther', { name: name(view.guesser) })}
      </p>
      {view.refused.length > 0 && <p className="hint jo-on-table">{t('justone.refused', { nums: view.refused.join(', ') })}</p>}
      <div className="jo-nums" role="group" aria-label={t('justone.numbers')}>
        {[1, 2, 3, 4, 5].map((n) =>
          mine ? (
            <Card key={n} value={n} size="lg" disabled={view.refused.includes(n)} onClick={() => act({ type: 'pick', num: n })} label={t('justone.pickNum', { n })} testid={`jo-num-${n}`} />
          ) : (
            <Card key={n} down size="md" label={t('justone.hidden')} />
          ),
        )}
      </div>
    </div>
  );
}

function Write({ view, me, act, t, name }: Part) {
  const [words, setWords] = useState<string[]>(() => Array(view.perGiver).fill(''));
  if (!view.giver)
    return (
      <div className="jo-stage">
        <p className="jo-prompt" data-testid="jo-prompt">
          {me === view.guesser ? t('justone.writeWaitYou', { n: view.num ?? 0 }) : t('justone.writeWaitSpectator', { name: name(view.guesser) })}
        </p>
        <Card down size="lg" label={t('justone.hidden')} />
      </div>
    );
  if (view.myClues)
    return (
      <div className="jo-stage">
        <WordCard view={view} t={t} />
        <p className="jo-prompt" data-testid="jo-prompt">
          {t('justone.wroteWait', { clue: view.myClues.join(', ') })}
        </p>
      </div>
    );
  const send = (e: FormEvent) => {
    e.preventDefault();
    act({ type: 'clue', words: words.map((w) => w.trim()) });
  };
  return (
    <div className="jo-stage" data-decision="mine">
      <WordCard view={view} t={t} />
      <form className="jo-form" onSubmit={send} data-testid="jo-clue-form">
        <label className="jo-prompt" htmlFor="jo-clue-0">
          {t(view.perGiver === 2 ? 'justone.writeTwo' : 'justone.writeOne', { name: name(view.guesser) })}
        </label>
        <div className="jo-inputs">
          {words.map((w, i) => (
            <input
              key={i}
              id={`jo-clue-${i}`}
              value={w}
              maxLength={MAX_CLUE}
              autoComplete="off"
              spellCheck={false}
              placeholder={t('justone.cluePlaceholder')}
              aria-label={t('justone.clueN', { n: i + 1 })}
              onChange={(e) => setWords(words.map((x, j) => (j === i ? e.target.value.replace(/\s/g, '') : x)))}
              data-testid={`jo-clue-${i}`}
            />
          ))}
          <button className="primary" type="submit" disabled={words.some((w) => !w.trim())} data-testid="jo-clue-send">
            {t('justone.send')}
          </button>
        </div>
        <small className="hint">{t('justone.clueHelp')}</small>
      </form>
      {view.canUnknown && (
        <button className="ghost-btn small" onClick={() => act({ type: 'unknown' })} data-testid="jo-unknown">
          {t('justone.unknown')}
        </button>
      )}
    </div>
  );
}

function ClueTile({ clue, by, t, onToggle, testid }: { clue: ViewClue; by: string; t: T; onToggle?: () => void; testid: string }) {
  const why = clue.auto === 'same' ? t('justone.autoSame') : clue.auto === 'word' ? t('justone.autoWord') : null;
  return (
    <li className={`jo-clue ${clue.struck ? 'struck' : ''} ${clue.text === null ? 'blank' : ''}`} data-testid={testid} data-struck={clue.struck}>
      <span className="jo-clue-text">{clue.text ?? t('justone.cancelled')}</span>
      <small className="jo-by">{by}</small>
      {why && <small className="jo-why">{why}</small>}
      {onToggle && (
        <button className="small" onClick={onToggle} aria-pressed={clue.struck} data-testid={`${testid}-toggle`}>
          {clue.struck ? t('justone.restore') : t('justone.strike')}
        </button>
      )}
    </li>
  );
}

function Review({ view, me, act, t, name }: Part) {
  if (!view.giver || !view.clues)
    return (
      <div className="jo-stage">
        <p className="jo-prompt" data-testid="jo-prompt">
          {me === view.guesser ? t('justone.reviewWaitYou') : t('justone.reviewWaitSpectator')}
        </p>
        <div className="jo-nums">
          <Card down size="lg" label={t('justone.hidden')} />
        </div>
      </div>
    );
  const confirmed = view.done[me];
  const left = view.clues.filter((c) => !c.struck).length;
  return (
    <div className="jo-stage" data-decision={confirmed ? undefined : 'mine'}>
      <WordCard view={view} t={t} />
      <p className="jo-prompt" data-testid="jo-prompt">
        {confirmed ? t('justone.reviewDone') : t('justone.reviewYou', { name: name(view.guesser) })}
      </p>
      <ol className="jo-clues">
        {view.clues.map((c, i) => (
          <ClueTile key={i} clue={c} by={name(c.seat)} t={t} testid={`jo-clue-tile-${i}`} onToggle={confirmed ? undefined : () => act({ type: 'strike', index: i, on: !c.struck })} />
        ))}
      </ol>
      {!confirmed && (
        <div className="jo-actions">
          <button className="primary" onClick={() => act({ type: 'confirm' })} data-testid="jo-confirm">
            {left ? t('justone.confirm', { count: left }) : t('justone.confirmNone')}
          </button>
        </div>
      )}
    </div>
  );
}

function Guess({ view, me, act, t, name }: Part) {
  const [text, setText] = useState('');
  const mine = me === view.guesser;
  const clues = view.clues ?? [];
  const judging = view.phase === 'judge';
  const send = (e: FormEvent) => {
    e.preventDefault();
    act({ type: 'guess', text: text.trim() });
  };
  return (
    <div className="jo-stage" data-decision={mine && !judging ? 'mine' : undefined}>
      {view.giver && <WordCard view={view} t={t} />}
      {mine && !judging && (
        <p className="jo-prompt" data-testid="jo-prompt">
          {t('justone.guessYou')}
        </p>
      )}
      {!mine && !judging && (
        <p className="jo-prompt" data-testid="jo-prompt">
          {t('justone.guessWait', { name: name(view.guesser) })}
        </p>
      )}
      <ol className="jo-clues">
        {clues.map((c, i) => (
          <ClueTile key={i} clue={c} by={name(c.seat)} t={t} testid={`jo-clue-tile-${i}`} />
        ))}
      </ol>
      {mine && !judging && (
        <form className="jo-form" onSubmit={send}>
          <div className="jo-inputs">
            <input value={text} maxLength={MAX_GUESS} autoComplete="off" spellCheck={false} placeholder={t('justone.guessPlaceholder')} aria-label={t('justone.guessLabel')} onChange={(e) => setText(e.target.value)} data-testid="jo-guess" />
            <button className="primary" type="submit" disabled={!text.trim()} data-testid="jo-guess-send">
              {t('justone.guessSend')}
            </button>
            <button type="button" onClick={() => act({ type: 'pass' })} data-testid="jo-pass">
              {t('justone.pass')}
            </button>
          </div>
          <small className="hint">{view.pileLeft > 0 ? t('justone.wrongCost') : view.won.length ? t('justone.wrongCostLast') : t('justone.wrongCostNone')}</small>
        </form>
      )}
      {judging && <Judge view={view} me={me} act={act} t={t} name={name} />}
    </div>
  );
}

function Judge({ view, me, act, t, name }: Part) {
  const voted = view.votes?.[me];
  const votes = (view.votes ?? []).map((v, i) => ({ v, i })).filter((x) => x.v !== null);
  return (
    <div className="jo-judge" data-testid="jo-judge" data-decision={view.giver && (voted === null || voted === undefined) ? 'mine' : undefined}>
      <p className="jo-prompt" data-testid="jo-prompt">
        {view.giver ? t('justone.judgeYou', { name: name(view.guesser), guess: view.guess ?? '' }) : t('justone.judgeWait', { guess: view.guess ?? '' })}
      </p>
      {view.giver && view.guessClose !== null && <p className="hint jo-on-table">{view.guessClose ? t('justone.close') : t('justone.notClose')}</p>}
      {view.giver && (voted === null || voted === undefined) && (
        <div className="jo-actions">
          {/* The automatic check's answer is the highlighted one; the judges can still pick the other. */}
          <button className={view.guessClose ? 'primary' : ''} onClick={() => act({ type: 'vote', right: true })} data-testid="jo-vote-yes">
            {t('justone.voteRight')}
          </button>
          <button className={view.guessClose ? '' : 'primary'} onClick={() => act({ type: 'vote', right: false })} data-testid="jo-vote-no">
            {t('justone.voteWrong')}
          </button>
        </div>
      )}
      {votes.length > 0 && (
        <ul className="jo-votes">
          {votes.map(({ v, i }) => (
            <li key={i} className={`jo-tag ${v ? 'right' : 'wrong'}`}>
              {t(v ? 'justone.saidRight' : 'justone.saidWrong', { name: name(i) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** How one card went: the word, the guess, the clues (struck ones crossed out). */
function Outcome({ played, t, name, big = false }: { played: Played; t: T; name: (i: number) => string; big?: boolean }) {
  const extra = played.lost === 'pile' ? t('justone.lostPile') : played.lost === 'won' ? t('justone.lostWon') : null;
  return (
    <div className={`jo-outcome ${big ? 'big' : ''}`} data-testid={big ? 'jo-outcome' : undefined}>
      <p className="jo-result">
        <span className={`jo-tag ${played.outcome}`}>{t(`justone.out.${played.outcome}`)}</span>
        <b className="jo-answer">{played.word}</b>
      </p>
      <p className="jo-line">
        {played.outcome === 'pass'
          ? t('justone.passed', { name: name(played.guesser) })
          : played.outcome === 'none'
            ? t('justone.allStruck')
            : t('justone.guessedBy', { name: name(played.guesser), guess: played.guess ?? '' })}
        {extra && ` ${extra}`}
      </p>
      <ol className="jo-clues small">
        {played.clues.map((c, i) => (
          <ClueTile key={i} clue={c} by={name(c.seat)} t={t} testid={`jo-played-clue-${i}`} />
        ))}
      </ol>
    </div>
  );
}

function Final({ view, t }: { view: View; t: T }) {
  const score = view.won.length;
  return (
    <div className="jo-stage jo-final" data-testid="jo-final">
      <p className="jo-score">
        <span className="jo-score-n">{score}</span>
        <span className="jo-score-of">/ {CARDS}</span>
      </p>
      <p className="jo-prompt">{t(ratingKey(score))}</p>
      {view.won.length > 0 && (
        <ul className="jo-won">
          {view.won.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OptionsForm({ options, disabled, set, t }: GameOptionsProps<Options>) {
  const langs: WordLang[] = ['ko', 'en'];
  return (
    <fieldset className="field" disabled={disabled}>
      <legend>{t('justone.words')}</legend>
      <div className="seg" role="radiogroup">
        {langs.map((l) => (
          <button key={l} role="radio" aria-checked={options.words === l} className={options.words === l ? 'on' : ''} disabled={disabled} data-testid={`jo-words-${l}`} onClick={() => set({ words: l })}>
            {t(`justone.words.${l}`)}
          </button>
        ))}
      </div>
      <small className="hint">{t('justone.wordsHelp')}</small>
    </fieldset>
  );
}

export default defineGame<View, Options>({
  // The engine draws the first guesser; the guess then passes round the table.
  Screen,
  dock: true,
  Options: OptionsForm,
  rulebook,
  text: {
    en: {
      'justone.table': 'The card in play',
      'justone.cardOf': 'Card {n} of {of}',
      'justone.final': 'Final score: {won} of 13',
      'justone.wonCount': '{count} won',
      'justone.wonCount_one': '1 won',
      'justone.pileLeft': '{count} left in the pile',
      'justone.pileLeft_one': '1 left in the pile',
      'justone.mystery': 'mystery word',
      'justone.hidden': 'Hidden card',
      'justone.numbers': 'Numbers on the card',
      'justone.pickYou': 'You guess this card. Pick a number from 1 to 5: the others will see the word with that number.',
      'justone.pickOther': '{name} is picking a number.',
      'justone.pickNum': 'Number {n}',
      'justone.refused': 'Turned down on this card: {nums}',
      'justone.writeWaitYou': 'You picked {n}. The others are writing clues for you.',
      'justone.writeWaitSpectator': 'Clues are being written for {name}.',
      'justone.wroteWait': 'Your clue: {clue}. Waiting for the others.',
      'justone.writeOne': 'Write one word that will lead {name} to this word.',
      'justone.writeTwo': 'Write two different words that will lead {name} to this word.',
      'justone.cluePlaceholder': 'one word',
      'justone.clueN': 'Clue {n}',
      'justone.send': 'Write clue',
      'justone.clueHelp': 'Matching clues cancel each other, so think of one the others will not.',
      'justone.unknown': 'I don’t know this word',
      'justone.reviewWaitYou': 'Close your eyes: the others are comparing clues and striking matches.',
      'justone.reviewWaitSpectator': 'The clue givers are comparing clues.',
      'justone.reviewYou': 'Compare the clues before {name} sees them. Matches are struck for you; strike or restore any clue, then confirm.',
      'justone.reviewDone': 'Waiting for the other clue givers to check the clues.',
      'justone.autoSame': 'matches another clue',
      'justone.autoWord': 'too close to the word',
      'justone.strike': 'Strike',
      'justone.restore': 'Restore',
      'justone.cancelled': 'cancelled',
      'justone.confirm': 'Show {count} clues',
      'justone.confirm_one': 'Show 1 clue',
      'justone.confirmNone': 'No clue left: lose the card',
      'justone.guessYou': 'Your clues are in. What is the word? You have one try, or you can pass.',
      'justone.guessWait': 'Waiting for {name} to guess.',
      'justone.guessPlaceholder': 'your guess',
      'justone.guessLabel': 'Your guess',
      'justone.guessSend': 'Guess',
      'justone.pass': 'Pass',
      'justone.wrongCost': 'A wrong guess also throws away the top card of the pile. A pass only loses this card.',
      'justone.wrongCostLast': 'This is the last card: a wrong guess also loses a card you won. A pass only loses this card.',
      'justone.wrongCostNone': 'This is the last card. A wrong guess or a pass loses only this card.',
      'justone.judgeYou': '{name} guessed “{guess}”. Is that the word?',
      'justone.judgeWait': 'You guessed “{guess}”. The others are judging it.',
      'justone.close': 'It looks like the word with a small difference (a plural, an ending or a typo).',
      'justone.notClose': 'It does not look like the word. Count it right only for the same word written differently.',
      'justone.voteRight': 'Right',
      'justone.voteWrong': 'Wrong',
      'justone.saidRight': '{name}: right',
      'justone.saidWrong': '{name}: wrong',
      'justone.out.right': 'Right',
      'justone.out.wrong': 'Wrong',
      'justone.out.pass': 'Passed',
      'justone.out.none': 'No clue left',
      'justone.guessedBy': '{name} guessed “{guess}”.',
      'justone.passed': '{name} passed.',
      'justone.allStruck': 'Every clue was struck, so the card is lost.',
      'justone.lostPile': 'The top card of the pile is lost too.',
      'justone.lostWon': 'A card already won is lost too.',
      'justone.lastCard': 'Last card',
      'justone.history': '{count} cards played',
      'justone.history_one': '1 card played',
      'justone.words': 'Word cards',
      'justone.words.ko': '한국어',
      'justone.words.en': 'English',
      'justone.wordsHelp': 'The language of the mystery words.',
      'justone.score': 'Cards won',
      'justone.outcome': 'Team score: {score} of {total}',
      'justone.rating.13': 'A perfect 13. Can you do it twice?',
      'justone.rating.12': 'Twelve! Barely a word slipped by.',
      'justone.rating.11': 'Eleven. A score to brag about.',
      'justone.rating.9': 'Really good teamwork.',
      'justone.rating.7': 'Right in the middle. You can beat it.',
      'justone.rating.4': 'A fair start. Play another!',
      'justone.rating.0': 'Warm-up round. Try again!',
      'err.bad-action': 'That move was not understood.',
      'err.not-now': 'That is not yours to do right now.',
      'err.number-refused': 'That number was already turned down on this card.',
      'err.clue-empty': 'Write a clue first (letters or numbers).',
      'err.one-word': 'A clue is one word, without spaces.',
      'err.clue-twice': 'Your two clues must be different words.',
      'err.last-number': 'This is the last number left on the card.',
      'err.guess-empty': 'Type a guess first, or pass.',
    },
    ko: {
      'justone.table': '지금 카드',
      'justone.cardOf': '{of}장 중 {n}번째 카드',
      'justone.final': '최종 점수: 13장 중 {won}장',
      'justone.wonCount': '{count}장 맞힘',
      'justone.pileLeft': '더미에 {count}장 남음',
      'justone.mystery': '제시어',
      'justone.hidden': '보이지 않는 카드',
      'justone.numbers': '카드의 번호',
      'justone.pickYou': '이번 카드는 내가 맞혀요. 1부터 5까지 번호를 고르면 다른 사람들은 그 번호의 단어를 봐요.',
      'justone.pickOther': '{name} 님이 번호를 고르는 중이에요.',
      'justone.pickNum': '{n}번',
      'justone.refused': '이 카드에서 넘긴 번호: {nums}',
      'justone.writeWaitYou': '{n}번을 골랐어요. 다른 사람들이 힌트를 쓰는 중이에요.',
      'justone.writeWaitSpectator': '{name} 님을 위한 힌트를 쓰는 중이에요.',
      'justone.wroteWait': '내 힌트: {clue}. 다른 사람을 기다리는 중이에요.',
      'justone.writeOne': '{name} 님이 이 단어를 떠올릴 수 있게 한 단어를 써요.',
      'justone.writeTwo': '{name} 님이 이 단어를 떠올릴 수 있게 서로 다른 두 단어를 써요.',
      'justone.cluePlaceholder': '한 단어',
      'justone.clueN': '힌트 {n}',
      'justone.send': '힌트 내기',
      'justone.clueHelp': '같은 힌트는 서로 지워져요. 남들이 안 쓸 단어를 골라요.',
      'justone.unknown': '모르는 단어예요',
      'justone.reviewWaitYou': '눈을 감아요. 다른 사람들이 힌트를 비교해서 겹친 것을 지우는 중이에요.',
      'justone.reviewWaitSpectator': '힌트를 쓴 사람들이 힌트를 비교하는 중이에요.',
      'justone.reviewYou': '{name} 님이 보기 전에 힌트를 비교해요. 겹친 힌트는 미리 지워 뒀어요. 지우거나 되살린 뒤 확인을 눌러요.',
      'justone.reviewDone': '다른 사람들이 힌트를 확인하는 중이에요.',
      'justone.autoSame': '다른 힌트와 겹침',
      'justone.autoWord': '제시어와 너무 비슷함',
      'justone.strike': '지우기',
      'justone.restore': '되살리기',
      'justone.cancelled': '지워짐',
      'justone.confirm': '힌트 {count}개 보여 주기',
      'justone.confirmNone': '남은 힌트 없음: 카드 버리기',
      'justone.guessYou': '힌트가 모였어요. 제시어는 무엇일까요? 기회는 한 번이고, 넘길 수도 있어요.',
      'justone.guessWait': '{name} 님이 답을 생각하는 중이에요.',
      'justone.guessPlaceholder': '내 답',
      'justone.guessLabel': '내 답',
      'justone.guessSend': '답하기',
      'justone.pass': '넘기기',
      'justone.wrongCost': '틀리면 더미 맨 위 카드도 버려요. 넘기면 이 카드만 버려요.',
      'justone.wrongCostLast': '마지막 카드예요. 틀리면 맞힌 카드도 한 장 잃어요. 넘기면 이 카드만 버려요.',
      'justone.wrongCostNone': '마지막 카드예요. 틀리거나 넘기면 이 카드만 버려요.',
      'justone.judgeYou': '{name} 님의 답은 “{guess}”(이)에요. 제시어가 맞나요?',
      'justone.judgeWait': '“{guess}”(이)라고 답했어요. 다른 사람들이 판정하는 중이에요.',
      'justone.close': '제시어와 조금만 달라 보여요(복수형, 조사, 오타).',
      'justone.notClose': '제시어와 달라 보여요. 같은 단어를 다르게 적었을 때만 맞다고 해요.',
      'justone.voteRight': '맞아요',
      'justone.voteWrong': '틀려요',
      'justone.saidRight': '{name}: 맞음',
      'justone.saidWrong': '{name}: 틀림',
      'justone.out.right': '정답',
      'justone.out.wrong': '오답',
      'justone.out.pass': '넘김',
      'justone.out.none': '힌트 없음',
      'justone.guessedBy': '{name} 님의 답: “{guess}”',
      'justone.passed': '{name} 님이 넘겼어요.',
      'justone.allStruck': '힌트가 모두 지워져서 카드를 버렸어요.',
      'justone.lostPile': '더미 맨 위 카드도 버렸어요.',
      'justone.lostWon': '맞힌 카드도 한 장 잃었어요.',
      'justone.lastCard': '지난 카드',
      'justone.history': '지금까지 {count}장',
      'justone.words': '단어 카드',
      'justone.words.ko': '한국어',
      'justone.words.en': 'English',
      'justone.wordsHelp': '제시어의 언어예요.',
      'justone.score': '맞힌 카드',
      'justone.outcome': '팀 점수: {total}장 중 {score}장',
      'justone.rating.13': '13장 모두! 한 번 더 할 수 있을까요?',
      'justone.rating.12': '12장! 거의 다 맞혔어요.',
      'justone.rating.11': '11장. 자랑할 만한 점수예요.',
      'justone.rating.9': '손발이 척척 맞았어요.',
      'justone.rating.7': '딱 중간이에요. 더 잘할 수 있어요.',
      'justone.rating.4': '괜찮은 출발이에요. 한 판 더!',
      'justone.rating.0': '몸풀기였어요. 다시 해 봐요!',
      'err.bad-action': '알 수 없는 동작이에요.',
      'err.not-now': '지금은 할 수 없어요.',
      'err.number-refused': '이 카드에서 이미 넘긴 번호예요.',
      'err.clue-empty': '먼저 힌트를 써요(글자나 숫자).',
      'err.one-word': '힌트는 띄어쓰기 없는 한 단어예요.',
      'err.clue-twice': '두 힌트는 서로 다른 단어여야 해요.',
      'err.last-number': '이 카드에 남은 마지막 번호예요.',
      'err.guess-empty': '먼저 답을 쓰거나 넘겨요.',
    },
  },
});
