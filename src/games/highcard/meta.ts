import type { GameMeta } from '../../core/meta.ts';

/** The developer sample: proves the game boundary. Only listed with ?dev=1. */
const meta: GameMeta = {
  id: 'highcard',
  order: 99,
  status: 'dev',
  title: { ko: '하이 카드 (개발용 예제)', en: 'High card (dev sample)' },
  blurb: {
    ko: '모두 동시에 카드 한 장을 내고, 가장 높은 카드가 1점을 얻어요.',
    en: 'Everyone plays a card at once; the highest card scores a point.',
  },
  players: { min: 2, max: 6 },
  minutes: { min: 2, max: 5 },
};
export default meta;
