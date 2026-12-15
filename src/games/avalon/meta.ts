import type { GameMeta } from '../../core/meta.ts';

const meta: GameMeta = {
  id: 'avalon',
  order: 6,
  status: 'ready',
  title: { ko: '아발론', en: 'Avalon' },
  blurb: {
    ko: '원정대를 꾸리고 투표해요. 숨은 악의 편이 임무를 망치기 전에 정체를 밝혀내세요.',
    en: 'Pick quest teams and vote on them. Find the hidden traitors before they sink three quests.',
  },
  players: { min: 5, max: 10 },
  minutes: { min: 30, max: 45 },
};
export default meta;
