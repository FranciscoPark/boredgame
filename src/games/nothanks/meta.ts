import type { GameMeta } from '../../core/meta.ts';

const meta: GameMeta = {
  id: 'nothanks',
  order: 2,
  status: 'ready',
  title: { ko: '마이너스 경매', en: 'No Thanks!' },
  blurb: {
    ko: '벌점 카드를 칩으로 피하거나 가져가요. 이어지는 숫자는 가장 낮은 것만 세요.',
    en: 'Pay a chip to pass a penalty card along, or take it and the chips on it. Runs count only their lowest card.',
  },
  players: { min: 3, max: 7 },
  minutes: { min: 15, max: 20 },
};
export default meta;
