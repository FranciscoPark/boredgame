import type { GameMeta } from '../../core/meta.ts';

const meta: GameMeta = {
  id: 'dalmuti',
  order: 5,
  status: 'ready',
  title: { ko: '달무티', en: 'The Great Dalmuti' },
  blurb: {
    ko: '먼저 손패를 비운 순서대로 계급이 바뀌어요. 왕은 좋은 카드를 받고, 농노는 바쳐요.',
    en: 'Empty your hand first to climb the ranks. The top gets the best cards; the bottom pays tribute.',
  },
  players: { min: 4, max: 8 },
  minutes: { min: 30, max: 60 },
};
export default meta;
