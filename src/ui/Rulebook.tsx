import { useEffect, useState } from 'react';
import type { Lang } from '../core/meta.ts';
import type { GameClient } from './gameClient.ts';
import { gameMeta, loadClient } from './games.ts';
import { Icon } from './Icon.tsx';
import { useI18n } from './i18n.ts';
import { go, useTitle } from './nav.ts';
import { TopBar } from './Home.tsx';
import { Prefs } from './Prefs.tsx';

/** A game's rulebook, in the reader's language: the summary, a contents list, then every section. */
export function RulebookBody({ client, lang, id }: { client: GameClient; lang: Lang; id: string }) {
  const { t } = useI18n();
  const page = client.rulebook[lang] ?? client.rulebook.en;
  return (
    <article className="rulebook" data-testid="rulebook">
      <p className="lede">{page.summary}</p>
      <nav aria-label={t('rules.contents')} className="toc">
        <ol>
          {page.sections.map((s) => (
            <li key={s.id}>
              <a href={`#${id}-${s.id}`}>{s.title}</a>
            </li>
          ))}
        </ol>
      </nav>
      {page.sections.map((s) => (
        <section key={s.id} id={`${id}-${s.id}`} data-testid={`rules-${s.id}`}>
          <h2>{s.title}</h2>
          {s.body}
        </section>
      ))}
    </article>
  );
}

export function useGameClient(id: string): GameClient | null | 'missing' {
  const [client, setClient] = useState<GameClient | null | 'missing'>(null);
  useEffect(() => {
    let live = true;
    loadClient(id).then(
      (c) => live && setClient(c),
      () => live && setClient('missing'),
    );
    return () => {
      live = false;
    };
  }, [id]);
  return client;
}

/** /?rules=<id>: the rulebook as a page of its own (linked from the main page and the room). */
export function RulebookPage({ id }: { id: string }) {
  const { t, lang } = useI18n();
  const meta = gameMeta(id);
  const client = useGameClient(id);
  useTitle(t('rules.title', { game: meta?.title[lang] ?? id }));
  return (
    <div className="page">
      <TopBar>
        <Prefs />
      </TopBar>
      <main className="narrow reading">
        <button className="ghost-btn back-btn" data-testid="back" onClick={() => (history.length > 1 ? history.back() : go({ kind: 'home' }))}>
          <Icon name="back" /> {t('common.back')}
        </button>
        <h1 className="page-title">{t('rules.title', { game: meta?.title[lang] ?? id })}</h1>
        {client === null && <p className="notice">{t('common.loading')}</p>}
        {client === 'missing' && <p className="notice">{t('rules.missing')}</p>}
        {client && client !== 'missing' && <RulebookBody client={client} lang={lang} id={id} />}
      </main>
    </div>
  );
}
