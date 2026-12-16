/**
 * The rulebook's screenshots (see src/core/scene.ts), following its example: five players (3 good, 2 evil), Mina
 * leads the first quest and takes herself and Jun, the vote passes 3 to 2, and one Fail card fails the quest; the
 * lead then passes to Sora, the next seat. You watch as Dana, who is Merlin.
 */
import { type Scene, type SceneBuild, act, playUntil, setupGame } from '../../core/scene.ts';
import type { Role, State } from './engine.ts';

// Seats: Mina, Sora, Jun, Theo, Dana (Sora sits after Mina, as in the example).
const CAST = [1, 3, 2, 4, 0];
const [MINA, SORA, JUN, THEO, DANA] = [0, 1, 2, 3, 4];
const ROLES: Role[] = ['servant', 'percival', 'morgana', 'assassin', 'merlin'];
const ALL = [MINA, SORA, JUN, THEO, DANA];
/** How the first vote goes: Mina, Jun and Theo approve. */
const VOTES = [true, false, true, true, false];

const night = (b: SceneBuild): State => ({ ...setupGame<State>(b), roles: ROLES, leader: MINA });
const proposing = (b: SceneBuild) => ALL.reduce((s, seat) => act(b, s, seat, { type: 'seen' }), night(b));
const voting = (b: SceneBuild) => act(b, proposing(b), MINA, { type: 'propose', team: [MINA, JUN] });
const voted = (b: SceneBuild, upTo = ALL.length) => ALL.slice(0, upTo).reduce((s, seat) => act(b, s, seat, { type: 'vote', approve: VOTES[seat] }), voting(b));
const questing = (b: SceneBuild) => b.engine.autoStep!.run(voted(b), b.ctx) as State;

export const scenes: Scene<State>[] = [
  {
    // The start: your role card, and what it tells you (Merlin sees the evil players).
    id: 'night',
    players: 5,
    cast: CAST,
    me: DANA,
    build: night,
    clip: ['.av-track', '[data-testid="av-role"]'],
  },
  {
    // The leader picks the team for this quest (Mina chose herself and Jun).
    id: 'propose',
    players: 5,
    cast: CAST,
    me: MINA,
    build: proposing,
    clicks: [`[data-testid="av-seat-${MINA}"]`, `[data-testid="av-seat-${JUN}"]`],
    clip: ['.av-track', '.felt'],
  },
  {
    // Everyone votes on the team in secret, the leader too.
    id: 'vote',
    players: 5,
    cast: CAST,
    me: DANA,
    build: (b) => voted(b, 3),
    clip: ['.av-track', '.felt'],
  },
  {
    // The last vote is in: every vote is shown. 3 of 5 approve, more than half: the team goes.
    id: 'vote-reveal',
    players: 5,
    cast: CAST,
    me: DANA,
    build: (b) => voted(b),
    clip: ['.av-track', '.felt'],
  },
  {
    // On the quest: Jun is evil and may play Success or Fail. A good player can only play Success.
    id: 'quest',
    players: 5,
    cast: CAST,
    me: JUN,
    build: (b) => act(b, questing(b), MINA, { type: 'quest', success: true }),
    clip: ['.av-track', '.felt'],
  },
  {
    // The cards come out shuffled: one Fail, so the quest fails, and nobody can tell whose card it was.
    id: 'quest-reveal',
    players: 5,
    cast: CAST,
    me: DANA,
    build: (b) => act(b, act(b, questing(b), MINA, { type: 'quest', success: true }), JUN, { type: 'quest', success: false }),
    clip: ['.av-track', '.felt'],
  },
  {
    // Three quests succeeded: evil shows itself and the Assassin names Merlin.
    id: 'assassin',
    players: 5,
    cast: CAST,
    me: (s) => s.roles.indexOf('assassin'),
    // Good plays well here (evil always plays Success), so the game reaches the assassination.
    build: (b) => playUntil<State>(b, night(b), (s) => s.phase === 'assassin', { move: (s) => (s.phase === 'quest' ? { type: 'quest', success: true } : undefined) }),
    clip: ['.av-track', '.felt'],
  },
];
