import type { GameMeta } from '../../core/meta.ts';

const meta: GameMeta = {
  id: 'skull',
  order: 3,
  status: 'ready',
  title: { ko: '스컬', en: 'Skull' },
  blurb: {
    ko: '꽃 사이에 해골을 숨기고 몇 장을 뒤집을지 경매해요. 해골을 뒤집으면 실패예요.',
    en: 'Hide a skull among flowers, then bid on how many discs you can flip without finding one.',
  },
  players: { min: 3, max: 6 },
  minutes: { min: 15, max: 30 },
};
export default meta;
