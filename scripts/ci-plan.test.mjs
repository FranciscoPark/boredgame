import { describe, expect, it } from 'vitest';
import { plan } from './ci-plan.mjs';

// Fixed groups, so the cases do not depend on which games have browser checks today.
const ALL = ['shell', 'avalon', 'skull'];
const E2E = ['avalon', 'skull'];
const pr = (...files) => plan('pull_request', files, ALL, E2E);
const everything = { groups: ALL, sim: 'quick', sim_games: '*', skip_tests: false };

describe('ci-plan', () => {
  it('checks everything on a push to main', () => {
    expect(plan('push', [], ALL, E2E)).toEqual({ ...everything, sim: 'full' });
  });

  it('checks one game, with the shell, when only its files change', () => {
    expect(pr('src/games/avalon/rules.ts')).toEqual({ groups: ['shell', 'avalon'], sim: 'quick', sim_games: 'avalon', skip_tests: false });
  });

  it('checks everything for shared code', () => {
    expect(pr('src/core/room.ts', 'src/games/avalon/rules.ts')).toEqual(everything);
  });

  it('runs no browser groups or simulations for docs alone, but keeps the unit tests', () => {
    expect(pr('README.md', 'docs/rules.md')).toEqual({ groups: [], sim: 'quick', sim_games: '', skip_tests: false });
  });

  describe('cyberwar2050/, a separate game with its own workflow', () => {
    it('only its files: no browser groups, no simulations, no board-game unit tests', () => {
      expect(pr('cyberwar2050/package.json', 'cyberwar2050/src/main.ts', 'cyberwar2050/README.md')).toEqual({
        groups: [],
        sim: 'quick',
        sim_games: '',
        skip_tests: true,
      });
    });

    it('its files with docs elsewhere still skip everything', () => {
      expect(pr('cyberwar2050/src/main.ts', 'README.md')).toMatchObject({ groups: [], sim_games: '', skip_tests: true });
    });

    it('its files with a board game: only that game is checked, as if cyberwar2050/ were not there', () => {
      expect(pr('cyberwar2050/src/main.ts', 'src/games/skull/rules.ts')).toEqual(pr('src/games/skull/rules.ts'));
      expect(pr('cyberwar2050/src/main.ts', 'src/games/skull/rules.ts')).toMatchObject({ groups: ['shell', 'skull'], skip_tests: false });
    });

    it('its files with shared code: everything', () => {
      expect(pr('cyberwar2050/src/main.ts', 'package.json')).toEqual(everything);
      expect(pr('cyberwar2050/src/main.ts', 'src/core/room.ts')).toEqual(everything);
    });

    it('a file moved in from the board games counts its old path', () => {
      // The workflow lists previous_filename too.
      expect(pr('cyberwar2050/src/rules.ts', 'src/core/rules.ts')).toEqual(everything);
    });

    it('only the top-level folder counts', () => {
      expect(pr('src/cyberwar2050/x.ts')).toEqual(everything);
      expect(pr('cyberwar2050.ts')).toEqual(everything);
    });
  });
});
