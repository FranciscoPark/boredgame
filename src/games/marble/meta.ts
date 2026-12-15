import type { GameMeta } from '../../core/meta.ts';

const meta: GameMeta = {
  id: 'marble',
  order: 7,
  status: 'ready',
  title: { ko: '월드 트레이더', en: 'World trader' },
  blurb: {
    ko: '주사위를 굴려 세계 도시를 사고, 건물을 올리고, 통행료를 받아요. 마지막까지 파산하지 않으면 승리.',
    en: 'Roll, buy cities around the world, build on them and collect tolls. Stay solvent to win.',
  },
  players: { min: 2, max: 6 },
  minutes: { min: 30, max: 90 },
};
export default meta;
