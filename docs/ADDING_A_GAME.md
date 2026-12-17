# Adding a game to boredgame

This is the contract for building one game of the bundle. Read it all once before you start. Each game is built in its own branch by its own agent, in parallel with the others, and merged back into `main`. Everything below is arranged so that seven such branches merge without touching the same files.

The worked example is the dev sample **high card** in `src/games/highcard/`. It is tiny on purpose and uses every part of the contract: hidden hands, a simultaneous pick, a timed reveal, a host option, a ranked result, a rulebook in both languages, unit tests, the random-play simulation and a browser e2e. Copy its shape.

## 1. What you build and what you get for free

You build four things, all inside `src/games/<id>/`:

1. **The rules engine** (`engine.ts`): the whole game as pure functions. It runs on the server. It is the only judge of what is legal.
2. **The screen** (`client.tsx` and `styles.css`): the table and the controls, drawn from what the engine lets this player see.
3. **The rulebook** (`rulebook.tsx`): the rules in your own words, in Korean and English.
4. **The tests**: engine unit tests, the random-play simulation, and a browser e2e that plays a full game.

The shared base gives you, without any code of yours:

| Shared part | Where | What it does for your game |
|---|---|---|
| Rooms | `server/room.ts` | Create a room for your game, join by code or link, nicknames, the host, remove a player, fill empty seats with computer players, start, rematch, back to the lobby |
| Reconnect | `server/room.ts`, `src/ui/Online.tsx` | Seat token per browser (refresh or a dropped connection comes back to the same seat), name + 4-digit PIN from another device, "replaced" when the seat opens elsewhere, reconnecting banner |
| Away players | `server/room.ts` | A disconnected player the game is waiting for: after 20 s (while someone else is connected) the computer makes that one move with your `bot()`. The host can hand the seat to the computer; the player takes it back with one button |
| Turn timer | `server/room.ts` | Host option (off, 30, 60, 120 s per decision). When it runs out the computer moves with your `bot()` |
| Simultaneous and turn order | `pending()` | Return one seat for turn order, several for simultaneous choices, all seats for "everyone continues". The shell shows who is choosing, with timers |
| Hidden state | `view()` | The server sends each browser only `view(state, seat)`. Nothing else ever leaves the server |
| Spectators | `server/room.ts`, shell | People can watch a room without a seat. They get `view(state, -1)` (public only), cannot act, are listed apart from the seats with a count, can chat unless the host turns spectator chat off, and can take a free seat in the lobby. Your screen must draw a spectator's view (section 4) |
| Timed steps | `autoStep` | Reveal, then resolve one card at a time, with pauses, and no input |
| Chat | shell | Room chat in the lobby and at the table, cleaned and rate-limited |
| Results and rematch | shell | Your `result()` becomes the results table, a per-room win tally, "ready for another", and the host's Play again / Back to the lobby. A team or cooperative ending reads as such (`result().outcome`, section 3) |
| Persistence | `server/store.ts` | Rooms are saved to disk and survive a host restart (your state must be plain JSON) |
| Themes and languages | `src/ui/styles.css`, `src/ui/i18n.ts` | Three looks and two languages on every screen, if you paint only with the tokens and translate every word |
| Rulebook page | shell | `/?rules=<id>` from the main page, and a drawer inside the game |
| Preview sandbox | `/?preview=<id>` | Your screens with your real engine, no server, computer opponents: for building and for the design check |

## 2. The folder and how the game is found

```
src/games/<id>/
  meta.ts            the main page entry (exists already for the seven games: you flip `status`)
  engine.ts          default export: GameEngine (DOM-free; runs on the server)
  client.tsx         default export: defineGame({ Screen, rulebook, text, Options?, resultNote? })
  rulebook.tsx       the rulebook, both languages
  styles.css         your screen's CSS, every selector prefixed with your game's prefix
  e2e.mjs            default export: async function (t) { … } a full browser game
  __tests__/
    engine.test.ts   rules, edge cases, privacy
    sim.test.ts      the random-play simulation
  engine/            optional: more engine files (also DOM-free)
  ui/                optional: more screen files
```

**Registration is the folder.** Nothing else to edit:

- The server finds every `src/games/*/engine.ts` at start-up (`server/games.ts`); the engine's `id` must equal the folder name.
- The main page lists every `src/games/*/meta.ts`, sorted by `order` (`src/ui/games.ts`, `import.meta.glob`).
- A room loads `src/games/<id>/client.tsx` when it opens (code-split).
- Vitest picks up `src/games/<id>/__tests__/*.test.ts`; `npm run e2e` picks up `src/games/<id>/e2e.mjs`.

