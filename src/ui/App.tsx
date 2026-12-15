import { useState } from 'react';
import { seatToken, savedName } from '../net/storage.ts';
import { Enter, type OnlineIntent } from './Enter.tsx';
import { Home } from './Home.tsx';
import { go, useRoute } from './nav.ts';
import { Online } from './Online.tsx';
import { Preview } from './Preview.tsx';
import { RulebookPage } from './Rulebook.tsx';

export function App() {
  const route = useRoute();
  const [intent, setIntent] = useState<OnlineIntent | null>(null);
  /** The room turned this browser away because its game has started: ask for the seat PIN. */
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const enter = (i: OnlineIntent) => {
    savedName.save(i.name);
    setPinFor(null);
    setSession((n) => n + 1);
    setIntent(i);
  };
  const exit = () => {
    setIntent(null);
    go({ kind: 'home' });
  };
  const name = savedName.load() ?? '';

  switch (route.kind) {
    case 'home':
      return <Home />;
    case 'rules':
      return <RulebookPage id={route.id} />;
    case 'preview':
      return <Preview key={`${route.id}-${route.screen}-${route.steps}`} id={route.id} screen={route.screen} steps={route.steps} />;
    case 'game':
      if (intent?.kind === 'create') return <Online key={session} intent={intent} onExit={exit} onNeedPin={setPinFor} />;
      return <Enter key={route.id} gameId={route.id} initialName={name} onEnter={enter} />;
    case 'room': {
      const code = route.code;
      // The intent that opened this room, or this browser's own seat in it (a refresh, a link it already used).
      const live = intent && (intent.kind === 'create' || intent.code === code) ? intent : seatToken.load(code) && pinFor !== code ? ({ kind: 'join', code, name } as const) : null;
      if (live) return <Online key={`${session}-${code}`} intent={live} onExit={exit} onNeedPin={(c) => (setIntent(null), setPinFor(c))} />;
      return <Enter key={code} code={code} pinNeeded={pinFor === code} initialName={name} onEnter={enter} />;
    }
  }
}
