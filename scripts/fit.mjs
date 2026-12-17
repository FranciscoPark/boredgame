/**
 * Does every game's play screen fit the window? Measures each game at the must-fit window sizes and a
 * phone (scripts/e2e/fit.mjs) and saves a screenshot of each, lobby and play:
 *   npm run build && node scripts/fit.mjs [game ...]
 * FIT_PORT picks the host's port (default 5311), FIT_TAG names the screenshot folder (screenshots/fit-<tag>/).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { makeContext, OUT, startHost } from './e2e/lib.mjs';
import { describe, fitGame, fitGames } from './e2e/fit.mjs';

const ids = process.argv.slice(2).length ? process.argv.slice(2) : fitGames();
const dir = `${OUT}fit-${process.env.FIT_TAG ?? 'now'}/`;
mkdirSync(dir, { recursive: true });
const host = await startHost({ port: Number(process.env.FIT_PORT) || 5311 });
const t = await makeContext({ base: host.base });
const all = [];
let failed = 0;
try {
  for (const id of ids) {
    const got = await fitGame(t, id, { shotDir: dir }).catch((e) => (console.log(`NO   ${e.message}`), failed++, null));
    if (!got) continue;
    const { rows, lobby } = got;
    for (const r of [...lobby, ...rows]) {
      console.log(`${r.fits ? 'FITS' : 'NO  '} ${describe(r)}${r.phone ? ` (phone, page scroll ${r.docY}px allowed)` : ''}`);
      if (!r.fits) failed++;
      all.push(r);
    }
  }
} finally {
  writeFileSync(`${dir}report.json`, JSON.stringify(all, null, 2));
  await t.close();
  await host.stop();
}
console.log(`screenshots: ${dir}`);
process.exit(failed ? 1 : 0);
