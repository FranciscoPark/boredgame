// Hand-made pixel icons rendered as crisp SVG. '#' = currentColor, 'o' = accent (--ic-accent), '.' = empty.

const GRIDS = {
  blaster: [
    '............',
    '..########..',
    '.#oooooo####',
    '.##########.',
    '.####.......',
    '.###........',
    '.###........',
    '............',
  ],
  blade: [
    '..........#.',
    '.........#o#',
    '........#o#.',
    '.......#o#..',
    '......#o#...',
    '..#..#o#....',
    '...##o#.....',
    '...###......',
    '..#.##......',
    '.#....#.....',
  ],
  nano: [
    '....##....',
    '....##....',
    '..######..',
    '..######..',
    '....##....',
    '....##....',
    '.oo.oo.oo.',
    'o..o..o..o',
  ],
  grenade: [
    '...##.#.',
    '..####..',
    '.######.',
    '#o#o#o##',
    '########',
    '#o#o#o##',
    '.######.',
    '..####..',
  ],
  boom: [
    '#...#...#.',
    '.#..#..#..',
    '..#ooo#...',
    '.#ooooo#..',
    '##oo#oo###',
    '.#ooooo#..',
    '..#ooo#...',
    '.#..#..#..',
    '#...#...#.',
  ],
  car: [
    '...######...',
    '..#oooooo#..',
    '.##########.',
    '############',
    '#o########o#',
    '.##......##.',
  ],
  skull: [
    '.######.',
    '########',
    '#..##..#',
    '#..##..#',
    '########',
    '.##..##.',
    '..####..',
    '..#.#.#.',
  ],
  robot: [
    '...#....',
    '.######.',
    '#o####o#',
    '########',
    '.######.',
    '.#.##.#.',
  ],
  drop: [
    '...#....',
    '..###...',
    '..###...',
    '.#####..',
    '.##o##..',
    '.#####..',
    '..###...',
  ],
  cross: [
    '..###..',
    '..#o#..',
    '###o###',
    '#ooooo#',
    '###o###',
    '..#o#..',
    '..###..',
  ],
  building: [
    '..####..',
    '.######.',
    '.#o##o#.',
    '.######.',
    '.#o##o#.',
    '.######.',
    '.#o##o#.',
    '########',
  ],
  crown: [
    '#..#..#',
    '##.#.##',
    '#######',
    '#o#o#o#',
    '#######',
  ],
  shield: [
    '########',
    '#oooooo#',
    '#oooooo#',
    '#oooooo#',
    '.#oooo#.',
    '..#oo#..',
    '...##...',
  ],
  join: [
    '...#....',
    '...##...',
    '#######.',
    '########',
    '#######.',
    '...##...',
    '...#....',
  ],
  leave: [
    '....#...',
    '...##...',
    '.#######',
    '########',
    '.#######',
    '...##...',
    '....#...',
  ],
  reset: [
    '..####.#',
    '.#....##',
    '#....###',
    '#.......',
    '#......#',
    '.#....#.',
    '..####..',
  ],
  down: [
    '.####...',
    '#oooo#..',
    '#oooo#..',
    '.####...',
    '........',
    '########',
    '#oooooo#',
    '########',
  ],
  speaker: [
    '....#...',
    '...##.#.',
    '####..#.',
    '####.#.#',
    '####..#.',
    '...##.#.',
    '....#...',
  ],
  mute: [
    '....#...',
    '...##...',
    '####.#.#',
    '####..#.',
    '####.#.#',
    '...##...',
    '....#...',
  ],
} as const;

export type IconName = keyof typeof GRIDS;

const cache = new Map<string, string>();

export function icon(name: IconName, cls = ''): string {
  const key = name + '|' + cls;
  const hit = cache.get(key);
  if (hit) return hit;
  const g = GRIDS[name];
  const w = Math.max(...g.map((r) => r.length));
  const hgt = g.length;
  let main = '';
  let acc = '';
  for (let y = 0; y < hgt; y++) {
    const row = g[y];
    // merge horizontal runs into one rect
    let x = 0;
    while (x < row.length) {
      const c = row[x];
      if (c === '.') {
        x++;
        continue;
      }
      let e = x;
      while (e < row.length && row[e] === c) e++;
      const r = `<rect x="${x}" y="${y}" width="${e - x}" height="1"/>`;
      if (c === '#') main += r;
      else acc += r;
      x = e;
    }
  }
  const svg = `<svg class="ic ic-${name} ${cls}" viewBox="0 0 ${w} ${hgt}" width="${w * 2}" height="${hgt * 2}" shape-rendering="crispEdges" aria-hidden="true"><g fill="currentColor">${main}</g><g fill="var(--ic-accent, currentColor)">${acc}</g></svg>`;
  cache.set(key, svg);
  return svg;
}

export const CAUSE_ICON: Record<string, IconName> = {
  blaster: 'blaster',
  blade: 'blade',
  grenade: 'grenade',
  explosion: 'boom',
  vehicle: 'car',
  npc: 'robot',
  bleed: 'drop',
  debug: 'skull',
};

export const CAUSE_KO: Record<string, string> = {
  blaster: '블래스터',
  blade: '에너지 블레이드',
  grenade: '수류탄',
  explosion: '폭발',
  vehicle: '차량',
  npc: '경비 로봇',
  bleed: '출혈',
  debug: '디버그',
};
