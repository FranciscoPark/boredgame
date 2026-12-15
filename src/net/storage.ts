/** localStorage helpers that never throw (private windows, blocked storage). */

const seatKey = (code: string) => `boredgame.seat.${code.toUpperCase()}`;

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function set(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

/** Per-room seat token: lets the same browser rejoin the same seat after a refresh or a dropped connection. */
export const seatToken = {
  load: (code: string) => get(seatKey(code)),
  save: (code: string, token: string) => set(seatKey(code), token),
  clear: (code: string) => set(seatKey(code), null),
};

const watchKey = (code: string) => `boredgame.watch.${code.toUpperCase()}`;

/** Per-room spectator token, kept apart from the seat token: coming back as a spectator never takes a seat, and the other way round. */
export const watchToken = {
  load: (code: string) => get(watchKey(code)),
  save: (code: string, token: string) => set(watchKey(code), token),
  clear: (code: string) => set(watchKey(code), null),
};

export const savedName = {
  load: () => get('boredgame.name'),
  save: (name: string) => set('boredgame.name', name),
};

/** WebSocket URL on the page's own origin: ws:// on http, wss:// behind an HTTPS tunnel. */
export function socketUrl(loc: Location = location): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`;
}

export function roomLink(code: string, loc: Location = location): string {
  return `${loc.origin}/?room=${code}`;
}
