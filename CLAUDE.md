# Tavern Table — architecture notes

A P2P Magic: The Gathering tabletop. Static React app, no backend.

## Commands
- `source ~/.nvm/nvm.sh && nvm use` first (Node 24, from `.nvmrc`)
- `npm run dev` · `npm test` (Mocha + Chai via tsx) · `npm run typecheck` · `npm run build`

## Layout
- `src/game/` is pure, framework-free logic that is unit-tested:
  - `types.ts`: the `GameState` model (plain JSON). A library's index 0 is its top card. In other piles, the last element is the top or most recent card.
  - `actions.ts`: the `Action` union. It is the only way state changes.
  - `reducer.ts`: a **deterministic** `reduce(state, envelope)`. It must never call `Math.random` or `Date`.
  - `resolve.ts`: runs on the host only. It fills in random or derived fields (shuffle orders, die results, tidy positions) before the reducer runs.
  - `host.ts`: `HostEngine`, which runs resolve, then reduce, and keeps the undo history (undo is a snapshot restore and only works when you made the latest undoable action).
  - `geometry.ts`: world and area layout. A card's x/y is **local to its controller's area**, so each viewer lays the areas out with themselves at the bottom-left. Each area is a playmat whose printed zones are in `MAT` (command, life, creatures, artifacts & enchantments, lands, library, graveyard, exile, step strip). There is no token zone..
  - With the "opponents sit across the table" pref (`acrossTable`), `areaRects` marks the far row `flipped` and those mats render turned 180°. Card x/y stays in the owner's unrotated frame, so screen↔area conversions (drag drop, box select) must go through `areaToWorld` / `worldToArea`.
  - The upkeep step is optional (`settings.upkeep`, off by default). `turnSteps(settings)` gives the steps in use. `MID_GAME_SETTINGS` lists the settings the host can change after the game starts; the rest are lobby-only. A new turn never draws for you: without upkeep it opens on the draw step and waits (`beginTurn` passes `autoDraw = false` to `enterStep`). Drawing there, or with the top bar's "Draw ▸" chip, moves on to main 1. `settings.autoDraw` only applies when Next moves you from upkeep into draw.
  - Who goes first is decided by d20s. On `start`, `resolve` fills `firstRolls` (rounds of rolls, with the tied highest re-rolling). The reducer checks the rounds and works out the winner itself, so it never trusts a `first` field. They are logged as a `roll: { kind: 'first' }` entry, which `Dice.tsx` replays when the game screen mounts during mulligans.
  - `counters.ts`: P/T counters. Any counter named like `±P/±T` changes power and toughness (`ptBonus`): +1/+1 and -1/-1, but also asymmetric ones such as +1/+0. The reducer stores names in canonical form (`normalizeCounterKind`: "+1/0" becomes "+1/+0"), so the same counter typed two ways stacks.
  - Ability markers (`CardInstance.abilities`, actions `ability` / `clearAbilities`) are reminders for granted keywords like trample. Like the tilt, nothing reads them. Known names take the spelling in `ABILITY_MARKERS`, custom names are kept as typed, a card can carry at most `MAX_ABILITIES`, and they clear when the card leaves the battlefield.
  - Table flip (`settings.tableFlip`, off by default, changeable mid-game) adds a ┻━┻ button. The `flipTable` action only writes a log entry with `fx: 'tableFlip'`, and `ui/TableFlip.tsx` plays the animation from the log the same way the dice do. It never changes the board. A cooldown (`TABLE_FLIP_COOLDOWN_MS`) uses the envelope's `t`, so every peer agrees on it.
  - Dice on the table (`GameState.dice`, a `BoardDie` each, absent in older saves) are mostly counters. Actions: `addDie`, `moveDie`, `rollDie`, `setDie`, `removeDie`. Moving keeps the number; `resolve` fills the value for `rollDie` and `addDie` (a die put on a card starts at 1, a loose one is rolled). Only the owner may touch a die, and it lives in the owner's area. With `on`, a die sits on one of the owner's battlefield cards and its x/y is an offset on the upright card. `dieOnCardToArea` turns it with the card (tapped or sick), and `place` drops it loose where it was when the card leaves the battlefield or changes controller. Plain moves aren't logged. UI: `ui/BoardDice.tsx` (drag, double-click / R to roll, wheel or +/- to turn, menu), plus the dice tray in the side panel.
  - `status.ts`: who is still in the game. A player is out on conceding, at 0 or less life, at 10 poison, or at 21 commander damage from one source. `nextActive` skips anyone who's out. Life, poison and commander-damage changes log "is out" / "is back in the game" (so fixing a mis-click brings them back), plus a 🏆 line when one player is left.
  - Summoning sickness is a **manual marker, not a rule and not a setting**. `CardInstance.sick` draws the card at 45° and is toggled only by hand (Q or the card menu). Nothing reads it and nothing sets it automatically. It clears when the card changes zones (like counters), and it straightens along with tapped cards when its controller untaps: at the start of their turn (`beginTurn`) or with Untap all. Tapping or untapping a single card leaves it alone. Don't add enforcement or auto-tilting.
  - Cards that enter without an explicit position go to the row matching their type, and tokens follow the same rule (a Goblin token goes in creatures, a Treasure in artifacts; see `autoSpot` in the reducer). `tidy` uses the same rows and puts tokens after the cards in each row. Drag-and-drop stays free-form.
