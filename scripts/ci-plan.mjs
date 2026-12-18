/**
 * What CI checks for one run (.github/workflows/ci.yml). No dependencies, so it runs before `npm ci`.
 *
 * A push to main (or a manual run) checks everything: every browser group and the full simulations.
 * A pull request checks what its files can break, with the quick simulations (src/core/__tests__/simrun.ts):
 *  - files only in src/games/<id>/: the shell browser checks and those games' browser checks and simulations;
 *  - anything else (src/core, src/ui, server, scripts, package files, the workflow, vite or ts config, ...):
 *    every browser group and every game's simulations;
 *  - only docs and pictures (*.md, docs/, rulebook pictures in shots/, LICENSE): no browser checks, no simulations;
 *  - only the separate game in cyberwar2050/ (it has its own workflow, .github/workflows/cyberwar2050.yml), maybe
 *    with docs: no browser checks, no simulations, and no board-game unit tests either (skip_tests=true; the test
 *    jobs still run and pass empty, so the required gate checks report).
 * Otherwise the other unit tests always run, and cyberwar2050/ files never add checks to a change.
 *
 *   gh api repos/<owner>/<repo>/pulls/<n>/files --paginate --jq '.[] | .filename, .previous_filename // empty' \
 *     | node scripts/ci-plan.mjs pull_request
 *   node scripts/ci-plan.mjs push
 * prints, one per line: groups=<JSON list of browser groups>, sim=full|quick, sim_games=<comma list> or * for all,
 * skip_tests=true|false.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gameGroups, groups } from './e2e/groups.mjs';

// Rulebook pictures (shots/*.webp) count as pictures; the shots/index.ts that imports them is game code.
const DOCS = [/\.md$/i, /^docs\//, /(^|\/)shots\/[^/]*\.(webp|png|jpe?g)$/i, /^LICENSE$/];
const GAME = /^src\/games\/([^/]+)\//;
// A separate game with its own workflow; the board-game checks leave it alone.
const OWN_CI = /^cyberwar2050\//;

export function plan(event, files, all = groups(), withE2e = gameGroups()) {
  const everything = { groups: all, sim: event === 'pull_request' ? 'quick' : 'full', sim_games: '*', skip_tests: false };
  // GitHub lists at most 3000 files of a pull request; past that, check everything.
  if (event !== 'pull_request' || new Set(files.filter(Boolean)).size >= 3000) return everything;
  const own = files.some((f) => f && OWN_CI.test(f));
  const code = files.filter((f) => f && !OWN_CI.test(f) && !DOCS.some((re) => re.test(f)));
  if (code.some((f) => !GAME.test(f))) return everything;
  const games = [...new Set(code.map((f) => f.match(GAME)[1]))].sort();
  return {
    groups: games.length ? ['shell', ...games.filter((g) => withE2e.includes(g))] : [],
    sim: 'quick',
    sim_games: games.join(','),
    // Only cyberwar2050/ (and docs): nothing here for the board-game unit tests to check. Docs alone keep them.
    skip_tests: own && !code.length,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const event = process.argv[2] ?? 'push';
  const files = event === 'pull_request' ? readFileSync(0, 'utf8').split('\n').map((s) => s.trim()) : [];
  const p = plan(event, files);
  console.log(`groups=${JSON.stringify(p.groups)}\nsim=${p.sim}\nsim_games=${p.sim_games}\nskip_tests=${p.skip_tests}`);
}
