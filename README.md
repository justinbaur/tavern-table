<img src="src/assets/logo.webp" alt="" width="160" />

# Tavern Table

A browser-based, peer-to-peer tabletop for **Magic: The Gathering**, built for 1–4 player Commander games. It has no 3D, no accounts and no game server. One player hosts and up to three friends join with a room code.

## Features

- **P2P multiplayer.** WebRTC through [PeerJS](https://peerjs.com/). The free public PeerJS broker only does the handshake, and game traffic goes directly between browsers.
- **Deck import.** Paste a list (ManaBox text export, Moxfield, Archidekt, Arena or MTGO) or upload a **ManaBox CSV**. Cards and images come from [Scryfall](https://scryfall.com/docs/api). Decks are saved in your browser.
- **One shared battlefield of Commander playmats.** Every player gets a mat with printed zones: command, life, creatures, tokens, artifacts & enchantments, lands, library, graveyard, exile, and a turn-step strip. The mat cloth is tinted by the deck's color identity. You zoom and pan around the table. Cards can go anywhere, but a card played without dragging lands in the row for its type, tokens land in the token zone, and Tidy arranges everything.
- **Built-in Magic actions:**
  - draw, mill, scry, surveil, look at the top N, search your library, shuffle
  - tap/untap, untap all, face-down, transform, counters
  - tokens: list them in a `Tokens` section of your decklist (or a "Tokens" board in a CSV) and they show up first in the token dialog. You can also search Scryfall or pick from the tokens your cards make. Token copies too.
  - reveal, discard at random
- **Light automation:**
  - a turn and step tracker that untaps your permanents when your turn starts and can draw for you in the draw step
  - a London mulligan with an optional free first mulligan
  - a random starting player
  - a shared action log with chat
  - undo of your last action
- **Commander:** command zone, commander tax counter, and per-opponent commander damage, which also reduces life.
- **AI players.** The host can seat computer opponents, which run in the host's browser with a local [Ollama](https://ollama.com/) model. Attack them, drop an instant or sorcery on their cards or mat, and talk to them in the log: they carry out their own side and answer.
- **A living tavern table.** Candles flicker, potions bubble and beer foams on the painted table, and they react to the game: spells stir the potions of their colour, dice slosh the drinks, and each player's candles burn lower with their life. Zoom out to see the room: every player in their chair (adventurers for people, constructs for AI players), a bartender pouring drinks, people who come in by the door and stop for a few, a bard who plays, guests at cards or nodding off over their beer, a cat by the fire and three dogs. You can switch it off in Settings, or turn on the tavern's sounds there too: the fire, low voices, mugs and doors, and the bard's tunes.
- **Extras:** dice (d4–d20, including several at once, like 3d6), coin flips, and Planechase (put planes in a `Planes` section of your deck). Each roll plays a short animation on every player's screen, then the result stays on the roller's mat for 30 seconds.
- **Resilience:** the host autosaves the game. Players and the host can refresh and rejoin with the same code.

Hidden information is trust-based: your hand is only drawn on your screen, but a peer with dev tools could inspect the game state. It's meant for friends.

Everything else a peer sends is checked by the host:
- Actions are validated and size-limited, and connections are rate-limited.
- Card images are only loaded from Scryfall.
- Seats can't be taken over, because only a hash of each player's identity is shared.

WebRTC connects browsers directly, so the players at a table can see each other's IP addresses.

## Running locally

```bash
nvm use            # Node 24
npm install
npm run dev        # http://localhost:5173
npm test           # Mocha + Chai unit tests
npm run build      # static site in dist/
```

To try multiplayer on one machine, open the app in two tabs. Each tab gets its own identity. Host in one tab and join with the code in the other.

## Deploying

Each push to `main` deploys to GitHub Pages using `.github/workflows/deploy.yml`. In the repo settings, set **Pages → Source** to **GitHub Actions**.

## Controls

Press `?` in a game for the full list.

| Key | Action |
| --- | --- |
| hover + `T` / click | Tap or untap |
| hover + `F` / `X` | Turn face down / transform |
| hover + `H` `G` `E` `K` `B` | Move to hand / graveyard / exile / library top / library bottom |
| hover + `+` `−` | +1/+1 counters |
| hover + `A` | Attack with a creature, or cast an instant or sorcery on someone |
| `D` / `M` / `S` / `/` | Draw / mill / shuffle / search library |
| `U` | Untap all |
| `N` / `Shift+N` | Next step / pass turn |
| `Ctrl+Z` | Undo |
| `1`–`4`, `0` | Jump to a player (1 = you), or show the whole table |
| Wheel, drag, Shift+drag | Zoom, pan, box-select |

### On a phone or tablet

Touch screens get their own layout automatically, in the same games as everyone else. Tap your card to tap it, and hold it (or tap any other card) to read it and see its actions. Drag cards to move them, drag or pinch the table to look around, and tap a name at the top to go to that player. **☰ → Touch controls** has the full list.

If you can, host from a computer: phones pause the browser when you switch apps, and the table stops while the host is paused.

## Not yet supported

- Importing ManaBox share links (`manabox.app/decks/…`). Those pages block cross-origin requests from the browser, so this needs a small proxy. Planned for v2.
- Spectators.

## License

Tavern Table's original code is licensed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only); see [LICENSE](./LICENSE). Third-party libraries, trademarks, card data, and imagery remain under their respective terms.
