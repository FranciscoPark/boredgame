// Timestamped logging + a per-key rate limiter for repeated errors. Owner: agent "engine-net".

function stamp(): string {
  const d = new Date();
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

let quiet = process.env.CW_QUIET === '1';
export function setQuiet(q: boolean): void { quiet = q; }

export function log(...args: unknown[]): void {
  if (quiet) return;
  console.log(`[${stamp()}]`, ...args);
}

export function logError(...args: unknown[]): void {
  console.error(`[${stamp()}] ERROR`, ...args);
}

const limited = new Map<string, { last: number; suppressed: number }>();
/** Log an error at most once per `everyMs` per key; reports how many were suppressed. */
export function logErrorLimited(key: string, everyMs: number, ...args: unknown[]): void {
  const now = Date.now();
  const e = limited.get(key);
  if (e && now - e.last < everyMs) { e.suppressed++; return; }
  const sup = e?.suppressed ?? 0;
  limited.set(key, { last: now, suppressed: 0 });
  logError(...args, sup ? `(+${sup} similar suppressed)` : '');
}