When the game is ready, change `status: 'soon'` to `status: 'ready'` in your `meta.ts` and correct the player count and play time to match your engine (a test checks that `meta.players` equals the engine's `minPlayers`/`maxPlayers`).

**Do not edit shared files** in a game branch: anything under `server/`, `src/core/`, `src/ui/`, `scripts/`, `docs/` (except to add a screenshot under `docs/screenshots/<id>-*.png`), `package.json`, the CSS tokens, or another game's folder. If you need something shared (a new kit component, a token, a protocol change, a dependency), do not add it yourself: report it to the coordinator with the reason. That is what keeps seven branches mergeable.

## 3. The engine contract

`src/core/engine.ts` has the full type with comments. In short:

```ts
const engine: GameEngine<State, Action, View, Options> = {
  id: 'sixnimmt',                     // = folder name
  minPlayers: 2, maxPlayers: 10,
  options: { defaults, sanitize },    // host lobby options; sanitize turns untrusted input into valid options
  setup(players, options, ctx),       // the first state: deal, choose who starts…
  pending(state),                     // seats the game waits for now ([] when finished or during an auto step)
  act(state, seat, action, ctx),      // ok(newState) or err('code'); `action` is untrusted JSON from the wire
  view(state, seat),                  // what `seat` may see; seat -1 = a spectator (public only)
  bot(state, seat, ctx),              // a legal action for a pending seat; never fails
  result(state),                      // null while running; standings (rank 1 = winner, ties share a rank), optional outcome
  autoStep?: { delay(state), run(state, ctx) },   // timed steps without input
  legalActions?(state, seat),         // every legal action (the simulation picks among them)
  check?(state),                      // invariants, for the simulation (cards conserved, scores add up…)
};
export default engine;
```

Rules your engine must keep:

- **Pure and deterministic.** `setup`, `act` and `autoStep.run` return a new state and never change the one they were given. No `Math.random`, no `Date.now()` in rules, no timers, no I/O. Shuffle with `shuffle(ctx.random, list)` from `src/core/random.ts`. The simulation fails an engine that mutates its input.
- **Plain JSON state.** No classes, `Map`, `Set`, functions or `undefined` inside arrays. Rooms are written to disk and restored.
- **The view is the privacy boundary.** Leave out every card, role, choice and deck order the seat must not know. Choices made at the same time stay out of every view until they are revealed (show "has chosen: yes/no" instead). Write a unit test that serialises other seats' views and checks a secret is not in them (see `highcard/__tests__/engine.test.ts`, "hides other hands"). Public facts may be shown to everyone (scores, piles taken, cards on the table).
- **`pending()` drives everything.** Turn order: `[current]`. Simultaneous pick: every seat that has not chosen yet. "Next round" acknowledgement: every seat that has not pressed it (computers and away players are answered by `bot()`). The room only accepts a move from a pending seat, and runs timers and computer moves for pending seats only.
- **Validate every action.** Check its shape (`typeof`, ranges, membership) before using it. Return `err('kebab-code')` for anything not allowed; never throw for bad input. Every code needs a translation `err.<code>` in your `text` (both languages).
- **`bot()` is a real player.** It is used for computer seats, for a human the host handed to the computer, for an away player whose wait ran out, and when the turn timer expires. It must return a legal action for any pending seat in any state. It does not have to be strong; it must be sensible (no obviously self-destructive moves when a safe one exists).
- **Use `autoStep` for pacing, not for rules.** The reveal of simultaneous picks, placing cards one by one, a pause to show who won the round. While `delay()` returns a number the room accepts no moves and runs no timers. Keep delays short (600 to 2000 ms); the e2e speeds them up.
- **Rounds are inside your game.** A game of several rounds keeps the round number and scores in its state; between rounds, either continue automatically (an auto step) or wait for everyone with a "next round" action. `result()` is only for the end of the whole game.
- **Player text** (clues, bids typed as words): run it through `cleanText(raw, max)` from `src/core/engine.ts`. Chat is the shell's; do not build another.
- **`view(state, -1)` is a spectator.** It gets public information only: what every seat can see, nothing more (no hand, no role, no secret word, no choice before its reveal, no deck order). The simulation checks it at every step: every value in the spectator view must also be in each seat's view, so a card only its holder sees fails it. Make the spectator view the same as the view of a seat that holds nothing (an empty hand, `myRole: null`, `giver: false`), not a special shape.
- **A team or cooperative ending.** When one side wins together, or everyone plays against the game, give `result()` an `outcome` so the results do not read like a shared individual win ("Shared win: A, B, C"):
  - `{ kind: 'team', title: 'av.win.good', detail?: 'av.why.merlin-safe', params? }`: one side won. Its members are the rank-1 seats; the results show the title (a key of your `text`), "Won together: names", and the detail.
  - `{ kind: 'coop', title: 'justone.outcome', detail?: 'justone.rating.9', params: { score, total } }`: everyone together. The results show the title and the detail (a score and its rating), and the room's win tally does not count the game.
  Avalon (team) and Just One (coop) are the examples.

## 4. The screen contract

```tsx
export default defineGame<View, Options>({
  Screen,            // (props: GameScreenProps<View>) => JSX
  rulebook,          // { ko: RulebookPage, en: RulebookPage }
  text,              // { ko: {...}, en: {...} } every word your screen and errors use
  Options,           // optional: lobby controls for engine.options
  resultNote,        // optional: a line under a name on the results table (e.g. a revealed role)
});
```

`Screen` gets:

| Prop | What it is |
|---|---|
| `view` | your `engine.view(state, me)`: all you may draw |
| `room` | the room around the game: `room.seats` (names, `pending`, `msLeft`, `connected`, `botControl`), `room.phase` (`'playing'` or `'over'`), `room.config.options`, `room.result` |
| `me` | the viewer's seat; **-1 for a spectator** (`room.spectator` is true) |
| `act(action)` | send a move; the server answers with a new view, or an error toast the shell shows in the player's language (a spectator's `act` sends nothing) |
| `t(key, params)` | translate: your `text` first, then the shell's (`lobby.you`, …) |
| `lang` | `'ko'` or `'en'` |

