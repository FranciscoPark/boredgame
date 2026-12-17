/**
 * What CI checks for one run (.github/workflows/ci.yml). No dependencies, so it runs before `npm ci`.
 *
 * A push to main (or a manual run) checks everything: every browser group and the full simulations.
 * A pull request checks what its files can break, with the quick simulations (src/core/__tests__/simrun.ts):
 *  - files only in src/games/<id>/: the shell browser checks and those games' browser checks and simulations;
 *  - anything else (src/core, src/ui, server, scripts, package files, the workflow, vite or ts config, ...):
 *    every browser group and every game's simulations;
 *  - only docs and pictures (*.md, docs/, rulebook pictures in shots/, LICENSE): no browser checks, no simulations.
 * The other unit tests always run.
 *
 *   gh api repos/<owner>/<repo>/pulls/<n>/files --paginate --jq '.[] | .filename, .previous_filename // empty' \
 *     | node scripts/ci-plan.mjs pull_request
 *   node scripts/ci-plan.mjs push
 * prints, one per line: groups=<JSON list of browser groups>, sim=full|quick, sim_games=<comma list> or * for all.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gameGroups, groups } from './e2e/groups.mjs';

// Rulebook pictures (shots/*.webp) count as pictures; the shots/index.ts that imports them is game code.
const DOCS = [/\.md$/i, /^docs\//, /(^|\/)shots\/[^/]*\.(webp|png|jpe?g)$/i, /^LICENSE$/];
const GAME = /^src\/games\/([^/]+)\//;

export function plan(event, files, all = groups(), withE2e = gameGroups()) {
  const everything = { groups: all, sim: event === 'pull_request' ? 'quick' : 'full', sim_games: '*' };
  // GitHub lists at most 3000 files of a pull request; past that, check everything.
  if (event !== 'pull_request' || new Set(files.filter(Boolean)).size >= 3000) return everything;
  const code = files.filter((f) => f && !DOCS.some((re) => re.test(f)));
  if (code.some((f) => !GAME.test(f))) return everything;
  const games = [...new Set(code.map((f) => f.match(GAME)[1]))].sort();
  return { groups: games.length ? ['shell', ...games.filter((g) => withE2e.includes(g))] : [], sim: 'quick', sim_games: games.join(',') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const event = process.argv[2] ?? 'push';
  const files = event === 'pull_request' ? readFileSync(0, 'utf8').split('\n').map((s) => s.trim()) : [];
  const p = plan(event, files);
  console.log(`groups=${JSON.stringify(p.groups)}\nsim=${p.sim}\nsim_games=${p.sim_games}`);
}
