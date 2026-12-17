# boredgame

[한국어](README.md) | English

boredgame is a bundle of board games for friends to play together in the browser. Pick a game on the main page, open a room, send the link, and play in the same room. You host it from your own computer; no accounts or outside services. It is a sibling of [Tilewise](https://github.com/FranciscoPark/tilewise): rooms, joining and reconnecting work the same way.

![The main page in the Paper theme](docs/screenshots/paper-home-en.jpg)

## Games

All seven games open from the main page. Each has its rules engine (on the server), its screen, its rulebook (Korean and English) and its tests.

| Game | Players | Time |
|---|---|---|
| 6 nimmt! | 2 to 10 | 20 to 45 min |
| No Thanks! | 3 to 7 | 15 to 20 min |
| Skull | 3 to 6 | 15 to 30 min |
| Just One | 3 to 7 | 20 to 25 min |
| The Great Dalmuti | 4 to 8 | 30 to 60 min |
| Avalon | 5 to 10 | 30 to 45 min |
| World trader (a trading game in the style of 부루마불) | 2 to 6 | 30 to 90 min |

A developer sample, **High card**, shows the shared base (server, rooms, lobby, table, chat, spectators, results, themes) working; open `/?dev=1` to list it on the main page.

## Quick start

You need [Node.js](https://nodejs.org/) 22.18 or newer (Node 24 LTS recommended): the server runs its TypeScript sources directly with Node's type stripping.

```sh
git clone https://github.com/FranciscoPark/boredgame.git
cd boredgame
npm install
npm run host
```

`npm run host` builds the app and serves the game and the multiplayer server together on port 5273. Open http://localhost:5273. Another port: `PORT=8080 npm run host`.

## Playing with friends

1. Run `npm run host`; it prints the addresses friends can use (`This computer`, `Same Wi-Fi`).
2. Pick a game on the main page, press **Open a room** and enter your name. You get a five-letter room code and an invite link.
3. Friends open the link and enter their name, or type the code under **Got a room code?** on the main page.
4. In the lobby the host sets the seats, whether computer players fill empty seats, the time per move and the game's own options, then presses **Start**. There is a chat in the lobby and at the table. From the message bar at the bottom of the screen, players at the table can also send each other **private 1-to-1 messages**, seen only by the two of them; the host switches them off or on with **Players can send each other private messages** in the settings or the game menu (Avalon and Skull start with them off).
5. At the end everyone sees the results and the wins in this room; the host picks **Play again** or **Back to the lobby**.

**Same Wi-Fi:** friends use the `Same Wi-Fi` address (allow node through the macOS firewall when asked). **Over the internet:** use a tunnel, for example `cloudflared tunnel --url http://localhost:5273` in another terminal, then open the `https://….trycloudflare.com` address it prints. The page opens its WebSocket on the address it was loaded from, so it works behind an https tunnel too.

### Coming back, dropped connections

- **Same browser.** The browser keeps a seat token per room. A refresh or the room link brings you back to your seat. If the connection drops, **Reconnecting** shows and the page rejoins by itself; after about 45 seconds without the host it offers **Try again** and **Leave**.
- **Another device.** Every seat has a 4-digit PIN (lobby and in-game menu). Open the room link, enter the same name and the PIN to take your seat back. Wrong PINs: 5 per address and 15 per room every 10 minutes.
- **Two windows, one seat.** The newest window takes the seat; the older one says so and stops.
- **Someone leaves.** Their seat shows **away**, and while the game waits for them a countdown runs. After 20 seconds (only while someone else is connected) the computer makes that one move. The host can **Let the computer play** the seat for longer; the player gets it back with **Take it back**. With a time per move set, the computer also moves for anyone whose time runs out.
- **Host restart.** Rooms are saved to `data/rooms/<CODE>.json` and loaded again on start; browsers reconnect by themselves. Rooms nobody used for 24 hours are removed.

The server runs every game: it shuffles and deals, holds every hand, and checks every move with the game's rules engine before accepting it. A browser only receives what its player may see. Other hands, the deck order, secret roles and choices not yet revealed never reach a browser.

### Watching

You can watch a room without taking a seat: open the invite link and press **Watch without a seat**, or press **Watch this game** when the room is full or its game has started.

- A spectator sees what everyone sees. Hands, secret roles, secret words and choices not yet revealed never reach a spectator's browser either.
- Spectators cannot play, and are listed apart from the seats as **Watching (count)**.
- They can chat; the host can turn that off at any time with **Spectators can chat** in the lobby settings or the game menu.
- With a free seat in the lobby, **Take a seat** joins the next game.
- A refresh brings a spectator back as a spectator. The browser keeps the spectator token apart from seat tokens, so watching never takes over someone's seat.

## Language and themes

Korean is the default language: a first-time visitor gets Korean whatever their browser's language. Pick English at the top of the main page or in the game menu and the device remembers it; `?lang=en` in the address opens that tab in English.

Three looks, switched at the top of the main page or in the game menu; the choice is kept on the device.

| Paper | Arcade | Rulebook |
|---|---|---|
| Grained cream paper, card-stock buttons that press down, round corners, pear yellow | A late-night cabinet: dark aubergine screen, ember and acid, hard offset shadows | A printed rulebook: slate stock, two rule weights, square corners, one magenta |
| ![Paper](docs/screenshots/paper-lobby-en.jpg) | ![Arcade](docs/screenshots/arcade-lobby-en.jpg) | ![Rulebook](docs/screenshots/rulebook-table-en.jpg) |

Every screen paints only with the shared design tokens (`src/ui/styles.css`), so a new game gets all three themes. Arcade sets its figures (money, scores, card values, counts) in Jersey 10, a pixel face with clear digits. The fonts are SIL OFL faces installed from npm and served by the host, so the look is the same on a LAN without internet.

## Development

### Project layout

```
src/core/       The shared contract: engine interface (engine.ts), wire protocol (protocol.ts), randomness (random.ts), random-play simulation (simulate.ts)
src/games/<id>/ One game: meta.ts (main page entry), engine.ts (rules, runs on the server), client.tsx (screen), rulebook.tsx, styles.css, e2e.mjs, __tests__/
src/ui/         The React shell: main page, entering a room, lobby, table, chat, results, rulebook, preview, themes, i18n, card kit
src/net/        Browser storage (seat tokens, name) and addresses
server/         The Node host: game discovery (games.ts), rooms (room.ts), saving to disk (store.ts), HTTP and WebSocket (app.ts)
scripts/        simulate.ts, e2e.mjs and e2e/lib.mjs (browser checks), screens.mjs (screenshots per theme)
docs/           ADDING_A_GAME.md (the contract for adding a game), screenshots
```

A game's folder is its registration: the server finds `src/games/*/engine.ts` and the main page finds `src/games/*/meta.ts` by themselves. No shared file changes, so seven games built separately merge without conflicts. How to add one: [docs/ADDING_A_GAME.md](docs/ADDING_A_GAME.md).

### Scripts

| Command | What it does |
|---|---|
| `npm run host` | Build, then serve the game and the multiplayer server |
| `npm run build` | Type-check the engines, the app and the server, and bundle the app into `dist/` |
| `npm test` | Unit and integration tests (Vitest): the shared contract, the simulation tool, the room server, the game folders, each game's rules and simulation. The simulations play a fifth of their games by default; `SIM=full npm test` plays the full set CI runs on every push to main |
| `npm run simulate -- <id> [games]` | Plays that game to the end many times with random legal moves, looking for stuck states, rule violations and state mutation |
| `npm run e2e [-- <id>/shell] [-- --parallel]` | After `npm run build`: checks the main page, themes, languages, rulebooks and spectators in Google Chrome (`shell`), then plays each game to the end with several browsers. `--parallel` runs the groups at once, each with its own host and Chrome (ports count up from `E2E_PORT`) |
| `node scripts/screens.mjs` | Screenshots of the main page, lobby, table, results and rulebook in all three themes (`SHOT_LANG=en`) |
| `npm run dev` | A hot-reloading client; run `PORT=5274 npm run serve` in another terminal for rooms |

`/?preview=<id>&screen=lobby|table|over` runs the game's real engine in the browser against computer players, with no server (`steps=`, `players=`, `seed=`, `theme=`, `lang=`, and `watch=1` for a spectator's view). For building screens and for the design check.

Host settings: `PORT`, `BOREDGAME_DATA_DIR` (`off` keeps rooms in memory), `BOREDGAME_AWAY_SEC` (wait for an away player, default 20), `BOREDGAME_BOT_DELAY_MS`, `BOREDGAME_STEP_SCALE`, `BOREDGAME_SEED` (fixed shuffles for tests).

### Known limits

- One host process keeps its rooms in its own memory and on its own disk.
- One address may open 20 rooms an hour.
- A room keeps at most 30 spectators.
- The browser checks are written for desktop Google Chrome.

## Contributing

Changes come in as pull requests. Run `npm run build`, `npm test` and `npm run e2e` before opening one. New on-screen text goes into both Korean and English; a test checks the dictionaries match. Apart from the games' names, every name, picture and rulebook sentence is made for this project; no publisher artwork or text.

## License

[MIT](LICENSE)

<!-- CI measurement only (do not merge). -->