The shell already draws the top bar, the seat list with "choosing" chips, countdowns and away badges, the status line ("Your move." / "Waiting for…"), the chat, the rulebook drawer, the results table and the rematch buttons. Do not draw those again. Draw the table: the shared area (`<Felt>`), your hand (`<Hand>` of `<Card>`), and the controls for the current decision, with a clear prompt when it is this player's decision.

### Spectators: draw the table without a seat

A spectator's screen gets `me = -1` and `view = engine.view(state, -1)`. The shell already tells them they are watching, lists the spectators and hides the PIN, ready and rematch buttons. Your screen must:

- **Draw no "my" area.** No hand, no "your discs", no "my cities", no role panel, no controls for the current decision. Guard them with `me >= 0` (and `me < view.names.length`), not with "is it my turn": a spectator is never pending, but `view.turn === me` style checks with `me = -1` must not pick up a seat.
- **Never mark a seat as "you".** `i === me` is never true for -1; do not index arrays with `me` (`view.cash[me]` is `undefined`).
- **Say what is going on, in the third person.** The prompt a waiting player reads ("Waiting for Mina to choose") fits a spectator; a line meant for one seat ("Pick a card to give") must not show.
- **Show what everyone can see**: the table, the scores, the record, the last move, and at the end whatever the game reveals.

Look at it before you open the pull request: `/?preview=<id>&screen=table&steps=8&watch=1` (and `screen=over`) shows the room as a spectator sees it, every seat played by the computer.

**Kit.** `src/ui/kit.tsx` has `Card` (face up or down, selectable, disabled while waiting, corner marks), `Hand` and `Felt`. They follow every theme. Use them for cards; build your own pieces (rows, boards, tokens, dice) in `styles.css` on the same tokens.

**Keyboard shortcuts.** If your game has one obvious move worth a key, use `useShortcut(key, run, enabled)` from `src/ui/hotkey.ts` (No Thanks: Space says no thanks). It fires only for a fresh press while `enabled`, never while the player types (chat, messenger, name fields) or composes Korean, never with a modifier or with a drawer, dialog or menu open; it cancels the key's default so the page does not scroll and a focused button does not press itself. Show it on the button with `<kbd className="keycap" aria-hidden="true">` (hidden on touch screens) plus `aria-keyshortcuts`, and name the key in your rulebook. Keep destructive moves button-only.

**Words.** No sentence in your code: every visible string goes through `t()` with keys in both `text.ko` and `text.en` (a test checks the two have the same keys). Korean is the default language (a first visit is in Korean whatever the browser says; English only once the player picks it, or with `?lang=en`), so write the Korean first and make it as good as the English. Korean uses the same polite 해요체 as the shell. `{name}` placeholders; a `<key>_one` variant is used when `count` is 1 (English plurals). Prefix keys with your game id (`sixnimmt.row`, …) except `err.<code>` and the score label.

