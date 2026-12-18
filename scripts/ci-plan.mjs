/**
 * What CI checks for one run (.github/workflows/ci.yml). No dependencies, so it runs before `npm ci`.
 *
 * A push to main (or a manual run) checks everything: every browser group and the full simulations.
 * A pull request checks what its files can break, with the quick simulations (src/core/__tests__/simrun.ts):
 *  - files only in src/games/<id>/: the shell browser checks and those games' browser checks and simulations;
 *  - anything else (src/core, src/ui, server, scripts, package files, the workflow, vite or ts config, ...):
 *    every browser group and every game's simulations;
 *  - only docs and pictures (*.md, docs/, rulebook pictures in shots/, LICENSE): no browser checks, no simulations;
 *  - only the separate game in cyberwar2050/ and/or its own workflow (.github/workflows/cyberwar2050.yml): no
 *    browser checks, no simulations, and no board-game unit tests either (skip_tests=true; the test jobs still run
 *    and pass empty, so the required gate checks report).
 * Otherwise the other unit tests always run.
 *
 * A pull request must not mix cyberwar2050/ with anything else (docs included); only its own workflow may come
 * along. Such a pull request fails the plan, in Korean and English, listing both sides: split it into one pull
 * request for cyberwar2050/ and one for the rest. With no plan, the required gates fail too. Pushes never fail.
 *
 *   gh api repos/<owner>/<repo>/pulls/<n>/files --paginate --jq '.[] | .filename, .previous_filename // empty' \
 *     | node scripts/ci-plan.mjs pull_request
 *   node scripts/ci-plan.mjs push
 * prints, one per line: groups=<JSON list of browser groups>, sim=full|quick, sim_games=<comma list> or * for all,
 * skip_tests=true|false. A mixed pull request prints no plan, explains on stderr (and in the step summary when
 * GITHUB_STEP_SUMMARY is set) and exits 1.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gameGroups, groups } from './e2e/groups.mjs';

// Rulebook pictures (shots/*.webp) count as pictures; the shots/index.ts that imports them is game code.
const DOCS = [/\.md$/i, /^docs\//, /(^|\/)shots\/[^/]*\.(webp|png|jpe?g)$/i, /^LICENSE$/];
const GAME = /^src\/games\/([^/]+)\//;
// A separate game with its own workflow; the board-game checks leave it alone, and a pull request keeps the two apart.
const SEPARATE = /^cyberwar2050\//;
const SEPARATE_CI = '.github/workflows/cyberwar2050.yml';
const isOwn = (f) => SEPARATE.test(f) || f === SEPARATE_CI;

/** A pull request touching cyberwar2050/ and anything else (but its own workflow): both sides, else null. */
export function mixed(files) {
  const list = [...new Set(files.filter(Boolean))];
  const game = list.filter((f) => SEPARATE.test(f));
  const rest = list.filter((f) => !isOwn(f));
  return game.length && rest.length ? { game, rest } : null;
}

export function mixedMessage({ game, rest }, cap = 10) {
  const show = (fs) => [...fs.slice(0, cap).map((f) => `  - ${f}`), ...(fs.length > cap ? [`  - ... (+${fs.length - cap})`] : [])];
  return [
    '이 풀 리퀘스트는 cyberwar2050/ 과 다른 파일을 함께 바꿉니다. cyberwar2050/ 용 풀 리퀘스트 하나와 나머지용 하나로 나눠서 다시 올려 주세요.',
    'This pull request mixes cyberwar2050/ with other files. Split it into one pull request for cyberwar2050/ and one for the rest.',
    `(.github/workflows/cyberwar2050.yml 은 게임과 함께 바꿀 수 있습니다 / may change with the game.)`,
    '',
    `cyberwar2050/ (${game.length}):`,
    ...show(game),
    `나머지 / the rest (${rest.length}):`,
    ...show(rest),
  ].join('\n');
}

export function plan(event, files, all = groups(), withE2e = gameGroups()) {
  const everything = { groups: all, sim: event === 'pull_request' ? 'quick' : 'full', sim_games: '*', skip_tests: false, mixed: null };
  if (event !== 'pull_request') return everything;
  const mix = mixed(files);
  if (mix) return { ...everything, mixed: mix };
  // GitHub lists at most 3000 files of a pull request; past that, check everything.
  if (new Set(files.filter(Boolean)).size >= 3000) return everything;
  const own = files.some((f) => f && isOwn(f));
  const code = files.filter((f) => f && !isOwn(f) && !DOCS.some((re) => re.test(f)));
  if (code.some((f) => !GAME.test(f))) return everything;
  const games = [...new Set(code.map((f) => f.match(GAME)[1]))].sort();
  return {
    groups: games.length ? ['shell', ...games.filter((g) => withE2e.includes(g))] : [],
    sim: 'quick',
    sim_games: games.join(','),
    // Only cyberwar2050/ (or its workflow): nothing for the board-game unit tests to check. Docs alone keep them.
    skip_tests: own && !code.length,
    mixed: null,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const event = process.argv[2] ?? 'push';
  const files = event === 'pull_request' ? readFileSync(0, 'utf8').split('\n').map((s) => s.trim()) : [];
  const p = plan(event, files);
  if (p.mixed) {
    const msg = mixedMessage(p.mixed);
    console.error(msg);
    console.error(`::error title=cyberwar2050/ mixed with other files::${msg.split('\n').slice(0, 2).join(' ')}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Split this pull request / 풀 리퀘스트를 나눠 주세요\n\n\`\`\`\n${msg}\n\`\`\`\n`);
    process.exit(1);
  }
  console.log(`groups=${JSON.stringify(p.groups)}\nsim=${p.sim}\nsim_games=${p.sim_games}\nskip_tests=${p.skip_tests}`);
}
