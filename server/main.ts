/**
 * Host boredgame for friends:  npm run host   (or: node server/main.ts after npm run build)
 *   PORT=8080 npm run host   to change the port.
 */
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT, startHost } from './app.ts';
import { loadGames } from './games.ts';

const port = Number(process.env.PORT) || DEFAULT_PORT;
/** Optional: the pause (ms) before every computer move. */
const botDelayMs = process.env.BOREDGAME_BOT_DELAY_MS ? Number(process.env.BOREDGAME_BOT_DELAY_MS) : undefined;
/** Optional: seconds before the computer moves for an away player (default 20). The browser check uses a short one. */
const awayTimeoutSec = Number(process.env.BOREDGAME_AWAY_SEC) || undefined;
/** Optional: multiplies every in-game pause (reveal animations); the browser check speeds them up. */
const stepScale = process.env.BOREDGAME_STEP_SCALE ? Number(process.env.BOREDGAME_STEP_SCALE) : undefined;
/** Optional: deal every room from this seed (deterministic browser checks). */
const seed = process.env.BOREDGAME_SEED || undefined;
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
/** Rooms are saved here and survive a restart. BOREDGAME_DATA_DIR=off keeps them in memory only. */
const dataEnv = process.env.BOREDGAME_DATA_DIR;
const dataDir = dataEnv === 'off' ? undefined : dataEnv || fileURLToPath(new URL('../data', import.meta.url));

function lanAddresses(): string[] {
  const out: string[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && !name.startsWith('utun') && !name.startsWith('bridge')) out.push(a.address);
    }
  }
  return out;
}

try {
  const games = await loadGames();
  const lan = lanAddresses();
  const host = await startHost({
    games,
    port,
    distDir,
    botDelayMs,
    awayTimeoutSec,
    stepScale,
    seed,
    dataDir,
    lanUrls: lan.map((ip) => `http://${ip}:${port}`),
    log: (l) => console.log(new Date().toISOString().slice(11, 19), l),
  });
  console.log('\nboredgame is hosting.\n');
  console.log(`  Games:           ${[...games.keys()].join(', ') || '(none yet)'}`);
  console.log(`  This computer:   http://localhost:${host.port}`);
  for (const ip of lan) console.log(`  Same Wi-Fi:      http://${ip}:${host.port}`);
  if (lan.length === 0) console.log('  Same Wi-Fi:      (no network address found; are you online?)');
  console.log(`  Over the internet: run  cloudflared tunnel --url http://localhost:${host.port}  in another terminal`);
  console.log('                     and share the https://….trycloudflare.com address it prints.\n');
  console.log('Pick a game in the browser, create a room, then send friends the room link.');
  // A seed makes every room's dice and shuffles repeat (and start over after a restart): for tests only.
  if (seed) console.log(`BOREDGAME_SEED is set: every room is dealt from a fixed seed, so dice and shuffles are predictable. Unset it for real games.\n`);
  console.log(dataDir ? `Rooms are saved in ${dataDir} and survive a restart (idle rooms expire after 24 h). Ctrl+C stops the server.\n` : 'Rooms live in memory only (BOREDGAME_DATA_DIR=off). Ctrl+C stops the server.\n');
  const stop = () => host.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  if (err.code === 'EADDRINUSE') console.error(`Port ${port} is busy. Try:  PORT=${port + 1} npm run host`);
  else console.error(err);
  process.exit(1);
}
