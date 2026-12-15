import { useState } from 'react';
import type { GameMeta } from '../core/meta.ts';
import { GAMES, hasClient, showDev } from './games.ts';
import { Icon } from './Icon.tsx';
import { useI18n } from './i18n.ts';
import { go } from './nav.ts';
import { Prefs } from './Prefs.tsx';

export function TopBar({ children }: { children?: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <header className="topbar">
      <a
        className="wordmark"
        href="/"
        onClick={(e) => {
          e.preventDefault();
          go({ kind: 'home' });
        }}
        aria-label={t('home.homeLink')}
      >
        boredgame
      </a>
      <div className="topbar-rest">{children}</div>
    </header>
  );
}

/** The main page: every game of the bundle, and a way into a room by code. */
export function Home() {
  const { t, lang } = useI18n();
  const dev = showDev();
  const list = GAMES.filter((g) => g.status !== 'dev' || dev);
  const ready = list.filter((g) => g.status !== 'soon' && hasClient(g.id)).length;
  return (
    <div className="page">
      <TopBar>
        <Prefs />
      </TopBar>
      <main className="home" data-testid="home">
        <div className="home-head">
          <h1>{t('home.title')}</h1>
          <p className="lede">{t('home.lede')}</p>
        </div>
        <JoinByCode />
        <section aria-labelledby="shelf-head">
          <h2 id="shelf-head" className="section-head">
            {t('home.shelf')} <span className="count">{t('home.ready', { ready, total: list.length })}</span>
          </h2>
          <ol className="shelf" data-testid="shelf">
            {list.map((g) => (
              <GameCard key={g.id} game={g} lang={lang} />
            ))}
          </ol>
        </section>
      </main>
    </div>
  );
}

function GameCard({ game, lang }: { game: GameMeta; lang: 'en' | 'ko' }) {
  const { t } = useI18n();
  const playable = game.status !== 'soon' && hasClient(game.id);
  const range = (r: { min: number; max: number }) => (r.min === r.max ? String(r.min) : t('home.range', { min: r.min, max: r.max }));
  const players = range(game.players);
  const minutes = range(game.minutes);
  return (
    <li className={`game-card ${playable ? 'live' : 'soon'}`} data-testid={`game-${game.id}`} data-status={playable ? game.status : 'soon'}>
      <h3 className="game-title">{game.title[lang]}</h3>
      <p className="game-blurb">{game.blurb[lang]}</p>
      <dl className="game-facts">
        <div>
          <dt>
            <Icon name="people" />
            <span className="sr-only">{t('home.players')}</span>
          </dt>
          <dd>{t('home.playersN', { n: players })}</dd>
        </div>
        <div>
          <dt>
            <Icon name="clock" />
            <span className="sr-only">{t('home.time')}</span>
          </dt>
          <dd>{t('home.minutesN', { n: minutes })}</dd>
        </div>
      </dl>
      <div className="game-actions">
        {playable ? (
          <>
            <button className="primary" data-testid={`play-${game.id}`} onClick={() => go({ kind: 'game', id: game.id })}>
              {t('home.play')}
            </button>
            <button className="ghost-btn" data-testid={`rules-${game.id}`} onClick={() => go({ kind: 'rules', id: game.id })}>
              <Icon name="book" /> {t('home.rules')}
            </button>
          </>
        ) : (
          <span className="soon-tag" data-testid={`soon-${game.id}`}>
            {t('home.soon')}
          </span>
        )}
      </div>
    </li>
  );
}

/** "Got a code from a friend?": the room code is all it takes; the room knows its game. */
function JoinByCode() {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [bad, setBad] = useState(false);
  return (
    <form
      className="join-code"
      onSubmit={(e) => {
        e.preventDefault();
        const c = code.trim().toUpperCase();
        if (!/^[A-Z0-9]{4,8}$/.test(c)) return setBad(true);
        go({ kind: 'room', code: c });
      }}
    >
      <label htmlFor="home-code">{t('home.haveCode')}</label>
      <div className="join-row">
        <input
          id="home-code"
          value={code}
          maxLength={8}
          autoCapitalize="characters"
          autoComplete="off"
          placeholder={t('enter.codePh')}
          className="code-input"
          data-testid="home-code"
          aria-invalid={bad}
          onChange={(e) => (setCode(e.target.value.toUpperCase()), setBad(false))}
        />
        <button type="submit" data-testid="home-join">
          {t('home.join')}
        </button>
      </div>
      {bad && (
        <small className="hint bad" role="alert">
          {t('enter.errCode')}
        </small>
      )}
    </form>
  );
}
