import type { GameMeta } from '../../core/meta.ts';

const meta: GameMeta = {
  id: 'justone',
  order: 4,
  status: 'ready',
  title: { ko: '저스트 원', en: 'Just One' },
  blurb: {
    ko: '한 사람이 맞힐 단어에 모두 한 단어씩 힌트를 적어요. 겹친 힌트는 지워져요.',
    en: 'Everyone writes a one-word clue for the guesser. Matching clues cancel out. Play together, score together.',
  },
  players: { min: 3, max: 7 },
  minutes: { min: 20, max: 25 },
};
export default meta;
