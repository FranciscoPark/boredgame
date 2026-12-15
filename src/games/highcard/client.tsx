import { defineGame, type GameOptionsProps, type GameScreenProps } from '../../ui/gameClient.ts';
import { Card, Felt, Hand } from '../../ui/kit.tsx';
import { type Options, TRICK_OPTIONS, type View } from './engine.ts';
import { rulebook } from './rulebook.tsx';
import './styles.css';

function Screen({ view, room, me, act, t }: GameScreenProps<View>) {
  const mine = me >= 0 && view.phase === 'pick' && view.myPick === null;
  // The cards on the felt: this trick's while it is shown, the last trick's once the game is over, else only who has picked.
  const shown = view.shown ?? (view.phase === 'done' ? (view.last?.cards ?? null) : null);
  const winner = view.shown ? view.shown.indexOf(Math.max(...view.shown)) : view.phase === 'done' ? (view.last?.winner ?? -1) : -1;
  return (
    <div className="hc" data-testid="hc" data-trick={view.trick} data-phase={view.phase}>
      <p className="hc-trick" data-testid="hc-trick">
        {t('hc.trick', { n: Math.min(view.trick + 1, view.tricks), of: view.tricks })}
      </p>
      <Felt label={t('hc.table')}>
        <ol className="hc-seats">
          {view.names.map((name, i) => (
            <li key={i} className={i === winner && shown ? 'won' : ''} data-testid={`hc-seat-${i}`}>
              <span className="hc-name">
                {name}
                {i === me && ` (${t('lobby.you')})`}
              </span>
              {shown ? (
                <Card value={shown[i]} size="lg" testid={`hc-shown-${i}`} />
              ) : view.picked[i] ? (
                <Card down label={t('hc.picked')} size="lg" />
              ) : (
                <span className="hc-empty">{t('hc.choosing')}</span>
              )}
              <span className="hc-points" data-testid={`hc-points-${i}`}>
                {t('hc.points', { count: view.points[i] })}
              </span>
            </li>
          ))}
        </ol>
        {shown && winner >= 0 ? (
          <p className="hc-result" data-testid="hc-result">
            {t('hc.won', { name: view.names[winner], card: shown[winner] })}
          </p>
        ) : (
          view.last && (
            <p className="hint" data-testid="hc-last">
              {t('hc.last', { name: view.names[view.last.winner], card: view.last.cards[view.last.winner] })}
            </p>
          )
        )}
      </Felt>
      {me >= 0 && room.phase === 'playing' && (
        <Hand label={t('hc.hand')}>
          {view.hand.map((c) => (
            <Card key={c} value={c} selected={view.myPick === c} disabled={!mine} onClick={() => act({ type: 'pick', card: c })} label={t('hc.play', { card: c })} testid={`hc-card-${c}`} />
          ))}
        </Hand>
      )}
      {view.myPick !== null && view.phase === 'pick' && <p className="hint">{t('hc.waitOthers', { card: view.myPick })}</p>}
    </div>
  );
}

function OptionsForm({ options, disabled, set, t }: GameOptionsProps<Options>) {
  return (
    <fieldset className="field" disabled={disabled}>
      <legend>{t('hc.tricks')}</legend>
      <div className="seg" role="radiogroup">
        {TRICK_OPTIONS.map((n) => (
          <button key={n} role="radio" aria-checked={options.tricks === n} className={options.tricks === n ? 'on' : ''} disabled={disabled} data-testid={`hc-tricks-${n}`} onClick={() => set({ tricks: n })}>
            {n}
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
  text: {
    en: {
      'hc.trick': 'Trick {n} of {of}',
      'hc.table': 'Cards played',
      'hc.picked': 'Card chosen',
      'hc.choosing': 'choosing…',
      'hc.points': '{count} points',
      'hc.points_one': '1 point',
      'hc.won': '{name} takes it with {card}.',
      'hc.last': 'Last trick: {name} took it with {card}.',
      'hc.hand': 'Your hand',
      'hc.play': 'Play {card}',
      'hc.waitOthers': 'You chose {card}. Waiting for the others.',
      'hc.tricks': 'Tricks',
      'score.points': 'Points',
      'err.not-now': 'You cannot pick now.',
      'err.not-in-hand': 'That card is not in your hand.',
      'err.bad-action': 'That move was not understood.',
    },
    ko: {
      'hc.trick': '{of}판 중 {n}판',
      'hc.table': '낸 카드',
      'hc.picked': '카드 고름',
      'hc.choosing': '고르는 중…',
      'hc.points': '{count}점',
      'hc.won': '{name} 님이 {card}(으)로 가져가요.',
      'hc.last': '지난 판: {name} 님이 {card}(으)로 가져갔어요.',
      'hc.hand': '내 손패',
      'hc.play': '{card} 내기',
      'hc.waitOthers': '{card}을(를) 골랐어요. 다른 사람을 기다리는 중.',
      'hc.tricks': '판 수',
      'score.points': '점수',
      'err.not-now': '지금은 고를 수 없어요.',
      'err.not-in-hand': '손에 없는 카드예요.',
      'err.bad-action': '알 수 없는 동작이에요.',
    },
  },
});
