/** Small line icons, as in tilewise: one 24px grid, 2px round stroke, drawn in the text colour. Always decorative (aria-hidden). */
const PATHS = {
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  /** An open book: the rulebook. */
  book: <path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13" />,
  /** A painter's palette: the theme. */
  palette: (
    <>
      <path d="M12 3a9 9 0 0 0 0 18c1.4 0 2-1 2-2 0-1.3-1-1.7-1-3 0-1.1.9-2 2-2h2.5a3.5 3.5 0 0 0 3.5-3.5C21 6.4 17 3 12 3z" />
      <path d="M7.5 11.5h.01M10 7.5h.01M15 7.5h.01" strokeWidth="3" />
    </>
  ),
  /** A speech bubble: chat. */
  chat: <path d="M4 5.5h16v10H10l-4 3.5v-3.5H4z" />,
  /** An envelope: private 1-to-1 messages (the speech bubble is the room chat). */
  dm: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  /** People: player count. */
  people: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5M16 5.3a3 3 0 0 1 0 5.4M17.5 14.2c1.8.6 3 2.4 3 4.8" />
    </>
  ),
  /** A clock: play time, turn timer. */
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  /** A chip: a computer player. */
  chip: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M10 2.5V6M14 2.5V6M10 18v3.5M14 18v3.5M2.5 10H6M2.5 14H6M18 10h3.5M18 14h3.5" />
    </>
  ),
  /** A crown: the host, a winner. */
  crown: <path d="M4 18h16M4.5 15 3 7l5 3.5L12 5l4 5.5L21 7l-1.5 8z" />,
  /** A link: copy the invite. */
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="M5 12.5 10 17l9-10" />,
  send: <path d="M4 12 20 4l-4 16-4-6.5zM12 13.5 20 4" />,
  door: <path d="M14 4H6v16h8M10 12h10M17 9l3 3-3 3" />,
  /** An eye: spectators, watching. */
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
};

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
