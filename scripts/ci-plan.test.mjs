import { describe, expect, it } from 'vitest';
import { mixedMessage, plan } from './ci-plan.mjs';

// Fixed groups, so the cases do not depend on which games have browser checks today.
const ALL = ['shell', 'avalon', 'skull'];
const E2E = ['avalon', 'skull'];
const pr = (...files) => plan('pull_request', files, ALL, E2E);
const everything = { groups: ALL, sim: 'quick', sim_games: '*', skip_tests: false, mixed: null };

describe('ci-plan', () => {
  it('checks everything on a push to main', () => {
    expect(plan('push', [], ALL, E2E)).toEqual({ ...everything, sim: 'full' });
  });

  it('checks one game, with the shell, when only its files change', () => {
    expect(pr('src/games/avalon/rules.ts')).toEqual({ groups: ['shell', 'avalon'], sim: 'quick', sim_games: 'avalon', skip_tests: false, mixed: null });
  });

  it('checks everything for shared code', () => {
    expect(pr('src/core/room.ts', 'src/games/avalon/rules.ts')).toEqual(everything);
  });

  it('runs no browser groups or simulations for docs alone, but keeps the unit tests', () => {
    expect(pr('README.md', 'docs/rules.md')).toEqual({ groups: [], sim: 'quick', sim_games: '', skip_tests: false, mixed: null });
  });

  describe('cyberwar2050/, a separate game with its own workflow', () => {
    const ok = { groups: [], sim: 'quick', sim_games: '', skip_tests: true, mixed: null };

    it('only its files: ok, no browser groups, no simulations, no board-game unit tests', () => {
      expect(pr('cyberwar2050/package.json', 'cyberwar2050/src/main.ts', 'cyberwar2050/README.md')).toEqual(ok);
    });

    it('its files with its own workflow: ok, the workflow may change with the game', () => {
      expect(pr('cyberwar2050/src/main.ts', '.github/workflows/cyberwar2050.yml')).toEqual(ok);
      expect(pr('.github/workflows/cyberwar2050.yml')).toEqual(ok);
    });

    it('no cyberwar2050/ at all: ok, planned as before', () => {
      expect(pr('src/games/skull/rules.ts').mixed).toBeNull();
      expect(pr('src/core/room.ts', 'ci.yml').mixed).toBeNull();
    });

    it('with a root README: mixed', () => {
      expect(pr('cyberwar2050/src/main.ts', 'README.md').mixed).toEqual({ game: ['cyberwar2050/src/main.ts'], rest: ['README.md'] });
    });

    it('with a board-game file: mixed', () => {
      expect(pr('cyberwar2050/src/main.ts', 'src/games/skull/rules.ts').mixed).toEqual({
        game: ['cyberwar2050/src/main.ts'],
        rest: ['src/games/skull/rules.ts'],
      });
    });

    it('with shared code: mixed', () => {
      expect(pr('cyberwar2050/src/main.ts', 'package.json', 'src/core/room.ts').mixed).toEqual({
        game: ['cyberwar2050/src/main.ts'],
        rest: ['package.json', 'src/core/room.ts'],
      });
    });

    it('a file moved in from the board games counts its old path: mixed', () => {
      // The workflow lists previous_filename too.
      expect(pr('cyberwar2050/src/rules.ts', 'src/core/rules.ts').mixed?.rest).toEqual(['src/core/rules.ts']);
    });

    it('pushes to main are never mixed', () => {
      expect(plan('push', ['cyberwar2050/src/main.ts', 'src/core/room.ts'], ALL, E2E).mixed).toBeNull();
    });

    it('only the top-level folder counts', () => {
      expect(pr('src/cyberwar2050/x.ts')).toEqual(everything);
      expect(pr('cyberwar2050.ts')).toEqual(everything);
    });

    it('the message names both sides, in Korean and English, and caps each list', () => {
      const game = Array.from({ length: 12 }, (_, i) => `cyberwar2050/f${i}.ts`);
      const msg = mixedMessage(pr(...game, 'README.md').mixed);
      expect(msg).toContain('나눠서 다시 올려 주세요');
      expect(msg).toContain('Split it into one pull request for cyberwar2050/ and one for the rest.');
      expect(msg).toContain('cyberwar2050/ (12):');
      expect(msg).toContain('  - cyberwar2050/f9.ts');
      expect(msg).not.toContain('f10.ts');
      expect(msg).toContain('  - ... (+2)');
      expect(msg).toMatch(/the rest \(1\):\n  - README\.md/);
    });
  });
});
