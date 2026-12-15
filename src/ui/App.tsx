import { useEffect, useState } from 'react';
import { seatToken, savedName, watchToken } from '../net/storage.ts';
import { Enter, type OnlineIntent } from './Enter.tsx';
import { Home } from './Home.tsx';
import { go, useRoute } from './nav.ts';
import { Online } from './Online.tsx';
import { Preview } from './Preview.tsx';
import { RulebookPage } from './Rulebook.tsx';

/** The room this tab is in: how it got there, and the room code once the server has given one. */
interface Active {
  intent: OnlineIntent;
  code: string | null;
  session: number;
}

export function App() {
  const route = useRoute();
  const [active, setActive] = useState<Active | null>(null);
  /** The room turned this browser away because its game has started: ask for the seat PIN. */
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const enter = (intent: OnlineIntent) => {
    savedName.save(intent.name);
    setPinFor(null);
    setSession((n) => n + 1);
    setActive({ intent, code: intent.kind === 'join' ? intent.code : null, session: session + 1 });
  };
  const exit = () => {
    setActive(null);
    go({ kind: 'home' });
  };
  // Walking away from a room (Back, a link) forgets how this tab got in, so picking a game again never
  // reopens a room by itself. The seat itself stays: its token brings the player back from the room link.
  const inRoom = active && ((route.kind === 'room' && route.code === active.code) || (route.kind === 'game' && active.intent.kind === 'create' && !active.code));
  useEffect(() => {
    if (active && !inRoom) setActive(null);
  }, [active, inRoom]);
  const name = savedName.load() ?? '';
  const online = (a: Active) => (
    <Online
      key={a.session}
      intent={a.intent}
      onExit={exit}
      onJoined={(code) => {
        setActive((x) => (x && x.session === a.session ? { ...x, code } : x));
        go({ kind: 'room', code }, true);
      }}
      onNeedPin={(code) => {
        setActive(null);
        setPinFor(code);
      }}
      onWatch={(code, as) => enter({ kind: 'join', code, name: as || name, watch: true })}
    />
  );

  switch (route.kind) {
    case 'home':
      return <Home />;
    case 'rules':
      return <RulebookPage id={route.id} />;
    case 'preview':
      return <Preview key={`${route.id}-${route.screen}-${route.steps}`} id={route.id} screen={route.screen} steps={route.steps} />;
    case 'game':
      if (active && inRoom) return online(active);
      return <Enter key={route.id} gameId={route.id} initialName={name} onEnter={enter} />;
    case 'room': {
      const code = route.code;
      if (active && inRoom) return online(active);
      // This browser already has a seat here (a refresh, a link it used before): straight back in.
      if (seatToken.load(code) && pinFor !== code) return online({ intent: { kind: 'join', code, name }, code, session: -1 });
      // It was watching this room: back in as the same spectator (never as a seat).
      if (watchToken.load(code) && pinFor !== code) return online({ intent: { kind: 'join', code, name, watch: true }, code, session: -1 });
      return <Enter key={code} code={code} pinNeeded={pinFor === code} initialName={name} onEnter={enter} />;
    }
  }
}
