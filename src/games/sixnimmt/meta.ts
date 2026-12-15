import type { GameMeta } from '../../core/meta.ts';

const meta: GameMeta = {
  id: 'sixnimmt',
  order: 1,
  status: 'ready',
  title: { ko: '젝스님트', en: '6 nimmt!' },
  blurb: {
    ko: '모두 동시에 카드 한 장을 내고, 낮은 수부터 네 줄에 놓아요. 여섯 번째 카드를 놓는 사람이 그 줄을 가져가요.',
    en: 'Everyone plays a card at once; lowest goes first onto four rows. Whoever lays a sixth card takes the row.',
  },
  players: { min: 2, max: 10, best: 5 },
  minutes: { min: 20, max: 45 },
};
export default meta;