- `src/net/`: PeerJS transport.
  - The host is authoritative. Clients send `intent`s, and the host broadcasts resolved `action` envelopes with a `seq`.
  - A client that sees a seq gap asks for a `snapshot`.
  - Messages are framed or chunked as raw strings (`protocol.ts`) because of data-channel size limits.
  - Peer id = `tavern-table-v1-<ROOMCODE>`.
  - Latency (`latency.ts`): the host pings each guest every `PING_INTERVAL_MS`, and guests echo a `pong`. Pongs skip the rate limit, and only the outstanding id counts. `LinkTracker` keeps the median and worst round trip plus missed pings in a row, and reads direct vs relayed from `peerConnection.getStats()`. The host broadcasts every link as a `net` message (guests run it through `sanitizeLinks`). A guest that hears nothing for `HOST_SILENT_MS` flags the host seat (`hostSilent`). `ui/NetDot.tsx` draws the dot and label (`netQuality`: green < 150 ms, amber when slow or after a missed ping, red over 400 ms or after 3 misses) on the mat, the top-bar seats and the lobby. Every number is a guest's delay to the host, since all traffic goes through the host.
- `src/deck/`: `parse.ts` handles text lists and ManaBox CSV. Section headings can be plain, `//`- or `#`-prefixed, colon- or count-suffixed, or `[BRACKETED]` as in ManaBox's default export. Card-type groups (Creatures, Lands…) and unknown bracketed headings count as main deck. `scryfall.ts` does a batch lookup through `/cards/collection` (75 per request), then falls back to a name-only lookup, then a fuzzy one.
- `src/store.ts`: the Zustand store, holding the network session, replicated `game`, and local UI state.
- `src/storage.ts`: localStorage for decks, prefs (including `gameDefaults`, the settings new hosted tables start with) and host autosaves. The per-tab `clientId` lives in sessionStorage and is used to rejoin your seat.
- `src/ui/`:
  - `Table.tsx`: pan and zoom.
  - `PlayerArea.tsx`: header, piles, battlefield cards.
  - `drag.ts`: drag and drop, with drop targets marked by `data-drop`.
  - `menus.ts`, `ops.ts` and `hotkeys.ts`: card actions.
  - `sound.ts`: the tavern turn sounds, synthesised with Web Audio. `soundForTurn` picks from the turn number, so the whole table hears the same sound, and never repeats a sound back to back. The barkeep's call uses `speechSynthesis` with **on-device voices only**, because online voices would send player names to a speech service. Without one it falls back to knocks.
  - `Hud.tsx` and `Panels.tsx`: the overlays. In the zone viewer, scry / surveil / look split the cards by where they now sit (`SplitLibrary`): an unbroken run from the top of the library is "Top" (numbered in draw order, ◀ ▶ reorder by library index), and anything else is "Bottom". It's derived from the library each render, so nothing extra is stored. `TokenPanel.tsx`: the token side panel, opened from the top bar or an area's "Create token…". Click a token to create it in its row, or drag it onto any battlefield to create it there (`tableDropPoint` in `drag.ts`). `Settings.tsx`: the settings page (local view prefs, live table settings, host defaults), opened from Home, the lobby and the ☰ menu.

## Rules of thumb
- New game features go in this order: `Action` variant, reducer case (plus resolve if it's random), test in `test/game.test.ts`, then UI.
- Moves into non-battlefield zones always go to the card's **owner**. Tokens that leave the battlefield are deleted.
- **Hands off other players' boards.** `assertOwnBoard` in the reducer means you may only act on cards you control (battlefield) or own (other zones), tidy your own side, create tokens under your own control, and look at only your own library or hand. Life, player counters and commander damage stay open to anyone, and you may still give one of your own cards to another player. The UI mirrors this (`isMine`), but the reducer is what enforces it. Card identities are still in the replicated state, so this is not secrecy against someone reading the raw data.
- The log is append-only, and hidden-zone moves must not leak card names (see `move` in the reducer).
- ManaBox share URLs are not supported, because they have no CORS headers. The deck is embedded as Astro island props in the HTML, so a v2 fix needs a proxy such as a Cloudflare Worker.
