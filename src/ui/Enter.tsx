import { useState } from 'react';
import { gameMeta, hasClient } from './games.ts';
import { Icon } from './Icon.tsx';
import { type MessageKey, useI18n } from './i18n.ts';
import { go, useTitle } from './nav.ts';
import { TopBar } from './Home.tsx';
import { Prefs } from './Prefs.tsx';

/** `watch`: come in as a spectator (no seat, public view only). */
export type OnlineIntent = { kind: 'create'; name: string; game: string } | { kind: 'join'; code: string; name: string; pin?: string; watch?: boolean };

/**
 * The way into a room. From a game card: a name, then open a new room (or
 * join one by code). From an invite link or a code: a name, and a seat PIN
 * only when taking a seat back from another device.
 */
export function Enter({ gameId, code: initialCode, pinNeeded, initialName, onEnter }: { gameId?: string; code?: string; pinNeeded?: boolean; initialName: string; onEnter: (intent: OnlineIntent) => void }) {
  const { t, lang } = useI18n();
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode ?? '');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const game = gameId ? gameMeta(gameId) : undefined;
  const invited = !!initialCode;
  useTitle(game ? game.title[lang] : initialCode ? t('enter.joinTitle', { code: initialCode }) : null);
  if (gameId && (!game || game.status === 'soon' || !hasClient(gameId))) {
    return (
      <div className="page">
        <TopBar>
          <Prefs />
        </TopBar>
        <main className="narrow" data-testid="enter-soon">
          <h1 className="page-title">{game ? game.title[lang] : gameId}</h1>
          <p className="notice">{t('enter.notReady')}</p>
          <button className="primary big" onClick={() => go({ kind: 'home' })}>
            {t('common.allGames')}
          </button>
        </main>
      </div>
    );
  }
  const nameOk = () => {
    const n = name.trim();
    if (!n) setError('enter.errName');
    return n || null;
  };
  const join = (watch = false) => {
    const n = nameOk();
    const c = code.trim().toUpperCase();
    if (!n) return;
    if (!/^[A-Z0-9]{4,8}$/.test(c)) return setError('enter.errCode');
    if (watch) return onEnter({ kind: 'join', code: c, name: n, watch: true });
    const p = pin.trim();
    if (p && !/^\d{4}$/.test(p)) return setError('enter.errPin');
    onEnter({ kind: 'join', code: c, name: n, pin: p || undefined });
  };

  return (
    <div className="page">
      <TopBar>
        <Prefs />
      </TopBar>
      <main className="narrow" data-testid="enter">
        <button className="ghost-btn back-btn" data-testid="back" onClick={() => go({ kind: 'home' })}>
          <Icon name="back" /> {t('common.allGames')}
        </button>
        <h1 className="page-title">{game ? game.title[lang] : t('enter.joinTitle', { code: initialCode ?? '' })}</h1>
        {game && <p className="lede">{game.blurb[lang]}</p>}
        {pinNeeded && (
          <p className="notice invite" data-testid="pin-needed">
            {t('enter.pinNeeded', { code: initialCode ?? '' })}
          </p>
        )}
        {invited && !pinNeeded && (
          <p className="notice invite" data-testid="invite">
            {t('enter.invited', { code: initialCode ?? '' })}
          </p>
        )}

        <form
          className="panel form"
          onSubmit={(e) => {
            e.preventDefault();
            if (game && !invited) {
              const n = nameOk();
              if (n) onEnter({ kind: 'create', name: n, game: game.id });
            } else join();
          }}
        >
          <label className="field">
            <span>{t('enter.name')}</span>
            <input value={name} maxLength={16} autoComplete="nickname" placeholder={t('enter.namePh')} data-testid="name" autoFocus onChange={(e) => (setName(e.target.value), setError(null))} />
          </label>
          {invited && (
            <label className="field">
              <span>{t('enter.pin')}</span>
              <input className="pin-input" value={pin} inputMode="numeric" maxLength={4} placeholder={t('enter.pinPh')} autoFocus={pinNeeded} data-testid="room-pin" onChange={(e) => (setPin(e.target.value.replace(/\D/g, '')), setError(null))} />
              <small className="hint">{t('enter.pinHint')}</small>
            </label>
          )}
          <button className="primary big" type="submit" data-testid={invited ? 'join-room' : 'create-room'}>
            {invited ? t('enter.joinBtn') : t('enter.createBtn')}
          </button>
          {!invited && <small className="hint">{t('enter.createHint')}</small>}
          {invited && !pinNeeded && (
            <>
              <button type="button" className="ghost-btn" data-testid="watch-room" onClick={() => join(true)}>
                <Icon name="eye" /> {t('enter.watchBtn')}
              </button>
              <small className="hint">{t('enter.watchHint')}</small>
            </>
          )}
        </form>

        {!invited && (
          <form
            className="panel form"
            onSubmit={(e) => {
              e.preventDefault();
              join();
            }}
          >
            <label className="field">
              <span>{t('enter.orJoin')}</span>
              <span className="join-row">
                <input className="code-input" value={code} maxLength={8} autoCapitalize="characters" autoComplete="off" placeholder={t('enter.codePh')} data-testid="room-code" onChange={(e) => (setCode(e.target.value.toUpperCase()), setError(null))} />
                <button type="submit" data-testid="join-room">
                  {t('enter.joinBtn')}
                </button>
              </span>
            </label>
          </form>
        )}
        {error && (
          <p className="notice bad" role="alert" data-testid="enter-error">
            {t(error)}
          </p>
        )}
        {game && game.status !== 'soon' && (
          <button className="ghost-btn" onClick={() => go({ kind: 'rules', id: game.id })} data-testid="enter-rules">
            <Icon name="book" /> {t('home.rules')}
          </button>
        )}
      </main>
    </div>
  );
}