### Themes: paint with the tokens only

There are three looks: **Paper** (cream card stock, rounded, pear yellow action), **Arcade** (dark aubergine, ember and acid, hard offset shadows, square) and **Rulebook** (slate and a printed sheet, hairline rules, square corners, one magenta). The player switches between them on the main page and in the game menu; the choice is kept on their device. Every screen gets all three for free **only if it never names a colour or a font**:

- Colours: only `var(--color-…)` tokens from `src/ui/styles.css`. Never a hex, `rgb()`, `oklch()` literal, `white`, `black` or a named colour in your CSS or inline styles. For a tint use `color-mix(in oklab, var(--color-accent) 20%, transparent)`.
- Fonts: `var(--font-display)`, `var(--font-body)`, `var(--font-figure)` (figures, codes). Never a `font-family` name. Set every number that carries information (money, scores, card values, counts) in `--font-figure`: each theme picks a face whose digits read at table sizes (Arcade's is a pixel face with open, distinct numerals). Do not set figures in `--font-display` at small sizes.
- Shape and depth: `--radius-card`, `--radius-control`, `--radius-face`, `--rule-hair`, `--rule-bar`, `--shadow-card`, `--shadow-face`, `--panel-border`, textures `--texture`, `--table-texture`, `--back-texture`.
- Spacing: `--space-3xs` … `--space-3xl` for every padding, margin and gap.
- Tokens by role: `--color-paper`/`-2`/`-3` (grounds), `--color-card` (raised surface), `--color-ink`/`-2`, `--color-muted`, `--color-rule`/`-2`, `--color-accent` + `--color-accent-ink` (the one primary action, the current selection), `--color-accent-deep`, `--color-link`, `--color-loud` + `--color-loud-ink` (one loud moment), `--color-good`/`--color-bad` (+ `-ink`), `--color-focus`, the table `--color-table`/`-2`/`--color-table-ink`, card faces `--color-face`/`--color-face-ink`/`--color-face-edge`, card backs `--color-back`/`--color-back-2`/`--color-back-ink`, three value marks `--color-mark-1..3` (for example penalty levels), and eight player colours `--color-seat-0..7` with `--color-seat-ink` on them.
- Put text only on its paired surface: `--color-accent-ink` on `--color-accent`, `--color-face-ink` on `--color-face`, `--color-table-ink` on `--color-table`, `--color-seat-ink` on a seat colour.
- Motion: `transform`, `translate` and `opacity` only, on `--dur-micro`/`--dur-short`; never `transition: all`. The shared stylesheet already collapses motion under `prefers-reduced-motion`.
- Your `styles.css` starts with a Hallmark stamp (copy the highcard one and fill in your screen) and scopes every selector under your game's root class.

If you think you need a new token, ask (section 2). Do not add one.

## 5. The rulebook

`rulebook.tsx` exports `{ ko, en }`, each a summary (the goal in one or two sentences) and sections with these ids, in this order: `setup`, `turn`, `scoring`, `example`, `controls`. Add more where the game needs them (`variants`, `end`, `roles`…). A test fails when a required section is missing in either language.

- **Your own words.** Read a reliable source for the rules (the publisher's rulebook, BoardGameGeek's rules summary) and then write them fresh. Never paste or closely paraphrase the publisher's text. No publisher artwork, logos or card images.
- **Confirm the rules** against that source before you code, and write down any variant you chose (and why) in a `variants` section and in your pull request.
- **An example** that walks through one real turn with numbers.
- **`controls`** maps the rules to the screen: which button or card does what, where the prompt appears, what the countdown means, what happens if you are away.
- Read it again against the finished game: every rule in the rulebook must be what the engine does.

## 6. Tests you must write and run

```sh
npm test                          # every unit test, including yours (quick simulations)
SIM=full npm test                 # with the full simulations, as CI runs them on main
npm run simulate -- <id> 2000     # random-play simulation from the command line
npm run build && npm run e2e -- shell <id>    # the shell checks and your full browser game (needs Google Chrome)
```

**Engine unit tests** (`__tests__/engine.test.ts`): the deck or board (counts and values), setup for the smallest and largest table, every rule including the edge cases (ties, the last card, a forced choice, the end condition), illegal moves refused with the right code, `result()` ranking and ties, `options.sanitize`, and privacy (other seats' views and the spectator view, `view(state, -1)`, do not contain the secret).

**Simulation** (`__tests__/sim.test.ts`): `simulate(engine, { games: 500 })` must return no errors and finish every game. It plays full games at every player count with random legal moves and your `bot()`, and checks after every step: no exception, never stuck, legal moves accepted, junk and out-of-turn moves refused, no state mutation, every view builds, the spectator view shows nothing a seat cannot see, the state survives JSON, your `check()` holds, the result ranks every seat. A simulation that takes more than about ten seconds is split into `sim-1.test.ts`, `sim-2.test.ts`, … over one shared `sim.ts` (`simSlice` gives each part its game numbers and seed), so the parts run on separate workers. Size the run with `simGames(500)` and wrap it in `simDescribe('<id>', …)` (src/core/__tests__/simrun.ts): `npm test` and pull requests then play a fifth of it and only for the games a pull request touches, and pushes to main play it all. Give the engine `legalActions` and `check` so the simulation can find more. Run `npm run simulate -- <id> 5000` once before you open the pull request.

**Browser e2e** (`e2e.mjs`): a full game with at least three browser players (separate browser contexts) plus computer players if the game allows, using the helpers in `scripts/e2e/lib.mjs` (`t.player`, `t.openRoom`, `t.joinByLink`, `t.joinByCode`, `t.lastRoom`, `t.check`, `t.shot`). It must: open the room from the main page; play to the results through the real UI (clicking cards and buttons, not sending messages); check on the WebSocket frames that no browser received another player's secret; drop one player mid-game and see the game continue (away badge, the computer moves for them after `BOREDGAME_AWAY_SEC`, which the e2e host sets to 3) and the player come back to the same seat; check the results; and end with no page errors. Copy `src/games/highcard/e2e.mjs`.

## 7. Design check (Hallmark)

Every game screen must pass the same Hallmark check the shell passed, in all three themes and both languages. With a host running (`npm run build && PORT=5190 BOREDGAME_DATA_DIR=off npm run serve`):

```sh
# static tier: tokens, focus states, copy
node ~/.claude/skills/hallmark/scripts/sloplint.mjs src/ui/styles.css src/games/<id> --genre playful --scope app
# render tier, one run per screen and theme (needs puppeteer-core; HALLMARK_PUPPETEER may point at an install outside the repo)
for th in paper arcade rulebook; do for sc in "screen=lobby" "screen=table&steps=8" "screen=over" "screen=table&steps=8&watch=1"; do
  node ~/.claude/skills/hallmark/scripts/sloplint.mjs src/ui/styles.css src/games/<id> --genre playful --scope app --render \
    --url "http://localhost:5190/?preview=<id>&$sc&theme=$th&lang=ko"
done; done
```

`/?preview=<id>&screen=table&steps=N` runs your real engine in the page with you at seat 0 against computer players (`players=`, `seed=` also work), so every state of your screen has a URL. Fix every `FAIL`. Fix every `REFLEX`, or waive it in your `styles.css` stamp with a real reason (`/* Hallmark · waive <gate> · <evidence> · <reason> */`). Put the result (the last line of each run) in your pull request.

## 8. Self-review before the pull request is ready (required)

Open the pull request as a **draft**. Before you mark it ready:

1. **Play it.** Run `npm run host`, open three or more browser windows (one private), and play a whole game yourself, including a disconnect and a rematch. Also play it in the preview at the smallest and largest player count.
2. **Read your diff** from top to bottom as a reviewer would.
3. **Check the rulebook against the behaviour**, rule by rule, in both languages.
4. **Look at every theme** (Paper, Arcade, Rulebook) in both languages, on a desktop width and a phone width (390 px), and as a spectator (`&watch=1`).
5. **Write down the improvement points** you found (confusing prompt, rule mismatch, ugly state, slow step, missing test…), fix them, and rerun `npm test`, the simulation, the e2e and the design check.
6. **List the points and what you changed** in the pull request description. Only then mark it ready.

## 9. Done means

- [ ] `meta.ts` says `ready` with the right player count and play time
- [ ] the engine enforces every rule; the rules were confirmed against a reliable source; variants are written down
- [ ] a player only ever receives what they may see (unit test and e2e frame check); a spectator only the public view, and the screen draws it without a "my" area
- [ ] `npm run build` and `npm test` pass; the simulation passes 500 games in the test and 5000 from the command line
- [ ] `npm run e2e -- shell <id>` passes: the shell checks and a full multi-browser game with a disconnect
- [ ] the rulebook has every required section in Korean and English, in your own words, with an example and the controls
- [ ] every word on screen is translated; no literal colour or font; the Hallmark check passes in all three themes
- [ ] no shared file was edited (or the coordinator agreed to it first)
- [ ] the self-review is done and listed in the pull request
