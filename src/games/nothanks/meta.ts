import type { GameMeta } from '../../core/meta.ts';

const meta: GameMeta = {
  id: 'nothanks',
  order: 2,
  status: 'ready',
  title: { ko: '마이너스 경매', en: 'No Thanks!' },
  blurb: {
    ko: '마이너스 카드를 칩으로 피하거나, 칩과 함께 가져가요. 이어지는 숫자는 0에 가장 가까운 한 장만 세요.',
    en: 'Pay a chip to pass a minus card along, or take it and the chips on it. A run counts only its card closest to zero.',
  },
  players: { min: 3, max: 7 },
  minutes: { min: 15, max: 20 },
};
export default meta;
