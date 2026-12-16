import type { ReactNode } from 'react';
import type { T } from '../../../ui/i18n.ts';
import { BOARD } from '../engine/board.ts';

/*
 * Country flags for the cities, drawn here as small inline SVG (our own
 * simplified artwork, MIT with the repo; the flag designs themselves are public
 * domain). Not flag emoji: Windows shows those as two letters. Every flag uses
 * the same 3:2 box so a flag never changes a layout, and the colours are the
 * flags' own, not theme tokens, so they read the same in every theme. Details
 * too fine for a board space (coats of arms, the 50 stars) are reduced to a
 * shape that keeps the flag recognisable.
 */

const W = 30;
const H = 20;

/** An n-pointed star centred on (cx, cy), one point at `deg` (−90 = up). */
function star(cx: number, cy: number, r: number, fill: string, deg = -90, n = 5, inner = n === 5 ? 0.382 : 0.45): ReactNode {
  const pts: string[] = [];
  for (let k = 0; k < n * 2; k++) {
    const a = ((deg + (k * 180) / n) * Math.PI) / 180;
    const rr = k % 2 ? r * inner : r;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`);
  }
  return <polygon key={`s${cx},${cy}`} points={pts.join(' ')} fill={fill} />;
}

/** Horizontal stripes, top to bottom, by relative height. */
const rows = (...bands: [string, number][]) => {
  const total = bands.reduce((a, [, h]) => a + h, 0);
  let y = 0;
  return bands.map(([fill, h], k) => {
    const el = <rect key={`r${k}`} x={0} y={(y * H) / total} width={W} height={(h * H) / total + 0.01} fill={fill} />;
    y += h;
    return el;
  });
};
/** Vertical stripes, left to right, by relative width. */
const cols = (...bands: [string, number][]) => {
  const total = bands.reduce((a, [, w]) => a + w, 0);
  let x = 0;
  return bands.map(([fill, w], k) => {
    const el = <rect key={`c${k}`} x={(x * W) / total} y={0} width={(w * W) / total + 0.01} height={H} fill={fill} />;
    x += w;
    return el;
  });
};
const field = (fill: string) => <rect key="f" width={W} height={H} fill={fill} />;

const WHITE = '#fff';

/** Canada's maple leaf (the outline of the public-domain flag of Canada, its 9600 × 4800 box). */
const MAPLE =
  'm4890 4430-45-863a95 95 0 0 1 111-98l859 151-116-320a65 65 0 0 1 20-73l941-762-212-99a65 65 0 0 1-34-79l186-572-542 115a65 65 0 0 1-73-38l-105-247-423 454a65 65 0 0 1-111-57l204-1052-327 189a65 65 0 0 1-91-27l-332-652-332 652a65 65 0 0 1-91 27l-327-189 204 1052a65 65 0 0 1-111 57l-423-454-105 247a65 65 0 0 1-73 38l-542-115 186 572a65 65 0 0 1-34 79l-212 99 941 762a65 65 0 0 1 20 73l-116 320 859-151a95 95 0 0 1 111 98l-45 863z';

/** The Union Jack, reduced, for a canton of w × h (a nested svg clips its own diagonals). */
const unionJack = (w: number, h: number) => (
  <svg key="uj" x={0} y={0} width={w} height={h} viewBox="0 0 30 20">
    <rect width={30} height={20} fill="#012169" />
    <path d="M0 0 30 20M30 0 0 20" stroke={WHITE} strokeWidth={4} />
    <path d="M0 0 30 20M30 0 0 20" stroke="#C8102E" strokeWidth={1.5} />
    <path d="M15 0v20M0 10h30" stroke={WHITE} strokeWidth={6} />
    <path d="M15 0v20M0 10h30" stroke="#C8102E" strokeWidth={3.4} />
  </svg>
);

/** Each country by its ISO 3166-1 alpha-2 code, as children of a 30 × 20 viewBox. */
const FLAGS: Record<string, () => ReactNode> = {
  // Vietnam
  VN: () => [field('#DA251D'), star(15, 10.6, 6, '#FFCD00')],
  // Peru (the civil flag)
  PE: () => cols(['#D91023', 1], [WHITE, 1], ['#D91023', 1]),
  // Kenya: black, red, green with white edges; the Maasai shield reduced to its outline
  KE: () => [
    ...rows(['#000', 6], [WHITE, 1], ['#BB0000', 6], [WHITE, 1], ['#006600', 6]),
    <ellipse key="sh" cx={15} cy={10} rx={3.6} ry={8} fill="#000" />,
    <ellipse key="sh2" cx={15} cy={10} rx={2} ry={8} fill="#BB0000" />,
    <ellipse key="sh3" cx={15} cy={10} rx={0.6} ry={2.2} fill={WHITE} />,
  ],
  // Ecuador: the coat of arms reduced to its oval, so it is not Colombia
  EC: () => [
    ...rows(['#FFDD00', 2], ['#034EA2', 1], ['#ED1C24', 1]),
    <ellipse key="arms" cx={15} cy={10} rx={2.6} ry={3.4} fill="#6CB4E4" stroke="#7A4E1D" strokeWidth={0.8} />,
  ],
  // Tunisia: a white disc holding a red crescent and star
  TN: () => [
    field('#E70013'),
    <circle key="d" cx={15} cy={10} r={5} fill={WHITE} />,
    <circle key="c1" cx={15} cy={10} r={3.75} fill="#E70013" />,
    <circle key="c2" cx={15.95} cy={10} r={3} fill={WHITE} />,
    star(16.1, 10, 2.25, '#E70013', 180),
  ],
  // Portugal: green and red, the armillary sphere and shield reduced to a disc and a shield
  PT: () => [
    ...cols(['#006600', 2], ['#FF0000', 3]),
    <circle key="sph" cx={12} cy={10} r={4.2} fill="#FFE000" />,
    <path key="sh" d="M10.1 7.4h3.8v3.4a1.9 1.9 0 0 1-3.8 0z" fill={WHITE} stroke="#FF0000" strokeWidth={0.7} />,
  ],
  // Poland
  PL: () => rows([WHITE, 1], ['#DC143C', 1]),
  // Latvia (2 : 1 : 2)
  LV: () => rows(['#9E3039', 2], [WHITE, 1], ['#9E3039', 2]),
  // Norway
  NO: () => [field('#BA0C2F'), <path key="x" d="M10.9 0v20M0 10h30" stroke={WHITE} strokeWidth={5.4} />, <path key="x2" d="M10.9 0v20M0 10h30" stroke="#00205B" strokeWidth={2.6} />],
  // Ireland
  IE: () => cols(['#169B62', 1], [WHITE, 1], ['#FF883E', 1]),
  // Austria
  AT: () => rows(['#ED2939', 1], [WHITE, 1], ['#ED2939', 1]),
  // Canada
  CA: () => [...cols(['#D52B1E', 1], [WHITE, 2], ['#D52B1E', 1]), <path key="leaf" d={MAPLE} fill="#D52B1E" transform="translate(0.6 2.75) scale(0.003)" />],
  // Japan
  JP: () => [field(WHITE), <circle key="sun" cx={15} cy={10} r={6} fill="#BC002D" />],
  // Australia: the Union Jack, the Commonwealth star and the Southern Cross
  AU: () => [
    field('#012169'),
    unionJack(15, 10),
    star(7.5, 15, 3, WHITE, -90, 7),
    star(22.5, 16.7, 1.4, WHITE, -90, 7),
    star(22.5, 3.6, 1.4, WHITE, -90, 7),
    star(18.4, 8.4, 1.4, WHITE, -90, 7),
    star(26.4, 7.3, 1.4, WHITE, -90, 7),
    star(24.5, 11.2, 0.8, WHITE),
  ],
  // United Arab Emirates
  AE: () => [...rows(['#00732F', 1], [WHITE, 1], ['#000', 1]), <rect key="hoist" width={7.5} height={H} fill="#FF0000" />],
  // Spain: the coat of arms reduced to a shield
  ES: () => [
    ...rows(['#AA151B', 1], ['#F1BF00', 2], ['#AA151B', 1]),
    <path key="sh" d="M6.6 7.2h4v3.6a2 2 0 0 1-4 0z" fill="#AA151B" stroke="#7A5A00" strokeWidth={0.5} />,
  ],
  // Germany
  DE: () => rows(['#000', 1], ['#DD0000', 1], ['#FFCE00', 1]),
  // Switzerland (a square flag; here its cross on the same 3:2 box as the others)
  CH: () => [field('#DA291C'), <path key="x" d="M15 4.5v11M9.5 10h11" stroke={WHITE} strokeWidth={3.6} />],
  // China: the large star and four small stars turned towards it
  CN: () => [
    field('#EE1C25'),
    star(5, 5, 3, '#FFFF00'),
    ...[
      [10, 2],
      [12, 4],
      [12, 7],
      [10, 9],
    ].map(([x, y]) => star(x, y, 1, '#FFFF00', (Math.atan2(5 - y, 5 - x) * 180) / Math.PI)),
  ],
  // United States: thirteen stripes and the blue canton, its stars as a dot pattern
  US: () => [
    ...rows(...Array.from({ length: 13 }, (_, k) => [k % 2 ? WHITE : '#B22234', 1] as [string, number])),
    <rect key="canton" width={12} height={(H * 7) / 13} fill="#3C3B6E" />,
    ...Array.from({ length: 12 }, (_, k) => <circle key={`d${k}`} cx={1.5 + (k % 4) * 3} cy={1.6 + Math.floor(k / 4) * 3.4} r={0.55} fill={WHITE} />),
  ],
  // Thailand
  TH: () => rows(['#A51931', 1], ['#F4F5F8', 1], ['#2D2A4A', 2], ['#F4F5F8', 1], ['#A51931', 1]),
  // Egypt: the eagle of Saladin reduced to a gold shield-and-wings shape
  EG: () => [
    ...rows(['#CE1126', 1], [WHITE, 1], ['#000', 1]),
    <path key="eagle" d="M15 7.1l1.2.9 2.3-.4-1.1 1.6.2 2.6-2.6 1.4-2.6-1.4.2-2.6-1.1-1.6 2.3.4z" fill="#C09300" />,
  ],
  // India: saffron, white and green, the Ashoka wheel with its spokes reduced to eight
  IN: () => [
    ...rows(['#FF9933', 1], [WHITE, 1], ['#138808', 1]),
    <circle key="w" cx={15} cy={10} r={2.6} fill="none" stroke="#000080" strokeWidth={0.6} />,
    <path key="sp" d="M15 7.4v5.2M12.4 10h5.2M13.16 8.16l3.68 3.68M16.84 8.16l-3.68 3.68" stroke="#000080" strokeWidth={0.35} />,
  ],
  // Mexico: the coat of arms reduced to the eagle on its cactus, a brown oval over a green arc
  MX: () => [
    ...cols(['#006847', 1], [WHITE, 1], ['#CE1126', 1]),
    <path key="arc" d="M12.3 11.4a2.7 2.2 0 0 0 5.4 0" fill="none" stroke="#006847" strokeWidth={0.7} />,
    <ellipse key="eagle" cx={15} cy={9.6} rx={1.6} ry={2.1} fill="#8C5A2B" />,
  ],
  // Turkey: the white crescent and star on red
  TR: () => [field('#E30A17'), <circle key="c1" cx={11} cy={10} r={5} fill={WHITE} />, <circle key="c2" cx={12.25} cy={10} r={4} fill="#E30A17" />, star(17.1, 10, 2.5, WHITE, 180)],
  // South Korea: the taegeuk on its diagonal and the four trigrams around it
  KR: () => {
    const tilt = (Math.atan2(H, W) * 180) / Math.PI; // the flag's own diagonal, about 33.7°
    // A trigram drawn above the centre, then turned into its corner: true = an unbroken bar.
    const trigram = (key: string, deg: number, bars: boolean[]) => (
      <g key={key} transform={`rotate(${deg} 15 10) translate(15 10)`} fill="#000">
        {bars.map((whole, k) => {
          const y = -9.4 + k * 1.1;
          return whole ? <rect key={k} x={-2} y={y} width={4} height={0.75} /> : [<rect key={`${k}a`} x={-2} y={y} width={1.75} height={0.75} />, <rect key={`${k}b`} x={0.25} y={y} width={1.75} height={0.75} />];
        })}
      </g>
    );
    return [
      field(WHITE),
      <g key="tg" transform={`rotate(${tilt} 15 10)`}>
        <circle cx={15} cy={10} r={5} fill="#0047A0" />
        {/* Red above, its round head on the hoist side; blue below, its head on the fly side. */}
        <path d="M10 10a5 5 0 0 1 10 0a2.5 2.5 0 0 0-5 0a2.5 2.5 0 0 1-5 0z" fill="#CD2E3A" />
      </g>,
      // Each turned so its bars cross the diagonal: geon top left, gam top right, gon bottom right, ri bottom left.
      trigram('geon', tilt - 90, [true, true, true]),
      trigram('gam', 90 - tilt, [false, true, false]),
      trigram('gon', 90 + tilt, [false, false, false]),
      trigram('ri', 270 - tilt, [true, false, true]),
    ];
  },
};

/** A country's flag at the size its CSS gives it, labelled with the country name in the viewer's language. */
export function Flag({ country, t, className = '' }: { country?: string; t: T; className?: string }) {
  const draw = country ? FLAGS[country] : undefined;
  if (!country || !draw) return null;
  const name = t(`marble.country.${country}`);
  return (
    <svg className={`mb-fl ${className}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={name} focusable="false" data-country={country}>
      <title>{name}</title>
      {draw()}
    </svg>
  );
}

/** The flag of the city on space i (nothing for the other spaces). */
export function CityFlag({ i, t, className }: { i: number; t: T; className?: string }) {
  return <Flag country={BOARD[i]?.country} t={t} className={className} />;
}

/** The country of the city on space i in the viewer's language ('' for the other spaces). */
export const countryName = (i: number, t: T) => (BOARD[i]?.country ? t(`marble.country.${BOARD[i].country}`) : '');

/** Every country code the board uses has artwork (checked by the tests). */
export const hasFlag = (country: string) => country in FLAGS;
